import type { FirebaseApp } from "firebase/app";
import type { Firestore } from "firebase/firestore";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { PushRegistrationPort } from "../../application/ports/push-registration.js";
import type { AccountExportSource } from "../../domain/account-export.js";
import { buildAccountExport } from "../../domain/account-export.js";
import type { PlanuEvent } from "../../domain/event.js";
import type { EventReminder } from "../../domain/event-reminder.js";
import { defaultNotificationSettings } from "../../domain/notification-settings.js";
import { emailHash } from "../firestore-schema/user-directory.js";

// The SDK is mocked, as in `account-data-adapter.test.ts`: no emulator.
type Snapshot = { id: string; data: () => Record<string, unknown> };
const answers = new Map<string, Snapshot[]>();
const documents = new Map<string, Record<string, unknown>>();
const snap = (path: string, data: Record<string, unknown> = {}): Snapshot => ({
	id: path.split("/").pop() as string,
	data: () => data,
});

type Ref = { path: string };
type Rec = Record<string, unknown>;
let seq = 0;
const P = "pushTokens/";
const pDocs = (k: string) =>
	[...documents]
		.filter(([p, d]) => p.startsWith(P) && k.endsWith(` ${d["userId"]}`))
		.map(([p, d]) => ({ id: p.slice(11), ref: { path: p }, data: () => d }));
const getDocs = vi.fn(async (key: string) => ({
	docs: answers.get(key) ?? pDocs(key),
}));
const getDoc = vi.fn(async (ref: { path: string }) => ({
	data: () => documents.get(ref.path),
}));
const setDoc = vi.fn(async (r: Ref, d: Rec) => {
	if (r.path.startsWith(P) && documents.has(r.path)) throw new Error("denied");
	documents.set(r.path, d);
});
const deleteDoc = vi.fn(async (r: Ref): Promise<void> => {
	documents.delete(r.path);
});
type SnapshotListener = {
	queryKey: string;
	onNext: (snapshot: { docs: Snapshot[] }) => void;
	onError: ((error: Error) => void) | undefined;
	unsubscribe: ReturnType<typeof vi.fn<() => void>>;
};
const snapshotListeners: SnapshotListener[] = [];
const onSnapshot = vi.fn(
	(
		queryKey: string,
		onNext: (snapshot: { docs: Snapshot[] }) => void,
		onError?: (error: Error) => void,
	) => {
		const unsubscribe = vi.fn<() => void>();
		snapshotListeners.push({ queryKey, onNext, onError, unsubscribe });
		return unsubscribe;
	},
);
vi.mock("firebase/firestore", () => ({
	collection: (_db: unknown, path: string) => path,
	where: (field: string, op: string, value: string) =>
		`${field} ${op} ${value}`,
	query: (path: string, constraint: string) => `${path}|${constraint}`,
	doc: (db: unknown, ...s: string[]) => ({
		path: typeof db === "string" && !s.length ? `${db}/a${++seq}` : s.join("/"),
	}),
	getDoc,
	getDocs,
	onSnapshot,
	setDoc,
	addDoc: vi.fn(async (c: string, d: Rec) => {
		const r = { path: `${c}/a${++seq}` };
		documents.set(r.path, d);
		return r;
	}),
	deleteDoc,
	deleteField: () => "delete-field",
	arrayRemove: (value: unknown) => value,
	runTransaction: vi.fn(),
	writeBatch: vi.fn(),
	Timestamp: {
		fromDate: (date: Date) => ({
			toDate: () => date,
			toJSON: () => date.toISOString(),
		}),
	},
	serverTimestamp: () => "server-time",
}));
let msgLoaded = false;
const isSupported = vi.fn(async () => true);
const getToken = vi.fn(async () => "MARKER_HU901_A");
const deleteToken = vi.fn(async () => true);
const msg = { isSupported, getMessaging: () => msg, getToken, deleteToken };
vi.mock("firebase/messaging", () => {
	msgLoaded = true;
	return msg;
});
type Sw = () => Promise<ServiceWorkerRegistration | undefined>;
type PushFn = (a: FirebaseApp, d: Firestore, s?: Sw) => PushRegistrationPort;
type EventReminderPortShape = {
	load: (eventId: string, uid: string) => Promise<EventReminder>;
	save: (
		eventId: string,
		uid: string,
		reminder: EventReminder,
	) => Promise<void>;
	delete: (eventId: string, uid: string) => Promise<void>;
};
type ReminderAdapterFn = (
	firestore: Firestore,
	online?: () => boolean,
	graceMs?: number,
) => EventReminderPortShape;
type EventAttendanceEntryShape = {
	userId: string;
	answer: "yes" | "no";
	guests: number;
	updatedAt: Date | null;
};
type EventAttendanceInputShape = {
	answer: "yes" | "no";
	guests?: number;
};
type EventAttendancePortShape = {
	observe: (
		eventId: string,
		onChange: (answers: EventAttendanceEntryShape[]) => void,
		onError: (error: Error) => void,
	) => () => void;
	save: (
		eventId: string,
		uid: string,
		attendance: EventAttendanceInputShape,
	) => Promise<void>;
	delete: (eventId: string, uid: string) => Promise<void>;
};
type AttendanceAdapterFn = (firestore: Firestore) => EventAttendancePortShape;
type ExportWithReminders = {
	eventReminders?: Array<{ id: string; data: Record<string, unknown> }>;
};
const mod = await import("./account-export-adapter.js");
const { toContent } = await import("./event-repository.js");
const { createAccountExportAdapter, createNotificationSettingsAdapter } = mod;
const pushFn = (mod as { createPushRegistrationAdapter?: PushFn })
	.createPushRegistrationAdapter;
const reminderFn = (mod as { createEventReminderAdapter?: ReminderAdapterFn })
	.createEventReminderAdapter;
const attendanceFn = (
	mod as { createEventAttendanceAdapter?: AttendanceAdapterFn }
).createEventAttendanceAdapter;

