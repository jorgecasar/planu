import { consume } from "@lit/context";
import { LitElement } from "lit";
import { customElement } from "lit/decorators.js";
import {
	type EventsSnapshot,
	eventRepositoryContext,
	eventsContext,
	eventsInterestContext,
	userContext,
} from "../../application/context.js";
import {
	type AnalyticsPort,
	analyticsContext,
} from "../../application/ports/analytics.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { createEventReader } from "./event-reader.js";
import { registerWebMcpWrite } from "./event-writer.js";
import { registerWebMcp } from "./register.js";

/** Ties the WebMCP tools to the session and feeds them the live listing. */
@customElement("planu-webmcp")
export class PlanuWebMcp extends LitElement {
	static override styles = [webAwesomeStyles];

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: eventsContext, subscribe: true })
	private snapshot: EventsSnapshot | undefined;

	@consume({ context: eventsInterestContext, subscribe: true })
	private interest: ((interested: boolean) => void) | undefined;

	@consume({ context: eventRepositoryContext, subscribe: true })
	private eventRepository: EventRepositoryPort | undefined;

	@consume({ context: analyticsContext, subscribe: true })
	private analytics: AnalyticsPort | undefined;

	/** The write tool is bound to one account: a new one per uid. */
	#writer: { uid: string; signOut: () => void } | undefined;

	/** Tool calls waiting for the listing; each removes itself once answered. */
	readonly #waiting = new Set<() => void>();

	readonly #tools = registerWebMcp({
		eventRepository: createEventReader(() => this.#loadEvents()),
	});

	override willUpdate(): void {
		if (this.user) this.#tools.signIn();
		else this.#tools.signOut();
		this.#bindWriter();
		for (const check of this.#waiting) check();
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.#tools.signOut();
		this.#unbindWriter();
	}

	#bindWriter(): void {
		const { user, eventRepository, analytics } = this;
		if (this.#writer && this.#writer.uid !== user?.uid) this.#unbindWriter();
		if (this.#writer || !user || !eventRepository || !analytics) return;
		const writer = registerWebMcpWrite({
			eventRepository,
			analytics,
			ownerUid: user.uid,
			// Unknown until the listing is loaded: then it is not counted.
			isFirstEvent: () =>
				this.snapshot?.status === "ready" && this.snapshot.events?.length === 0,
		});
		writer.signIn();
		this.#writer = { uid: user.uid, signOut: writer.signOut };
	}

	#unbindWriter(): void {
		this.#writer?.signOut();
		this.#writer = undefined;
	}

	/**
	 * The listing is only live while somebody asks for it, and a view leaving
	 * the screen withdraws that: ask again for as long as a call is waiting.
	 * It is never withdrawn from here, which would blank a mounted view.
	 */
	#loadEvents(): Promise<readonly StoredEvent[]> {
		return new Promise((resolve, reject) => {
			const check = () => {
				const { status, events = [] } = this.snapshot ?? {};
				if (!this.user) reject(new Error("Signed out"));
				else if (status === "error") reject(new Error("Events unavailable"));
				else if (status === "ready") resolve(events);
				else {
					this.interest?.(true);
					return;
				}
				this.#waiting.delete(check);
			};
			this.#waiting.add(check);
			this.interest?.(true);
			check();
		});
	}
}

/** Inside `planu-app`, so it is under the provider of the contexts. */
export function mountWebMcp(): void {
	document
		.querySelector("planu-app")
		?.append(document.createElement("planu-webmcp"));
}
