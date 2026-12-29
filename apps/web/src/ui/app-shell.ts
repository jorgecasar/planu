import "@awesome.me/webawesome/dist/components/avatar/avatar.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import "./auth/login-view.js";
import "./consent/consent-banner.js";
import "./connectivity-toast.js";
import "./offline-notice.js";
import "./update-notice.js";

import { registerTranslation } from "@awesome.me/webawesome/dist/utilities/localize.js";
import { consume, provide } from "@lit/context";
import { msg } from "@lit/localize";
import { Router } from "@lit-labs/router";
import { css, html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { sessionContext, userContext } from "../application/context.js";
import {
	type ErrorReporterPort,
	errorReporterContext,
	noopErrorReporter,
} from "../application/ports/error-reporter.js";
import type { SessionPort, SessionUser } from "../application/ports/session.js";
import { watchSessionCheckTimeout } from "../domain/session-check-timeout.js";
import { getLocale } from "../i18n/localization.js";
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
import { signOutToLanding } from "./auth/landing-path.js";
import { loginNoticeState } from "./auth/login-notice.js";
import type { InboxChange } from "./inbox/inbox-link.js";
import type { NavigateRequest } from "./navigation.js";
import { reloadOnceOnStaleChunk } from "./reload-on-stale-chunk.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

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

/** Font Awesome Free 6 «arrow-left» (CC BY 4.0), inline: `<wa-icon>` fetches
 * from an origin the CSP blocks (same reason as `event-card.ts`). */
const ARROW_LEFT_PATH =
	"M9.4 233.4c-12.5 12.5-12.5 32.8 0 45.3l160 160c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L109.2 288 416 288c17.7 0 32-14.3 32-32s-14.3-32-32-32l-306.7 0L214.6 118.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0l-160 160z";

/**
 * The listing's chunk, shared by its route and the pages under
 * `/app/events/` (new, edit, not found): those are
 * loaded through it (`loadEventRoute`) so its dependency map lives there and
 * not in this always-loaded chunk.
 */
const loadEventsView = () => import("./events/events-view.js");

/** What the shell needs once it is up, in one lazy chunk (#795): see it. */
const loadDeferred = () => import("./shell-deferred.js");

/** Application root: routing, header and session guard. */
@customElement("planu-app")
export class PlanuApp extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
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

		.identity {
			max-inline-size: 18rem;
			padding: var(--wa-space-xs) var(--wa-space-s);
			overflow-wrap: anywhere;
		}

		wa-dropdown hr {
			margin: var(--wa-space-2xs) 0;
		}

		[slot="trigger"]::part(button) {
			min-inline-size: 44px;
			min-block-size: 44px;
		}

		h1 a:focus-visible,
		.back-link:focus-visible {
			outline: var(--wa-focus-ring);
			outline-offset: var(--wa-focus-ring-offset);
		}

		.back-link {
			display: inline-flex;
			align-items: center;
			gap: var(--wa-space-xs);
			margin: var(--wa-space-m) var(--wa-space-l) 0;
			color: var(--wa-color-brand-on-quiet, inherit);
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

	/** The ID token carries the `admin` claim: only decides what is shown. */
	@state() private isAdmin = false;

	/** As `planu-inbox-link` last told it, for outside the closed menu. */
	@state() private inbox: InboxChange = { pending: "", status: "" };

	/** The account `inbox` belongs to. */
	#inboxUid: string | undefined;

	#cancelSessionCheckTimeout: (() => void) | undefined;

	@consume({ context: errorReporterContext, subscribe: true })
	private errorReporter: ErrorReporterPort = noopErrorReporter;

	@consume({ context: sessionContext, subscribe: true })
	private session: SessionPort | undefined;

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
	}

	#onNavigateRequest(event: CustomEvent<NavigateRequest>): void {
		void this.#navigate(event.detail.path, {}, event.detail.replace);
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
	readonly #router = new Router(this, [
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
			render: () => html`<planu-profile-view></planu-profile-view>`,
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
			if (reloadOnceOnStaleChunk()) return false;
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

	/** Reads the claim for the header menu, ignoring answers for a past session. */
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
		this.inbox = { pending: "", status: "" };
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
	 */
	async #navigate(
		path: string,
		state: object = {},
		replace?: boolean,
	): Promise<void> {
		if (window.location.pathname === path) return;

		if (replace) window.history.replaceState(state, "", path);
		else window.history.pushState(state, "", path);
		await this.#resolveRoute(path);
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
		try {
			await this.#router.goto(path);
		} finally {
			this.navigating = false;
		}
	}

	#onSignOut(): void {
		if (this.session) void signOutToLanding(this.session, getLocale());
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
			<planu-connectivity-toast></planu-connectivity-toast>
			<main tabindex="-1" @planu-navigate=${this.#onNavigateRequest} @display-name-updated=${this.#onUserUpdated} @email-verified=${this.#onUserUpdated}>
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

	/** Signed in, every page but the list has no other way back to it. */
	#renderBackLink() {
		if (!this.user || window.location.pathname === HOME_PATH) return nothing;
		return html`<a class="back-link" href=${HOME_PATH} @click=${this.#onPlansLink}>
			<svg viewBox="0 0 448 512" width="1em" height="1em" fill="currentColor" aria-hidden="true" focusable="false"><path d=${ARROW_LEFT_PATH}></path></svg>
			${msg("Back to my plans")}
		</a>`;
	}

	/** Client-side navigation unless the click asks for a new tab or window. */
	#onPlansLink(event: MouseEvent): void {
		if (
			event.defaultPrevented ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		) {
			return;
		}
		event.preventDefault();
		void this.#navigate(HOME_PATH).then(() =>
			this.renderRoot.querySelector<HTMLElement>("main")?.focus(),
		);
	}

	/**
	 * Named by its hidden text: `wa-button` keeps `aria-label` to itself. The
	 * look of `.mark` comes with the count, from `inbox-link.ts`.
	 */
	#renderMenuButton() {
		const { pending } = this.inbox;
		return html`<wa-button slot="trigger" appearance="plain">
			<svg viewBox="0 0 24 24" width="1.5em" height="1.5em" fill="currentColor" aria-hidden="true" focusable="false"><path d="M3 5h18v2H3zM3 11h18v2H3zM3 17h18v2H3z"></path></svg>
			<span class="wa-visually-hidden">${msg("Menu")} ${pending}</span>
			${pending && html`<span class="mark" aria-hidden="true"></span>`}
		</wa-button>`;
	}

	#renderHeader(user: SessionUser) {
		return html`
			<header>
				<h1><a href=${HOME_PATH} @click=${this.#onPlansLink}>
					<img src="/logo.svg" alt="planu" width="40" height="40" />
				</a></h1>
				<planu-new-plan-link></planu-new-plan-link>
				<wa-dropdown @wa-select=${this.#onMenuSelect}>
					${this.#renderMenuButton()}
					<div class="identity wa-cluster wa-gap-s wa-flex-nowrap">
						<div aria-hidden="true"><wa-avatar
							initials=${(user.email?.[0] ?? "?").toUpperCase()}
							image=${user.photoURL ?? ""}
						></wa-avatar></div>
						<div class="wa-stack wa-gap-0">
							${user.displayName ? html`<strong>${user.displayName}</strong>` : nothing}
							<span>${user.email}</span>
						</div>
					</div>
					${
						isVerified(user)
							? html`<wa-dropdown-item value="inbox">
									${msg("Inbox")}
									<planu-inbox-link slot="details" @planu-inbox-change=${this.#onInboxChange}></planu-inbox-link>
								</wa-dropdown-item>`
							: nothing
					}
					<wa-dropdown-item value="profile">${msg("My account")}</wa-dropdown-item>
					${
						isVerified(user)
							? html`<wa-dropdown-item value="notifications">${msg("Notifications")}</wa-dropdown-item>`
							: nothing
					}
					${
						this.isAdmin
							? html`<wa-dropdown-item value="admin">${msg("Admin")}</wa-dropdown-item>`
							: nothing
					}
					<hr />
					<wa-dropdown-item value="signout">${msg("Sign out")}</wa-dropdown-item>
					<wa-dropdown-item value="privacy" href=${msg("/privacy.html")} target="_blank" rel="noopener">${msg("Privacy")}</wa-dropdown-item>
				</wa-dropdown>
				<span class="wa-visually-hidden" role="status">${this.inbox.status}</span>
			</header>
		`;
	}

	#onInboxChange(event: CustomEvent<InboxChange>): void {
		this.inbox = event.detail;
	}

	#onMenuSelect(event: Event): void {
		const item = (event as CustomEvent<{ item: { value: string } }>).detail
			.item;
		// `/app/profile`, no `/profile`: la ruta corta sólo existe como
		// redirect 301 en `firebase.json`, que Hosting aplica pero
		// `@lit-labs/router` no conoce. El clic no hacía nada porque `goto()`
		// no encontraba esa ruta; sólo un refresco —que sí pasa por Hosting—
		// disimulaba el fallo.
		// Same treatment as the guard redirect: a failed route load has no UI
		// to recover in, and the rejection reaches Sentry's global
		// unhandledrejection handler.
		if (item.value === "inbox") void this.#navigate(INBOX_PATH);
		if (item.value === "profile") void this.#navigate(PROFILE_PATH);
		if (item.value === "notifications") {
			void this.#navigate(NOTIFICATIONS_PATH);
		}
		if (item.value === "admin") void this.#navigate(ADMIN_PATH);
		if (item.value === "signout") this.#onSignOut();
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-app": PlanuApp;
	}
}