const EVENT_REMINDER_PORT_PATH = "../../application/ports/event-reminder.js";
const EVENT_ATTENDANCE_PORT_PATH =
	"../../application/ports/event-attendance.js";
async function loadEventReminderPort(): Promise<{
	eventReminderContext?: unknown;
}> {
	try {
		return (await import(/* @vite-ignore */ EVENT_REMINDER_PORT_PATH)) as {
			eventReminderContext?: unknown;
		};
	} catch {
		return {};
	}
}

const HASH = await emailHash("ana@example.com");
const adapterFor = (email: string | null) =>
	createAccountExportAdapter({} as Firestore, () => email);

beforeEach(() => {
	answers.clear();
	documents.clear();
	snapshotListeners.length = 0;
	localStorage.clear();
	vi.clearAllMocks();
});

describe("what the person can read about themselves", () => {
	test("reads their profile and directory entry, the latter by the hash of their email", async () => {
		documents.set("userProfiles/ana", { displayName: "Ana", photoURL: "p" });
		documents.set(`userDirectory/${HASH}`, {
			displayName: "Ana",
			photoURL: "d",
		});

		const out = await adapterFor("ana@example.com").read("ana");

		expect(out.profile).toEqual({ displayName: "Ana", photoURL: "p" });
		expect(out.directoryEntry).toEqual({ displayName: "Ana", photoURL: "d" });
	});

	test("lists events by memberIds and keeps the fields of the owned ones only", async () => {
		answers.set("events|memberIds array-contains ana", [
			snap("events/e1", { userId: "ana", title: "Mine" }),
			snap("events/e2", { userId: "luis", title: "Luis's" }),
		]);

		const { events } = await adapterFor(null).read("ana");

		expect(events).toEqual([
			{ id: "e1", isOwner: true, fields: { userId: "ana", title: "Mine" } },
			{ id: "e2", isOwner: false, fields: {} },
		]);
	});

	test("invitations come from the queries the rules allow, by uid and by the hash of the email", async () => {
		const data = { eventId: "e1", role: "viewer", invitedBy: "x" };
		const at = (key: string, path: string) =>
			answers.set(key, [snap(path, data)]);
		at("eventInvites|invitedBy == ana", "eventInvites/s1");
		at("eventInvitesByEmail|invitedBy == ana", "eventInvitesByEmail/s2");
		at("eventInvites|inviteeUid == ana", "eventInvites/r1");
		at(`eventInvitesByEmail|emailHash == ${HASH}`, "eventInvitesByEmail/r2");

		const out = await adapterFor("ana@example.com").read("ana");

		expect(out.sentInvites.map((i) => i.id)).toEqual(["s1", "s2"]);
		expect(out.receivedInvites.map((i) => i.id)).toEqual(["r1", "r2"]);
		expect(out.sentInvites[0]).toEqual({
			id: "s1",
			eventId: "e1",
			role: "viewer",
		});
	});

	test("without an email it never asks for the directory entry or the offers by hash", async () => {
		await adapterFor(null).read("ana");

		const asked = getDocs.mock.calls.map(([key]) => key);
		expect(asked.some((key) => String(key).includes("emailHash"))).toBe(false);
		// The profile and the notification settings.
		expect(getDoc).toHaveBeenCalledTimes(2);
	});

	test("reads the person's reminder once per member event (owned and shared), never lists, and skips missing ones", async () => {
		answers.set("events|memberIds array-contains ana", [
			snap("events/e1", { userId: "ana", title: "Mine" }),
			snap("events/e2", { userId: "luis", title: "Luis's" }),
			snap("events/e3", { userId: "ana", title: "Without reminder" }),
		]);
		const r1 = {
			eventId: "e1",
			userId: "ana",
			notify: true,
			notifyLeadMin: 1440,
		};
		const r2 = { eventId: "e2", userId: "ana", notify: false };
		const other = { eventId: "e2", userId: "luis", notify: true };
		documents.set("eventReminders/e1_ana", r1);
		documents.set("eventReminders/e2_ana", r2);
		documents.set("eventReminders/e2_luis", other);

		const out = (await adapterFor(null).read("ana")) as ExportWithReminders & {
			events: Array<{
				id: string;
				isOwner: boolean;
				fields: Record<string, unknown>;
			}>;
		};

		expect(out.eventReminders).toEqual([
			{ id: "e1_ana", data: r1 },
			{ id: "e2_ana", data: r2 },
		]);
		expect(out.events).toEqual([
			{ id: "e1", isOwner: true, fields: { userId: "ana", title: "Mine" } },
			{ id: "e2", isOwner: false, fields: {} },
			{
				id: "e3",
				isOwner: true,
				fields: { userId: "ana", title: "Without reminder" },
			},
		]);
		const listed = getDocs.mock.calls.map(([key]) => String(key));
		expect(listed.some((key) => key.includes("eventReminders"))).toBe(false);
		const fetched = getDoc.mock.calls
			.map(([ref]) => ref.path)
			.filter((path) => path.startsWith("eventReminders/"));
		expect(fetched).toEqual([
			"eventReminders/e1_ana",
			"eventReminders/e2_ana",
			"eventReminders/e3_ana",
		]);
	});

	test("returns an empty eventReminders list when the person belongs to no events", async () => {
		const out = (await adapterFor(null).read("ana")) as ExportWithReminders;

		expect(out.eventReminders).toEqual([]);
		const fetched = getDoc.mock.calls
			.map(([ref]) => ref.path)
			.filter((path) => path.startsWith("eventReminders/"));
		expect(fetched).toEqual([]);
	});
});

