import {
	collection,
	type DocumentData,
	type Firestore,
	type FirestoreError,
	onSnapshot,
	type Query,
	query,
	where,
} from "firebase/firestore";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import type { EventsSnapshot } from "../../application/context.js";
import type { StoredEvent } from "../../domain/event.js";
import { toStoredEvent } from "./event-mapper.js";

/** Shared across every "nothing to show yet" snapshot, so repeated reads
 * during the same `loading`/`error` state return the *same* array reference
 * instead of a fresh empty one each time. `firebase-provider.ts` relies on
 * that to skip republishing a snapshot that hasn't actually changed. */
const NO_EVENTS: StoredEvent[] = [];

/**
 * Failures worth another try before showing an error: the first request after
 * signing in can reach Firestore before its App Check token or the session
 * token is accepted, and a reload an instant later works. Any other code is a
 * real failure and shows at once.
 */
const RETRYABLE = new Set([
	"permission-denied",
	"unauthenticated",
	"unavailable",
]);
const RETRY_DELAYS_MS = [1000, 2000, 4000];

/**
 * Subscribes to the signed-in user's events (owned and shared) and exposes
 * them already translated to `StoredEvent`.
 *
 * It is a `ReactiveController` and drives the host's `requestUpdate()` from
 * `onSnapshot` itself (`@lit/task` doesn't fit: this is a stream, not a
 * promise), on top of the query-building and mapping logic that
 * `events-view.ts`'s `willUpdate()`/`toEvent()` used to carry, moved here so
 * a component doesn't have to import `firebase/firestore` to get a live
 * listing. `firebase-provider.ts` is what
 * turns `.snapshot` into `eventsContext`'s value, the same way it already
 * turns `onAuthStateChanged`'s `User` into `SessionUser`.
 *
 * Subscribing needs three things, not two: a `uid`, a `Firestore` instance,
 * and *interest* — someone actually mounted to look at the result. Without
 * that third gate, this would behave like `onAuthStateChanged`: open once at
 * sign-in and never close for the rest of the session, on every route,
 * which is right for the session itself (global, one per app) but wrong
 * here — before this class existed, `events-view.ts` owned its own
 * `CollectionController` directly, so leaving the events route tore the
 * subscription down and coming back opened a fresh one. `setInterested()`
 * is what `firebase-provider.ts` calls, via `eventsInterestContext`, when
 * `events-view.ts` connects and disconnects — see that context's doc
 * comment in `context.ts` for the full reasoning — to recover exactly that
 * behaviour without this class, or `events-view.ts`, having to know about
 * routes or about each other.
 */
export class EventsController implements ReactiveController {
	readonly #host: ReactiveControllerHost;
	#query: Query<DocumentData> | null = null;
	#unsubscribe: (() => void) | undefined;
	#connected = false;
	#data: (DocumentData & { id: string })[] = [];
	#loading = false;
	#error: FirestoreError | null = null;
	#firestore: Firestore | undefined;
	#uid: string | undefined;
	#interested = false;
	#queryKey: string | undefined;
	#retries = 0;

	/** Whether this query has shown a list: a retry then must not blank it. */
	#delivered = false;

