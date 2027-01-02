import type { FirebaseApp } from "firebase/app";
import type { Firestore } from "firebase/firestore";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	ReceivedInvite,
	SharingPort,
} from "../../application/ports/sharing.js";
import type { WriteRecorder } from "./sharing-adapter.js";

/** Never dereferenced for real: every SDK call this adapter makes is mocked. */
const FAKE_FIRESTORE = {} as Firestore;

/** Share-link tests reach the cloud functions, never Firestore directly. */
let app: FirebaseApp;
const initializeAppCheck = vi.fn(async () => {});
const ReCaptchaEnterpriseProvider = vi.fn();
const callable = vi.fn(async (_data: unknown) => ({ data: {} }));
const httpsCallable = vi.fn(() => callable);
const getFunctions = vi.fn(() => ({}));

vi.mock("firebase/app-check", () => ({
	initializeAppCheck,
	ReCaptchaEnterpriseProvider,
}));
vi.mock("firebase/functions", () => ({
	getFunctions,
	httpsCallable,
}));
vi.mock("../config.js", () => ({
	APP_CHECK_SITE_KEY: "MARKER_HU987_APP_CHECK",
	DATABASE_ID: "planu",
	localBackends: () => false,
	functionsEmulatorPort: () => undefined,
}));

// Same pattern as `event-repository.test.ts`: mock the SDK functions this
// module calls, so its decisions are tested without an emulator.

const docMock = vi.fn((_db: unknown, collection: string, id: string) => ({
	path: `${collection}/${id}`,
}));
const setDocMock = vi.fn();
const deleteDocMock = vi.fn();
const getDocMock = vi.fn();
const updateDocMock = vi.fn();
const batchUpdateMock = vi.fn();
const batchSetMock = vi.fn();
const batchDeleteMock = vi.fn();
const commitMock = vi.fn();
const onSnapshotMock = vi.fn();
const getDocsMock = vi.fn();
// What a transaction reads and writes goes through these, not through `getDoc`
// and `setDoc`: that is how the tests tell the two apart.
const txGetMock = vi.fn();
const txSetMock = vi.fn();
const runTransactionMock = vi.fn(
	async (_db: unknown, update: (tx: unknown) => Promise<unknown>) =>
		update({ get: txGetMock, set: txSetMock }),
);

vi.mock("firebase/firestore", () => ({
	runTransaction: runTransactionMock,
	doc: docMock,
	setDoc: setDocMock,
	deleteDoc: deleteDocMock,
	getDoc: getDocMock,
	updateDoc: updateDocMock,
	onSnapshot: onSnapshotMock,
	serverTimestamp: () => "SERVER_TIME",
	Timestamp: {
		fromMillis: (millis: number) => ({ millis }),
		fromDate: (date: Date) => ({ date }),
	},
	arrayUnion: (value: string) => ({ arrayUnion: value }),
	writeBatch: () => ({
		update: batchUpdateMock,
		set: batchSetMock,
		delete: batchDeleteMock,
		commit: commitMock,
	}),
	collection: (_db: unknown, path: string) => ({ path }),
	query: (from: unknown, ...clauses: unknown[]) => ({ from, clauses }),
	where: (...clause: unknown[]) => clause,
	getDocs: getDocsMock,
}));

beforeEach(() => {
	app = { name: "[DEFAULT]" } as FirebaseApp;
	initializeAppCheck.mockClear();
	ReCaptchaEnterpriseProvider.mockClear();
	callable.mockClear();
	httpsCallable.mockClear();
	getFunctions.mockClear();
});

const adapterModule = await import("./sharing-adapter.js");
/** Nothing here reaches a callable, so the app is never dereferenced. */
const createSharingAdapter = (
	firestore: Firestore,
	record?: Parameters<typeof adapterModule.createSharingAdapter>[2],
) => adapterModule.createSharingAdapter({} as FirebaseApp, firestore, record);
const directory = await import("../firestore-schema/user-directory.js");
const hashOf = () => directory.emailHash("guest@example.com");

/** The owner's offers for the event; the adapter picks the address's one. */
const offerQuery = (eventId: string) => ({
	from: { path: "eventInvitesByEmail" },
	clauses: [
		["invitedBy", "==", "owner-uid"],
		["eventId", "==", eventId],
	],
});

/** That event's offers: the guest's, behind a decoy to another address. */
async function offersOf(eventId: string) {
	const offer = { path: `eventInvitesByEmail/${eventId}_${await hashOf()}` };
	const decoy = { path: `eventInvitesByEmail/${eventId}_other` };
	const docs = [decoy, offer].map((ref) => ({
		id: ref.path.split("/")[1],
		ref,
	}));
	getDocsMock.mockResolvedValue({ docs });
	return offer;
}

describe("publishDirectoryEntry()", () => {
	const VERIFIED_USER: SessionUser = {
		uid: "ana-uid",
		email: "ana@example.com",
		displayName: "Ana",
		photoURL: null,
		emailVerified: true,
		provider: "password",
	};

	const recordMock = vi.fn();
	const adapter = createSharingAdapter(FAKE_FIRESTORE, recordMock);

	beforeEach(() => {
		docMock.mockClear();
		setDocMock.mockReset();
		recordMock.mockClear();
	});

	test("does nothing without a verified email, and records nothing", async () => {
		setDocMock.mockResolvedValue(undefined);

		await adapter.publishDirectoryEntry({
			...VERIFIED_USER,
			emailVerified: false,
		});

		expect(setDocMock).not.toHaveBeenCalled();
		expect(recordMock).not.toHaveBeenCalled();
	});

	test("writes the directory entry and the public profile", async () => {
		setDocMock.mockResolvedValue(undefined);

		await adapter.publishDirectoryEntry(VERIFIED_USER);

		const { emailHash } = await import("../firestore-schema/user-directory.js");
		const hash = await emailHash(VERIFIED_USER.email as string);
		expect(setDocMock).toHaveBeenCalledTimes(2);
		expect(setDocMock).toHaveBeenCalledWith(
			{ path: `userDirectory/${hash}` },
			{ uid: VERIFIED_USER.uid, displayName: "Ana", photoURL: "" },
		);
		expect(setDocMock).toHaveBeenCalledWith(
			{ path: `userProfiles/${VERIFIED_USER.uid}` },
			{ displayName: "Ana", photoURL: "" },
			{ merge: true },
		);
	});

	test("a failed write still rejects, for the caller to swallow", async () => {
		const failed = new Error("quota exceeded");
		setDocMock.mockRejectedValue(failed);

		await expect(adapter.publishDirectoryEntry(VERIFIED_USER)).rejects.toBe(
			failed,
		);
	});

	test("records a write that throws before it is sent", async () => {
		const invalid = new Error("invalid data");
		setDocMock.mockImplementation(() => {
			throw invalid;
		});
		await expect(adapter.publishDirectoryEntry(VERIFIED_USER)).rejects.toBe(
			invalid,
		);
		expect(recordMock).toHaveBeenCalledWith(
			"publishDirectoryEntry",
			"failure",
			invalid,
		);
	});

	test("records a success, and a rule denial apart from other failures", async () => {
		setDocMock.mockResolvedValue(undefined);
		await adapter.publishDirectoryEntry(VERIFIED_USER);
		expect(recordMock).toHaveBeenLastCalledWith(
			"publishDirectoryEntry",
			"success",
		);

		const denied = Object.assign(new Error("denied"), {
			code: "permission-denied",
		});
		setDocMock.mockRejectedValue(denied);
		await adapter.publishDirectoryEntry(VERIFIED_USER).catch(() => {});
		expect(recordMock).toHaveBeenLastCalledWith(
			"publishDirectoryEntry",
			"permission-denied",
			denied,
		);
	});
});

