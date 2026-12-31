import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import { html, LitElement, nothing } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import type { EventRole, StoredEvent } from "../../domain/event.js";
import type { Person } from "./access-list.js";
import shareDialogSource from "./share-dialog.ts?raw";

const CONTROLLER_MODULE: string = "./person-actions-controller.js";

interface ReinviteState {
	uid: string;
	role: EventRole;
	email: string | undefined;
}

interface UndoCancelState {
	uid: string;
	email: string;
	role: EventRole;
}

interface PersonActionsOptions {
	getSharing: () => SharingPort | undefined;
	getEvent: () => StoredEvent | undefined;
	getUser: () => SessionUser | null | undefined;
	getPeople: () => readonly Person[];
	isLoading?: () => boolean;
	reload: () => Promise<void>;
	onStart?: () => void;
}

interface PersonActionsControllerInstance {
	readonly busy: boolean;
	readonly error: string;
	readonly announcement: string;
	readonly confirmingKey: string | undefined;
	readonly reinvite: ReinviteState | undefined;
	readonly undoCancel: UndoCancelState | undefined;
	changeRole(person: Person, role: EventRole): Promise<void>;
	askRemove(person: Person): void;
	cancelRemove(person: Person): void;
	confirmRemove(person: Person): Promise<void>;
	reinviteRemoved(): Promise<void>;
	cancelInvite(person: Person): Promise<void>;
	undoCancelInvite(): Promise<void>;
	withdrawOffer(id: string): Promise<void>;
	reset(): void;
}

interface PersonActionsControllerConstructor {
	new (
		host: LitElement,
		options: PersonActionsOptions,
	): PersonActionsControllerInstance;
}

interface PersonActionsModule {
	PersonActionsController: PersonActionsControllerConstructor;
}

