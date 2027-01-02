import "@awesome.me/webawesome/dist/components/spinner/spinner.js";

import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { state } from "lit/decorators.js";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ShareLinkPreview,
	type ShareLinkPreviewPort,
	shareLinkPreviewContext,
} from "../../application/ports/share-link-preview.js";
import {
	buildIcs,
	ICS_MIME_TYPE,
	icsFileName,
} from "../../domain/build-ics.js";
import { formatEventDates } from "../../domain/format-dates.js";
import { isStandalone } from "../../domain/install-state.js";
import { getLocale } from "../../i18n/localization.js";
import { isVerified, LOGIN_PATH } from "../auth/guard.js";
import { downloadTextFile } from "../download-file.js";
import { readPendingShareLink } from "../pending-share-link.js";
import {
	captureShareLink,
	holdShareLink,
	type ShareLink,
	takeShareLink,
} from "../share-link-fragment.js";

const toDate = (value: string | null): Date | null => {
	const date = new Date(value ?? "");
	return Number.isNaN(date.getTime()) ? null : date;
};

type Plan = {
	id: string;
	title: string;
	start: Date | null;
	end: Date | null;
};

/**
 * The preview as a calendar file, built here: no account and no further read.
 * The preview has no all-day flag, so it exports the days the page shows.
 */
function downloadPlan({ id, title, start, end }: Plan): void {
	const event = { id, title, startDate: start, endDate: end, allDay: true };
	downloadTextFile(
		buildIcs([event], { now: new Date() }),
		icsFileName(title),
		ICS_MIME_TYPE,
	);
}

/** What a share link opens: the preview, and the ways to keep the plan. */
export class PlanuSharePreviewPage extends LitElement {
	// Light DOM: the shell's Web Awesome styles reach it, like the inbox page.
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	@consume({ context: shareLinkPreviewContext, subscribe: true })
	private port: ShareLinkPreviewPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	/** `undefined` while loading. */
	@state() private preview: ShareLinkPreview | "unavailable" | undefined;

	#link: ShareLink | null = null;
	#requested: ShareLink | null = null;

	override connectedCallback(): void {
		super.connectedCallback();
		window.addEventListener("popstate", this.#takeLink);
		this.#takeLink();
		if (!this.#link) this.preview = "unavailable";
	}

	override disconnectedCallback(): void {
		window.removeEventListener("popstate", this.#takeLink);
		super.disconnectedCallback();
	}

	// `main.ts` has usually captured it already; this covers the rest.
	#takeLink = (): void => {
		captureShareLink(location, history);
		const fresh = takeShareLink();
		if (fresh) holdShareLink(fresh, this.user?.uid);
		// A reload empties the slot: show the held link, leaving it as it is.
		const link = fresh ?? (this.#link ? null : readPendingShareLink());
		if (!link) return;
		this.#link = link;
		this.preview = undefined;
		// `preview` may already be `undefined`, which would not schedule one.
		this.requestUpdate();
	};

	override willUpdate(): void {
		if (!this.port || !this.#link || this.#link === this.#requested) return;
		this.#requested = this.#link;
		void this.#load(this.port, this.#link);
	}

	async #load(port: ShareLinkPreviewPort, link: ShareLink): Promise<void> {
		// One message for every cause: the person can only try again.
		const preview = await port
			.preview(link.eventId, link.token)
			.catch(() => "unavailable" as const);
		// A newer link may have replaced this one while it was on its way.
		if (link === this.#link) this.preview = preview;
	}

	override render() {
		return html`<div
			class="wa-stack"
			style="max-inline-size: 28rem; margin-inline: auto; padding: var(--wa-space-l)"
		>
			${this.#renderState()}
		</div>`;
	}

	#renderState() {
		// With a verified account the link is being redeemed: nothing to offer.
		const redeeming = !!this.user && isVerified(this.user);
		if (redeeming || this.preview === undefined) {
			return html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>`;
		}
		if (this.preview === "unavailable") {
			// Plain markup, here and below: importing `wa-callout` or `wa-card`
			// splits them out of the shell, past the chunk budgets.
			return html`<p role="alert">
				${msg("This link can't be opened. It may have expired or been turned off. Try opening it again in a few minutes.")}
			</p>`;
		}
		return this.#renderPreview(this.preview, this.#link?.eventId ?? "");
	}

	#renderPreview(preview: ShareLinkPreview, id: string) {
		const { title, startsAt, endsAt, ownerName } = preview;
		const name = title || msg("A plan shared with you");
		const start = toDate(startsAt);
		const end = toDate(endsAt);
		// The preview has no all-day flag, so no time is shown: an all-day
		// event would read as starting at midnight.
		const dates =
			start || end ? formatEventDates(start, end, true, getLocale()) : "";
		return html`<h2 style="overflow-wrap: anywhere">${name}</h2>
			${dates ? html`<p>${dates}</p>` : nothing}
			${ownerName ? html`<p>${msg(str`Shared by ${ownerName}`)}</p>` : nothing}
			${this.#renderActions({ id, title: name, start, end })}
			${this.#renderOpenInAppHelp()}`;
	}

	// The installed app needs no hint: the link is already open in it.
	#renderOpenInAppHelp() {
		if (isStandalone(window)) return nothing;
		return html`<p class="wa-body-s">
			${msg("To open these links in the app, allow it in your device's settings for planu.")}
		</p>`;
	}

	// Saving needs an account: the held link is redeemed once there is one.
	#renderActions(plan: Plan) {
		return html`<a class="wa-button wa-brand" href=${`${LOGIN_PATH}?mode=signup`}>
				${msg("Save it to my plans")}
			</a>
			${
				this.user === null
					? html`<a href=${LOGIN_PATH} style="align-self: center">
							${msg("I already have an account: sign in")}
						</a>`
					: nothing
			}
			${
				plan.start || plan.end
					? html`<button
							type="button"
							class="wa-neutral wa-outlined"
							@click=${() => downloadPlan(plan)}
						>
							${msg("Add only to my calendar")}
						</button>`
					: nothing
			}`;
	}
}

// Not `@customElement`: the dev server can load this module twice (`.js` and
// `.ts` URLs), and a second `define` throws.
if (!customElements.get("planu-share-preview-page")) {
	customElements.define("planu-share-preview-page", PlanuSharePreviewPage);
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-share-preview-page": PlanuSharePreviewPage;
	}
}