type CalendarLinkAdapterModule = {
	createCalendarLinkAdapter: (app: FirebaseApp) => {
		create: () => Promise<{
			url: string;
			webcalUrl: string;
			expiresAt: string;
		}>;
		status: () => Promise<{
			active: boolean;
			createdAt?: string;
			expiresAt?: string;
		}>;
		revoke: () => Promise<{ revoked: boolean }>;
	};
};

function fakeApp(projectId = "MARKER_PROJECT_HU1417"): FirebaseApp {
	return { name: "[DEFAULT]", options: { projectId } } as FirebaseApp;
}

describe("createCalendarLinkAdapter", () => {
	test("exposes create, status and revoke operations", async () => {
		// Criterion: web port offers create, status and revoke of the calendar link.
		expect(adapterModule).toHaveProperty("createCalendarLinkAdapter");
		const mod = adapterModule as unknown as CalendarLinkAdapterModule;
		const adapter = mod.createCalendarLinkAdapter(fakeApp());
		expect(typeof adapter.create).toBe("function");
		expect(typeof adapter.status).toBe("function");
		expect(typeof adapter.revoke).toBe("function");
	});

	test("calls calendar link functions in europe-west1 after App Check starts", async () => {
		// Criterion: adapter calls createCalendarLink, getCalendarLinkStatus and revokeCalendarLink in europe-west1 after App Check starts.
		expect(adapterModule).toHaveProperty("createCalendarLinkAdapter");
		callable
			.mockResolvedValueOnce({
				data: {
					token: ["MARKER", "FEED", "HU1417"].join("_"),
					expiresAt: "2027-02-01T00:00:00Z",
				},
			})
			.mockResolvedValueOnce({
				data: {
					active: true,
					createdAt: "2027-01-01T00:00:00Z",
					expiresAt: "2027-02-01T00:00:00Z",
				},
			})
			.mockResolvedValueOnce({ data: { revoked: true } });

		const mod = adapterModule as unknown as CalendarLinkAdapterModule;
		const adapter = mod.createCalendarLinkAdapter(fakeApp());
		await adapter.create();
		await adapter.status();
		await adapter.revoke();

		expect(initializeAppCheck).toHaveBeenCalled();
		expect(getFunctions).toHaveBeenCalledWith(
			expect.objectContaining({ name: "[DEFAULT]" }),
			"europe-west1",
		);
		const calledNames = httpsCallable.mock.calls.map(
			(call) => (call as unknown[])[1],
		);
		expect(calledNames).toEqual([
			"createCalendarLink",
			"getCalendarLinkStatus",
			"revokeCalendarLink",
		]);
		expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
			callable.mock.invocationCallOrder[0] ?? 0,
		);
	});

	test("create returns https feed address, webcal form and expiry without exposing the token value beyond the URL", async () => {
		// Criterion: create returns https feed address, webcal form and expiry; token is never stored or logged.
		expect(adapterModule).toHaveProperty("createCalendarLinkAdapter");
		const feedValue = "MARKER_FEED_HU1417";
		const expiresAt = "2027-02-01T00:00:00.000Z";
		callable.mockResolvedValueOnce({ data: { token: feedValue, expiresAt } });
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		try {
			const mod = adapterModule as unknown as CalendarLinkAdapterModule;
			const adapter = mod.createCalendarLinkAdapter(fakeApp("planu-app"));
			const result = await adapter.create();

			const expectedHttps = `https://europe-west1-planu-app.cloudfunctions.net/calendarFeed?token=${feedValue}`;
			expect(result).toEqual({
				url: expectedHttps,
				webcalUrl: `webcal://europe-west1-planu-app.cloudfunctions.net/calendarFeed?token=${feedValue}`,
				expiresAt,
			});

			const logged = [
				...errorSpy.mock.calls,
				...warnSpy.mock.calls,
				...infoSpy.mock.calls,
				...logSpy.mock.calls,
			].flatMap((call) => call.map(String));
			expect(logged.some((entry) => entry.includes(feedValue))).toBe(false);
		} finally {
			errorSpy.mockRestore();
			warnSpy.mockRestore();
			infoSpy.mockRestore();
			logSpy.mockRestore();
		}
	});

	test("tells a daily limit apart from other failures", async () => {
		// Criterion: daily limit (resource-exhausted) is told apart from other failures.
		expect(adapterModule).toHaveProperty("createCalendarLinkAdapter");
		const mod = adapterModule as unknown as CalendarLinkAdapterModule;
		const adapter = mod.createCalendarLinkAdapter(fakeApp());

		const dailyLimit = Object.assign(new Error("quota"), {
			code: "functions/resource-exhausted",
		});
		callable.mockRejectedValueOnce(dailyLimit);
		await expect(adapter.create()).rejects.toMatchObject({
			kind: "daily-limit",
		});

		const other = Object.assign(new Error("boom"), {
			code: "functions/internal",
		});
		callable.mockRejectedValueOnce(other);
		await expect(adapter.create()).rejects.toBe(other);
	});
});

describe("listEmailOffers() and revokeEmailOffer() (GH-192)", () => {
	test("lists the owner's offers for the event, and withdraws one", async () => {
		const offer = {
			eventId: "event-1",
			inviteeEmail: "guest@example.com",
			role: "editor",
		};
		getDocsMock.mockResolvedValue({
			docs: [{ id: "event-1_abc", data: () => offer }],
		});
		const sharing = createSharingAdapter(FAKE_FIRESTORE);

		expect(await sharing.listEmailOffers("event-1", "owner-uid")).toEqual([
			{ id: "event-1_abc", ...offer },
		]);
		expect(getDocsMock).toHaveBeenCalledWith(offerQuery("event-1"));

		await sharing.revokeEmailOffer("event-1_abc");
		expect(deleteDocMock).toHaveBeenCalledWith({
			path: "eventInvitesByEmail/event-1_abc",
		});
	});
});