describe("share links (HU-987)", () => {
	test("when reading a link status rejects, the export still completes with the rest of the data", async () => {
		answers.set("events|memberIds array-contains ana", [
			snap("events/e1", { userId: "ana", title: "Mine" }),
		]);
		documents.set("userProfiles/ana", { displayName: "Ana", photoURL: "p" });

		const status = () => async () => {
			throw new Error("MARKER_HU987_LINK_STATUS_FAILED");
		};

		const out = (await createAccountExportAdapter(
			{} as Firestore,
			() => "ana@example.com",
			status,
		).read("ana")) as AccountExportSource & {
			shareLinksReadError?: boolean;
		};

		expect(out.shareLinks).toEqual([]);
		expect(out.shareLinksReadError).toBe(true);
		expect(out.uid).toBe("ana");
		expect(out.email).toBe("ana@example.com");
		expect(out.events).toEqual([
			{ id: "e1", isOwner: true, fields: { userId: "ana", title: "Mine" } },
		]);
		expect(out.notificationSettings).toBeNull();
	});
});

describe("opening hours in account export (HU-1042)", () => {
	const baseEvent: PlanuEvent = {
		title: "Exposición",
		description: "",
		location: "",
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 15),
		allDay: true,
		isPublic: false,
		imageUrl: "",
		userId: "ana",
		memberIds: ["ana"],
		roles: {},
		tags: [],
		kind: "window",
	};

	test("an owned event saved with shifts and closedDays appears with them in the account export", async () => {
		const saved = {
			userId: "ana",
			...toContent({
				...baseEvent,
				shifts: [
					{
						startDate: new Date(2027, 0, 4),
						endDate: new Date(2027, 0, 15),
						weekdays: [1, 3, 5],
						opens: "10:00",
						closes: "14:00",
					},
				],
				closedDays: [new Date(2027, 0, 6)],
			} as PlanuEvent),
		};
		answers.set("events|memberIds array-contains ana", [
			snap("events/e1", saved),
		]);

		const source = await adapterFor(null).read("ana");
		const exported = buildAccountExport(
			source,
			new Date("2027-01-04T10:00:00.000Z"),
		);
		const serialized = JSON.parse(JSON.stringify(exported)) as {
			events: Array<{ id: string; data: Record<string, unknown> }>;
		};

		expect(serialized.events).toHaveLength(1);
		expect(serialized.events[0]?.id).toBe("e1");
		const shifts = serialized.events[0]?.data["shifts"] as
			| Array<Record<string, unknown>>
			| undefined;
		const closedDays = serialized.events[0]?.data["closedDays"] as
			| unknown[]
			| undefined;
		expect(shifts).toHaveLength(1);
		expect(shifts?.[0]).toMatchObject({
			weekdays: [1, 3, 5],
			opens: "10:00",
			closes: "14:00",
		});
		expect(shifts?.[0]?.["startDate"]).toBeDefined();
		expect(shifts?.[0]?.["endDate"]).toBeDefined();
		expect(closedDays).toHaveLength(1);
		expect(closedDays?.[0]).toBeDefined();
	});

	test("shifts and closedDays of a shared event never leak into the export", async () => {
		const otherSaved = {
			userId: "luis",
			...toContent({
				...baseEvent,
				userId: "luis",
				title: "Turno ajeno",
				shifts: [
					{
						startDate: new Date(2027, 0, 4),
						endDate: new Date(2027, 0, 15),
						weekdays: [2, 4],
						opens: "08:15",
						closes: "11:45",
					},
				],
				closedDays: [new Date(2027, 0, 8)],
			} as PlanuEvent),
		};
		answers.set("events|memberIds array-contains ana", [
			snap("events/mine", { userId: "ana", title: "Mío" }),
			snap("events/theirs", otherSaved),
		]);

		const source = await adapterFor(null).read("ana");
		const exported = buildAccountExport(
			source,
			new Date("2027-01-04T10:00:00.000Z"),
		);
		const text = JSON.stringify(exported);

		expect(source.events).toEqual([
			{ id: "mine", isOwner: true, fields: { userId: "ana", title: "Mío" } },
			{ id: "theirs", isOwner: false, fields: {} },
		]);
		expect(exported.events).toHaveLength(1);
		expect(text).not.toContain("08:15");
		expect(text).not.toContain("11:45");
		expect(text).not.toContain("Turno ajeno");
	});
});

describe("notification settings (HU-825)", () => {
	const stored = {
		...defaultNotificationSettings(),
		invitations: true,
		consentVersion: 1,
	};
	const at = new Date("2026-12-24T10:00:00.000Z");
	const settings = (online = true, graceMs = 4000) =>
		createNotificationSettingsAdapter({} as Firestore, () => online, graceMs);

	test("loads the account's own document, with the server time as a date", async () => {
		documents.set("notificationSettings/ana", {
			...stored,
			updatedAt: { toDate: () => at },
		});

		await expect(settings().load("ana")).resolves.toEqual({
			...stored,
			updatedAt: at,
		});
	});

	test("everything is off when nothing is stored", async () => {
		await expect(settings().load("ana")).resolves.toEqual(
			defaultNotificationSettings(),
		);
	});

	test("saves the whole document, stamped by the server", async () => {
		const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		await settings().save("ana", stored);

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "notificationSettings/ana" },
			{ ...stored, timeZone, updatedAt: "server-time" },
		);
	});

	test("saving stores the browser's IANA time zone", async () => {
		const original = Intl.DateTimeFormat.prototype.resolvedOptions;
		const spy = vi
			.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
			.mockImplementation(function (this: Intl.DateTimeFormat) {
				return { ...original.call(this), timeZone: "Europe/Madrid" };
			});
		try {
			await settings().save("ana", stored);
		} finally {
			spy.mockRestore();
		}

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "notificationSettings/ana" },
			{ ...stored, timeZone: "Europe/Madrid", updatedAt: "server-time" },
		);
	});

	test("saving replaces a stale time zone with the browser's current IANA time zone", async () => {
		const original = Intl.DateTimeFormat.prototype.resolvedOptions;
		const spy = vi
			.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
			.mockImplementation(function (this: Intl.DateTimeFormat) {
				return { ...original.call(this), timeZone: "Europe/Madrid" };
			});
		try {
			await settings().save("ana", {
				...stored,
				timeZone: "America/New_York",
			});
		} finally {
			spy.mockRestore();
		}

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "notificationSettings/ana" },
			{ ...stored, timeZone: "Europe/Madrid", updatedAt: "server-time" },
		);
	});

	test("a refusal reaches the caller", async () => {
		setDoc.mockRejectedValueOnce(new Error("permission-denied"));

		await expect(settings().save("ana", stored)).rejects.toThrow(
			"permission-denied",
		);
	});

	test.each([
		["offline", false, 4000],
		["a server that never answers", true, 1],
	])("saving does not wait for %s", async (_case, online, graceMs) => {
		setDoc.mockReturnValueOnce(new Promise<void>(() => {}));

		await expect(
			settings(online, graceMs).save("ana", stored),
		).resolves.toBeUndefined();
	});

	test("the export carries the stored settings, and null when there are none", async () => {
		await expect(adapterFor(null).read("ana")).resolves.toMatchObject({
			notificationSettings: null,
		});

		documents.set("notificationSettings/ana", stored);

		await expect(adapterFor(null).read("ana")).resolves.toMatchObject({
			notificationSettings: stored,
		});
	});
});