const OWNER: SessionUser = {
	uid: "MARKER_OWNER_HU1309",
	email: "owner@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const OTHER_USER: SessionUser = {
	uid: "MARKER_OTHER_USER_HU1309",
	email: "other@example.com",
	displayName: "Luis",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const BASE_EVENT = {
	id: "MARKER_EVENT_HU1309",
	title: "Concert",
	userId: OWNER.uid,
	memberIds: [OWNER.uid, "MARKER_BEA_UID_HU1309"],
	roles: { MARKER_BEA_UID_HU1309: "editor" as EventRole },
	allDay: true,
	tags: [],
} as unknown as StoredEvent;

const MEMBER_BEA: Person = {
	key: "MARKER_BEA_UID_HU1309",
	uid: "MARKER_BEA_UID_HU1309",
	role: "editor",
	name: "Bea",
	email: "",
	photoURL: "",
	pending: false,
};

const PENDING_CARL: Person = {
	key: "MARKER_INVITE_CARL_HU1309",
	uid: "MARKER_CARL_UID_HU1309",
	role: "editor",
	name: "Carl",
	email: "carl@example.com",
	photoURL: "",
	pending: true,
};

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function fakeSharing() {
	return {
		updateEventMembership: vi.fn<SharingPort["updateEventMembership"]>(
			async () => undefined,
		),
		changeInviteRole: vi.fn<SharingPort["changeInviteRole"]>(async () => {}),
		restoreAccessOffer: vi.fn<SharingPort["restoreAccessOffer"]>(
			async () => {},
		),
		revokeInvite: vi.fn<SharingPort["revokeInvite"]>(async () => {}),
		inviteToEvent: vi.fn<SharingPort["inviteToEvent"]>(async () => {}),
		revokeEmailOffer: vi.fn<SharingPort["revokeEmailOffer"]>(async () => {}),
	};
}

class TestHost extends LitElement {
	sharing: SharingPort | undefined;
	event: StoredEvent | undefined = BASE_EVENT;
	user: SessionUser | null | undefined = OWNER;
	people: Person[] = [MEMBER_BEA];
	loading = false;
	reload = vi.fn<() => Promise<void>>(async () => {});
	onStart = vi.fn<() => void>();
	actions: PersonActionsControllerInstance | undefined;

	attach(Ctor: PersonActionsControllerConstructor): void {
		this.actions = new Ctor(this, {
			getSharing: () => this.sharing,
			getEvent: () => this.event,
			getUser: () => this.user,
			getPeople: () => this.people,
			isLoading: () => this.loading,
			reload: () => this.reload(),
			onStart: () => this.onStart(),
		});
	}

	override render() {
		return html`
			<h3 tabindex="-1">People with access</h3>
			<ul>
				${this.people.map(
					(person) => html`
						<li>
							<wa-dropdown>
								<button slot="trigger" data-person=${person.key}>Menu</button>
							</wa-dropdown>
							${
								this.actions?.confirmingKey === person.key
									? html`
											<button data-action="confirm-remove">Remove</button>
											<button data-action="cancel-remove">Cancel</button>
										`
									: nothing
							}
						</li>
					`,
				)}
			</ul>
		`;
	}
}
customElements.define("test-person-actions-host", TestHost);

async function mountHost(
	Ctor: PersonActionsControllerConstructor,
	overrides: {
		sharing?: ReturnType<typeof fakeSharing>;
		event?: StoredEvent;
		user?: SessionUser | null;
		people?: Person[];
	} = {},
) {
	const sharing = overrides.sharing ?? fakeSharing();
	const host = document.createElement("test-person-actions-host") as TestHost;
	host.sharing = sharing as unknown as SharingPort;
	host.event = overrides.event ?? { ...BASE_EVENT };
	host.user = overrides.user === undefined ? OWNER : overrides.user;
	host.people = overrides.people ?? [MEMBER_BEA];
	const addControllerSpy = vi.spyOn(host, "addController");
	host.attach(Ctor);
	document.body.append(host);
	await host.updateComplete;
	const actions = host.actions as PersonActionsControllerInstance;
	return { host, sharing, actions, addControllerSpy };
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("share-dialog.ts has fewer than 500 lines (HU-1309)", () => {
	expect(shareDialogSource.split("\n").length).toBeLessThan(500);
});

test("registers as a Lit ReactiveController with clean initial state", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const { actions, addControllerSpy } = await mountHost(
		PersonActionsController,
	);

	expect(addControllerSpy).toHaveBeenCalledWith(actions);
	expect(actions.busy).toBe(false);
	expect(actions.error).toBe("");
	expect(actions.announcement).toBe("");
	expect(actions.confirmingKey).toBeUndefined();
	expect(actions.reinvite).toBeUndefined();
	expect(actions.undoCancel).toBeUndefined();
});

test("changeRole updates membership for a member, toggles busy and reloads", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const pendingWrite = deferred<string | undefined>();
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockReturnValue(pendingWrite.promise);
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
	});

	const task = actions.changeRole(MEMBER_BEA, "viewer");
	expect(actions.busy).toBe(true);
	expect(host.onStart).toHaveBeenCalledOnce();

	pendingWrite.resolve(undefined);
	await task;

	const [call] = sharing.updateEventMembership.mock.calls;
	expect(call?.[0]).toBe(BASE_EVENT.id);
	expect(call?.[1]).toEqual({
		memberIds: [OWNER.uid, MEMBER_BEA.uid],
		roles: { [MEMBER_BEA.uid]: "viewer" },
	});
	expect(call?.[2]).toBeUndefined();
	expect(actions.busy).toBe(false);
	expect(actions.error).toBe("");
	expect(host.reload).toHaveBeenCalledOnce();
});

test("changeRole updates a pending invitation via changeInviteRole and reloads", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const { host, sharing, actions } = await mountHost(PersonActionsController, {
		people: [PENDING_CARL],
	});

	await actions.changeRole(PENDING_CARL, "viewer");

	expect(sharing.changeInviteRole).toHaveBeenCalledWith(
		PENDING_CARL.key,
		"viewer",
	);
	expect(sharing.updateEventMembership).not.toHaveBeenCalled();
	expect(actions.busy).toBe(false);
	expect(actions.error).toBe("");
	expect(host.reload).toHaveBeenCalledOnce();
});

test("changeRole reports an error and still reloads when the write fails", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockRejectedValue(new Error("denied"));
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
	});

	await actions.changeRole(MEMBER_BEA, "viewer");

	expect(actions.error).toBe(
		"The change could not be saved. Please try again.",
	);
	expect(actions.busy).toBe(false);
	expect(host.reload).toHaveBeenCalledOnce();
});