describe("offerInviteByEmail()", () => {
	const adapter = createSharingAdapter(FAKE_FIRESTORE);
	const OFFER = {
		eventId: "e1",
		eventTitle: "Concert",
		inviteeEmail: " NewComer@Example.com",
		invitedBy: "owner-uid",
		invitedByName: "Ana",
		role: "viewer" as const,
	};

	const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

	beforeEach(() => {
		setDocMock.mockReset();
		deleteDocMock.mockReset();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(NOW);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	async function offerPath() {
		const { emailHash } = await import("../firestore-schema/user-directory.js");
		return `eventInvitesByEmail/e1_${await emailHash("newcomer@example.com")}`;
	}

	test("writes the offer at its deterministic id, with a normalised email and its hash", async () => {
		setDocMock.mockResolvedValue(undefined);

		await adapter.offerInviteByEmail(OFFER);

		expect(setDocMock).toHaveBeenCalledExactlyOnceWith(
			{ path: await offerPath() },
			{
				...OFFER,
				inviteeEmail: "newcomer@example.com",
				emailHash: await directory.emailHash("newcomer@example.com"),
				createdAt: "SERVER_TIME",
				expiresAt: { millis: NOW + 30 * 24 * 60 * 60 * 1000 },
			},
		);
		expect(deleteDocMock).not.toHaveBeenCalled();
	});

	test("re-offering replaces the existing offer: delete, then write again", async () => {
		setDocMock
			.mockRejectedValueOnce(new Error("permission-denied"))
			.mockResolvedValueOnce(undefined);
		deleteDocMock.mockResolvedValue(undefined);

		await adapter.offerInviteByEmail(OFFER);

		expect(deleteDocMock).toHaveBeenCalledExactlyOnceWith({
			path: await offerPath(),
		});
		expect(setDocMock).toHaveBeenCalledTimes(2);
	});

	test("with nothing to replace, the original failure stands", async () => {
		const denied = new Error("permission-denied");
		setDocMock.mockRejectedValue(denied);
		deleteDocMock.mockRejectedValue(new Error("not found"));

		await expect(adapter.offerInviteByEmail(OFFER)).rejects.toBe(denied);
		expect(setDocMock).toHaveBeenCalledTimes(1);
	});
});

describe("inviteToEvent()", () => {
	const adapter = createSharingAdapter(FAKE_FIRESTORE);
	const AN_OFFER = {
		eventId: "an-event",
		eventTitle: "Concert",
		inviteeUid: "guest-uid",
		inviteeEmail: "guest@example.com",
		invitedBy: "owner-uid",
		invitedByName: "Ana",
		role: "viewer" as const,
	};

	function existing(data?: Record<string, unknown>) {
		getDocMock.mockResolvedValue({ exists: () => !!data, data: () => data });
	}

	function written() {
		return batchSetMock.mock.calls[0]?.[1] as Record<string, unknown>;
	}

	beforeEach(() => {
		getDocMock.mockReset();
		batchSetMock.mockReset();
		batchDeleteMock.mockReset();
		commitMock.mockReset().mockResolvedValue(undefined);
		getDocsMock.mockReset().mockResolvedValue({ docs: [] });
	});

	test("spends the owner's email offer to that address in the same batch (GH-147)", async () => {
		existing();
		const offer = await offersOf("an-event");

		await adapter.inviteToEvent(AN_OFFER);

		expect(getDocsMock).toHaveBeenCalledExactlyOnceWith(offerQuery("an-event"));
		expect(batchDeleteMock).toHaveBeenCalledExactlyOnceWith(offer);
		expect(batchSetMock).toHaveBeenCalledOnce();
		expect(commitMock).toHaveBeenCalledOnce();
	});

	test("with no such offer, deletes nothing: a missing one would deny the batch", async () => {
		existing();
		await adapter.inviteToEvent(AN_OFFER);
		expect(batchDeleteMock).not.toHaveBeenCalled();
		expect(commitMock).toHaveBeenCalledOnce();
	});

	test("with a pending invitation already there, reuses its stored createdAt", async () => {
		// `ownerEditsWhilePending()` pins `createdAt`: a fresh one denies retries.
		const storedCreatedAt = { seconds: 1700000000, nanoseconds: 0 };
		existing({ status: "pending", createdAt: storedCreatedAt });

		await adapter.inviteToEvent({ ...AN_OFFER, role: "editor" });

		expect(written()["createdAt"]).toBe(storedCreatedAt);
		expect(written()["role"]).toBe("editor");
	});

	test("with none or a decided one, sends a fresh createdAt, pending and undecided", async () => {
		// `ownerReoffers()` pins `createdAt` to `request.time` here too.
		const spent = { seconds: 1, nanoseconds: 0 };
		for (const status of [undefined, "accepted", "declined"]) {
			existing(status ? { status, createdAt: spent } : undefined);
			batchSetMock.mockClear();

			await adapter.inviteToEvent(AN_OFFER);

			expect(written()).toMatchObject({
				createdAt: "SERVER_TIME",
				status: "pending",
				decidedAt: null,
			});
		}
	});
});

describe("acceptInvite()", () => {
	beforeEach(() => {
		batchUpdateMock.mockReset();
		commitMock.mockReset().mockResolvedValue(undefined);
	});

	test("joins the event and marks the invitation accepted in one batch", async () => {
		await createSharingAdapter(FAKE_FIRESTORE).acceptInvite({
			id: "e1_guest",
			eventId: "e1",
			eventTitle: "Concert",
			inviteeUid: "guest",
			invitedByName: "Ana",
			role: "editor",
		});

		expect(batchUpdateMock.mock.calls).toEqual([
			[
				{ path: "events/e1" },
				{
					memberIds: { arrayUnion: "guest" },
					"roles.guest": "editor",
					updatedBy: "guest",
				},
			],
			[
				{ path: "eventInvites/e1_guest" },
				{ status: "accepted", decidedAt: "SERVER_TIME" },
			],
		]);
		expect(commitMock).toHaveBeenCalledOnce();
		const lastUpdate = Math.max(...batchUpdateMock.mock.invocationCallOrder);
		expect(commitMock.mock.invocationCallOrder[0]).toBeGreaterThan(lastUpdate);
	});

	test("spends the invitee's own email offer when there is one (GH-147)", async () => {
		const offer = { path: `eventInvitesByEmail/e1_${await hashOf()}` };
		const invite = {
			id: "e1_guest",
			eventId: "e1",
			eventTitle: "Concert",
			inviteeUid: "guest",
			invitedByName: "Ana",
			role: "viewer" as const,
		};
		const adapter = createSharingAdapter(FAKE_FIRESTORE);
		for (const exists of [true, false]) {
			getDocMock
				.mockReset()
				.mockResolvedValue({ exists: () => exists, ref: offer });
			batchDeleteMock.mockReset();
			await adapter.acceptInvite(invite, " Guest@Example.com");
			expect(getDocMock).toHaveBeenCalledExactlyOnceWith(offer);
			expect(batchDeleteMock.mock.calls).toEqual(exists ? [[offer]] : []);
		}
	});
});

describe("declineInvite()", () => {
	test("marks it declined and keeps the record", async () => {
		updateDocMock.mockReset().mockResolvedValue(undefined);

		await createSharingAdapter(FAKE_FIRESTORE).declineInvite("e1_guest");

		expect(updateDocMock).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventInvites/e1_guest" },
			{ status: "declined", decidedAt: "SERVER_TIME" },
		);
	});
});

describe("updateEventMembership()", () => {
	const adapter = createSharingAdapter(FAKE_FIRESTORE);
	const MEMBERSHIP = { memberIds: ["owner-uid"], roles: {} };

	beforeEach(() => {
		getDocMock.mockReset();
		batchUpdateMock.mockReset();
		batchDeleteMock.mockReset();
		batchSetMock.mockReset();
		commitMock.mockReset().mockResolvedValue(undefined);
		getDocsMock.mockReset();
	});

	/** The record at `eventInvites/…`, and the event naming its owner. */
	const reads = (record: object | undefined) =>
		getDocMock.mockImplementation(async (ref: { path: string }) => ({
			data: () =>
				ref.path.startsWith("events/") ? { userId: "owner-uid" } : record,
		}));

	test("removing a guest leaves a tombstone in the same batch (ADR 0015)", async () => {
		reads({ invitedBy: "owner-uid" });

		await adapter.updateEventMembership("e1", MEMBERSHIP, "guest");

		expect(batchSetMock).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventInvites/e1_guest" },
			{
				eventId: "e1",
				inviteeUid: "guest",
				invitedBy: "owner-uid",
				status: "removed",
				decidedAt: "SERVER_TIME",
			},
		);
		expect(commitMock).toHaveBeenCalledOnce();
	});

	test("removing a guest also spends the owner's email offer to them (GH-147)", async () => {
		reads({ inviteeEmail: "Guest@Example.com", invitedBy: "owner-uid" });
		const offer = await offersOf("e1");

		await adapter.updateEventMembership("e1", MEMBERSHIP, "guest");

		expect(getDocMock).toHaveBeenCalledWith({
			path: "eventInvites/e1_guest",
		});
		// The address on the record, normalised: not the owner's, not another.
		expect(getDocsMock).toHaveBeenCalledExactlyOnceWith(offerQuery("e1"));
		expect(batchUpdateMock).toHaveBeenCalledExactlyOnceWith(
			{ path: "events/e1" },
			expect.objectContaining(MEMBERSHIP),
		);
		expect(batchDeleteMock).toHaveBeenCalledExactlyOnceWith(offer);
		expect(commitMock).toHaveBeenCalledOnce();
	});

	test("with no record, no address on it, or no removal, only the membership moves", async () => {
		getDocsMock.mockResolvedValue({ docs: [] });
		const noAddress = [
			undefined,
			{ invitedBy: "owner-uid" },
			{ invitedBy: "owner-uid", inviteeEmail: "" },
		];
		for (const data of noAddress) {
			reads(data);
			await adapter.updateEventMembership("e1", MEMBERSHIP, "guest");
		}
		batchSetMock.mockClear();
		await adapter.updateEventMembership("e1", MEMBERSHIP);

		expect(getDocsMock).not.toHaveBeenCalled();
		expect(batchDeleteMock).not.toHaveBeenCalled();
		expect(batchSetMock).not.toHaveBeenCalled();
		expect(commitMock).toHaveBeenCalledTimes(4);
	});

	test("hands back the address it read off the record, so a re-offer can reuse it", async () => {
		getDocsMock.mockResolvedValue({ docs: [] });
		reads({ inviteeEmail: "Guest@Example.com", invitedBy: "owner-uid" });
		expect(await adapter.updateEventMembership("e1", MEMBERSHIP, "guest")).toBe(
			"Guest@Example.com",
		);

		reads({ invitedBy: "owner-uid" });
		expect(
			await adapter.updateEventMembership("e1", MEMBERSHIP, "guest"),
		).toBeUndefined();
		expect(
			await adapter.updateEventMembership("e1", MEMBERSHIP),
		).toBeUndefined();
	});
});