describe("reports in the account export (HU-1572)", () => {
	type ReportExportEntry = {
		issueNumber: number;
		date: Date;
		type: string;
		status: string;
		comment: string;
	};
	type ExportWithReports = AccountExportSource & {
		reports?: ReportExportEntry[];
	};

	test("the export contains the account's two reports with their comments and none from another account", async () => {
		answers.set("reports|uid == ana", [
			snap("reports/101", {
				uid: "ana",
				type: "problem",
				status: "open",
				issueNumber: 101,
				comment: "MARKER_HU1572_COMMENT_A",
				date: {
					toDate: () => new Date("2026-12-01T08:30:00.000Z"),
				},
			}),
			snap("reports/202", {
				uid: "ana",
				type: "suggestion",
				status: "closed",
				issueNumber: 202,
				comment: "MARKER_HU1572_COMMENT_B",
				date: {
					toDate: () => new Date("2026-12-15T12:00:00.000Z"),
				},
			}),
		]);

		const out = (await adapterFor("ana@example.com").read(
			"ana",
		)) as ExportWithReports;

		expect(out.reports).toEqual([
			{
				issueNumber: 101,
				date: new Date("2026-12-01T08:30:00.000Z"),
				type: "problem",
				status: "open",
				comment: "MARKER_HU1572_COMMENT_A",
			},
			{
				issueNumber: 202,
				date: new Date("2026-12-15T12:00:00.000Z"),
				type: "suggestion",
				status: "closed",
				comment: "MARKER_HU1572_COMMENT_B",
			},
		]);

		const asked = getDocs.mock.calls.map(([key]) => String(key));
		expect(asked).toContain("reports|uid == ana");
		expect(asked.some((key) => key.includes("uid == luis"))).toBe(false);
		const text = JSON.stringify(out);
		expect(text).not.toContain("MARKER_HU1572_OTHER_ACCOUNT");
		// The email hash query is still used for invites, not for reports.
		expect(asked.filter((k) => k.includes(HASH)).length).toBeGreaterThan(0);
	});

	test("a report without comment is exported with an empty comment and an account without reports gets an empty list", async () => {
		answers.set("reports|uid == ana", [
			snap("reports/303", {
				uid: "ana",
				type: "problem",
				status: "open",
				issueNumber: 303,
				date: {
					toDate: () => new Date("2026-12-20T09:00:00.000Z"),
				},
			}),
		]);

		const withMissingComment = (await adapterFor(null).read(
			"ana",
		)) as ExportWithReports;
		expect(withMissingComment.reports).toEqual([
			{
				issueNumber: 303,
				date: new Date("2026-12-20T09:00:00.000Z"),
				type: "problem",
				status: "open",
				comment: "",
			},
		]);

		answers.set("reports|uid == ana", []);
		const withNoReports = (await adapterFor(null).read(
			"ana",
		)) as ExportWithReports;
		expect(withNoReports.reports).toEqual([]);
	});

	test("a failed read of reports fails the export", async () => {
		getDocs.mockImplementation(async (key: string) => {
			if (String(key).startsWith("reports|")) {
				throw new Error("MARKER_HU1572_REPORTS_READ_FAILED");
			}
			return { docs: answers.get(key) ?? pDocs(key) };
		});

		await expect(adapterFor("ana@example.com").read("ana")).rejects.toThrow(
			"MARKER_HU1572_REPORTS_READ_FAILED",
		);
		getDocs.mockImplementation(async (key: string) => ({
			docs: answers.get(key) ?? pDocs(key),
		}));
	});
});
test("push adapter (HU-901): dynamic messaging, SW, 1 doc/device, unregister", async () => {
	expect(msgLoaded).toBe(false);
	const sw = { scope: "/app" } as ServiceWorkerRegistration;
	const make = (s: Sw = async () => sw) =>
		pushFn?.({} as FirebaseApp, {} as Firestore, s);
	const push = make();
	expect(push).toBeDefined();
	if (!push) return;
	const [K, S, V] = ["token", "server-time", "MARKER_HU901_VAPID"];
	const r = (t: string) => ({ userId: "ana", [K]: t, createdAt: S });
	const other = r("MARKER_HU901_B");
	documents.set(`${P}o`, other);
	await push.register("ana", V);
	await push.register("ana", V);
	expect(msgLoaded).toBe(true);
	const opt = { vapidKey: V, serviceWorkerRegistration: sw };
	expect(getToken).toHaveBeenCalledWith(msg, opt);
	const list = () => [...documents].filter(([p]) => p.startsWith(P));
	expect(list().map(([, d]) => d)).toEqual([other, r("MARKER_HU901_A")]);
	await push.unregister("ana");
	expect(list()).toEqual([[`${P}o`, other]]);
	vi.clearAllMocks();
	await make(async () => undefined)?.register("ana", V);
	isSupported.mockResolvedValueOnce(false);
	await push.register("ana", V);
	expect(getToken).not.toHaveBeenCalled();
});

