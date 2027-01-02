import { expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	PublicProfile,
	SharingPort,
} from "../../application/ports/sharing.js";
import type { StoredEvent } from "../../domain/event.js";
import { AccessList, toPeople } from "./access-list.js";

type ProfileWithUsername = PublicProfile & { username?: string };

const EVENT = {
	id: "event-1",
	userId: "owner-uid",
	roles: { "bea-uid": "editor" },
} as unknown as StoredEvent;

const INVITE = {
	id: "invite-1",
	eventId: EVENT.id,
	inviteeUid: "dan-uid",
	inviteeEmail: "dan@example.com",
	role: "editor",
} as const;

const PROFILES = new Map<string, PublicProfile>([
	["bea-uid", { displayName: "Bea", photoURL: "bea.png" }],
	["dan-uid", { displayName: "", photoURL: "dan.png" }],
]);

/** One row as `[key, uid, role, name, email, photoURL, pending]`. */
const row = (person: ReturnType<typeof toPeople>[number]) => [
	person.key,
	person.uid,
	person.role,
	person.name,
	person.email,
	person.photoURL,
	person.pending,
];

test("members come first, by name, without their address", () => {
	const people = toPeople(EVENT, ["bea-uid", "carl-uid"], [], PROFILES);

	expect(people.map(row)).toEqual([
		["bea-uid", "bea-uid", "editor", "Bea", "", "bea.png", false],
		["carl-uid", "carl-uid", "viewer", "Guest", "", "", false],
	]);
});

test("shows the username next to the name as «Name · @username», and keeps the name alone when there is no username (HU-1249)", () => {
	const profiles = new Map<string, ProfileWithUsername>([
		["bea-uid", { displayName: "Bea", photoURL: "bea.png", username: "bea" }],
		["dan-uid", { displayName: "Dan", photoURL: "dan.png", username: "dan" }],
		["empty-uid", { displayName: "Ana", photoURL: "", username: "" }],
	]);
	const event = {
		...EVENT,
		roles: {
			"bea-uid": "editor",
			"dan-uid": "viewer",
			"empty-uid": "viewer",
		},
	} as unknown as StoredEvent;
	const people = toPeople(
		event,
		["bea-uid", "dan-uid", "empty-uid"],
		[],
		profiles,
	);

	expect(people.map((person) => person.name)).toEqual([
		"Bea · @bea",
		"Dan · @dan",
		"Ana",
	]);
});

test("a pending offer is keyed by invitation and shows the typed address", () => {
	const people = toPeople(EVENT, ["carl-uid"], [INVITE], PROFILES);

	expect(people.map(row)).toEqual([
		["carl-uid", "carl-uid", "viewer", "Guest", "", "", false],
		[
			"invite-1",
			"dan-uid",
			"editor",
			"Guest",
			"dan@example.com",
			"dan.png",
			true,
		],
	]);
});

/** A controller over `pending` for the invitation query, and its host. */
function controller(
	pending: () => Promise<unknown[]>,
	connected = true,
	offers: () => Promise<unknown[]> = async () => [],
) {
	const sharing = {
		listPendingInvites: vi.fn(pending),
		listEmailOffers: vi.fn(offers),
		findProfiles: vi.fn().mockResolvedValue(PROFILES),
	};
	const host = { requestUpdate: vi.fn() };
	const event = { ...EVENT, memberIds: ["owner-uid", "bea-uid"] };
	const access = new AccessList(host, {
		getSharing: () =>
			connected ? (sharing as unknown as SharingPort) : undefined,
		getEvent: () => event,
		getUser: () => ({ uid: "owner-uid" }) as SessionUser,
	});
	access.reset();
	return { access, host, sharing };
}