describe("when and where, copied onto the offer (GH-791)", () => {
	const adapter = createSharingAdapter(FAKE_FIRESTORE);
	const START = new Date(2027, 0, 5, 18, 0);
	const END = new Date(2027, 0, 5, 21, 0);
	const DETAILS = {
		eventStartDate: START,
		eventEndDate: END,
		eventAllDay: false,
		eventLocation: "Plaza Mayor",
	};
	const STORED = {
		eventStartDate: { date: START },
		eventEndDate: { date: END },
		eventAllDay: false,
		eventLocation: "Plaza Mayor",
	};
	const BASE = {
		eventId: "e1",
		eventTitle: "Cabalgata",
		inviteeEmail: "guest@example.com",
		invitedBy: "owner-uid",
		invitedByName: "Ana",
		role: "viewer" as const,
	};

	beforeEach(() => {
		getDocMock.mockReset().mockResolvedValue({ exists: () => false });
		getDocsMock.mockReset().mockResolvedValue({ docs: [] });
		batchSetMock.mockReset();
		setDocMock.mockReset().mockResolvedValue(undefined);
		commitMock.mockReset().mockResolvedValue(undefined);
	});

	test("an invitation by uid carries the event's dates and place", async () => {
		await adapter.inviteToEvent({ ...BASE, ...DETAILS, inviteeUid: "guest" });

		expect(batchSetMock.mock.calls[0]?.[1]).toMatchObject(STORED);
	});

	test("an offer by email carries them too, so the claim can copy them", async () => {
		await adapter.offerInviteByEmail({ ...BASE, ...DETAILS });

		expect(setDocMock.mock.calls[0]?.[1]).toMatchObject(STORED);
	});

	test("an event with no date stores null dates; no place, no place field", async () => {
		await adapter.inviteToEvent({
			...BASE,
			inviteeUid: "guest",
			eventStartDate: null,
			eventEndDate: null,
			eventAllDay: true,
			eventLocation: "",
		});

		const written = batchSetMock.mock.calls[0]?.[1];
		expect(written).toMatchObject({
			eventStartDate: null,
			eventEndDate: null,
			eventAllDay: true,
		});
		expect(written).not.toHaveProperty("eventLocation");
	});

	test("without details, as older callers send, writes none of the fields", async () => {
		await adapter.inviteToEvent({ ...BASE, inviteeUid: "guest" });

		const written = batchSetMock.mock.calls[0]?.[1];
		for (const key of Object.keys(STORED)) {
			expect(written).not.toHaveProperty(key);
		}
	});

	test("the invitee's listener reads them back as dates", () => {
		onSnapshotMock.mockReset().mockReturnValue(() => {});
		const onChange = vi.fn();
		adapter.watchReceivedInvites("guest", onChange);
		const onNext = onSnapshotMock.mock.calls[0]?.[1] as (s: unknown) => void;
		const ts = (date: Date) => ({ toDate: () => date });

		onNext({
			docs: [
				{
					id: "e1_guest",
					data: () => ({
						...BASE,
						eventStartDate: ts(START),
						eventEndDate: ts(END),
						eventAllDay: false,
						eventLocation: "Plaza Mayor",
					}),
				},
				{ id: "e2_guest", data: () => ({ eventStartDate: null }) },
			],
		});

		const [withDetails, without] = onChange.mock.calls[0]?.[0] ?? [];
		expect(withDetails).toMatchObject(DETAILS);
		expect(without.eventStartDate).toBeNull();
		expect(without).not.toHaveProperty("eventLocation");
	});

	test("restoring access copies them from the event it reads", async () => {
		const startTs = { seconds: 1 };
		txGetMock.mockReset().mockImplementation(async (ref: { path: string }) => ({
			data: () =>
				ref.path.startsWith("events/")
					? {
							userId: "owner-uid",
							title: "Cabalgata",
							startDate: startTs,
							endDate: null,
							allDay: true,
							location: "Plaza Mayor",
						}
					: { status: "removed" },
		}));
		txSetMock.mockReset();

		await adapter.restoreAccessOffer("e1", "guest", "viewer", {
			invitedByName: "Ana",
		});

		expect(txSetMock.mock.calls[0]?.[1]).toMatchObject({
			eventStartDate: startTs,
			eventEndDate: null,
			eventAllDay: true,
			eventLocation: "Plaza Mayor",
		});
	});
});