describe("push subscription unsubscribe (HU-1021)", () => {
	const pushDocs = () => [...documents].filter(([p]) => p.startsWith(P));
	const pushWorker = (unsubscribe = vi.fn(async () => true)) => {
		const getSubscription = vi.fn(async () => ({ unsubscribe }));
		const registration = {
			scope: "/app",
			pushManager: { getSubscription },
		} as unknown as ServiceWorkerRegistration;
		const worker = vi.fn<Sw>(async () => registration);
		return { worker, getSubscription, unsubscribe };
	};
	const createAdapter = (worker: Sw) =>
		pushFn?.({} as FirebaseApp, {} as Firestore, worker);

	test("unregister deletes the token document and unsubscribes the browser subscription", async () => {
		const { worker, getSubscription, unsubscribe } = pushWorker();
		const push = createAdapter(worker);
		expect(push).toBeDefined();
		if (!push) return;

		await push.register("ana", "MARKER_HU1021_VAPID");
		expect(pushDocs()).toHaveLength(1);

		await push.unregister("ana");

		expect(worker).toHaveBeenCalled();
		expect(getSubscription).toHaveBeenCalledOnce();
		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(pushDocs()).toEqual([]);
		expect(localStorage.getItem("planu:push-doc:ana")).toBeNull();
	});

	test("unregister still unsubscribes when no stored document id exists", async () => {
		const { worker, getSubscription, unsubscribe } = pushWorker();
		const push = createAdapter(worker);
		expect(push).toBeDefined();
		if (!push) return;

		await push.unregister("ana");

		expect(deleteDoc).not.toHaveBeenCalled();
		expect(getSubscription).toHaveBeenCalledOnce();
		expect(unsubscribe).toHaveBeenCalledOnce();
	});

	test("unregister still unsubscribes when offline", async () => {
		const { worker, getSubscription, unsubscribe } = pushWorker();
		const push = createAdapter(worker);
		expect(push).toBeDefined();
		if (!push) return;

		const docId = "MARKER_HU1021_OFFLINE";
		localStorage.setItem("planu:push-doc:ana", docId);
		documents.set(`${P}${docId}`, { userId: "ana" });
		const onLineSpy = vi
			.spyOn(navigator, "onLine", "get")
			.mockReturnValue(false);
		deleteDoc.mockReturnValueOnce(new Promise<void>(() => {}));
		try {
			await push.unregister("ana");
		} finally {
			onLineSpy.mockRestore();
		}

		expect(getSubscription).toHaveBeenCalledOnce();
		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(localStorage.getItem("planu:push-doc:ana")).toBeNull();
	});

	test("unregister still unsubscribes when deleting the Firestore document rejects", async () => {
		const { worker, getSubscription, unsubscribe } = pushWorker();
		const push = createAdapter(worker);
		expect(push).toBeDefined();
		if (!push) return;

		const docId = "MARKER_HU1021_REJECT";
		localStorage.setItem("planu:push-doc:ana", docId);
		documents.set(`${P}${docId}`, { userId: "ana" });
		deleteDoc.mockRejectedValueOnce(new Error("permission-denied"));

		await push.unregister("ana").catch(() => {});

		expect(getSubscription).toHaveBeenCalledOnce();
		expect(unsubscribe).toHaveBeenCalledOnce();
	});

	test("unregister reports a failing unsubscribe and still deletes the token document", async () => {
		const failure = new Error("MARKER_HU1021_UNSUB_FAILED");
		const unsubscribe = vi.fn(async () => {
			throw failure;
		});
		const { worker, getSubscription } = pushWorker(unsubscribe);
		const push = createAdapter(worker);
		expect(push).toBeDefined();
		if (!push) return;

		const docId = "MARKER_HU1021_FAIL";
		localStorage.setItem("planu:push-doc:ana", docId);
		documents.set(`${P}${docId}`, { userId: "ana" });
		const reportErrorSpy = vi
			.spyOn(globalThis, "reportError")
			.mockImplementation(() => {});
		try {
			await expect(push.unregister("ana")).resolves.toBeUndefined();
			expect(reportErrorSpy).toHaveBeenCalledWith(failure);
		} finally {
			reportErrorSpy.mockRestore();
		}

		expect(getSubscription).toHaveBeenCalledOnce();
		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(pushDocs()).toEqual([]);
	});

	test("register replaces its document without unsubscribing; unregister unsubscribes and re-register stores a new document", async () => {
		const { worker, unsubscribe } = pushWorker();
		const push = createAdapter(worker);
		expect(push).toBeDefined();
		if (!push) return;

		await push.register("ana", "MARKER_HU1021_VAPID");
		await push.register("ana", "MARKER_HU1021_VAPID");

		expect(unsubscribe).not.toHaveBeenCalled();
		expect(pushDocs()).toHaveLength(1);

		await push.unregister("ana");

		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(pushDocs()).toEqual([]);

		await push.register("ana", "MARKER_HU1021_VAPID");

		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(pushDocs()).toHaveLength(1);
	});

	test("unregister is a no-op when there is no service worker, no pushManager, or no subscription", async () => {
		const noWorker = vi.fn<Sw>(async () => undefined);
		const noPushWorker = vi.fn<Sw>(
			async () => ({ scope: "/app" }) as ServiceWorkerRegistration,
		);
		const getSubscription = vi.fn(async () => null);
		const nullSubWorker = vi.fn<Sw>(
			async () =>
				({
					scope: "/app",
					pushManager: { getSubscription },
				}) as unknown as ServiceWorkerRegistration,
		);

		await expect(
			createAdapter(noWorker)?.unregister("ana"),
		).resolves.toBeUndefined();
		await expect(
			createAdapter(noPushWorker)?.unregister("ana"),
		).resolves.toBeUndefined();
		await expect(
			createAdapter(nullSubWorker)?.unregister("ana"),
		).resolves.toBeUndefined();

		expect(noWorker).toHaveBeenCalledOnce();
		expect(noPushWorker).toHaveBeenCalledOnce();
		expect(nullSubWorker).toHaveBeenCalledOnce();
		expect(getSubscription).toHaveBeenCalledOnce();
	});
});

