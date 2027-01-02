import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import "./auth/login-view.js";
import "./consent/consent-banner.js";
import "./connectivity-toast.js";
import "./offline-notice.js";

import { registerTranslation } from "@awesome.me/webawesome/dist/utilities/localize.js";
import { consume, provide } from "@lit/context";
import { msg } from "@lit/localize";
import { Router } from "@lit-labs/router";
import { css, html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import {
	pendingEventDeletionContext,
	userContext,
} from "../application/context.js";
import type { PendingDeletion } from "../application/delete-event.js";
import {
	type ErrorReporterPort,
	errorReporterContext,
	noopErrorReporter,
} from "../application/ports/error-reporter.js";
import type { SessionUser } from "../application/ports/session.js";
import { watchSessionCheckTimeout } from "../domain/session-check-timeout.js";
import { canonicalAppPath } from "./app-path.js";
import { DeletionGuard, deletionGuardContext } from "./auth/deletion-guard.js";
import {
	ADMIN_PATH,
	EVENTS_PATH,
	guardRedirect,
	HOME_PATH,
	INBOX_PATH,
	isVerified,
	LOGIN_PATH,
	NOTIFICATIONS_PATH,
	PROFILE_PATH,
	SHARE_PATH,
} from "./auth/guard.js";
import { loginNoticeState } from "./auth/login-notice.js";
import type { InboxChange } from "./inbox/inbox-link.js";
import type { NavigateRequest } from "./navigation.js";
import { reloadOnceOnStaleChunk } from "./reload-on-stale-chunk.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";
import type { PlanuUndoDelete } from "./undo-delete-toast.js";

/**
 * `userContext` normally resolves within a few hundred milliseconds.
 * Measured against real production traffic it sometimes never resolved at
 * all, with no error and no network call — first suspected to be a silent
 * hang inside the Auth SDK's persistence resolution (see
 * docs/spec-ci-e2e-reliability.md), later confirmed instead to be a lost
 * `@lit/context` request: `main.ts` loads `firebase-provider.js` and
 * `app-shell.js` in parallel, and if this element's chunk won that race and
 * upgraded first, its one-shot context request went out before the
 * provider had attached its listener and was never answered.
 * `main.ts` now attaches a `ContextRoot` before either import() starts,
 * which buffers and replays exactly that case, so this timeout should no
 * longer fire in practice — it stays as a fallback for whatever the next
 * one turns out to be. Past this many milliseconds without an answer,
 * "checking your session" stops being a truthful message.
 */
const SESSION_CHECK_TIMEOUT_MS = 8000;

/**
 * The listing's chunk, shared by its route and the pages under
 * `/app/events/` (new, edit, not found): those are
 * loaded through it (`loadEventRoute`) so its dependency map lives there and
 * not in this always-loaded chunk.
 */
const loadEventsView = () => import("./events/events-view.js");

/** What the shell needs once it is up, in one lazy chunk (#795): see it. */
const loadDeferred = () => import("./shell-deferred.js");

/** The list, and an event's page: its top bar has the way back (HU-1227). */
const NO_BACK_LINK = /(app|events\/(?!new$)[^/]+)$/;

/** Which column the back link lines up with: each `.back-link` column is the
 * content width of that screen, which centres it. */
function backColumn(path: string): string | undefined {
	if (path.startsWith(`${EVENTS_PATH}/`)) return "editor";
	return {
		[PROFILE_PATH]: "profile",
		[INBOX_PATH]: "wide",
		[ADMIN_PATH]: "wide",
		[NOTIFICATIONS_PATH]: "notifications",
	}[path];
}

/**
 * Application root: routing, header and session guard.
 *
 * Style notes live here because comments inside `css` ship in the bundle:
 * `--planu-bar-size` is the bottom bar's height, safe area included; on narrow
 * screens the consent banner sticks above that bar, and the page ends above it.
 */
/** The router starts its own `goto` on `popstate`: keeping it lets us wait. */
class TrackedRouter extends Router {
	entered: Promise<void> = Promise.resolve();

	override goto(path: string): Promise<void> {
		this.entered = super.goto(path);
		return this.entered;
	}
}

@customElement("planu-app")
export class PlanuApp extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			--planu-bar-size: calc(
				3.5rem + var(--wa-border-width-s) + env(safe-area-inset-bottom, 0px)
			);
			display: flex;
			flex-direction: column;
			min-block-size: 100dvh;
		}

		header {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: var(--wa-space-m);
			padding: var(--wa-space-m) var(--wa-space-l);
			border-block-end: solid var(--wa-border-width-s) var(--wa-color-surface-border);
		}

		h1 {
			margin: 0;
			font-size: var(--wa-font-size-l);
		}

		h1 a {
			display: block;
			line-height: 0;
			border-radius: var(--wa-border-radius-s);
		}

		h1 img {
			display: block;
			inline-size: 40px;
			block-size: 40px;
		}

		.sections {
			display: flex;
			gap: var(--wa-space-2xs);
		}

		.sections a {
			display: flex;
			align-items: center;
			justify-content: center;
			gap: var(--wa-space-2xs);
			min-inline-size: 44px;
			min-block-size: 44px;
			padding-inline: var(--wa-space-s);
			border-block-end: solid var(--wa-border-width-l) transparent;
			color: var(--wa-color-text-quiet);
			text-align: center;
			text-decoration: none;
		}

		.sections a[aria-current] {
			border-block-end-color: currentColor;
			color: var(--wa-color-brand-on-quiet);
			font-weight: var(--wa-font-weight-semibold);
		}

		.bar-space {
			display: none;
		}

		@media (max-width: 40rem) {
			.sections {
				position: fixed;
				inset-inline: 0;
				inset-block-end: 0;
				z-index: 5;
				padding: 0 env(safe-area-inset-right, 0px)
					env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
				border-block-start: solid var(--wa-border-width-s)
					var(--wa-color-surface-border);
				background: var(--wa-color-surface-default);
			}

			.sections .count {
				flex: none;
			}

			.sections a {
				flex: 1;
				flex-wrap: wrap;
				min-width: 0;
				padding-inline: var(--wa-space-2xs);
				overflow-wrap: anywhere;
				min-block-size: 3.5rem;
				font-size: var(--wa-font-size-s);
			}

			header ~ planu-consent-banner {
				bottom: var(--planu-bar-size);
			}

			.bar-space {
				display: block;
				flex: none;
				block-size: var(--planu-bar-size);
			}
		}

		h1 a:focus-visible,
		.sections a:focus-visible,
		.back-link:focus-visible {
			outline: var(--wa-focus-ring);
			outline-offset: var(--wa-focus-ring-offset);
		}

		.back-link {
			--back-column: 100%;
			display: block;
			inline-size: fit-content;
			margin-block-start: var(--wa-space-m);
			margin-inline-start: max(
				var(--wa-space-l),
				(100% - var(--back-column)) / 2
			);
			color: var(--wa-color-brand-on-quiet, inherit);
		}

		.back-link[data-column="profile"] {
			--back-column: 32rem;
		}

		.back-link[data-column="wide"] {
			--back-column: 48rem;
		}

		.back-link[data-column="notifications"] {
			--back-column: calc(36rem - 2 * var(--wa-space-l));
		}

		.back-link[data-column="editor"] {
			--back-column: calc(40rem - 2 * var(--wa-space-l));
		}

		main {
			flex: 1;
		}

		main:focus {
			outline: none;
		}

		.skip-link {
			position: absolute;
			inset-block-start: var(--wa-space-s);
			inset-inline-start: var(--wa-space-s);
			z-index: 10;
			padding: var(--wa-space-s) var(--wa-space-m);
			background: var(--wa-color-surface-default);
			transform: translateY(-300%);
		}

		.skip-link:focus {
			transform: none;
		}

		.checking {
			display: grid;
			place-items: center;
			min-block-size: 100dvh;
		}
	`,
	];

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@state() private navigating = false;

	/** Set once the session check has taken too long. See `#watchSessionCheck`. */
	@state() private sessionCheckTimedOut = false;

	/** A route chunk failed to load and a reload already happened (#613). */
	@state() private loadFailed = false;

	/** The page is about to reload to replace a lost chunk. */
	#reloading = false;

	/** The ID token carries the `admin` claim: only decides what is shown. */
	@state() private isAdmin = false;

	/** What `planu-inbox-link` last had to announce. */
	@state() private inboxStatus = "";

	/** The account `inboxStatus` belongs to. */
	#inboxUid: string | undefined;

	#cancelSessionCheckTimeout: (() => void) | undefined;

	@provide({ context: pendingEventDeletionContext })
	@state()
	protected hiddenPlans: { isHidden(id: string): boolean } | undefined;

	@consume({ context: errorReporterContext, subscribe: true })
	private errorReporter: ErrorReporterPort = noopErrorReporter;

	/**
	 * Held here, above the route, so an account deletion outlives the profile
	 * view that starts it: while it runs, no redirect or route change unmounts
	 * that view, and when it ends the login page learns how (#154).
	 */
	@provide({ context: deletionGuardContext })
	private readonly deletion = new DeletionGuard(window, () => !!this.user);
	#unsubscribeDeletion: (() => void) | undefined;

	override connectedCallback(): void {
		// Before the router reads the address, which it does when this connects.
		const canonical = canonicalAppPath(window.location.pathname);
		if (canonical !== null) {
			window.history.replaceState(
				window.history.state,
				"",
				`${canonical}${window.location.search}${window.location.hash}`,
			);
		}
		super.connectedCallback();
		this.id ||= "planu-app";
		this.#unsubscribeDeletion = this.deletion.subscribe(() =>
			this.requestUpdate(),
		);
		window.addEventListener("popstate", this.#onPopState);
	}

	#onNavigateRequest(event: CustomEvent<NavigateRequest>): void {
		void this.#navigateAsAsked(event.detail.path, event.detail.replace);
	}

	/**
	 * Back or forward. The router, listening since before, is already loading
	 * the route: only announce it, unless a newer one has taken its place.
	 */
	readonly #onPopState = async (): Promise<void> => {
		const { entered } = this.#router;
		await entered;
		if (entered === this.#router.entered) await this.#announceNavigation();
	};

	/** A navigation the person asked for, as opposed to a redirect. */
	async #navigateAsAsked(path: string, replace?: boolean): Promise<void> {
		if (await this.#navigate(path, {}, replace)) {
			await this.#announceNavigation();
		}
	}

	/** The destination is on screen: a waiting update may reload it now. */
	async #announceNavigation(): Promise<void> {
		await this.updateComplete;
		if (this.loadFailed || this.#reloading) return;
		window.dispatchEvent(new Event("planu-navigated"));
	}

	/** A lost chunk rejects, loudly, before anything is written. */
	async #onDeleteRequest(event: CustomEvent<PendingDeletion>): Promise<void> {
		await loadDeferred();
		(
			this.renderRoot.querySelector("planu-undo-delete") as PlanuUndoDelete
		).schedule(event.detail);
	}

	#onHiddenPlans(event: CustomEvent): void {
		this.hiddenPlans = event.detail;
	}

	/** A rename or a verification fires no auth event: the profile says so. */
	#onUserUpdated(event: CustomEvent<SessionUser>): void {
		this.user = event.detail;
		this.requestUpdate();
	}

	/**
	 * Private routes are loaded on demand.
	 *
	 * The listing pulls in Firestore through the collection controller, so
	 * importing it here statically would put the whole SDK into the startup of
	 * anyone who only reaches the login. `enter()` resolves before rendering.
	 */
	readonly #router = new TrackedRouter(this, [
		{
			path: HOME_PATH,
			enter: () => this.enterPrivate(loadEventsView),
			render: () => html`<planu-events-view></planu-events-view>`,
		},
		{
			// `new`, `:id`, `:id/edit`: told apart in that chunk, not here.
			path: `${EVENTS_PATH}/*`,
			enter: () =>
				this.enterPrivate(() =>
					loadEventsView().then((view) => view.loadEventRoute()),
				),
			render: () => html`<planu-event-route></planu-event-route>`,
		},
		{
			path: LOGIN_PATH,
			enter: () => !this.deletion.running,
			render: () => html`<planu-login-view></planu-login-view>`,
		},
		{
			path: PROFILE_PATH,
			enter: () => this.enterPrivate(() => import("./profile/profile-view.js")),
			render: () =>
				html`<planu-profile-view .isAdmin=${this.isAdmin}></planu-profile-view>`,
		},
		{
			// The listing's chunk imports the inbox's (`inbox/inbox.ts`).
			path: INBOX_PATH,
			enter: () => this.enterPrivate(loadEventsView),
			render: () => html`<planu-inbox-page></planu-inbox-page>`,
		},
		{
			path: NOTIFICATIONS_PATH,
			enter: () =>
				this.enterPrivate(() =>
					loadDeferred().then((m) => m.loadNotificationSettings()),
				),
			render: () =>
				html`<planu-notification-settings-view></planu-notification-settings-view>`,
		},
		{
			// No session needed: the link is the credential.
			path: SHARE_PATH,
			enter: () => this.enterPrivate(loadDeferred, true),
			render: () => html`<planu-share-preview-page></planu-share-preview-page>`,
		},
		{
			path: ADMIN_PATH,
			enter: () => this.enterAdmin(),
			render: () => html`<planu-admin-view></planu-admin-view>`,
		},
	]);

	/**
	 * Loads a private route, and only if there is a session. `open` is for the
	 * one route that needs none.
	 *
	 * Rejecting it while the session is being checked avoids two things:
	 * downloading the data SDK to someone who is only going to see the login,
	 * and a race between this import and the guard's redirect that left the
	 * page blank.
	 */
	private async enterPrivate(
		load: () => Promise<unknown>,
		open?: boolean,
	): Promise<boolean> {
		if (!(open || this.user) || this.deletion.running) return false;
		try {
			await load();
		} catch (error) {
			// A tab left open across a deploy points to chunks that no longer
			// exist. Reload once on this route so the new build loads; if it
			// already did, surface the error as before.
			if (reloadOnceOnStaleChunk()) {
				this.#reloading = true;
				return false;
			}
			this.errorReporter.report(error, "route-load");
			// Nothing else will tell the person: show the failure instead of
			// leaving the spinner or the previous view, and do not navigate.
			this.loadFailed = true;
			return false;
		}
		this.loadFailed = false;
		return true;
	}

	/**
	 * The admin panel is only for tokens with the `admin` claim; anyone else
	 * who opens the URL goes home. The server enforces the same claim on every
	 * call, so this is not the security boundary.
	 */
	private async enterAdmin(): Promise<boolean> {
		if (!this.user || this.deletion.running) return false;
		if (!(await this.#hasAdminClaim(this.user))) {
			void this.#navigate(HOME_PATH);
			return false;
		}
		return this.enterPrivate(() => loadDeferred().then((m) => m.loadAdmin()));
	}

	/** `onSession`, from the deferred chunk; losing it counts as "no". */
	#hasAdminClaim(user: SessionUser | null | undefined): Promise<boolean> {
		return loadDeferred().then(
			(m) => m.onSession(user),
			() => false,
		);
	}

	/** Reads the claim for My account, ignoring answers for a past session. */
	async #loadAdminClaim(user: SessionUser | null): Promise<void> {
		const admin = await this.#hasAdminClaim(user);
		if ((this.user?.uid ?? null) === (user?.uid ?? null)) this.isAdmin = admin;
	}

	/**
	 * Bounds the "checking your session" state. `onAuthStateChanged` normally
	 * settles in a few hundred milliseconds; when it doesn't (see
	 * `SESSION_CHECK_TIMEOUT_MS`), `sessionCheckTimedOut` swaps the spinner for
	 * an honest message instead of leaving it spinning forever.
	 */
	#watchSessionCheck(): void {
		if (this.user === undefined) {
			this.#cancelSessionCheckTimeout ??= watchSessionCheckTimeout(
				SESSION_CHECK_TIMEOUT_MS,
				() => {
					this.sessionCheckTimedOut = true;
				},
			);
			return;
		}

		// The session resolved: nothing left to bound.
		this.#cancelSessionCheckTimeout?.();
		this.#cancelSessionCheckTimeout = undefined;
		this.sessionCheckTimedOut = false;
	}

	override firstUpdated(): void {
		// After the first paint, everything in one lazy chunk (#795): see the
		// module. A chunk lost to a deploy only costs what it holds.
		void loadDeferred().then(
			(m) => m.default(registerTranslation),
			() => {},
		);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		window.removeEventListener("popstate", this.#onPopState);
		this.#unsubscribeDeletion?.();
		this.#cancelSessionCheckTimeout?.();
		this.#cancelSessionCheckTimeout = undefined;
	}

	/**
	 * Last session seen, by account, to detect when it stops being unknown.
	 * By uid and not by object: the auth listener can report the same account
	 * again, and re-resolving the route for that would swap the view for the
	 * spinner and close whatever the person has open (GH-373).
	 */
	#seenUid: string | null | undefined;

	/** One account's invitations never show in another's header. */
	#resetInboxOnAccountChange(): void {
		if (this.user?.uid === this.#inboxUid) return;
		this.#inboxUid = this.user?.uid;
		this.inboxStatus = "";
	}

	override willUpdate(): void {
		this.#watchSessionCheck();
		this.#resetInboxOnAccountChange();
		// Not even the session ending moves us: the deletion decides first.
		if (this.deletion.running) return;

		const target = guardRedirect(this.user, window.location.pathname);
		if (target) {
			const notice =
				target === LOGIN_PATH ? this.deletion.takeNotice() : undefined;
			void this.#navigate(target, loginNoticeState(notice));
			return;
		}

		// The route may have been rejected for not yet knowing whether there was
		// a session. Once it's known, it has to be re-evaluated: nobody is
		// navigating, so the router would not do it on its own. This is the case
		// of reloading the page while already signed in, the most common of all.
		const uid = this.user === undefined ? undefined : (this.user?.uid ?? null);
		if (uid !== this.#seenUid) {
			this.#seenUid = uid;
			this.isAdmin = false;
			void this.#loadAdminClaim(this.user ?? null);
			if (this.user) {
				void this.#resolveRoute(window.location.pathname);
			}
		}
	}

	/**
	 * Navigates and hides the content while the route loads.
	 *
	 * Without this, between the URL change and the import resolving, the
	 * previous view kept showing: after signing up, the login form appeared
	 * under the header until the listing arrived.
	 * `false` when already at that address, query and fragment included.
	 */
	async #navigate(
		path: string,
		state: object = {},
		replace?: boolean,
	): Promise<boolean> {
		const target = new URL(path, window.location.href);
		if (target.href === window.location.href) return false;

		if (replace) window.history.replaceState(state, "", path);
		else window.history.pushState(state, "", path);
		await this.#resolveRoute(target.pathname);
		return true;
	}

	/**
	 * Single entry point into the router, and always with the indicator set.
	 *
	 * Every route resolution goes through here. When the re-evaluation after
	 * learning the session called `goto()` on its own, `outlet()` kept
	 * rendering the previous view while the import was in flight.
	 */
	async #resolveRoute(path: string): Promise<void> {
		this.navigating = true;
		const asked = window.location.pathname;
		try {
			await this.#router.goto(path);
		} finally {
			this.navigating = false;
		}
		// The router keeps whichever load ends last: if the person moved on
		// meanwhile, this one has just covered the page they asked for.
		const now = window.location.pathname;
		if (now !== asked) await this.#resolveRoute(now);
	}

	override render() {
		// Three session states, three different screens. Showing the login while
		// it's being checked would cause a flicker on every reload.
		if (this.user === undefined) {
			if (this.sessionCheckTimedOut) {
				return html`<div class="checking">
					<wa-callout variant="warning" role="alert">
						${msg("This is taking longer than expected. Reload the page.")}
					</wa-callout>
				</div>`;
			}
			return html`<div class="checking">
				<wa-spinner aria-label=${msg("Checking your session")}></wa-spinner>
			</div>`;
		}

		return html`
			<nav>
				<a class="skip-link" href="#planu-app" @click=${this.#onSkipLink}>
					${msg("Skip to main content")}
				</a>
			</nav>
			${this.user ? this.#renderHeader(this.user) : null}
			<planu-offline-notice></planu-offline-notice>
			<planu-rejected-writes></planu-rejected-writes>
			<planu-connectivity-toast></planu-connectivity-toast>
			<main tabindex="-1" @planu-navigate=${this.#onNavigateRequest} @display-name-updated=${this.#onUserUpdated} @email-verified=${this.#onUserUpdated} @planu-delete-event=${this.#onDeleteRequest}>
				${this.#renderBackLink()}
				<planu-share-redeem .user=${this.user}></planu-share-redeem>
				${
					this.loadFailed
						? html`<div class="checking">
								<wa-callout variant="danger" role="alert">
									${msg("This page could not be loaded. Check your connection and reload.")}
									<wa-button @click=${() => window.location.reload()}>
										${msg("Reload")}
									</wa-button>
								</wa-callout>
							</div>`
						: this.navigating
							? html`<div class="checking">
								<wa-spinner aria-label=${msg("Loading")}></wa-spinner>
							</div>`
							: this.#router.outlet()
				}
			</main>
			<planu-consent-banner></planu-consent-banner>
			<planu-install-toast></planu-install-toast><planu-tz></planu-tz>
			<planu-undo-delete @planu-hidden-plans=${this.#onHiddenPlans}></planu-undo-delete>
			${this.user ? html`<div class="bar-space"></div>` : nothing}
		`;
	}

	/**
	 * A fragment link cannot reach an id inside a shadow root, and axe resolves
	 * it against the document: the link targets this host (see
	 * `connectedCallback`) and the click moves focus into `main` by hand.
	 */
	#onSkipLink(event: Event): void {
		event.preventDefault();
		this.renderRoot.querySelector<HTMLElement>("main")?.focus();
	}

	/** Signed in, the pages with no other way back to the list get one. */
	#renderBackLink() {
		const path = window.location.pathname;
		if (!this.user || NO_BACK_LINK.test(path)) return nothing;
		return html`<a class="back-link" data-column=${ifDefined(backColumn(path))} href=${HOME_PATH} @click=${this.#onBackClick}>
			<span aria-hidden="true">‹</span> ${msg("Plans")}
		</a>`;
	}

	/** Client-side navigation unless the click asks for a new tab or window. */
	async #followLink(event: MouseEvent, path: string): Promise<boolean> {
		if (
			event.defaultPrevented ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		) {
			return false;
		}
		event.preventDefault();
		await this.#navigateAsAsked(path);
		return true;
	}

	/** The back link goes away with the page: focus moves to `main`. */
	async #onBackClick(event: MouseEvent): Promise<void> {
		if (await this.#followLink(event, HOME_PATH)) {
			this.renderRoot.querySelector<HTMLElement>("main")?.focus();
		}
	}

	#renderSectionLink(path: string, current: boolean, content: unknown) {
		return html`<a
			href=${path}
			aria-current=${ifDefined(current ? "page" : undefined)}
			@click=${(event: MouseEvent) => this.#followLink(event, path)}
			>${content}</a
		>`;
	}

	/** Bottom bar on narrow screens, inside the header on wide ones. */
	#renderSections(user: SessionUser) {
		const here = window.location.pathname;
		const inPlans = here === HOME_PATH || here.startsWith(`${EVENTS_PATH}/`);
		const inAccount = [PROFILE_PATH, NOTIFICATIONS_PATH, ADMIN_PATH].includes(
			here,
		);
		return html`<nav class="sections" aria-label=${msg("Main")}>
			${this.#renderSectionLink(HOME_PATH, inPlans, msg("Plans"))}
			${
				isVerified(user)
					? this.#renderSectionLink(
							INBOX_PATH,
							here === INBOX_PATH,
							html`${msg("Inbox")}<planu-inbox-link @planu-inbox-change=${this.#onInboxChange}></planu-inbox-link>`,
						)
					: nothing
			}
			${this.#renderSectionLink(PROFILE_PATH, inAccount, msg("My account"))}
		</nav>`;
	}

	#renderHeader(user: SessionUser) {
		return html`
			<header>
				<h1><a href=${HOME_PATH} @click=${this.#onBackClick}>
					<img src="/logo.svg" alt="planu" width="40" height="40" />
				</a></h1>
				${this.#renderSections(user)}
				<planu-new-plan-link></planu-new-plan-link>
				<span class="wa-visually-hidden" role="status">${this.inboxStatus}</span>
			</header>
		`;
	}

	#onInboxChange(event: CustomEvent<InboxChange>): void {
		this.inboxStatus = event.detail.status;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-app": PlanuApp;
	}
}