describe("restoreAccessOffer()", () => {
	const adapter = createSharingAdapter(FAKE_FIRESTORE);
	const DETAILS = { invitedByName: "Ana", inviteeEmail: "guest@example.com" };

	beforeEach(() => {
		getDocMock.mockReset();
		setDocMock.mockReset().mockResolvedValue(undefined);
		txGetMock.mockReset();
		txSetMock.mockReset();
		runTransactionMock.mockClear();
		batchSetMock.mockReset();
		batchUpdateMock.mockReset();
		batchDeleteMock.mockReset();
		commitMock.mockReset().mockResolvedValue(undefined);
	});

	const reads = (status: string | undefined) =>
		txGetMock.mockImplementation(async (ref: { path: string }) => ({
			data: () =>
				ref.path.startsWith("events/")
					? { userId: "owner-uid", title: "Concert" }
					: status && { status },
		}));

	test("turns the tombstone back into a pending offer with the role it was given", async () => {
		reads("removed");

		await adapter.restoreAccessOffer("e1", "guest", "editor", DETAILS);

		expect(txSetMock).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventInvites/e1_guest" },
			{
				eventId: "e1",
				eventTitle: "Concert",
				inviteeUid: "guest",
				inviteeEmail: "guest@example.com",
				invitedBy: "owner-uid",
				invitedByName: "Ana",
				role: "editor",
				status: "pending",
				createdAt: "SERVER_TIME",
				decidedAt: null,
				// An event with no dates, as read (GH-791).
				eventStartDate: null,
				eventEndDate: null,
				eventAllDay: true,
			},
		);
		// An offer, never a membership and never an offer by email.
		expect(batchUpdateMock).not.toHaveBeenCalled();
		expect(batchSetMock).not.toHaveBeenCalled();
	});

	test("leaves out an address it was never given", async () => {
		reads("removed");

		await adapter.restoreAccessOffer("e1", "guest", "viewer", {
			invitedByName: "Ana",
		});

		expect(txSetMock.mock.calls[0]?.[1]).not.toHaveProperty("inviteeEmail");
	});

	test("reads and writes in one transaction, never around it", async () => {
		reads("removed");

		await adapter.restoreAccessOffer("e1", "guest", "viewer", DETAILS);

		// A check followed by a plain write could overwrite a decision made in
		// between (`ownerReoffers()` accepts overwriting accepted records).
		expect(runTransactionMock).toHaveBeenCalledTimes(1);
		expect(txGetMock).toHaveBeenCalledTimes(2);
		expect(getDocMock).not.toHaveBeenCalled();
		expect(setDocMock).not.toHaveBeenCalled();
	});

	test.each(["pending", "accepted", undefined])(
		"writes nothing when the record is %s, not a tombstone",
		async (status) => {
			reads(status);

			await expect(
				adapter.restoreAccessOffer("e1", "guest", "viewer", DETAILS),
			).rejects.toThrow();
			expect(txSetMock).not.toHaveBeenCalled();
			expect(setDocMock).not.toHaveBeenCalled();
		},
	);
});

