import "@awesome.me/webawesome/dist/components/avatar/avatar.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/card/card.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/progress-bar/progress-bar.js";
import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { sessionContext, userContext } from "../../application/context.js";
import {
	type DeleteAccountStep,
	deleteAccount,
} from "../../application/delete-account.js";
import type { AccountDataPort } from "../../application/ports/account-data.js";
import { accountDataContext } from "../../application/ports/account-data.js";
import type {
	SessionPort,
	SessionUser,
} from "../../application/ports/session.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import { sharingContext } from "../../application/ports/sharing.js";
import { authErrorMessage } from "../../domain/auth-errors.js";
import { appConsent, type ConsentStore } from "../../domain/consent.js";
import { SessionError } from "../../domain/session-error.js";
import { sourceLocale } from "../../generated/locales/locale-codes.js";
import { getLocale } from "../../i18n/localization.js";
import {
	type DeletionGuard,
	deletionGuardContext,
} from "../auth/deletion-guard.js";
import { ADMIN_PATH, NOTIFICATIONS_PATH } from "../auth/guard.js";
import { signOutToLanding } from "../auth/landing-path.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import "./account-calendar-export.js";
import "./change-email-form.js";
import "./display-name-form.js";
import "./export-data-button.js";
import "./username-form.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { ReauthStep } from "./reauth-step.js";
import { reportProblemLink } from "./report-problem-link.js";
import { ReportsConsentRow } from "./reports-consent-row.js";

/** Client-side wait between verification emails (spec 189, Q2b). */
const RESEND_COOLDOWN_MS = 60_000;

/** Minimum gap between automatic verification checks on returning to the tab. */
const RECHECK_MIN_INTERVAL_MS = 10_000;

