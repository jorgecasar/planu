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
	userContext,
} from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import { collectTags } from "../../domain/tags.js";
import type { NavigateRequest } from "../app-shell.js";
import { EVENTS_PATH, editEventPath, HOME_PATH } from "../auth/guard.js";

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
 * Every page under `/app/events/` (#761): "New event", editing one, and the
 * redirects and "not found" around them. The shell has a single wildcard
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

	readonly #onPopState = (): void => {
		this.rest = window.location.pathname.slice(EVENTS_PATH.length + 1);
	};

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: eventsContext, subscribe: true })
	private eventsSnapshot: EventsSnapshot | undefined;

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
		this.setEventsInterest?.(true);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		window.removeEventListener("popstate", this.#onPopState);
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
		return snapshot.events.find((event) => event.id === route.id) ?? null;
	}

	/** Redirects once there is something to decide with. */
	protected override updated(_changed: PropertyValues): void {
		const route = this.#route;
		const event = this.#found;
		if (!event) return;
		const mine = mayEdit(event, this.user?.uid);
		if (!mine) this.#go(HOME_PATH);
		else if (route.kind === "show") this.#go(editEventPath(event.id));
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
		if (route.kind !== "edit" || !mayEdit(event, this.user?.uid)) {
			return nothing;
		}
		return html`<planu-event-editor
			.knownTags=${collectTags(this.eventsSnapshot?.events ?? [])}
			.open=${true}
			.event=${event}
			@planu-editor-close=${() => this.#go(HOME_PATH)}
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