	/** Whether the last list is the server's, with no local write pending. */
	#fromServer = false;
	#retryTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(host: ReactiveControllerHost) {
		this.#host = host;
		host.addController(this);
	}

	hostConnected(): void {
		this.#connected = true;
		this.#subscribe();
	}

	hostDisconnected(): void {
		this.#connected = false;
		this.#stop();
	}

	#stop(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
		clearTimeout(this.#retryTimer);
		this.#retryTimer = undefined;
	}

	#setQuery(next: Query<DocumentData> | null): void {
		if (next === null && this.#query === null) return;
		this.#query = next;
		this.#delivered = false;
		this.#subscribe();
	}

	#subscribe(): void {
		this.#stop();
		const watched = this.#query;
		if (!this.#connected || !watched) {
			this.#data = [];
			this.#delivered = false;
			this.#loading = false;
			this.#host.requestUpdate();
			return;
		}
		// A retry keeps the list on screen: going back to "loading" each time is
		// what made the page flicker between the skeleton and the list.
		this.#loading = !this.#delivered;
		this.#error = null;
		this.#fromServer = false;
		this.#host.requestUpdate();
		this.#unsubscribe = onSnapshot(
			watched,
			// Without it, no snapshot says the server confirmed an unchanged list.
			{ includeMetadataChanges: true },
			(snapshot) => {
				this.#data = snapshot.docs.map((document) => ({
					...document.data(),
					id: document.id,
				}));
				this.#loading = false;
				this.#error = null;
				this.#delivered = true;
				// Only the server's word counts as recovered: an answer from the
				// cache followed by a refusal would otherwise restart the retries
				// for ever.
				if (!snapshot.metadata?.fromCache) this.#retries = 0;
				this.#fromServer =
					snapshot.metadata?.fromCache === false &&
					!snapshot.metadata.hasPendingWrites;
				this.#host.requestUpdate();
			},
			(error) => {
				const code = (error as { code?: string }).code;
				const delay = RETRY_DELAYS_MS[this.#retries];
				if (code && RETRYABLE.has(code) && delay !== undefined) {
					// Stay on "loading" and look again shortly.
					console.warn(`Events listing failed (${code}); retrying`);
					this.#retries++;
					this.#retryTimer = setTimeout(() => this.#subscribe(), delay);
					return;
				}
				console.error(`Events listing failed (${code ?? "no code"})`);
				// With a list already shown, keep it (maybe stale) rather than
				// replace it with an error.
				if (this.#delivered) {
					this.#loading = false;
					this.#host.requestUpdate();
					return;
				}
				this.#error = error;
				this.#loading = false;
				this.#host.requestUpdate();
			},
		);
	}

	setFirestore(firestore: Firestore | undefined): void {
		this.#firestore = firestore;
		this.#resubscribe();
	}

	setUid(uid: string | undefined): void {
		this.#uid = uid;
		this.#resubscribe();
	}

	/** See the class doc comment for why this exists as a third, separate gate. */
	setInterested(interested: boolean): void {
		this.#interested = interested;
		this.#resubscribe();
	}

	get #shouldSubscribe(): boolean {
		return Boolean(this.#firestore && this.#uid && this.#interested);
	}

	/**
	 * Rebuilds the query only when what it depends on actually changes. Same
	 * guard `events-view.ts` used to keep on its own `#queryKey`: without it,
	 * every call would tear down and recreate the subscription, which
	 * triggers a snapshot, which triggers another call — a loop.
	 */
	#resubscribe(): void {
		const key = this.#shouldSubscribe ? `${this.#uid}:ready` : "";
		if (key === this.#queryKey) return;
		this.#queryKey = key;
		this.#retries = 0;

		this.#setQuery(
			this.#shouldSubscribe && this.#firestore && this.#uid
				? query(
						collection(this.#firestore, "events"),
						// By membership rather than ownership, so events other people
						// shared arrive too. The rules deny every other way of
						// querying this collection, filtering by `userId` included.
						// No limit(): search, filters, the calendar, the .ics export
						// and the first-event signal all need every event (#93).
						where("memberIds", "array-contains", this.#uid),
					)
				: null,
		);
	}

	/** Memoizes the mapped list by the raw data's reference, not just its
	 * content: recomputing (and reallocating) on every read would give
	 * `firebase-provider.ts`'s `willUpdate()` a "new" array each time even
	 * when nothing changed, defeating the point of comparing references
	 * before republishing. */
	#lastRawData: (DocumentData & { id: string })[] | undefined;
	#lastEvents: StoredEvent[] = NO_EVENTS;

	/**
	 * Whether `snapshot` is what the server holds: no cache, no write of this
	 * device still pending. Only then can a queued save be judged (HU-1550).
	 */
	get confirmedByServer(): boolean {
		return this.#fromServer && this.snapshot.status === "ready";
	}

	get snapshot(): EventsSnapshot {
		if (this.#error) {
			const { code } = this.#error as { code?: string };
			return {
				status: "error",
				events: NO_EVENTS,
				errorCode: code ?? "unknown",
			};
		}

		// Either Firestore hasn't finished loading yet, the subscription's
		// first snapshot hasn't arrived, or nobody is currently interested
		// (`#shouldSubscribe` is false and the query was torn down). All three
		// read as "loading" to whoever consumes this context — the last one
		// harmlessly so, since nothing consumes `eventsContext` while
		// `events-view.ts` isn't mounted to signal that interest in the
		// first place.
		if (this.#uid && (!this.#shouldSubscribe || this.#loading)) {
			return { status: "loading", events: NO_EVENTS };
		}

		if (this.#data !== this.#lastRawData) {
			this.#lastRawData = this.#data;
			this.#lastEvents = this.#data
				.map(toStoredEvent)
				.filter((event): event is StoredEvent => event !== null);
		}
		return { status: "ready", events: this.#lastEvents };
	}
}
