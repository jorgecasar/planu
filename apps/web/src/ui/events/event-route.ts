import "./event-editor.js";
import "./new-event-page.js";

import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { html, LitElement, nothing, type PropertyValues } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
	type EventsSnapshot,
	eventsContext,
	eventsInterestContext,
	pendingEventDeletionContext,
	userContext,
} from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import { collectTags } from "../../domain/tags.js";
import { EVENTS_PATH, eventPath, HOME_PATH } from "../auth/guard.js";
import type { NavigateRequest } from "../navigation.js";
import { reloadOnceOnStaleChunk } from "../reload-on-stale-chunk.js";

/**
 * The event's own page is a chunk of its own (#805), loaded the first time
 * one is shown: neither the listing nor the editor carry it. A missing chunk
 * (a tab left open across a deploy) reloads once, as the shell's routes do.
 */
const loadEventPage = (): Promise<boolean> =>
	import("./event-page.js").then(
		() => true,
		() => {
			reloadOnceOnStaleChunk();
			return false;
		},
	);

/** What the address under `/app/events/` asks for. */
export type EventRoute =
	| { kind: "new" }
	| { kind: "edit"; id: string }
	| { kind: "show"; id: string }
	| { kind: "unknown" };

/**
 * Reads the part of the path after `/app/events/`. `new` is checked before
 * any id, so no event can shadow "New event". Trailing slashes are already
 * gone (`canonicalAppPath`).
 */
export function parseEventRoute(rest: string): EventRoute {
	if (rest === "new") return { kind: "new" };
	const [id, action, ...more] = rest.split("/");
	if (!id || id === "new" || more.length > 0) return { kind: "unknown" };
	if (action === undefined) return { kind: "show", id };
	return action === "edit" ? { kind: "edit", id } : { kind: "unknown" };
}

/**
 * `canEdit` from `sharing/permissions.ts`, restated: importing that module
 * here splits the chunk it shares with the listing's components, and the
 * shell's preload map grows with every new chunk (see `app-shell.ts`).
 */
function mayEdit(event: StoredEvent, uid: string | undefined): boolean {
	return (
		event.userId === uid ||
		(!!uid &&
			!!event.memberIds?.includes(uid) &&
			event.roles?.[uid] === "editor")
	);
}

/**
 * Every page under `/app/events/` (#761): "New event", an event's own page
 * (#805), editing one, and the redirects and "not found" around them. The shell has a single wildcard
 * route for all of them, so their logic loads with this chunk and not with
 * the always-loaded shell. Rendered in the light DOM, so the page it shows is
 * still a plain child of the shell's outlet.
 */
@customElement("planu-event-route")
export class PlanuEventRoute extends LitElement {
	/**
	 * The path after `/app/events/`. Read from the address here, not passed by
	 * the shell's router, to keep that always-loaded chunk small; Back and
	 * Forward between two of these pages keep this element, so it listens.
	 */
	@state() private rest = "";

	/** The event page's chunk is in. */
	@state() private pageReady = false;

	/**
	 * The event the page is leaving: when it drops out of the
	 * list, the page has nothing left to show and the list comes back.
	 */
	#removing = "";

	readonly #onRemoving = (event: Event): void => {
		this.#removing = (event as CustomEvent<{ id: string }>).detail.id;
	};

	readonly #onPopState = (): void => {
		this.rest = window.location.pathname.slice(EVENTS_PATH.length + 1);
	};

	/**
	 * The shell keeps this element between two of its pages, and changes the
	 * address once the request has bubbled past here.
	 */
	readonly #onNavigate = (): void => {
		queueMicrotask(() => {
			if (window.location.pathname.startsWith(`${EVENTS_PATH}/`)) {
				this.#onPopState();
			}
		});
	};

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: eventsContext, subscribe: true })
	private eventsSnapshot: EventsSnapshot | undefined;

	@consume({ context: pendingEventDeletionContext, subscribe: true })
	@state()
	private hiddenPlans: { isHidden(id: string): boolean } | undefined;

	/** See `events-view.ts`: the subscription opens only while someone looks. */
	@consume({ context: eventsInterestContext, subscribe: true })
	private setEventsInterest: ((interested: boolean) => void) | undefined;

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		this.#onPopState();
		window.addEventListener("popstate", this.#onPopState);
		this.addEventListener("planu-event-removing", this.#onRemoving);
		this.addEventListener("planu-navigate", this.#onNavigate);
		this.setEventsInterest?.(true);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		window.removeEventListener("popstate", this.#onPopState);
		this.removeEventListener("planu-event-removing", this.#onRemoving);
		this.removeEventListener("planu-navigate", this.#onNavigate);
		this.setEventsInterest?.(false);
	}

	get #route(): EventRoute {
		return parseEventRoute(this.rest);
	}

	/** The event the address names, once the list (or its cache) is known. */
	get #found(): StoredEvent | null | undefined {
		const route = this.#route;
		if (route.kind !== "edit" && route.kind !== "show") return null;
		const snapshot = this.eventsSnapshot;
		if (snapshot?.status === "error") return null;
		if (snapshot?.status !== "ready") return undefined;
		if (this.hiddenPlans?.isHidden(route.id)) return null;
		return snapshot.events.find((event) => event.id === route.id) ?? null;
	}

	/** Redirects once there is something to decide with. */
	protected override updated(_changed: PropertyValues): void {
		const route = this.#route;
		const event = this.#found;
		if (route.kind === "show") {
			if (event === null && this.#removing === route.id) this.#go(HOME_PATH);
			else if (event && !this.pageReady) {
				void loadEventPage().then((ready) => {
					this.pageReady = ready;
				});
			}
			return;
		}
		if (event && !mayEdit(event, this.user?.uid)) this.#go(HOME_PATH);
	}

	#go(path: string): void {
		this.dispatchEvent(
			new CustomEvent<NavigateRequest>("planu-navigate", {
				detail: { path, replace: true },
				bubbles: true,
				composed: true,
			}),
		);
	}

	override render() {
		const route = this.#route;
		if (route.kind === "new") {
			return html`<planu-new-event-page></planu-new-event-page>`;
		}
		const event = this.#found;
		if (event === undefined) {
			return html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>`;
		}
		if (event === null) return this.#renderNotFound();
		if (route.kind === "show") {
			return this.pageReady
				? html`<planu-event-page
						.event=${event}
						.knownTags=${collectTags(this.eventsSnapshot?.events ?? [])}
					></planu-event-page>`
				: html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>`;
		}
		if (route.kind !== "edit" || !mayEdit(event, this.user?.uid)) {
			return nothing;
		}
		return html`<planu-event-editor
			.knownTags=${collectTags(this.eventsSnapshot?.events ?? [])}
			.open=${true}
			.event=${event}
			@planu-editor-close=${() => this.#go(eventPath(event.id))}
		></planu-event-editor>`;
	}

	#renderNotFound() {
		return html`<section style="padding: var(--wa-space-l)">
			<h2>${msg("Event not found")}</h2>
			<p>${msg("It may have been deleted, or it was never shared with you.")}</p>
			<a href=${HOME_PATH} @click=${this.#onBack}>${msg("Back to my plans")}</a>
		</section>`;
	}

	#onBack(event: MouseEvent): void {
		if (event.button !== 0 || event.metaKey || event.ctrlKey) return;
		event.preventDefault();
		this.#go(HOME_PATH);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-route": PlanuEventRoute;
	}
}