describe("watchReceivedInvites()", () => {
	test("listens to the user's pending invitations and maps each row", () => {
		const unsubscribe = () => {};
		onSnapshotMock.mockReset().mockReturnValue(unsubscribe);
		const onChange = vi.fn();
		const adapter = createSharingAdapter(FAKE_FIRESTORE);

		expect(adapter.watchReceivedInvites("guest", onChange)).toBe(unsubscribe);
		const [listened, onNext] = onSnapshotMock.mock.calls[0] as [
			unknown,
			(snapshot: unknown) => void,
		];
		expect(listened).toEqual({
			from: { path: "eventInvites" },
			clauses: [
				["inviteeUid", "==", "guest"],
				["status", "==", "pending"],
			],
		});

		const row = (id: string, data: object) => ({ id, data: () => data });
		const e1 = {
			eventId: "e1",
			eventTitle: "Concert",
			inviteeUid: "guest",
			invitedByName: "Ana",
			role: "editor",
		};
		onNext({ docs: [row("e1_guest", e1), row("e2_guest", { role: "owner" })] });

		expect(onChange).toHaveBeenCalledExactlyOnceWith([
			{ id: "e1_guest", ...e1 },
			{
				id: "e2_guest",
				eventId: "",
				eventTitle: "",
				inviteeUid: "",
				invitedByName: "",
				role: "viewer",
			},
		]);
	});

	test("maps Firestore createdAt timestamps onto received invitations so the inbox can show the most recent first (HU-959)", () => {
		onSnapshotMock.mockReset().mockReturnValue(() => {});
		const onChange = vi.fn();
		const adapter = createSharingAdapter(FAKE_FIRESTORE);

		adapter.watchReceivedInvites("guest", onChange);
		const onNext = onSnapshotMock.mock.calls[0]?.[1] as (s: unknown) => void;
		const older = new Date(2027, 0, 1, 9, 0);
		const newer = new Date(2027, 0, 3, 18, 30);
		const ts = (date: Date) => ({ toDate: () => date });

		onNext({
			docs: [
				{
					id: "e1_guest",
					data: () => ({
						eventId: "e1",
						eventTitle: "Older",
						inviteeUid: "guest",
						invitedByName: "Ana",
						role: "viewer",
						createdAt: ts(older),
					}),
				},
				{
					id: "e2_guest",
					data: () => ({
						eventId: "e2",
						eventTitle: "Newer",
						inviteeUid: "guest",
						invitedByName: "Ana",
						role: "editor",
						createdAt: ts(newer),
					}),
				},
				{
					id: "e3_guest",
					data: () => ({
						eventId: "e3",
						eventTitle: "PendingTimestamp",
						inviteeUid: "guest",
						invitedByName: "Ana",
						role: "viewer",
						createdAt: null,
					}),
				},
			],
		});

		const received = (onChange.mock.calls[0]?.[0] ?? []) as {
			id: string;
			createdAt?: Date | null;
		}[];
		const byId = new Map(received.map((row) => [row.id, row]));
		expect(byId.get("e1_guest")?.createdAt).toEqual(older);
		expect(byId.get("e2_guest")?.createdAt).toEqual(newer);
		expect(byId.get("e3_guest")?.createdAt).toBeNull();
	});
});

describe("claimPendingOffers()", () => {
	const USER: SessionUser = {
		uid: "ana-uid",
		email: "Ana@Example.com",
		displayName: "Ana",
		photoURL: null,
		emailVerified: true,
		provider: "password",
	};
	const recordMock = vi.fn();
	const adapter = createSharingAdapter(FAKE_FIRESTORE, recordMock);

	/** An offer as the invitee's query returns it. */
	const offerRow = (eventId: string, extra: Record<string, unknown> = {}) => ({
		id: `${eventId}_hash`,
		ref: { path: `eventInvitesByEmail/${eventId}_hash` },
		data: () => ({
			eventId,
			eventTitle: `Title ${eventId}`,
			inviteeEmail: "ana@example.com",
			invitedBy: "owner-uid",
			invitedByName: "Owner",
			role: "editor",
			// Live by default: an offer past its date is skipped.
			expiresAt: { toMillis: () => Date.now() + 60_000 },
			...extra,
		}),
	});

	beforeEach(() => {
		batchSetMock.mockReset();
		batchDeleteMock.mockReset();
		commitMock.mockReset().mockResolvedValue(undefined);
		getDocsMock.mockReset();
		recordMock.mockClear();
	});

	test("does nothing without a verified email", async () => {
		const unverified = { ...USER, emailVerified: false };
		await expect(adapter.claimPendingOffers(unverified)).resolves.toBe(0);
		await expect(
			adapter.claimPendingOffers({ ...USER, email: null }),
		).resolves.toBe(0);
		expect(getDocsMock).not.toHaveBeenCalled();
	});

	test("lists the offers by the hash of the caller's own address", async () => {
		getDocsMock.mockResolvedValue({ docs: [] });

		await expect(adapter.claimPendingOffers(USER)).resolves.toBe(0);

		expect(getDocsMock).toHaveBeenCalledExactlyOnceWith({
			from: { path: "eventInvitesByEmail" },
			clauses: [
				["emailHash", "==", await directory.emailHash("ana@example.com")],
			],
		});
	});

	test("skips an offer past its expiry, or with none, and claims the live ones", async () => {
		const future = { toMillis: () => Date.now() + 60_000 };
		const past = { toMillis: () => Date.now() - 60_000 };
		getDocsMock.mockResolvedValue({
			docs: [
				offerRow("live", { expiresAt: future }),
				offerRow("old", { expiresAt: past }),
				offerRow("legacy", { expiresAt: undefined }),
			],
		});

		await expect(adapter.claimPendingOffers(USER)).resolves.toBe(1);

		expect(batchSetMock).toHaveBeenCalledOnce();
		expect(batchDeleteMock).toHaveBeenCalledExactlyOnceWith({
			path: "eventInvitesByEmail/live_hash",
		});
	});

	test("turns each offer into a pending invitation, in its own batch", async () => {
		getDocsMock.mockResolvedValue({ docs: [offerRow("e1"), offerRow("e2")] });

		await expect(adapter.claimPendingOffers(USER)).resolves.toBe(2);

		expect(commitMock).toHaveBeenCalledTimes(2);
		expect(batchDeleteMock).toHaveBeenNthCalledWith(1, {
			path: "eventInvitesByEmail/e1_hash",
		});
		expect(batchSetMock).toHaveBeenNthCalledWith(
			1,
			{ path: "eventInvites/e1_ana-uid" },
			{
				eventId: "e1",
				eventTitle: "Title e1",
				inviteeUid: "ana-uid",
				inviteeEmail: "ana@example.com",
				invitedBy: "owner-uid",
				invitedByName: "Owner",
				role: "editor",
				status: "pending",
				createdAt: "SERVER_TIME",
				decidedAt: null,
			},
		);
		expect(batchSetMock).toHaveBeenNthCalledWith(
			2,
			{ path: "eventInvites/e2_ana-uid" },
			expect.objectContaining({ eventId: "e2" }),
		);
	});

	test("copies the offer's dates and place field for field, as the rule demands (GH-791)", async () => {
		const start = { seconds: 1 };
		getDocsMock.mockResolvedValue({
			docs: [
				offerRow("e1", {
					eventStartDate: start,
					eventEndDate: null,
					eventAllDay: false,
					eventLocation: "Plaza Mayor",
				}),
				offerRow("e2"),
			],
		});

		await adapter.claimPendingOffers(USER);

		expect(batchSetMock.mock.calls[0]?.[1]).toMatchObject({
			eventStartDate: start,
			eventEndDate: null,
			eventAllDay: false,
			eventLocation: "Plaza Mayor",
		});
		// An older offer without them: none invented.
		expect(batchSetMock.mock.calls[1]?.[1]).not.toHaveProperty(
			"eventStartDate",
		);
	});

	test("an offer that fails neither blocks the others nor throws, and is recorded", async () => {
		getDocsMock.mockResolvedValue({
			docs: [offerRow("e1"), offerRow("e2"), offerRow("e3")],
		});
		const denied = Object.assign(new Error("denied"), {
			code: "permission-denied",
		});
		commitMock
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(denied)
			.mockResolvedValueOnce(undefined);

		await expect(adapter.claimPendingOffers(USER)).resolves.toBe(2);

		expect(commitMock).toHaveBeenCalledTimes(3);
		expect(recordMock).toHaveBeenCalledExactlyOnceWith(
			"claimPendingOffers",
			"permission-denied",
			denied,
		);
	});
});