test("reset empties the list, shows it loading and repaints", () => {
	const { access, host } = controller(async () => []);
	access.people = [{ pending: true } as never];
	access.incomplete = true;
	host.requestUpdate.mockClear();

	access.reset();

	expect([access.people, access.loading, access.incomplete]).toEqual([
		[],
		true,
		false,
	]);
	expect(host.requestUpdate).toHaveBeenCalledOnce();
});

test("load lists the guests, not the owner, and repaints twice", async () => {
	const { access, host, sharing } = controller(async () => [INVITE]);
	host.requestUpdate.mockClear();

	await access.load();

	expect(sharing.listPendingInvites).toHaveBeenCalledWith(
		"event-1",
		"owner-uid",
	);
	expect(sharing.findProfiles).toHaveBeenCalledWith(["bea-uid", "dan-uid"]);
	expect(access.people.map((person) => person.key)).toEqual([
		"bea-uid",
		"invite-1",
	]);
	expect([access.loading, access.incomplete]).toEqual([false, false]);
	expect(host.requestUpdate).toHaveBeenCalledTimes(2);
});

test("a failed pending query keeps the members and flags the list", async () => {
	const { access } = controller(() => Promise.reject(new Error("offline")));

	await access.load();

	expect(access.incomplete).toBe(true);
	expect(access.people.map((person) => person.key)).toEqual(["bea-uid"]);
});

test("load also lists the owner's email offers for the event (GH-192)", async () => {
	const offer = {
		id: "e_h",
		eventId: "event-1",
		inviteeEmail: "x@y.z",
		role: "viewer",
	};
	const { access, sharing } = controller(
		async () => [],
		true,
		async () => [offer],
	);
	await access.load();
	expect(sharing.listEmailOffers).toHaveBeenCalledWith("event-1", "owner-uid");
	expect(access.offers).toEqual([offer]);
	expect(access.incomplete).toBe(false);
});
test("a failed offers query flags the list as incomplete (GH-192)", async () => {
	const { access } = controller(
		async () => [],
		true,
		() => Promise.reject(new Error("offline")),
	);
	await access.load();
	expect(access.incomplete).toBe(true);
	expect(access.offers).toEqual([]);
});
test("a failed profiles lookup flags the load as failed instead of throwing", async () => {
	const { access, sharing } = controller(async () => []);
	sharing.findProfiles.mockRejectedValue(new Error("offline"));

	await expect(access.load()).resolves.toBeUndefined();

	expect([access.failed, access.loading]).toEqual([true, false]);
});

test("reports handled load failures with a fixed tag and no payload", async () => {
	const reportError = vi.fn();
	const sharing = {
		listPendingInvites: vi.fn().mockRejectedValue(new Error("a@b.c")),
		listEmailOffers: vi.fn().mockRejectedValue(new Error("a@b.c")),
		findProfiles: vi.fn().mockRejectedValue(new Error("offline")),
	};
	const access = new AccessList(
		{ requestUpdate: vi.fn() },
		{
			getSharing: () => sharing as unknown as SharingPort,
			getEvent: () => ({ ...EVENT, memberIds: ["owner-uid", "bea-uid"] }),
			getUser: () => ({ uid: "owner-uid" }) as SessionUser,
			reportError,
		},
	);
	await access.load();
	expect(reportError).toHaveBeenCalledTimes(3);
	for (const call of reportError.mock.calls)
		expect(call[1]).toBe("sharing-reload");
});

test("a later successful load clears the failure", async () => {
	const { access, sharing } = controller(async () => []);
	sharing.findProfiles.mockRejectedValueOnce(new Error("offline"));
	await access.load();

	await access.load();

	expect(access.failed).toBe(false);
});

test("without the contexts it stops loading instead of hanging", async () => {
	const { access, host, sharing } = controller(async () => [], false);
	host.requestUpdate.mockClear();

	await access.load();

	expect(sharing.listPendingInvites).not.toHaveBeenCalled();
	expect(access.loading).toBe(false);
	expect(host.requestUpdate).toHaveBeenCalledOnce();
});
