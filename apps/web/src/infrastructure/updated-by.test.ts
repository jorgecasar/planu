import { ContextConsumer } from "@lit/context";
import { LitElement } from "lit";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { eventRepositoryContext } from "../application/context.js";
import { accountDataContext } from "../application/ports/account-data.js";
import type { EventRepositoryPort } from "../application/ports/event-repository.js";
import { sharingContext } from "../application/ports/sharing.js";
import type { PlanuEvent } from "../domain/event.js";

vi.hoisted(() => {
	const env = {
		VITE_FIREBASE_API_KEY: "x",
		VITE_FIREBASE_AUTH_DOMAIN: "planu-app.firebaseapp.com",
		VITE_FIREBASE_PROJECT_ID: "planu-app",
		VITE_FIREBASE_STORAGE_BUCKET: "planu-app.firebasestorage.app",
		VITE_FIREBASE_MESSAGING_SENDER_ID: "000000000000",
		VITE_FIREBASE_APP_ID: "1:000000000000:web:0000000000000000000000",
	};
	for (const [name, value] of Object.entries(env)) {
		(import.meta.env as Record<string, string>)[name] = value;
	}
});

const authCallbacks: Array<(user: unknown) => void> = [];
const fakeAuth = { currentUser: null as unknown };

const setDocMock = vi.fn(async () => {});
const deleteDocMock = vi.fn(async () => {});
const updateDocMock = vi.fn(async () => {});
const getDocMock = vi.fn(async (_ref: { path: string }) => ({
	exists: () => false,
	data: () => ({ userId: "MARKER_OWNER_HU1356" }) as Record<string, unknown>,
}));
const getDocsMock = vi.fn(async () => ({
	docs: [] as Array<{
		id: string;
		ref: { path: string };
		data: () => Record<string, unknown>;
	}>,
}));
const tx = {
	get: vi.fn((ref: { path: string }) => getDocMock(ref)),
	set: vi.fn(),
	delete: vi.fn(),
};
const runTransactionMock = vi.fn(
	async (_db: unknown, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
);
const batch = {
	update: vi.fn(),
	set: vi.fn(),
	delete: vi.fn(),
	commit: vi.fn(async () => {}),
};

vi.mock("./firebase/app-check.js", () => ({
	startAppCheckAtStartup: vi.fn(async () => {}),
	startAppCheck: vi.fn(async () => {}),
}));
vi.mock("./local-cache.js", () => ({
	prepareLocalCache: vi.fn(async () => false),
	openFirestore: vi.fn(() => ({})),
	clearLocalCache: vi.fn(async () => {}),
}));
vi.mock("./firebase/events-controller.js", () => ({
	EventsController: class {
		snapshot = { status: "ready" as const, events: [] };
		setUid() {}
		setInterested() {}
		setFirestore() {}
	},
}));
vi.mock("./firebase/account-export-adapter.js", () => ({
	createAccountExportAdapter: () => ({ read: async () => ({}) }),
	createNotificationSettingsAdapter: () => ({
		load: async () => ({
			invitations: false,
			expiring: false,
			starting: false,
			expiringLeadMin: 2880,
			startingLeadMin: 1440,
			consentVersion: 0,
			updatedAt: null,
		}),
	}),
	createPushRegistrationAdapter: () => ({
		register: async () => {},
		unregister: async () => {},
	}),
	createEventReminderAdapter: () => ({}),
	createEventAttendanceAdapter: () => ({}),
}));
vi.mock("firebase/app", () => {
	const fakeApp = { name: "[DEFAULT]", options: { projectId: "planu-app" } };
	return {
		getApps: () => [fakeApp],
		initializeApp: () => fakeApp,
		FirebaseError: class extends Error {
			code: string;
			constructor(code: string, message: string) {
				super(message);
				this.code = code;
			}
		},
	};
});
vi.mock("firebase/auth", () => ({
	browserLocalPersistence: {},
	initializeAuth: () => fakeAuth,
	connectAuthEmulator: vi.fn(),
	onAuthStateChanged: vi.fn((_a: unknown, cb: (u: unknown) => void) => {
		authCallbacks.push(cb);
		return () => {};
	}),
	signOut: vi.fn(async () => {}),
}));
vi.mock("firebase/storage", () => ({
	getStorage: () => ({}),
	connectStorageEmulator: vi.fn(),
	ref: (_storage: unknown, path: string) => ({ fullPath: path }),
	listAll: vi.fn(async () => ({ items: [] })),
	deleteObject: vi.fn(async () => {}),
}));
vi.mock("firebase/firestore", () => ({
	arrayRemove: (uid: string) => ({ arrayRemove: uid }),
	arrayUnion: (uid: string) => ({ arrayUnion: uid }),
	collection: (_db: unknown, name: string) => ({ path: name }),
	connectFirestoreEmulator: vi.fn(),
	deleteDoc: deleteDocMock,
	deleteField: () => "DELETE_FIELD",
	// Also called as `doc(collection(db, name))`, for a new document.
	doc: (db: unknown, name?: string | { path: string }, id?: string) => {
		const target = name ?? (db as { path: string });
		const base = typeof target === "string" ? target : target.path;
		return id === undefined
			? { path: `${base}/new-id`, id: "new-id" }
			: { path: `${base}/${id}`, id };
	},
	getDoc: getDocMock,
	getDocs: getDocsMock,
	onSnapshot: vi.fn(() => () => {}),
	query: (source: unknown, ...clauses: unknown[]) => ({ source, clauses }),
	runTransaction: runTransactionMock,
	serverTimestamp: () => "SERVER_TIMESTAMP",
	setDoc: setDocMock,
	terminate: vi.fn(async () => {}),
	Timestamp: {
		fromDate: (date: Date) => ({ toDate: () => date }),
		fromMillis: (millis: number) => ({ millis }),
	},
	updateDoc: updateDocMock,
	where: (field: string, op: string, value: unknown) => ({ field, op, value }),
	writeBatch: () => batch,
}));

const { FirebaseEventRepository } = await import(
	"./firebase/event-repository.js"
);
await import("./firebase/firebase-provider.js");
// The provider loads these on sign-in. Fetching them is not what is under test,
// and on a loaded machine it outlasts the `vi.waitFor` window of the first test.
await Promise.all([
	import("./firebase/image-store.js"),
	import("./firebase/account-data-adapter.js"),
	import("./firebase/sharing-adapter.js"),
]);

class AdaptersProbe extends LitElement {
	readonly eventRepository = new ContextConsumer(this, {
		context: eventRepositoryContext,
		subscribe: true,
	});
	readonly sharing = new ContextConsumer(this, {
		context: sharingContext,
		subscribe: true,
	});
	readonly accountData = new ContextConsumer(this, {
		context: accountDataContext,
		subscribe: true,
	});
}
customElements.define("planu-updated-by-probe", AdaptersProbe);

const WRITER_UID = "MARKER_WRITER_HU1356";
const OWNER_UID = "MARKER_OWNER_HU1356";

const BASE_VALUES: PlanuEvent = {
	title: "Cena",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	allDay: true,
	isPublic: false,
	imageUrl: "",
	userId: OWNER_UID,
	memberIds: [OWNER_UID, WRITER_UID],
	roles: { [WRITER_UID]: "editor" },
	tags: [],
};

let probe: AdaptersProbe;

async function mountSignedIn() {
	const provider = document.createElement("planu-firebase-provider");
	const el = document.createElement("planu-updated-by-probe") as AdaptersProbe;
	provider.append(el);
	document.body.append(provider);

	const user = {
		uid: WRITER_UID,
		email: "writer@example.com",
		emailVerified: true,
		displayName: "Writer",
		photoURL: null,
		providerData: [],
	};
	fakeAuth.currentUser = user;
	await vi.waitFor(() => expect(authCallbacks.length).toBeGreaterThan(0));
	authCallbacks.at(-1)?.(user);

	await vi.waitFor(() => {
		expect(el.eventRepository.value).toBeDefined();
		expect(el.sharing.value).toBeDefined();
		expect(el.accountData.value).toBeDefined();
	});
	return { provider, probe: el };
}

let mountedProvider: HTMLElement | undefined;

beforeEach(async () => {
	vi.clearAllMocks();
	getDocMock.mockResolvedValue({
		exists: () => false,
		data: () => ({ userId: OWNER_UID }),
	});
	getDocsMock.mockResolvedValue({ docs: [] });
	if (!mountedProvider) {
		const mounted = await mountSignedIn();
		mountedProvider = mounted.provider;
		probe = mounted.probe;
		vi.clearAllMocks();
	}
});

afterEach(() => {
	vi.clearAllMocks();
});

describe("client writes to plans store updatedBy with the writer's uid (HU-1356)", () => {
	test("create() online stores updatedBy with the creator's uid", async () => {
		const repo = probe.eventRepository.value as EventRepositoryPort;
		await repo.create(BASE_VALUES, WRITER_UID);

		expect(tx.set).toHaveBeenCalledWith(
			{ path: "events/new-id", id: "new-id" },
			expect.objectContaining({
				userId: WRITER_UID,
				updatedBy: WRITER_UID,
			}),
		);
	});

	test("create() offline stores updatedBy with the creator's uid", async () => {
		const offline = new FirebaseEventRepository(
			{} as ConstructorParameters<typeof FirebaseEventRepository>[0],
			() => false,
		);
		await offline.create(BASE_VALUES, WRITER_UID);

		expect(batch.set).toHaveBeenCalledWith(
			{ path: "events/new-id", id: "new-id" },
			expect.objectContaining({
				userId: WRITER_UID,
				updatedBy: WRITER_UID,
			}),
		);
	});

	test("update() stores updatedBy with the signed-in writer's uid, even when editing someone else's legacy plan or changing its image", async () => {
		const repo = probe.eventRepository.value as EventRepositoryPort;
		await repo.update("event-1", {
			...BASE_VALUES,
			title: "Plan editado",
			imageUrl: "https://firebasestorage.googleapis.com/v0/b/planu/o/new.jpg",
		});

		expect(setDocMock).toHaveBeenCalledWith(
			{ path: "events/event-1", id: "event-1" },
			expect.objectContaining({
				title: "Plan editado",
				imageUrl: "https://firebasestorage.googleapis.com/v0/b/planu/o/new.jpg",
				updatedBy: WRITER_UID,
			}),
			{ merge: true },
		);
		const [, written] = setDocMock.mock.calls[0] as unknown as [
			unknown,
			Record<string, unknown>,
		];
		expect(written).not.toHaveProperty("userId");
		expect(written).not.toHaveProperty("memberIds");
		expect(written).not.toHaveProperty("roles");
	});

	test("leave() stores updatedBy with the leaving guest's uid", async () => {
		const repo = probe.eventRepository.value as EventRepositoryPort;
		await repo.leave("event-1", WRITER_UID);

		expect(batch.update).toHaveBeenCalledWith(
			{ path: "events/event-1", id: "event-1" },
			expect.objectContaining({
				memberIds: { arrayRemove: WRITER_UID },
				[`roles.${WRITER_UID}`]: "DELETE_FIELD",
				updatedBy: WRITER_UID,
			}),
		);
	});

	test("acceptInvite() stores updatedBy with the invitee's uid", async () => {
		const sharing = probe.sharing.value;
		await sharing?.acceptInvite({
			id: `event-1_${WRITER_UID}`,
			eventId: "event-1",
			eventTitle: "Cena",
			inviteeUid: WRITER_UID,
			invitedByName: "Owner",
			role: "editor",
		});

		expect(batch.update).toHaveBeenCalledWith(
			{ path: "events/event-1", id: "event-1" },
			expect.objectContaining({
				memberIds: { arrayUnion: WRITER_UID },
				[`roles.${WRITER_UID}`]: "editor",
				updatedBy: WRITER_UID,
			}),
		);
	});

	test("updateEventMembership() stores updatedBy with the signed-in owner's uid on role change and guest removal", async () => {
		const sharing = probe.sharing.value;

		await sharing?.updateEventMembership("event-1", {
			memberIds: [WRITER_UID, "guest-1"],
			roles: { "guest-1": "editor" },
		});
		expect(batch.update).toHaveBeenCalledWith(
			{ path: "events/event-1", id: "event-1" },
			expect.objectContaining({
				memberIds: [WRITER_UID, "guest-1"],
				roles: { "guest-1": "editor" },
				updatedBy: WRITER_UID,
			}),
		);

		batch.update.mockClear();
		await sharing?.updateEventMembership(
			"event-1",
			{ memberIds: [WRITER_UID], roles: {} },
			"guest-1",
		);
		expect(batch.update).toHaveBeenCalledWith(
			{ path: "events/event-1", id: "event-1" },
			expect.objectContaining({
				memberIds: [WRITER_UID],
				roles: {},
				updatedBy: WRITER_UID,
			}),
		);
	});

	test("accountData.leaveEvent() stores updatedBy with the leaving user's uid", async () => {
		getDocsMock.mockResolvedValueOnce({
			docs: [
				{
					id: "event-1",
					ref: { path: "events/event-1" },
					data: () => ({
						userId: OWNER_UID,
						memberIds: [OWNER_UID, WRITER_UID],
						roles: { [WRITER_UID]: "viewer" },
					}),
				},
			],
		});

		const accountData = probe.accountData.value;
		await accountData?.leaveEvent("event-1", WRITER_UID);

		expect(batch.update).toHaveBeenCalledWith(
			{ path: "events/event-1", id: "event-1" },
			expect.objectContaining({
				memberIds: [OWNER_UID],
				roles: {},
				updatedBy: WRITER_UID,
			}),
		);
	});
});