describe("share links are reached only through the sharing port's adapter", () => {
	test("the adapter exposes createShareLink, getShareLinkStatus and revokeShareLink", () => {
		const adapter = adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		);

		expect(typeof adapter.createShareLink).toBe("function");
		expect(typeof adapter.getShareLinkStatus).toBe("function");
		expect(typeof adapter.revokeShareLink).toBe("function");
	});

	test("createShareLink attests, then calls the createShareLink callable and returns the value once", async () => {
		const adapter = adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		);
		callable.mockResolvedValueOnce({
			data: {
				value: "MARKER_HU987_VALUE_A",
				expiresAt: "2026-12-31T10:00:00.000Z",
			},
		});

		const out = await adapter.createShareLink("e1");

		expect(initializeAppCheck).toHaveBeenCalledBefore(callable);
		expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"createShareLink",
		);
		expect(callable).toHaveBeenCalledWith({ eventId: "e1" });
		expect(out).toEqual({
			value: "MARKER_HU987_VALUE_A",
			expiresAt: "2026-12-31T10:00:00.000Z",
		});
	});

	test("getShareLinkStatus attests, then calls the getShareLinkStatus callable", async () => {
		const adapter = adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		);
		callable.mockResolvedValueOnce({
			data: {
				active: true,
				createdAt: "2026-12-01T10:00:00.000Z",
				expiresAt: "2026-12-31T10:00:00.000Z",
			},
		});

		const out = await adapter.getShareLinkStatus("e1");

		expect(initializeAppCheck).toHaveBeenCalledBefore(callable);
		expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"getShareLinkStatus",
		);
		expect(callable).toHaveBeenCalledWith({ eventId: "e1" });
		expect(out).toEqual({
			active: true,
			createdAt: "2026-12-01T10:00:00.000Z",
			expiresAt: "2026-12-31T10:00:00.000Z",
		});
	});

	test("revokeShareLink attests, then calls the revokeShareLink callable", async () => {
		const adapter = adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		);
		callable.mockResolvedValueOnce({ data: { revoked: true } });

		const out = await adapter.revokeShareLink("e1");

		expect(initializeAppCheck).toHaveBeenCalledBefore(callable);
		expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"revokeShareLink",
		);
		expect(callable).toHaveBeenCalledWith({ eventId: "e1" });
		expect(out).toEqual({ revoked: true });
	});

	test("the adapter exposes redeemShareLink", () => {
		const adapter = adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		) as {
			redeemShareLink?: (
				eventId: string,
				credential: string,
			) => Promise<{ role: string }>;
		};

		expect(typeof adapter.redeemShareLink).toBe("function");
	});

	test("redeemShareLink attests, then calls the redeemShareLink callable and returns the role", async () => {
		const adapter = adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		) as {
			redeemShareLink?: (
				eventId: string,
				credential: string,
			) => Promise<{ role: string }>;
		};
		callable.mockResolvedValueOnce({ data: { role: "reader" } });

		expect(typeof adapter.redeemShareLink).toBe("function");
		const out = await adapter.redeemShareLink?.(
			"MARKER_EVENT_HU990",
			"MARKER_LINK_HU990",
		);

		expect(initializeAppCheck).toHaveBeenCalledBefore(callable);
		expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"redeemShareLink",
		);
		expect(callable).toHaveBeenCalledWith({
			eventId: "MARKER_EVENT_HU990",
			token: ["MARKER", "LINK", "HU990"].join("_"),
		});
		expect(out).toEqual({ role: "reader" });
	});

	test("redeemShareLink propagates callable rejections such as a revoked or expired link", async () => {
		const adapter = adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		) as {
			redeemShareLink?: (
				eventId: string,
				credential: string,
			) => Promise<{ role: string }>;
		};
		const failure = Object.assign(new Error("Link not available"), {
			code: "functions/not-found",
		});
		callable.mockRejectedValueOnce(failure);

		expect(typeof adapter.redeemShareLink).toBe("function");
		await expect(
			adapter.redeemShareLink?.("MARKER_EVENT_HU990", "MARKER_LINK_HU990"),
		).rejects.toBe(failure);
	});
});

describe("inviteByUsername() (HU-1284)", () => {
	type InviteByUsernameAdapter = {
		inviteByUsername?: (
			eventId: string,
			username: string,
			role: "viewer" | "editor",
		) => Promise<{
			kind: "ok" | "not-found" | "has-access" | "daily-limit" | "invalid";
		}>;
	};

	const makeAdapter = () =>
		adapterModule.createSharingAdapter(
			app,
			FAKE_FIRESTORE,
			vi.fn() as WriteRecorder,
		) as InviteByUsernameAdapter;

	test("the adapter exposes inviteByUsername", () => {
		const adapter = makeAdapter();

		expect(typeof adapter.inviteByUsername).toBe("function");
	});

	test("attests with App Check, calls inviteByUsername in europe-west1 and returns ok", async () => {
		const adapter = makeAdapter();
		callable.mockResolvedValueOnce({ data: { ok: true } });

		expect(typeof adapter.inviteByUsername).toBe("function");
		const result = await adapter.inviteByUsername?.(
			"MARKER_EVENT_HU1284",
			"ana",
			"editor",
		);

		expect(initializeAppCheck).toHaveBeenCalledBefore(callable);
		expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"inviteByUsername",
		);
		expect(callable).toHaveBeenCalledWith({
			eventId: "MARKER_EVENT_HU1284",
			username: "ana",
			role: "editor",
		});
		expect(result).toEqual({ kind: "ok" });
	});

	test.each([
		["functions/not-found", "not-found"],
		["functions/already-exists", "has-access"],
		["functions/resource-exhausted", "daily-limit"],
		["functions/invalid-argument", "invalid"],
	] as const)(
		"maps callable error %s to { kind: %s }",
		async (code, expectedKind) => {
			const adapter = makeAdapter();
			callable.mockRejectedValueOnce(Object.assign(new Error(code), { code }));

			expect(typeof adapter.inviteByUsername).toBe("function");
			const result = await adapter.inviteByUsername?.(
				"MARKER_EVENT_HU1284",
				"ana",
				"viewer",
			);

			expect(initializeAppCheck).toHaveBeenCalledBefore(callable);
			expect(result).toEqual({ kind: expectedKind });
		},
	);

	test("rethrows unmapped callable errors such as permission-denied", async () => {
		const adapter = makeAdapter();
		const failure = Object.assign(
			new Error("You cannot invite to this event"),
			{
				code: "functions/permission-denied",
			},
		);
		callable.mockRejectedValueOnce(failure);

		expect(typeof adapter.inviteByUsername).toBe("function");
		await expect(
			adapter.inviteByUsername?.("MARKER_EVENT_HU1284", "ana", "viewer"),
		).rejects.toBe(failure);
	});

	test("rethrows unexpected errors without a callable error code", async () => {
		const adapter = makeAdapter();
		const failure = new Error("network down");
		callable.mockRejectedValueOnce(failure);

		expect(typeof adapter.inviteByUsername).toBe("function");
		await expect(
			adapter.inviteByUsername?.("MARKER_EVENT_HU1284", "ana", "viewer"),
		).rejects.toBe(failure);
	});
});

