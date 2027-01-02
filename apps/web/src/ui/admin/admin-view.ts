import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/card/card.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
	type AdminAiUsage,
	AdminApiError,
	type AdminApiPort,
	type AdminFailureReason,
	adminApiContext,
	type PremiumAccount,
} from "../../application/ports/admin-api.js";
import { looksLikeEmail } from "../../domain/email-shape.js";
import { getLocale } from "../../i18n/localization.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

const DEFAULT_DAYS = 30;
const MAX_DAYS = 90;

type Result = { kind: "success" | "error"; text: string };

function failureText(error: unknown, whenNotFound: string): string {
	const reason: AdminFailureReason =
		error instanceof AdminApiError ? error.reason : "unknown";
	switch (reason) {
		case "not-found":
			return whenNotFound;
		case "invalid":
			return msg("The server did not accept that request.");
		case "not-allowed":
			return msg("Your account is not allowed to do this.");
		case "signed-out":
			return msg("Your session has ended. Sign in again.");
		case "offline":
			return msg("You are offline. Check your connection and try again.");
		case "service":
			return msg("The service is unavailable right now. Try again later.");
		case "unknown":
			return msg("Something went wrong. Try again.");
	}
}

/** Admin panel: grant or revoke premium, and AI usage and cost (ADR 0025). */
@customElement("planu-admin-view")
export class PlanuAdminView extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: block;
			padding: var(--wa-space-l);
		}

		wa-card {
			inline-size: min(48rem, 100%);
			margin-inline: auto;
			margin-block-end: var(--wa-space-l);
		}

		h2,
		h3 {
			margin: 0;
		}

		.table-wrap {
			overflow-x: auto;
		}

		table {
			inline-size: 100%;
			border-collapse: collapse;
		}

		caption {
			text-align: start;
			padding-block-end: var(--wa-space-xs);
		}

		th,
		td {
			padding: var(--wa-space-xs) var(--wa-space-s);
			border-block-end: solid var(--wa-border-width-s) var(--wa-color-surface-border);
			text-align: end;
		}

		th:first-child,
		td:first-child {
			text-align: start;
		}

		tfoot th,
		tfoot td {
			font-weight: var(--wa-font-weight-semibold);
		}

		p {
			margin: 0;
		}

		ul.premium-list {
			list-style: none;
			margin: 0;
			padding: 0;
		}

		ul.premium-list li {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			justify-content: space-between;
			gap: var(--wa-space-s);
			padding: var(--wa-space-xs) 0;
			border-block-end: solid var(--wa-border-width-s) var(--wa-color-surface-border);
		}

		.account-name {
			color: var(--wa-color-text-quiet);
		}
	`,
	];

	@consume({ context: adminApiContext, subscribe: true })
	api: AdminApiPort | undefined;

	@state() private email = "";
	/** The change waiting for the confirmation dialog. */
	@state() private pending: { email: string; premium: boolean } | undefined;
	@state() private working = false;
	@state() private premiumResult: Result | undefined;

	@state() private premiumAccounts: readonly PremiumAccount[] | undefined;
	@state() private premiumLoading = false;
	@state() private premiumListError: string | undefined;

	@state() private days = String(DEFAULT_DAYS);
	@state() private usage: AdminAiUsage | undefined;
	@state() private usageLoading = false;
	@state() private usageError: string | undefined;

	#loadedFor: AdminApiPort | undefined;
	#busyHold = new BusyHoldController(this);

	protected override updated(): void {
		this.#busyHold.set(
			this.email !== "" || this.pending !== undefined || this.working,
		);
	}

	override willUpdate(): void {
		// The port arrives through context, possibly after the first render.
		if (this.api && this.api !== this.#loadedFor) {
			this.#loadedFor = this.api;
			void this.#loadUsage(DEFAULT_DAYS);
			void this.#loadPremium();
		}
	}

	async #loadPremium(): Promise<void> {
		const api = this.api;
		if (!api) return;
		this.premiumLoading = true;
		this.premiumListError = undefined;
		try {
			this.premiumAccounts = await api.listPremium();
		} catch (error) {
			this.premiumAccounts = undefined;
			this.premiumListError = failureText(
				error,
				msg("The premium accounts could not be found."),
			);
		} finally {
			this.premiumLoading = false;
		}
	}

	async #loadUsage(days: number): Promise<void> {
		const api = this.api;
		if (!api) return;
		this.usageLoading = true;
		this.usageError = undefined;
		try {
			this.usage = await api.aiUsage(days);
		} catch (error) {
			this.usage = undefined;
			this.usageError = failureText(
				error,
				msg("The usage report could not be found."),
			);
		} finally {
			this.usageLoading = false;
		}
	}

	#onUsageSubmit(event: Event): void {
		event.preventDefault();
		const days = Math.floor(Number(this.days));
		if (!Number.isFinite(days) || days < 1 || days > MAX_DAYS) {
			this.usageError = msg(
				str`Enter a number of days between 1 and ${MAX_DAYS}.`,
			);
			return;
		}
		void this.#loadUsage(days);
	}

	#ask(premium: boolean): void {
		const email = this.email.trim();
		if (!looksLikeEmail(email)) {
			this.premiumResult = {
				kind: "error",
				text: msg("Enter a valid email address."),
			};
			this.renderRoot
				.querySelector<HTMLElement>("wa-input[name=email]")
				?.focus();
			return;
		}
		this.premiumResult = undefined;
		this.#askedFromList = false;
		this.pending = { email, premium };
	}

	/** True when the open confirmation came from a row of the premium list. */
	#askedFromList = false;

	#cancel(): void {
		this.pending = undefined;
	}

	async #confirm(): Promise<void> {
		const { api, pending } = this;
		if (!api || !pending) return;
		this.working = true;
		this.premiumResult = undefined;
		let focusIndex: number | undefined;
		try {
			await api.setPremium(pending.email, pending.premium);
			if (pending.premium) {
				void this.#loadPremium();
			} else {
				const gone = pending.email.toLowerCase();
				if (this.#askedFromList) {
					focusIndex = this.premiumAccounts?.findIndex(
						(a) => a.email.toLowerCase() === gone,
					);
				}
				this.premiumAccounts = this.premiumAccounts?.filter(
					(a) => a.email.toLowerCase() !== gone,
				);
			}
			this.premiumResult = {
				kind: "success",
				text: pending.premium
					? msg(str`Premium granted to ${pending.email}.`)
					: msg(str`Premium revoked from ${pending.email}.`),
			};
		} catch (error) {
			this.premiumResult = {
				kind: "error",
				text: failureText(error, msg("No account has that email.")),
			};
		} finally {
			this.working = false;
			this.pending = undefined;
		}
		if (focusIndex !== undefined && focusIndex >= 0) {
			await this.updateComplete;
			await this.#dialogClosed();
			this.#focusAfterRevoke(focusIndex);
		}
	}

	/**
	 * The dialog hands the focus back when its close animation ends, so a
	 * focus set earlier is overwritten. The timer only covers a dialog that
	 * never animates (reduced motion, or already closed).
	 */
	#dialogClosed(): Promise<void> {
		const dialog = this.renderRoot.querySelector("wa-dialog");
		if (!dialog?.open) return Promise.resolve();
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				resolve();
			};
			const timer = setTimeout(done, 500);
			dialog.addEventListener("wa-after-hide", done, { once: true });
		});
	}

	/**
	 * The revoked row took the focused button with it. Land on the row that
	 * moved into its place, else the one before it, else the list heading.
	 */
	#focusAfterRevoke(index: number): void {
		const buttons = this.renderRoot.querySelectorAll<HTMLElement>(
			".premium-list li wa-button",
		);
		const target =
			buttons[index] ??
			buttons[buttons.length - 1] ??
			this.renderRoot.querySelector<HTMLElement>("h3.premium-heading");
		target?.focus();
	}

	override render() {
		return html`
			<h2>${msg("Admin")}</h2>
			${this.#renderPremium()} ${this.#renderPremiumList()} ${this.#renderUsage()}
		`;
	}

	#renderPremium() {
		const pending = this.pending;
		return html`
			<wa-card>
				<div class="wa-stack">
					<h3>${msg("Premium access")}</h3>
					<wa-input
						name="email"
						type="email"
						autocomplete="off"
						label=${msg("Account email")}
						.value=${this.email}
						@input=${(e: Event) => {
							this.email = (e.target as HTMLInputElement).value;
						}}
					></wa-input>
					<div class="wa-cluster">
						<wa-button
							class="grant"
							variant="brand"
							?disabled=${this.working}
							@click=${() => this.#ask(true)}
						>
							${msg("Grant premium")}
						</wa-button>
						<wa-button
							class="revoke"
							variant="danger"
							appearance="outlined"
							?disabled=${this.working}
							@click=${() => this.#ask(false)}
						>
							${msg("Revoke premium")}
						</wa-button>
					</div>
					${this.#renderResult()}
				</div>
			</wa-card>
			<wa-dialog
				label=${pending?.premium ? msg("Grant premium") : msg("Revoke premium")}
				.open=${pending !== undefined}
				@wa-hide=${(e: Event) => {
					// Closing from inside (Esc, overlay) must not swallow a running change.
					if (e.target === e.currentTarget && !this.working) this.#cancel();
				}}
			>
				<p>
					${
						pending?.premium
							? msg(str`Grant premium to ${pending.email}?`)
							: msg(str`Revoke premium from ${pending?.email ?? ""}?`)
					}
				</p>
				<wa-button
					slot="footer"
					class="cancel"
					appearance="plain"
					?disabled=${this.working}
					@click=${this.#cancel}
				>
					${msg("Cancel")}
				</wa-button>
				<wa-button
					slot="footer"
					class="confirm"
					variant=${pending?.premium ? "brand" : "danger"}
					?loading=${this.working}
					@click=${this.#confirm}
				>
					${msg("Confirm")}
				</wa-button>
			</wa-dialog>
		`;
	}

	#renderPremiumList() {
		const accounts = this.premiumAccounts;
		return html`
			<wa-card class="premium-section">
				<div class="wa-stack">
					<h3 class="premium-heading" tabindex="-1">${msg("Premium accounts")}</h3>
					<div aria-live="polite">
						${this.premiumLoading && !accounts ? html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>` : nothing}
						${accounts?.length === 0 ? html`<p>${msg("No premium accounts")}</p>` : nothing}
						${
							this.premiumListError
								? html`<wa-callout variant="danger">
										${this.premiumListError}
										<wa-button
											class="retry"
											size="s"
											?loading=${this.premiumLoading}
											@click=${() => this.#loadPremium()}
										>
											${msg("Retry")}
										</wa-button>
									</wa-callout>`
								: nothing
						}
					</div>
					${accounts && accounts.length > 0 ? html`<ul class="premium-list">${accounts.map((a) => this.#renderPremiumRow(a))}</ul>` : nothing}
				</div>
			</wa-card>
		`;
	}

	#renderPremiumRow(account: PremiumAccount) {
		return html`
			<li>
				<span>
					${account.email}
					${account.displayName ? html`<span class="account-name">(${account.displayName})</span>` : nothing}
				</span>
				<wa-button
					variant="danger"
					appearance="outlined"
					size="s"
					?disabled=${this.working}
					@click=${() => {
						this.premiumResult = undefined;
						this.#askedFromList = true;
						this.pending = { email: account.email, premium: false };
					}}
				>
					<span aria-hidden="true">${msg("Revoke")}</span>
					<span class="wa-visually-hidden">${msg(str`Revoke premium from ${account.email}`)}</span>
				</wa-button>
			</li>
		`;
	}

	/**
	 * Both live regions stay in the DOM, empty, so a screen reader announces
	 * the text when it appears instead of ignoring a region created with it.
	 */
	#renderResult() {
		const result = this.premiumResult;
		return html`
			<p class="premium-result" role="status">
				${result?.kind === "success" ? result.text : nothing}
			</p>
			<p class="premium-result" role="alert">
				${result?.kind === "error" ? result.text : nothing}
			</p>
		`;
	}

	#renderUsage() {
		const usage = this.usage;
		const money = new Intl.NumberFormat(getLocale(), {
			style: "currency",
			currency: usage?.currency ?? "USD",
			minimumFractionDigits: 2,
			maximumFractionDigits: 4,
		});
		const count = new Intl.NumberFormat(getLocale());
		const total = (pick: (u: AdminAiUsage["users"][number]) => number) =>
			usage?.users.reduce((sum, u) => sum + pick(u), 0) ?? 0;
		const unpriced = total((u) => u.unpriced);
		return html`
			<wa-card class="usage">
				<div class="wa-stack">
					<h3>${msg("AI usage and cost")}</h3>
					<form class="usage-form wa-cluster" @submit=${this.#onUsageSubmit}>
						<wa-input
							name="days"
							type="number"
							min="1"
							max=${MAX_DAYS}
							label=${msg("Days to include")}
							.value=${this.days}
							@input=${(e: Event) => {
								this.days = (e.target as HTMLInputElement).value;
							}}
						></wa-input>
						<wa-button type="submit" ?loading=${this.usageLoading}>
							${msg("Update")}
						</wa-button>
					</form>
					<div aria-live="polite">
						${this.usageLoading && !usage ? html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>` : nothing}
					</div>
					${
						this.usageError
							? html`<p role="alert">${this.usageError}</p>`
							: nothing
					}
					${
						usage
							? html`
									${
										usage.truncated
											? html`<wa-callout variant="warning">
													${msg("The report is truncated: this window has more usage than can be read, so the figures are partial.")}
												</wa-callout>`
											: nothing
									}
									${
										unpriced > 0
											? html`<wa-callout variant="neutral">
													${msg(str`${unpriced} generations use a model with no price: their tokens are counted but not their cost.`)}
												</wa-callout>`
											: nothing
									}
									${usage.users.length === 0 ? html`<p>${msg("No usage in this window.")}</p>` : this.#renderTable(usage, money, count, total)}
								`
							: nothing
					}
				</div>
			</wa-card>
		`;
	}

	#renderTable(
		usage: AdminAiUsage,
		money: Intl.NumberFormat,
		count: Intl.NumberFormat,
		total: (pick: (u: AdminAiUsage["users"][number]) => number) => number,
	) {
		return html`
			<div class="table-wrap">
				<table>
					<caption>
						${msg(str`Usage over the last ${usage.days} days (estimated cost)`)}
					</caption>
					<thead>
						<tr>
							<th scope="col">${msg("User")}</th>
							<th scope="col">${msg("Generations")}</th>
							<th scope="col">${msg("Tokens")}</th>
							<th scope="col">${msg("Cost")}</th>
							<th scope="col">${msg("Unpriced")}</th>
						</tr>
					</thead>
					<tbody>
						${usage.users.map(
							(u) => html`
								<tr>
									<th scope="row">${u.deleted ? msg("Deleted accounts") : u.user}</th>
									<td>${count.format(u.generations)}</td>
									<td>${count.format(u.totalTokens)}</td>
									<td>${money.format(u.cost)}</td>
									<td>${count.format(u.unpriced)}</td>
								</tr>
							`,
						)}
					</tbody>
					<tfoot>
						<tr>
							<th scope="row">${msg("Total")}</th>
							<td>${count.format(total((u) => u.generations))}</td>
							<td>${count.format(total((u) => u.totalTokens))}</td>
							<td>${money.format(total((u) => u.cost))}</td>
							<td>${count.format(total((u) => u.unpriced))}</td>
						</tr>
					</tfoot>
				</table>
			</div>
		`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-admin-view": PlanuAdminView;
	}
}