test("askRemove focuses cancel and cancelRemove restores focus to the person's trigger", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const { host, actions } = await mountHost(PersonActionsController);

	actions.askRemove(MEMBER_BEA);
	await host.updateComplete;

	expect(actions.confirmingKey).toBe(MEMBER_BEA.key);
	expect(host.shadowRoot?.activeElement?.getAttribute("data-action")).toBe(
		"cancel-remove",
	);

	actions.cancelRemove(MEMBER_BEA);
	await host.updateComplete;

	expect(actions.confirmingKey).toBeUndefined();
	expect(host.shadowRoot?.activeElement?.getAttribute("data-person")).toBe(
		MEMBER_BEA.key,
	);
});

test("confirmRemove removes with tombstone, announces, stores reinvite and moves focus once gone", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockResolvedValue("bea@example.com");
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
	});
	host.reload.mockImplementation(async () => {
		host.people = [];
		host.requestUpdate();
		await host.updateComplete;
	});

	actions.askRemove(MEMBER_BEA);
	await host.updateComplete;
	await actions.confirmRemove(MEMBER_BEA);

	expect(sharing.updateEventMembership).toHaveBeenCalledWith(
		BASE_EVENT.id,
		{ memberIds: [OWNER.uid], roles: {} },
		MEMBER_BEA.uid,
	);
	expect(actions.confirmingKey).toBeUndefined();
	expect(actions.announcement).toBe(
		"Access removed for Bea. They are not notified.",
	);
	expect(actions.reinvite).toEqual({
		uid: MEMBER_BEA.uid,
		role: "editor",
		email: "bea@example.com",
	});
	await vi.waitFor(() =>
		expect(host.shadowRoot?.activeElement?.tagName).toBe("H3"),
	);
});

test("confirmRemove announces nothing and offers no reinvite when the write fails", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockRejectedValue(new Error("denied"));
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
	});

	await actions.confirmRemove(MEMBER_BEA);

	expect(actions.error).toBe(
		"The change could not be saved. Please try again.",
	);
	expect(actions.announcement).toBe("");
	expect(actions.reinvite).toBeUndefined();
	expect(actions.busy).toBe(false);
	expect(host.reload).toHaveBeenCalledOnce();
});

test("reinviteRemoved restores the access offer and clears reinvite", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockResolvedValue("bea@example.com");
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
	});

	await actions.confirmRemove(MEMBER_BEA);
	host.event = { ...BASE_EVENT, memberIds: [OWNER.uid], roles: {} };
	await actions.reinviteRemoved();

	expect(sharing.restoreAccessOffer).toHaveBeenCalledWith(
		BASE_EVENT.id,
		MEMBER_BEA.uid,
		"editor",
		{ invitedByName: "Ana", inviteeEmail: "bea@example.com" },
	);
	expect(actions.reinvite).toBeUndefined();
	expect(actions.announcement).toBe("Invitation sent again.");
	expect(actions.error).toBe("");
});

test("reinviteRemoved refuses without calling the port when at guest capacity", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockResolvedValue("bea@example.com");
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
	});

	await actions.confirmRemove(MEMBER_BEA);
	host.event = {
		...BASE_EVENT,
		memberIds: [OWNER.uid, ...Array.from({ length: 20 }, (_, i) => `g${i}`)],
	};
	await actions.reinviteRemoved();

	expect(sharing.restoreAccessOffer).not.toHaveBeenCalled();
	expect(actions.error).toBe("This plan has reached its limit of guests.");
});

test("cancelInvite revokes the invite, announces, stores undoCancel and moves focus", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const { host, sharing, actions } = await mountHost(PersonActionsController, {
		people: [PENDING_CARL],
	});
	const trigger = host.shadowRoot?.querySelector<HTMLElement>(
		"wa-dropdown [slot=trigger]",
	);
	trigger?.focus();
	host.reload.mockImplementation(async () => {
		host.people = [];
		host.requestUpdate();
		await host.updateComplete;
	});

	await actions.cancelInvite(PENDING_CARL);

	expect(sharing.revokeInvite).toHaveBeenCalledWith(PENDING_CARL.key);
	expect(actions.announcement).toBe("The invitation to Carl was cancelled.");
	expect(actions.undoCancel).toEqual({
		uid: PENDING_CARL.uid,
		email: PENDING_CARL.email,
		role: PENDING_CARL.role,
	});
	await vi.waitFor(() =>
		expect(host.shadowRoot?.activeElement?.tagName).toBe("H3"),
	);
});

