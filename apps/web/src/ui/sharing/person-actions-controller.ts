import { msg, str } from "@lit/localize";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import type { SessionUser } from "../../application/ports/session.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import type { EventRole, StoredEvent } from "../../domain/event.js";
import { inviteEventDetails } from "../../domain/invite-event-details.js";
import type { Person } from "./access-list.js";

/** Matches the cap in firestore.rules. */
const MAX_GUESTS = 20;

/** Counts live invitations too: members alone would oversubscribe. */
export function atGuestCapacity(
	event: StoredEvent,
	people: readonly Person[],
): boolean {
	const pending = people.filter((person) => person.pending).length;
	return (event.memberIds?.length ?? 1) + pending > MAX_GUESTS;
}

export interface PersonActionsOptions {
	getSharing: () => SharingPort | undefined;
	getEvent: () => StoredEvent | undefined;
	getUser: () => SessionUser | null | undefined;
	getPeople: () => readonly Person[];
	isLoading?: () => boolean;
	/** True while the host runs a write of its own. */
	isBlocked?: () => boolean;
	reload: () => Promise<void>;
	/** An action is starting: the host drops its own messages. */
	onStart?: (clearNotice: boolean) => void;
}

type ActionsHost = ReactiveControllerHost & {
	readonly shadowRoot: ShadowRoot | null;
};

interface State {
	busy: boolean;
	error: string;
	/** Who was just removed. Lives in a live region that is always rendered. */
	announcement: string;
	/** The member whose "Remove access" is waiting for its answer. */
	confirmingKey: string | undefined;
	/**
	 * What «Invite again» needs about the person just removed. Captured before
	 * the write: neither the tombstone nor the reloaded event keeps the role.
	 */
	reinvite:
		| { uid: string; role: EventRole; email: string | undefined }
		| undefined;
	/** What «Undo» needs about the invitation just cancelled. */
	undoCancel: { uid: string; email: string; role: EventRole } | undefined;
}

const initialState = (): State => ({
	busy: false,
	error: "",
	announcement: "",
	confirmingKey: undefined,
	reinvite: undefined,
	undoCancel: undefined,
});

const changeFailed = (): string =>
	msg("The change could not be saved. Please try again.");
const inviteFailed = (): string =>
	msg("The invitation could not be saved. Please try again.");

/** Change role, remove, cancel an invitation and withdraw an offer. */
export class PersonActionsController implements ReactiveController {
	#state = initialState();
	#focusAfterRemoval: { key: string; index: number } | undefined;
	#uid: string | undefined;
	/** Bumped on reset, so a call that settles late changes nothing. */
	#turn = 0;

	constructor(
		private readonly host: ActionsHost,
		private readonly options: PersonActionsOptions,
	) {
		host.addController(this);
	}

	get busy(): boolean {
		return this.#state.busy;
	}
	get error(): string {
		return this.#state.error;
	}
	get announcement(): string {
		return this.#state.announcement;
	}
	get confirmingKey(): string | undefined {
		return this.#state.confirmingKey;
	}
	get reinvite(): State["reinvite"] {
		return this.#state.reinvite;
	}
	get undoCancel(): State["undoCancel"] {
		return this.#state.undoCancel;
	}

	hostUpdate(): void {
		const uid = this.options.getUser()?.uid;
		if (uid === this.#uid) return;
		if (this.#uid !== undefined) this.reset();
		this.#uid = uid;
	}

	hostUpdated(): void {
		// Waits for the row to be really gone: the new snapshot lands after the write.
		const target = this.#focusAfterRemoval;
		if (!target || this.options.isLoading?.()) return;
		if (this.options.getPeople().some((person) => person.key === target.key)) {
			return;
		}
		this.#focusAfterRemoval = undefined;
		// The access list's heading is the only focusable one.
		const heading =
			this.host.shadowRoot?.querySelector<HTMLElement>("h3[tabindex]");
		(this.#triggerAt(target.index) ?? heading)?.focus();
	}

	hostDisconnected(): void {
		this.reset();
	}

	reset(): void {
		this.#turn += 1;
		this.#focusAfterRemoval = undefined;
		this.#set(initialState());
	}

	/** The list was reloaded under an open dialog. */
	dismiss(): void {
		this.#set({ error: "", confirmingKey: undefined });
	}

	/** The dialog opened or closed. The removal's own snapshot must not call it. */
	forget(): void {
		this.#set({
			announcement: "",
			reinvite: undefined,
			undoCancel: undefined,
		});
	}

	clearError(): void {
		this.#set({ error: "" });
	}

	/**
	 * A pending offer has no membership to change yet: the role lives on the
	 * invitation until someone accepts it, so that is what gets rewritten.
	 */
	async changeRole(person: Person, role: EventRole): Promise<void> {
		const { sharing, event } = this.#context();
		if (!sharing || !event || this.#blocked()) return;

		if (person.pending) {
			this.#start(true);
			await this.#run(() => sharing.changeInviteRole(person.key, role));
			return;
		}
		this.#startMembershipWrite();
		await this.#run(() =>
			sharing.updateEventMembership(
				event.id,
				{
					memberIds: event.memberIds ?? [],
					roles: { ...event.roles, [person.uid]: role },
				},
				undefined,
			),
		);
	}

	askRemove(person: Person): void {
		this.#set({ confirmingKey: person.key });
		void this.host.updateComplete.then(() =>
			this.host.shadowRoot
				?.querySelector<HTMLElement>("[data-action=cancel-remove]")
				?.focus(),
		);
	}

	cancelRemove(person: Person): void {
		this.#set({ confirmingKey: undefined });
		const index = this.#indexOf(person);
		void this.host.updateComplete.then(() => this.#triggerAt(index)?.focus());
	}

	async confirmRemove(person: Person): Promise<void> {
		const { sharing, event } = this.#context();
		if (this.#blocked()) return;

		this.#set({ confirmingKey: undefined });
		if (!sharing || !event) return;
		this.#focusAfterRemoval = {
			key: person.key,
			index: this.#indexOf(person),
		};
		// Read before the write: afterwards the role is gone from the event.
		const role = event.roles?.[person.uid] ?? "viewer";
		const roles = { ...event.roles };
		delete roles[person.uid];
		const memberIds = (event.memberIds ?? []).filter(
			(uid) => uid !== person.uid,
		);
		const turn = this.#turn;
		let removed: { email: string | undefined } | undefined;

		this.#startMembershipWrite();
		await this.#run(
			() =>
				sharing.updateEventMembership(
					event.id,
					{ memberIds, roles },
					person.uid,
				),
			(email) => {
				removed = { email };
			},
		);
		if (turn !== this.#turn) return;
		if (!removed) {
			this.#focusAfterRemoval = undefined;
			return;
		}
		this.#set({
			announcement: msg(
				str`Access removed for ${person.name}. They are not notified.`,
			),
			reinvite: { uid: person.uid, role, email: removed.email },
		});
	}