describe("event reminder port and adapter (HU-1015)", () => {
	const reminderAdapter = (online = true, graceMs = 4000) =>
		reminderFn?.({} as Firestore, () => online, graceMs);

	test("the port module exports eventReminderContext", async () => {
		const portMod = await loadEventReminderPort();

		expect(portMod.eventReminderContext).toBeDefined();
	});

	test("loads eventReminders/{eventId}_{uid} without storage keys", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		documents.set("eventReminders/e1_ana", {
			eventId: "e1",
			userId: "ana",
			notify: true,
			notifyLeadMin: 1440,
		});
		documents.set("eventReminders/e1_luis", {
			eventId: "e1",
			userId: "luis",
			notify: false,
		});

		await expect(adapter.load("e1", "ana")).resolves.toEqual({
			notify: true,
			notifyLeadMin: 1440,
		});
		expect(getDoc).toHaveBeenCalledExactlyOnceWith({
			path: "eventReminders/e1_ana",
		});
		expect(getDocs).not.toHaveBeenCalled();
	});

	test("loads a reminder saved without notifyLeadMin", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		documents.set("eventReminders/e1_ana", {
			eventId: "e1",
			userId: "ana",
			notify: true,
		});

		await expect(adapter.load("e1", "ana")).resolves.toEqual({ notify: true });
	});

	test("returns notify on when the reminder is missing", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		await expect(adapter.load("e1", "ana")).resolves.toEqual({ notify: true });
	});

	test("returns notify off when the stored reminder is invalid", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		documents.set("eventReminders/e1_ana", {
			eventId: "e1",
			userId: "ana",
			notify: true,
			notifyLeadMin: 999,
		});

		await expect(adapter.load("e1", "ana")).resolves.toEqual({
			notify: false,
		});
	});

	test("surfaces a refusal when loading a reminder", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		getDoc.mockRejectedValueOnce(new Error("permission-denied"));

		await expect(adapter.load("e1", "ana")).rejects.toThrow(
			"permission-denied",
		);
	});

	test("saves eventId, userId, notify and notifyLeadMin to eventReminders/{eventId}_{uid}", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		await adapter.save("e1", "ana", { notify: true, notifyLeadMin: 1440 });

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventReminders/e1_ana" },
			{ eventId: "e1", userId: "ana", notify: true, notifyLeadMin: 1440 },
		);
	});

	test("omits notifyLeadMin when saving a reminder without it", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		await adapter.save("e1", "ana", { notify: false });

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventReminders/e1_ana" },
			{ eventId: "e1", userId: "ana", notify: false },
		);
		const payload = setDoc.mock.calls[0]?.[1];
		expect("notifyLeadMin" in (payload ?? {})).toBe(false);
	});

	test("omits notifyLeadMin when it is explicitly undefined", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		await adapter.save("e1", "ana", {
			notify: true,
			notifyLeadMin: undefined,
		});

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventReminders/e1_ana" },
			{ eventId: "e1", userId: "ana", notify: true },
		);
		const payload = setDoc.mock.calls[0]?.[1];
		expect("notifyLeadMin" in (payload ?? {})).toBe(false);
	});

	test("rejects an invalid lead time without writing to Firestore", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		await expect(
			adapter.save("e1", "ana", {
				notify: true,
				notifyLeadMin: 999 as EventReminder["notifyLeadMin"],
			}),
		).rejects.toThrow();
		expect(setDoc).not.toHaveBeenCalled();
	});

	test("surfaces a refusal when saving a reminder", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		setDoc.mockRejectedValueOnce(new Error("permission-denied"));

		await expect(adapter.save("e1", "ana", { notify: true })).rejects.toThrow(
			"permission-denied",
		);
	});

	test.each([
		["offline", false, 4000],
		["a server that never answers", true, 1],
	])(
		"saving a reminder does not wait for %s",
		async (_case, online, graceMs) => {
			const adapter = reminderAdapter(online, graceMs);
			expect(adapter).toBeDefined();
			if (!adapter) return;
			setDoc.mockReturnValueOnce(new Promise<void>(() => {}));

			await expect(
				adapter.save("e1", "ana", { notify: true }),
			).resolves.toBeUndefined();
		},
	);

	test("deletes eventReminders/{eventId}_{uid} and leaves other users' reminders alone", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		documents.set("eventReminders/e1_ana", {
			eventId: "e1",
			userId: "ana",
			notify: true,
		});
		documents.set("eventReminders/e1_luis", {
			eventId: "e1",
			userId: "luis",
			notify: true,
		});

		await adapter.delete("e1", "ana");

		expect(deleteDoc).toHaveBeenCalledExactlyOnceWith({
			path: "eventReminders/e1_ana",
		});
		expect(documents.has("eventReminders/e1_ana")).toBe(false);
		expect(documents.has("eventReminders/e1_luis")).toBe(true);
	});

	test("surfaces a refusal when deleting a reminder", async () => {
		const adapter = reminderAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		deleteDoc.mockRejectedValueOnce(new Error("permission-denied"));

		await expect(adapter.delete("e1", "ana")).rejects.toThrow(
			"permission-denied",
		);
	});

	test.each([
		["offline", false, 4000],
		["a server that never answers", true, 1],
	])(
		"deleting a reminder does not wait for %s",
		async (_case, online, graceMs) => {
			const adapter = reminderAdapter(online, graceMs);
			expect(adapter).toBeDefined();
			if (!adapter) return;
			deleteDoc.mockReturnValueOnce(new Promise<void>(() => {}));

			await expect(adapter.delete("e1", "ana")).resolves.toBeUndefined();
		},
	);
});