describe("watchDecidedInvites() (HU-1331)", () => {
	type DecidedInviteRecord = ReceivedInvite & {
		status: "accepted" | "declined";
		decidedAt?: Date | null;
	};

	type SharingPortWithHistory = SharingPort & {
		watchDecidedInvites?: (
			uid: string,
			onChange: (invites: DecidedInviteRecord[]) => void,
		) => () => void;
	};

	const makeAdapter = () =>
		createSharingAdapter(FAKE_FIRESTORE) as SharingPortWithHistory;
	const ts = (date: Date) => ({ toDate: () => date });
	const row = (id: string, data: Record<string, unknown>) => ({
		id,
		data: () => data,
	});

	beforeEach(() => {
		onSnapshotMock.mockReset();
	});

	test("subscribes to the invitee's eventInvites and maps accepted and declined records with both dates", () => {
		const unsubscribe = vi.fn();
		onSnapshotMock.mockReturnValue(unsubscribe);
		const onChange = vi.fn();
		const adapter = makeAdapter();

		expect(typeof adapter.watchDecidedInvites).toBe("function");
		const stop = adapter.watchDecidedInvites?.("MARKER_GUEST_UID", onChange);
		expect(stop).toBe(unsubscribe);

		const [listened, onNext, onError] = onSnapshotMock.mock.calls[0] as [
			{ from: { path: string }; clauses: unknown[][] },
			(snapshot: { docs: ReturnType<typeof row>[] }) => void,
			(error: unknown) => void,
		];
		expect(listened.from).toEqual({ path: "eventInvites" });
		expect(listened.clauses).toContainEqual([
			"inviteeUid",
			"==",
			"MARKER_GUEST_UID",
		]);
		expect(listened.clauses).not.toContainEqual(["status", "==", "pending"]);
		expect(typeof onError).toBe("function");

		const created1 = new Date(2027, 0, 5, 10, 0);
		const decided1 = new Date(2027, 0, 6, 15, 30);
		const created2 = new Date(2027, 1, 10, 9, 0);

		onNext({
			docs: [
				row("e1_guest", {
					eventId: "e1",
					eventTitle: "Summer Concert",
					inviteeUid: "MARKER_GUEST_UID",
					invitedBy: "MARKER_OWNER_1",
					invitedByName: "Ana",
					role: "editor",
					status: "accepted",
					createdAt: ts(created1),
					decidedAt: ts(decided1),
				}),
				row("e2_guest", {
					eventId: "e2",
					eventTitle: "Team Dinner",
					inviteeUid: "MARKER_GUEST_UID",
					invitedByName: "Carlos",
					role: "viewer",
					status: "declined",
					createdAt: ts(created2),
					decidedAt: null,
				}),
			],
		});

		expect(onChange).toHaveBeenCalledExactlyOnceWith([
			expect.objectContaining({
				id: "e1_guest",
				eventId: "e1",
				eventTitle: "Summer Concert",
				inviteeUid: "MARKER_GUEST_UID",
				invitedBy: "MARKER_OWNER_1",
				invitedByName: "Ana",
				role: "editor",
				status: "accepted",
				createdAt: created1,
				decidedAt: decided1,
			}),
			expect.objectContaining({
				id: "e2_guest",
				eventId: "e2",
				eventTitle: "Team Dinner",
				inviteeUid: "MARKER_GUEST_UID",
				invitedByName: "Carlos",
				role: "viewer",
				status: "declined",
				createdAt: created2,
				decidedAt: null,
			}),
		]);
	});

	test("excludes pending invitations and ADR 0015 removed tombstones from history", () => {
		onSnapshotMock.mockReturnValue(() => {});
		const onChange = vi.fn();
		const adapter = makeAdapter();

		expect(typeof adapter.watchDecidedInvites).toBe("function");
		adapter.watchDecidedInvites?.("MARKER_GUEST_UID", onChange);

		const onNext = onSnapshotMock.mock.calls[0]?.[1] as (snapshot: {
			docs: ReturnType<typeof row>[];
		}) => void;

		onNext({
			docs: [
				row("e1_guest", {
					eventId: "e1",
					eventTitle: "Still Pending",
					inviteeUid: "MARKER_GUEST_UID",
					invitedByName: "Ana",
					role: "viewer",
					status: "pending",
					createdAt: ts(new Date(2027, 0, 1)),
					decidedAt: null,
				}),
				row("e2_guest", {
					eventId: "e2",
					inviteeUid: "MARKER_GUEST_UID",
					invitedBy: "MARKER_OWNER_1",
					status: "removed",
					decidedAt: ts(new Date(2027, 0, 2)),
				}),
				row("e3_guest", {
					eventId: "e3",
					eventTitle: "Kept Declined",
					inviteeUid: "MARKER_GUEST_UID",
					invitedByName: "Bea",
					role: "editor",
					status: "declined",
					createdAt: ts(new Date(2027, 0, 3)),
					decidedAt: ts(new Date(2027, 0, 4)),
				}),
			],
		});

		const emitted = (onChange.mock.calls[0]?.[0] ??
			[]) as DecidedInviteRecord[];
		expect(emitted.map((item) => item.id)).toEqual(["e3_guest"]);
		expect(emitted[0]?.status).toBe("declined");
	});
});
