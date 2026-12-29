import type { ReactiveController, ReactiveControllerHost } from "lit";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	ReceivedInvite,
	SharingPort,
} from "../../application/ports/sharing.js";

/** Where the watch reads the port and the session from, at each update. */
export type ReceivedInvitesSource = () => readonly [
	SharingPort | undefined,
	SessionUser | null | undefined,
];

type Watcher = (invites: ReceivedInvite[]) => void;
type Answer = { watchers: Set<Watcher>; last?: ReceivedInvite[] };

/** The last answer per port and account, kept only while someone watches. */
const answers = new WeakMap<SharingPort, Map<string, Answer>>();

/**
 * One port watch per host, with the answers shared: what any of them hears
 * reaches them all, and a latecomer is told at once what is already known.
 */
function watchInvites(
	sharing: SharingPort,
	uid: string,
	next: Watcher,
): () => void {
	const byUid = answers.get(sharing) ?? new Map<string, Answer>();
	answers.set(sharing, byUid);
	const answer = byUid.get(uid) ?? { watchers: new Set<Watcher>() };
	byUid.set(uid, answer);
	answer.watchers.add(next);
	if (answer.last) next(answer.last);
	const stop = sharing.watchReceivedInvites(uid, (invites) => {
		answer.last = invites;
		for (const watcher of answer.watchers) watcher(invites);
	});
	return () => {
		stop();
		answer.watchers.delete(next);
		if (!answer.watchers.size) byUid.delete(uid);
	};
}

/**
 * A live watch of the invitations waiting on the signed-in person, one per
 * host: the inbox list (`invitations-inbox.ts`), the count in the header
 * (`inbox/inbox-link.ts`, GH-804) and the empty home (`events-view.ts`) all
 * listen the same way.
 *
 * It listens again only when the account changes: resubscribing on every
 * update would loop. `onChange` gets `undefined` while there is nothing to
 * know yet — no port, no session, no first answer, or the host left the page —
 * so a caller can tell "no invitations" from "not asked yet".
 */
export class ReceivedInvitesController implements ReactiveController {
	#key: string | undefined;
	#stop: (() => void) | undefined;

	constructor(
		private readonly host: ReactiveControllerHost,
		private readonly source: ReceivedInvitesSource,
		private readonly onChange: (invites: ReceivedInvite[] | undefined) => void,
	) {
		host.addController(this);
	}

	hostConnected(): void {
		// After a reconnect, `hostUpdate` has to listen again.
		this.#key = undefined;
		this.host.requestUpdate();
	}

	hostDisconnected(): void {
		this.#stop?.();
		this.#stop = undefined;
		this.onChange(undefined);
	}

	hostUpdate(): void {
		const [sharing, user] = this.source();
		const key = sharing && user ? user.uid : "";
		if (key === this.#key) return;
		this.#key = key;

		this.#stop?.();
		this.#stop = undefined;
		this.onChange(undefined);
		if (!sharing || !user) return;
		this.#stop = watchInvites(sharing, user.uid, this.onChange);
	}
}