describe("event attendance in account export (HU-1322)", () => {
	type ExportWithAttendance = AccountExportSource & {
		eventAttendance?: Array<{ id: string; data: Record<string, unknown> }>;
	};
	type BuiltExportWithAttendance = ReturnType<typeof buildAccountExport> & {
		eventAttendance?: Array<{ id: string; data: Record<string, unknown> }>;
	};

	test("reads the person's attendance answer once per member event (owned and shared) with guests, never lists, and excludes others", async () => {
		answers.set("events|memberIds array-contains ana", [
			snap("events/e1", { userId: "ana", title: "Mine" }),
			snap("events/e2", { userId: "luis", title: "Luis's" }),
			snap("events/e3", { userId: "ana", title: "Without answer" }),
		]);
		const a1 = {
			eventId: "e1",
			userId: "ana",
			answer: "yes",
			guests: 2,
			updatedAt: "2026-12-30T18:00:00.000Z",
		};
		const a2 = {
			eventId: "e2",
			userId: "ana",
			answer: "no",
			updatedAt: "2026-12-30T19:00:00.000Z",
		};
		const other = {
			eventId: "e2",
			userId: "luis",
			answer: "yes",
			guests: 4,
			updatedAt: "2026-12-30T20:00:00.000Z",
		};
		documents.set("eventAttendance/e1_ana", a1);
		documents.set("eventAttendance/e2_ana", a2);
		documents.set("eventAttendance/e2_luis", other);

		const source = (await adapterFor(null).read("ana")) as ExportWithAttendance;
		const exported = buildAccountExport(
			source,
			new Date("2026-12-31T10:00:00.000Z"),
		) as BuiltExportWithAttendance;

		expect(source.eventAttendance).toEqual([
			{ id: "e1_ana", data: a1 },
			{ id: "e2_ana", data: a2 },
		]);
		expect(exported.eventAttendance).toEqual([
			{ id: "e1_ana", data: a1 },
			{ id: "e2_ana", data: a2 },
		]);
		expect(exported.eventAttendance?.[0]?.data["guests"]).toBe(2);
		const listed = getDocs.mock.calls.map(([key]) => String(key));
		expect(listed.some((key) => key.includes("eventAttendance"))).toBe(false);
		const fetched = getDoc.mock.calls
			.map(([ref]) => ref.path)
			.filter((path) => path.startsWith("eventAttendance/"));
		expect(fetched).toEqual([
			"eventAttendance/e1_ana",
			"eventAttendance/e2_ana",
			"eventAttendance/e3_ana",
		]);
	});

	test("returns an empty eventAttendance list when the person belongs to no events", async () => {
		const out = (await adapterFor(null).read("ana")) as ExportWithAttendance;

		expect(out.eventAttendance).toEqual([]);
		const fetched = getDoc.mock.calls
			.map(([ref]) => ref.path)
			.filter((path) => path.startsWith("eventAttendance/"));
		expect(fetched).toEqual([]);
	});

	test("surfaces a refusal when reading an attendance answer fails", async () => {
		answers.set("events|memberIds array-contains ana", [
			snap("events/e1", { userId: "ana", title: "Mine" }),
		]);
		getDoc.mockImplementationOnce(async (ref: { path: string }) => ({
			data: () => documents.get(ref.path),
		}));
		getDoc.mockImplementation(async (ref: { path: string }) => {
			if (ref.path === "eventAttendance/e1_ana") {
				throw new Error("MARKER_ATTENDANCE_READ_DENIED");
			}
			return { data: () => documents.get(ref.path) };
		});

		try {
			await expect(adapterFor(null).read("ana")).rejects.toThrow(
				"MARKER_ATTENDANCE_READ_DENIED",
			);
		} finally {
			getDoc.mockImplementation(async (ref: { path: string }) => ({
				data: () => documents.get(ref.path),
			}));
		}
	});
});