/** Account details and sign out. */
@customElement("planu-profile-view")
export class PlanuProfileView extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: block;
			padding: var(--wa-space-l);
		}

		wa-card {
			inline-size: min(32rem, 100%);
			margin-inline: auto;
		}

		h2 {
			margin: 0;
		}

		dl {
			display: grid;
			grid-template-columns: auto 1fr;
			gap: var(--wa-space-xs) var(--wa-space-m);
			margin: 0;
		}

		dt {
			font-weight: var(--wa-font-weight-semibold);
		}

		dd {
			margin: 0;
			min-inline-size: 0;
			overflow-wrap: anywhere;
		}

		planu-change-email-form {
			display: block;
		}

		.pages {
			margin-block-start: var(--wa-space-m);
		}

		.pages a {
			display: inline-flex;
			align-items: center;
			min-inline-size: 44px;
			min-block-size: 44px;
		}

		.change-email {
			margin-block-start: var(--wa-space-s);
		}

		.change-email-status {
			margin: 0;
		}
	`,
	];

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: sessionContext, subscribe: true })
	private session: SessionPort | undefined;

	/** Told by the shell, which already reads the `admin` claim. */
	@property({ attribute: false }) isAdmin = false;

	@state() private sending = false;
	/** Whole seconds left before the verification email can be resent. */
	@state() private cooldown = 0;
	@state() private resendError = "";
	@state() private checking = false;
	@state() private checkError = "";
	#cooldownTimer: ReturnType<typeof setInterval> | undefined;
	#lastCheckAt = Number.NEGATIVE_INFINITY;

	// `SharingPort`, not raw `Firestore`: same reasoning as `AccountDataPort`
	// just below — this already-coupled component's directory-publishing call
	// goes through a port now, built once at the composition root
	// (`firebase-provider.ts`).
	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	// `AccountDataPort`, not raw `Firestore`/`FirebaseStorage`: T32 touches this
	// already-coupled component, and the project's hexagonal-migration rule is
	// that a task which touches a coupled component leaves it behind a port
	// instead of adding a new raw import. The adapter itself is built once, at
	// the composition root (`firebase-provider.ts`), not here.
	@consume({ context: accountDataContext, subscribe: true })
	private account: AccountDataPort | undefined;

	@consume({ context: deletionGuardContext })
	private deletionGuard: DeletionGuard | undefined;

	/** Who is being deleted: rendered on even if the session ends under it. */
	#deletingUser: SessionUser | undefined;

	@state() private confirmingDelete = false;
	@state() private confirmEmail = "";
	@state() private deleteStep: DeleteAccountStep | undefined;
	@state() private deleteError = "";
	/** The one step that needs to ask for credentials again. */
	@state() private needsReauth = false;
	readonly #reauth = new ReauthStep(this);

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	/** The same store the consent banner answers to. */
	@property({ attribute: false })
	consent: ConsentStore = appConsent();

	readonly #reports = new ReportsConsentRow(this, () => this.consent);
	/** The delete dialog: its typed email and a deletion under way. */
	#busyHold = new BusyHoldController(this);

	protected override updated(): void {
		const typed = this.confirmingDelete && this.confirmEmail !== "";
		this.#busyHold.set(typed || this.deleteStep !== undefined);
	}

	override render() {
		const user = this.user ?? this.#deletingUser;
		if (!user) return null;

		return html`
			<wa-card>
				<h2 slot="header">${msg("My account")}</h2>

				${this.#renderVerificationNotice(user)}

				<div aria-hidden="true">
					<wa-avatar
						initials=${(user.email?.[0] ?? "?").toUpperCase()}
						image=${user.photoURL ?? ""}
					></wa-avatar>
				</div>

				<dl>
					<dt>${msg("Name")}</dt>
					<dd>${user.displayName ?? msg("Not set")}</dd>
					<dt>${msg("Email")}</dt>
					<dd>${user.email ?? msg("Not set")}</dd>
				</dl>

				<planu-display-name-form
					.user=${user}
					.session=${this.session}
					.sharing=${this.sharing}
					@display-name-updated=${this.#onNameUpdated}
				></planu-display-name-form>

				${this.#renderUsername(user)}

				${this.#renderPages(user)}

				<div class="pages">${this.#reports.render()}</div>

				<planu-account-calendar-export class="wa-stack pages"></planu-account-calendar-export>

				<planu-export-data-button></planu-export-data-button>

				${reportProblemLink()}


				<div class="pages wa-cluster wa-gap-s wa-font-size-s">
					${this.#renderLegalLink("privacy", msg("Privacy"))}
					<span aria-hidden="true">·</span>
					${this.#renderLegalLink("terms", msg("Terms"))}
				</div>

				<div slot="footer" class="wa-cluster wa-gap-s">
					<wa-button
						variant="neutral"
						appearance="outlined"
						@click=${this.#onSignOut}
					>
						${msg("Sign out")}
					</wa-button>

					<wa-button
						variant="danger"
						appearance="plain"
						?disabled=${!this.#network.online}
						@click=${this.#askDelete}
					>
						${msg("Delete account")}
					</wa-button>
					${
						this.#network.online
							? nothing
							: html`<p data-offline>
									${msg("Deleting your account needs a connection. Try again when you are back online.")}
								</p>`
					}
				</div>
			</wa-card>

			${this.#renderDeleteDialog(user)}
		`;
	}

	/** `reserveUsername` refuses an unverified account. */
	#renderUsername(user: SessionUser) {
		if (!user.emailVerified) return nothing;
		return html`<planu-username-form class="wa-stack pages"></planu-username-form>`;
	}

	/** Pages reached only from here; the server still guards the admin one. */
	#renderPages(user: SessionUser) {
		if (!user.emailVerified && !this.isAdmin) return nothing;
		return html`<div class="pages wa-cluster wa-gap-s">
			${
				user.emailVerified
					? html`<a href=${NOTIFICATIONS_PATH}>${msg("Notifications", { id: "sn" })}</a>`
					: nothing
			}
			${
				this.isAdmin ? html`<a href=${ADMIN_PATH}>${msg("Admin")}</a>` : nothing
			}
		</div>`;
	}

	/**
	 * The delete dialog, and when it's needed, the reauthentication one — two
	 * steps because they're two different questions: "are you sure?" first,
	 * "prove it again" only if Firebase demands it. T32 asks for confirmation
	 * by typing the email, not a plain "are you sure?", and warns that shared
	 * events disappear for their guests.
	 */
	#renderDeleteDialog(user: SessionUser) {
		const step = this.deleteStep;
		const deleting = step !== undefined;
		const confirmed =
			!!user.email &&
			this.confirmEmail.trim().toLowerCase() === user.email.toLowerCase();

		return html`
			<wa-dialog
				label=${msg("Delete account")}
				.open=${this.confirmingDelete}
				@wa-hide=${this.#cancelDelete}
			>
				${
					this.needsReauth
						? this.#reauth.render(
								this.user,
								this.deleteError,
								this.#cancelDelete,
								this.#reauthenticateAndRetry,
							)
						: html`
								<div class="wa-stack">
								<p>
									${msg(
										"This permanently deletes your account: every plan you own, their cover images, and your entry in the directory. Any plan you shared will disappear for the people you invited — they will no longer see it.",
									)}
								</p>
								<p>
									${msg(str`Type your email — ${user.email ?? ""} — to confirm.`)}
								</p>
								<wa-input
									label=${msg("Email")}
									.value=${this.confirmEmail}
									?disabled=${deleting}
									@input=${this.#onConfirmEmailInput}
								></wa-input>
								${
									step
										? html`<wa-progress-bar
												value=${this.#progressValue(step)}
											></wa-progress-bar>
											<p class="wa-font-size-s wa-color-text-quiet">
												${this.#progressLabel(step)}
											</p>`
										: nothing
								}
								${
									this.deleteError
										? html`<wa-callout variant="danger" role="alert">
												${this.deleteError}
											</wa-callout>`
										: nothing
								}
								</div>
								<wa-button
									slot="footer"
									appearance="outlined"
									?disabled=${deleting}
									@click=${this.#cancelDelete}
								>
									${msg("Cancel")}
								</wa-button>
								<wa-button
									slot="footer"
									variant="danger"
									?disabled=${!confirmed || deleting}
									@click=${this.#confirmDelete}
								>
									${deleting ? msg("Deleting…") : msg("Delete account")}
								</wa-button>
							`
				}
			</wa-dialog>
		`;
	}

	/**
	 * Progress as a percentage, 0-100 — `<wa-progress-bar>`'s own scale, not
	 * a 0-1 fraction.
	 */
	#progressValue(step: DeleteAccountStep): number {
		switch (step.phase) {
			case "listing":
				return 10;
			case "deleting-events":
				// 10 to 70: the step that can have many events is the only one
				// with a wide range, so the bar advances along with them.
				return step.total === 0 ? 70 : 10 + 60 * (step.done / step.total);
			case "deleting-directory":
				return 80;
			case "deleting-account":
				return 95;
		}
	}

	#progressLabel(step: DeleteAccountStep): string {
		switch (step.phase) {
			case "listing":
				return msg("Finding what belongs to your account…");
			case "deleting-events":
				return msg(str`Deleting plans: ${step.done} of ${step.total}…`);
			case "deleting-directory":
				return msg("Removing your files and directory entry…");
			case "deleting-account":
				return msg("Deleting your account…");
		}
	}

	/**
	 * Las páginas legales prerrenderizadas viven bajo el prefijo de idioma
	 * —`/es/privacy.html`—, salvo el idioma de origen, en la raíz. El perfil
	 * vive dentro de la SPA y no tiene ese prefijo en su propia URL, así que
	 * hay que calcularlo a partir del idioma que la interfaz sirve ahora
	 * mismo, no del de la landing en la pestaña que lo abrió.
	 */
	#renderLegalLink(page: "privacy" | "terms", label: string) {
		const locale = getLocale();
		const prefix = locale === sourceLocale ? "" : `/${locale}`;
		return html`<a href="${prefix}/${page}.html" target="_blank" rel="noopener">${label}</a>`;
	}

	/**
	 * Until the email is verified the account can't create, read or edit any
	 * event (ADR 0011). The notice says so and shows the full address the link
	 * went to, so a typo is spotted here; resending is the primary action.
	 */
	#renderVerificationNotice(user: SessionUser) {
		if (!user.email || user.emailVerified) return nothing;

		return html`
			<wa-callout variant="warning">
				${msg(
					str`Confirm your email to start using planu. We sent a link to ${user.email}.`,
				)}
				<wa-button
					variant="brand"
					?disabled=${this.sending || this.cooldown > 0}
					@click=${this.#onResend}
				>
					${
						this.cooldown > 0
							? msg(str`Email sent. Resend in ${this.cooldown} s`)
							: msg("Resend email")
					}
				</wa-button>
				${this.resendError ? html`<p role="alert">${this.resendError}</p>` : nothing}
				${this.checkError ? html`<p role="alert">${this.checkError}</p>` : nothing}
				<wa-button
					appearance="plain"
					?disabled=${this.checking}
					@click=${this.#onCheck}
				>
					${this.checking ? msg("Checking…") : msg("I have verified it")}
				</wa-button>
				${
					user.provider === "password"
						? html`<planu-change-email-form
								.user=${user}
								.session=${this.session}
							></planu-change-email-form>`
						: nothing
				}
			</wa-callout>
		`;
	}

	/**
	 * Picks up a verification done elsewhere, in this session.
	 *
	 * Verifying happens in the mail client, and nothing tells this tab about it:
	 * `onAuthStateChanged` does not fire, and the cached `emailVerified` stays
	 * false. Without this the user verifies, comes back, and is still invisible
	 * to anyone trying to invite them.
	 *
	 * `reload()` alone is not enough either. The directory rule reads
	 * `request.auth.token.email_verified`, so the ID token has to be minted
	 * again — hence `getIdToken(true)` — before the entry can be published.
	 */
	async #onCheck(): Promise<void> {
		const { session, sharing } = this;
		if (!session || !sharing || this.checking) return;

		this.#lastCheckAt = Date.now();
		this.checking = true;
		this.checkError = "";
		try {
			const refreshed = await session.refreshEmailVerification();
			if (!refreshed?.emailVerified) return;

			await sharing.publishDirectoryEntry(refreshed);
			// Only after publishing: the notice hides once `user` is verified and
			// is the only way to retry. `@consume` doesn't see this assignment.
			this.user = refreshed;
			this.requestUpdate();
			// Nor does the shell: it redeems a pending share link on this.
			this.dispatchEvent(
				new CustomEvent("email-verified", {
					detail: refreshed,
					bubbles: true,
					composed: true,
				}),
			);
		} catch {
			// The notice stays put and the button can be pressed again.
			this.checkError = msg("Could not check right now. Try again.");
		} finally {
			this.checking = false;
		}
	}

	/** `@consume` doesn't see a rename: Auth emits no state change for it. */
	#onNameUpdated(event: CustomEvent<SessionUser>): void {
		this.user = event.detail;
		this.requestUpdate();
	}

	async #onResend(): Promise<void> {
		const { session } = this;
		if (!session || this.sending) return;

		this.sending = true;
		this.resendError = "";
		try {
			await session.sendVerificationEmail();
			this.#startCooldown();
		} catch (cause) {
			// Firebase can still throttle past our own cooldown: say so, and leave
			// the button available for later.
			this.resendError = authErrorMessage(cause);
		} finally {
			this.sending = false;
		}
	}

	/** Counts down from the deadline, not by decrements: timers drift in background tabs. */
	#startCooldown(): void {
		const deadline = Date.now() + RESEND_COOLDOWN_MS;
		const update = () => {
			this.cooldown = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
			if (this.cooldown === 0) this.#stopCooldown();
		};
		this.#stopCooldown();
		update();
		this.#cooldownTimer = setInterval(update, 1000);
	}

	#stopCooldown(): void {
		clearInterval(this.#cooldownTimer);
		this.#cooldownTimer = undefined;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		document.addEventListener("visibilitychange", this.#onVisibilityChange);
	}

	/**
	 * Back on the tab after confirming in the mail client: check once, no
	 * more often than every `RECHECK_MIN_INTERVAL_MS`, and only while the notice
	 * is on screen. Each check costs two requests (reload and a fresh token).
	 */
	readonly #onVisibilityChange = (): void => {
		const { user } = this;
		if (document.visibilityState !== "visible") return;
		if (!user?.email || user.emailVerified) return;
		if (Date.now() - this.#lastCheckAt < RECHECK_MIN_INTERVAL_MS) return;
		void this.#onCheck();
	};

	override disconnectedCallback(): void {
		document.removeEventListener("visibilitychange", this.#onVisibilityChange);
		this.#stopCooldown();
		super.disconnectedCallback();
	}

	#onSignOut(): void {
		if (this.session) void signOutToLanding(this.session, getLocale());
	}

	#askDelete(): void {
		this.confirmingDelete = true;
		this.confirmEmail = "";
		this.deleteError = "";
	}

	#cancelDelete(event?: Event): void {
		// Doesn't cancel mid-deletion or mid-reauthentication: dismissing the
		// dialog while either is in flight would let it keep running in the
		// background — including a successful reauthentication sliding
		// straight into `#runDelete()` — with nobody watching. The dialog's
		// own Cancel button is disabled for both cases already; this guards
		// the other way in, `@wa-hide` from Escape or the header close button.
		// Returning isn't enough there: Web Awesome closes the dialog unless
		// the `wa-hide` is cancelled.
		if (this.deleteStep || this.#reauth.busy) {
			event?.preventDefault();
			return;
		}
		this.confirmingDelete = false;
		this.needsReauth = false;
		this.#reauth.reset();
		// Cancelling the reauthentication is where an armed deletion stops.
		if (this.#deletingUser) this.#endDelete("failed");
	}

	#endDelete(outcome: "succeeded" | "failed"): void {
		this.#deletingUser = undefined;
		this.deletionGuard?.end(outcome);
	}

	#onConfirmEmailInput(event: Event): void {
		this.confirmEmail = (event.target as HTMLInputElement).value;
	}

	async #confirmDelete(): Promise<void> {
		// Explicit reentrancy guard, same reason as `#onCheck`/`#onResend`:
		// without it, two quick clicks would fire two deletions at once.
		// Neither would corrupt anything — the whole use case is idempotent —
		// but it's a redundant network round trip the rest of this file
		// already avoids on purpose.
		if (this.deleteStep) return;
		const { session, account, user } = this;
		if (!session || !account || !user) return;
		// Armed until the deletion ends, reauthentication included (#154).
		if (this.deletionGuard?.begin() === false) return;
		this.#deletingUser = user;

		this.deleteError = "";
		await this.#runDelete(session, account, user);
	}

	/**
	 * The one step that can demand reauthentication: `deleteUser()` inside
	 * `deleteAccount()`. Everything before it — events, images, directory —
	 * is already deleted by the time this happens, so the retry repeats
	 * nothing: it lists (empty) and lands directly on the last step.
	 */
	async #runDelete(
		session: SessionPort,
		account: AccountDataPort,
		user: SessionUser,
	): Promise<void> {
		try {
			await deleteAccount(session, account, user, (step) => {
				this.deleteStep = step;
			});
			// The shell takes it from here: login, with the notice.
			this.#endDelete("succeeded");
		} catch (cause) {
			this.deleteStep = undefined;
			if (
				cause instanceof SessionError &&
				cause.code === "requires-recent-login"
			) {
				this.needsReauth = true;
				return;
			}
			this.#endDelete("failed");
			this.deleteError = msg(
				"Something went wrong deleting your account. You can try again.",
			);
		}
	}

	async #reauthenticateAndRetry(): Promise<void> {
		// Same reason as in `#confirmDelete()`: a second click while the first
		// is still in flight must not fire a second reauthentication.
		if (this.#reauth.busy || this.deleteStep) return;
		const { session, account, user } = this;
		if (!session || !account || !user) return;

		this.deleteError = "";
		await this.#reauth.confirm(
			session,
			user,
			async () => {
				this.needsReauth = false;
				// Re-armed: a reauth slower than the cap left it released.
				this.deletionGuard?.begin();
				await this.#runDelete(session, account, user);
			},
			() => {
				this.deleteError = msg("That did not work. Please try again.");
			},
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-profile-view": PlanuProfileView;
	}
}