	async reinviteRemoved(): Promise<void> {
		const { sharing, event, user } = this.#context();
		const { reinvite } = this.#state;
		if (!sharing || !event || !user || !reinvite || this.#blocked()) return;
		if (!this.#startInvite(event)) return;

		await this.#run(
			() =>
				sharing.restoreAccessOffer(event.id, reinvite.uid, reinvite.role, {
					invitedByName: user.displayName ?? "",
					...(reinvite.email ? { inviteeEmail: reinvite.email } : {}),
				}),
			() =>
				this.#set({
					reinvite: undefined,
					announcement: msg("Invitation sent again."),
				}),
			inviteFailed,
		);
	}

	async cancelInvite(person: Person): Promise<void> {
		const { sharing } = this.#context();
		if (!sharing || this.#blocked()) return;

		this.#start(true, { announcement: "", undoCancel: undefined });
		this.#focusAfterRemoval = {
			key: person.key,
			index: this.#indexOf(person),
		};
		const revoke = () =>
			sharing.revokeInvite(person.key).catch((error: unknown) => {
				this.#focusAfterRemoval = undefined;
				throw error;
			});
		await this.#run(revoke, () =>
			this.#set({
				announcement: msg(
					str`The invitation to ${person.name || person.email} was cancelled.`,
				),
				undoCancel: {
					uid: person.uid,
					email: person.email,
					role: person.role,
				},
			}),
		);
	}

	async undoCancelInvite(): Promise<void> {
		const { sharing, event, user } = this.#context();
		const { undoCancel } = this.#state;
		if (!sharing || !event || !user || !undoCancel || this.#blocked()) return;
		if (!this.#startInvite(event)) return;

		await this.#run(
			() =>
				sharing.inviteToEvent({
					eventId: event.id,
					eventTitle: event.title,
					inviteeEmail: undoCancel.email,
					invitedBy: user.uid,
					invitedByName: user.displayName ?? "",
					role: undoCancel.role,
					inviteeUid: undoCancel.uid,
					...inviteEventDetails(event),
				}),
			() =>
				this.#set({
					undoCancel: undefined,
					announcement: msg("Invitation restored."),
				}),
			inviteFailed,
		);
	}

	async withdrawOffer(id: string): Promise<void> {
		const { sharing } = this.#context();
		if (!sharing || this.#blocked()) return;

		this.#start(true);
		await this.#run(() => sharing.revokeEmailOffer(id));
	}

	#context() {
		return {
			sharing: this.options.getSharing(),
			event: this.options.getEvent(),
			user: this.options.getUser(),
		};
	}

	#blocked(): boolean {
		return this.#state.busy || (this.options.isBlocked?.() ?? false);
	}

	#set(patch: Partial<State>): void {
		this.#state = { ...this.#state, ...patch };
		this.host.requestUpdate();
	}

	#start(clearNotice: boolean, patch: Partial<State> = {}): void {
		this.options.onStart?.(clearNotice);
		this.#set({ ...patch, error: "" });
	}

	#startMembershipWrite(): void {
		this.#start(true, {
			announcement: "",
			reinvite: undefined,
			undoCancel: undefined,
		});
	}

	/** False when the event has no room for one more invitation. */
	#startInvite(event: StoredEvent): boolean {
		this.#start(false);
		if (!atGuestCapacity(event, this.options.getPeople())) return true;
		this.#set({ error: msg("This plan has reached its limit of guests.") });
		return false;
	}

	/**
	 * Reloaded on both paths. Lit will not re-commit a value that has not
	 * changed from its point of view, so after a failed role change the control
	 * keeps showing the role that was never saved.
	 */
	async #run<T>(
		call: () => Promise<T>,
		done: (value: T) => void = () => {},
		failure: () => string = changeFailed,
	): Promise<void> {
		const turn = this.#turn;
		this.#set({ busy: true });
		try {
			const value = await call();
			if (turn === this.#turn) done(value);
		} catch {
			// The user sees the failure and can try again.
			if (turn === this.#turn) this.#set({ error: failure() });
		} finally {
			if (turn === this.#turn) {
				this.#set({ busy: false });
				await this.options.reload();
			}
		}
	}

	#indexOf(person: Person): number {
		return this.options.getPeople().findIndex((p) => p.key === person.key);
	}

	#triggerAt(index: number): HTMLElement | undefined {
		return this.host.shadowRoot?.querySelectorAll<HTMLElement>(
			"wa-dropdown [slot=trigger]",
		)[index];
	}
}
