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

/**
 * One live watch of the invitations waiting on the signed-in person, shared by
 * the inbox list (`invitations-inbox.ts`) and the count in the header
 * (`inbox/inbox-link.ts`, GH-804) so both listen the same way.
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
		this.#stop = sharing.watchReceivedInvites(user.uid, this.onChange);
	}
}