test("undoCancelInvite recreates the invitation and clears undoCancel", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const { sharing, actions } = await mountHost(PersonActionsController, {
		people: [PENDING_CARL],
	});

	await actions.cancelInvite(PENDING_CARL);
	await actions.undoCancelInvite();

	expect(sharing.inviteToEvent).toHaveBeenCalledWith({
		eventId: BASE_EVENT.id,
		eventTitle: BASE_EVENT.title,
		inviteeEmail: PENDING_CARL.email,
		invitedBy: OWNER.uid,
		invitedByName: "Ana",
		role: PENDING_CARL.role,
		inviteeUid: PENDING_CARL.uid,
		eventStartDate: null,
		eventEndDate: null,
		eventAllDay: true,
		eventLocation: "",
	});
	expect(actions.undoCancel).toBeUndefined();
	expect(actions.announcement).toBe("Invitation restored.");
});

test("cancelInvite surfaces error and offers no undo when revokeInvite fails", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const sharing = fakeSharing();
	sharing.revokeInvite.mockRejectedValue(new Error("denied"));
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
		people: [PENDING_CARL],
	});

	await actions.cancelInvite(PENDING_CARL);

	expect(actions.error).toBe(
		"The change could not be saved. Please try again.",
	);
	expect(actions.announcement).toBe("");
	expect(actions.undoCancel).toBeUndefined();
	expect(host.reload).toHaveBeenCalledOnce();
});

test("withdrawOffer revokes the email offer and surfaces errors on failure", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const { host, sharing, actions } = await mountHost(PersonActionsController);

	await actions.withdrawOffer("MARKER_OFFER_HU1309");
	expect(sharing.revokeEmailOffer).toHaveBeenCalledWith("MARKER_OFFER_HU1309");
	expect(actions.error).toBe("");
	expect(host.reload).toHaveBeenCalledTimes(1);

	sharing.revokeEmailOffer.mockRejectedValueOnce(new Error("denied"));
	await actions.withdrawOffer("MARKER_OFFER_2_HU1309");
	expect(actions.error).toBe(
		"The change could not be saved. Please try again.",
	);
	expect(actions.busy).toBe(false);
	expect(host.reload).toHaveBeenCalledTimes(2);
});

test("ignores concurrent actions while another call is in flight", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const pending = deferred<string | undefined>();
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockReturnValue(pending.promise);
	const { actions } = await mountHost(PersonActionsController, { sharing });

	const first = actions.changeRole(MEMBER_BEA, "viewer");
	await actions.withdrawOffer("MARKER_OFFER_HU1309");
	await actions.cancelInvite(PENDING_CARL);

	expect(sharing.revokeEmailOffer).not.toHaveBeenCalled();
	expect(sharing.revokeInvite).not.toHaveBeenCalled();

	pending.resolve(undefined);
	await first;
	expect(actions.busy).toBe(false);
});

test("resets state and ignores late completion when the user changes mid-call", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const pending = deferred<string | undefined>();
	const sharing = fakeSharing();
	sharing.updateEventMembership.mockReturnValue(pending.promise);
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
	});

	const inFlight = actions.confirmRemove(MEMBER_BEA);
	expect(actions.busy).toBe(true);

	host.user = OTHER_USER;
	host.requestUpdate();
	await host.updateComplete;

	expect(actions.busy).toBe(false);

	pending.resolve("bea@example.com");
	await inFlight;

	expect(actions.announcement).toBe("");
	expect(actions.reinvite).toBeUndefined();
	expect(actions.error).toBe("");
	expect(host.reload).not.toHaveBeenCalled();
});

test("resets state and ignores late settlement when the host disconnects mid-call", async () => {
	await expect(
		import(/* @vite-ignore */ CONTROLLER_MODULE),
	).resolves.toHaveProperty("PersonActionsController");
	const { PersonActionsController } = (await import(
		/* @vite-ignore */ CONTROLLER_MODULE
	)) as PersonActionsModule;
	const pending = deferred<void>();
	const sharing = fakeSharing();
	sharing.revokeInvite.mockReturnValue(pending.promise);
	const { host, actions } = await mountHost(PersonActionsController, {
		sharing,
		people: [PENDING_CARL],
	});

	const inFlight = actions.cancelInvite(PENDING_CARL);
	expect(actions.busy).toBe(true);

	host.remove();
	expect(actions.busy).toBe(false);

	pending.reject(new Error("aborted"));
	await inFlight;

	expect(actions.error).toBe("");
	expect(actions.announcement).toBe("");
	expect(actions.undoCancel).toBeUndefined();
	expect(host.reload).not.toHaveBeenCalled();
});