describe("event attendance port and adapter (HU-1323)", () => {
	const attendanceAdapter = () => attendanceFn?.({} as Firestore);

	test("the port module exports eventAttendanceContext", async () => {
		await expect(
			import(/* @vite-ignore */ EVENT_ATTENDANCE_PORT_PATH),
		).resolves.toHaveProperty("eventAttendanceContext");
	});

	test("observes eventAttendance filtered by eventId and maps each answer including guests and updatedAt", () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		const onChange = vi.fn();
		const onError = vi.fn();
		const t1 = new Date("2026-12-30T18:00:00.000Z");
		const t2 = new Date("2026-12-30T19:00:00.000Z");

		adapter.observe("e1", onChange, onError);

		expect(onSnapshot).toHaveBeenCalledOnce();
		expect(snapshotListeners[0]?.queryKey).toBe(
			"eventAttendance|eventId == e1",
		);

		snapshotListeners[0]?.onNext({
			docs: [
				snap("eventAttendance/e1_ana", {
					eventId: "e1",
					userId: "ana",
					answer: "yes",
					guests: 2,
					updatedAt: { toDate: () => t1 },
				}),
				snap("eventAttendance/e1_luis", {
					eventId: "e1",
					userId: "luis",
					answer: "yes",
					updatedAt: { toDate: () => t2 },
				}),
				snap("eventAttendance/e1_marta", {
					eventId: "e1",
					userId: "marta",
					answer: "no",
					updatedAt: null,
				}),
			],
		});

		expect(onChange).toHaveBeenCalledExactlyOnceWith([
			{ userId: "ana", answer: "yes", guests: 2, updatedAt: t1 },
			{ userId: "luis", answer: "yes", guests: 0, updatedAt: t2 },
			{ userId: "marta", answer: "no", guests: 0, updatedAt: null },
		]);
		expect(onError).not.toHaveBeenCalled();
	});

	test("delivers subsequent snapshot updates to the observer", () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		const onChange = vi.fn();
		const onError = vi.fn();
		const t1 = new Date("2026-12-31T10:00:00.000Z");

		adapter.observe("e1", onChange, onError);
		snapshotListeners[0]?.onNext({ docs: [] });
		snapshotListeners[0]?.onNext({
			docs: [
				snap("eventAttendance/e1_ana", {
					eventId: "e1",
					userId: "ana",
					answer: "yes",
					guests: 1,
					updatedAt: { toDate: () => t1 },
				}),
			],
		});

		expect(onChange).toHaveBeenCalledTimes(2);
		expect(onChange).toHaveBeenNthCalledWith(1, []);
		expect(onChange).toHaveBeenNthCalledWith(2, [
			{ userId: "ana", answer: "yes", guests: 1, updatedAt: t1 },
		]);
	});

	test("unsubscribes from the Firestore listener when the returned function is called", () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		const unsubscribe = adapter.observe("e1", vi.fn(), vi.fn());
		unsubscribe();

		expect(snapshotListeners[0]?.unsubscribe).toHaveBeenCalledOnce();
	});

	test("forwards observation errors to onError", () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		const onChange = vi.fn();
		const onError = vi.fn();
		const readError = new Error("MARKER_ATTENDANCE_LISTEN_DENIED");

		adapter.observe("e1", onChange, onError);
		snapshotListeners[0]?.onError?.(readError);

		expect(onError).toHaveBeenCalledExactlyOnceWith(readError);
		expect(onChange).not.toHaveBeenCalled();
	});

	test.each([1, 3, 5])(
		"saves yes with %i companions and serverTimestamp to eventAttendance/{eventId}_{uid}",
		async (guests) => {
			const adapter = attendanceAdapter();
			expect(adapter).toBeDefined();
			if (!adapter) return;

			await adapter.save("e1", "ana", { answer: "yes", guests });

			expect(setDoc).toHaveBeenCalledExactlyOnceWith(
				{ path: "eventAttendance/e1_ana" },
				{
					eventId: "e1",
					userId: "ana",
					answer: "yes",
					guests,
					updatedAt: "server-time",
				},
			);
		},
	);

	test.each([
		["0 companions", { answer: "yes" as const, guests: 0 }],
		["omitted guests", { answer: "yes" as const }],
	])("omits guests when saving yes with %s", async (_label, input) => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		await adapter.save("e1", "ana", input);

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventAttendance/e1_ana" },
			{
				eventId: "e1",
				userId: "ana",
				answer: "yes",
				updatedAt: "server-time",
			},
		);
		const payload = setDoc.mock.calls[0]?.[1];
		expect("guests" in (payload ?? {})).toBe(false);
	});

	test("removes guests when changing from yes with companions to no", async () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		documents.set("eventAttendance/e1_ana", {
			eventId: "e1",
			userId: "ana",
			answer: "yes",
			guests: 3,
			updatedAt: "server-time",
		});

		await adapter.save("e1", "ana", { answer: "no" });

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventAttendance/e1_ana" },
			{
				eventId: "e1",
				userId: "ana",
				answer: "no",
				updatedAt: "server-time",
			},
		);
		const payload = setDoc.mock.calls[0]?.[1];
		expect("guests" in (payload ?? {})).toBe(false);
		const stored = documents.get("eventAttendance/e1_ana");
		expect("guests" in (stored ?? {})).toBe(false);
	});

	test("never writes guests when saving no even if guests is passed", async () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;

		await adapter.save("e1", "ana", { answer: "no", guests: 2 });

		expect(setDoc).toHaveBeenCalledExactlyOnceWith(
			{ path: "eventAttendance/e1_ana" },
			{
				eventId: "e1",
				userId: "ana",
				answer: "no",
				updatedAt: "server-time",
			},
		);
		const payload = setDoc.mock.calls[0]?.[1];
		expect("guests" in (payload ?? {})).toBe(false);
	});

	test.each([-1, 6, 1.5, Number.NaN])(
		"rejects invalid companion count (%s) without writing to Firestore",
		async (guests) => {
			const adapter = attendanceAdapter();
			expect(adapter).toBeDefined();
			if (!adapter) return;

			await expect(
				adapter.save("e1", "ana", { answer: "yes", guests }),
			).rejects.toThrow();
			expect(setDoc).not.toHaveBeenCalled();
		},
	);

	test("surfaces a write error when saving an attendance answer", async () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		setDoc.mockRejectedValueOnce(new Error("MARKER_ATTENDANCE_SAVE_DENIED"));

		await expect(
			adapter.save("e1", "ana", { answer: "yes", guests: 1 }),
		).rejects.toThrow("MARKER_ATTENDANCE_SAVE_DENIED");
	});

	test("deletes eventAttendance/{eventId}_{uid} and leaves other users' answers alone", async () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		documents.set("eventAttendance/e1_ana", {
			eventId: "e1",
			userId: "ana",
			answer: "yes",
			guests: 2,
			updatedAt: "server-time",
		});
		documents.set("eventAttendance/e1_luis", {
			eventId: "e1",
			userId: "luis",
			answer: "yes",
			updatedAt: "server-time",
		});

		await adapter.delete("e1", "ana");

		expect(deleteDoc).toHaveBeenCalledExactlyOnceWith({
			path: "eventAttendance/e1_ana",
		});
		expect(documents.has("eventAttendance/e1_ana")).toBe(false);
		expect(documents.has("eventAttendance/e1_luis")).toBe(true);
	});

	test("surfaces a write error when deleting an attendance answer", async () => {
		const adapter = attendanceAdapter();
		expect(adapter).toBeDefined();
		if (!adapter) return;
		deleteDoc.mockRejectedValueOnce(
			new Error("MARKER_ATTENDANCE_DELETE_DENIED"),
		);

		await expect(adapter.delete("e1", "ana")).rejects.toThrow(
			"MARKER_ATTENDANCE_DELETE_DENIED",
		);
	});
});
