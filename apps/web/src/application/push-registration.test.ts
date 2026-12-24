import { expect, test, vi } from "vitest";
import type { NotificationPermissionState } from "./ports/notification-permission.js";

/** Port contract the push-registration use case delegates device calls to. */
interface PushRegistrationPort {
	register(uid: string, vapidKey: string): Promise<void>;
	unregister(uid: string): Promise<void>;
}

/** Input contract for `syncPushRegistration` in `./push-registration.js`. */
type PushRegistrationState =
	| {
			session: "active";
			uid: string;
			invitations: boolean;
			permission: NotificationPermissionState;
			vapidKey?: string | undefined;
	  }
	| {
			session: "signed-out" | "expired";
			uid: string;
	  };

type SyncPushRegistration = (
	port: PushRegistrationPort,
	state: PushRegistrationState,
) => Promise<void>;

const USE_CASE_MODULE = "./push-registration.js";
const marker = (label: string) => `MARKER_HU894_${label}`;
const UID = marker("USER");
const PUBLIC_VAPID = marker("VAPID");

async function loadUseCase(): Promise<SyncPushRegistration | undefined> {
	try {
		const mod = (await import(/* @vite-ignore */ USE_CASE_MODULE)) as {
			syncPushRegistration?: SyncPushRegistration;
		};
		return mod.syncPushRegistration;
	} catch {
		return undefined;
	}
}

const active = (
	over: Partial<Extract<PushRegistrationState, { session: "active" }>> = {},
): PushRegistrationState => ({
	session: "active",
	uid: UID,
	invitations: true,
	permission: "granted",
	vapidKey: PUBLIC_VAPID,
	...over,
});

function fakePort(): PushRegistrationPort {
	return {
		register: vi.fn<PushRegistrationPort["register"]>(async () => undefined),
		unregister: vi.fn<PushRegistrationPort["unregister"]>(
			async () => undefined,
		),
	};
}

test("registers the device when invitations are on, permission is granted and a key exists", async () => {
	const syncPushRegistration = await loadUseCase();
	expect(syncPushRegistration).toBeDefined();
	if (!syncPushRegistration) return;

	const port = fakePort();
	await syncPushRegistration(port, active());

	expect(port.register).toHaveBeenCalledExactlyOnceWith(UID, PUBLIC_VAPID);
	expect(port.unregister).not.toHaveBeenCalled();
});

test.each<NotificationPermissionState>([
	"default",
	"denied",
	"unsupported",
	"needs-install",
])("stores nothing when permission is %s", async (permission) => {
	const syncPushRegistration = await loadUseCase();
	expect(syncPushRegistration).toBeDefined();
	if (!syncPushRegistration) return;

	const port = fakePort();
	await syncPushRegistration(port, active({ permission }));

	expect(port.register).not.toHaveBeenCalled();
	expect(port.unregister).not.toHaveBeenCalled();
});

test.each<string | undefined>([undefined, "", "   "])(
	"stores nothing when the public VAPID key is missing or blank (%j)",
	async (vapidKey) => {
		const syncPushRegistration = await loadUseCase();
		expect(syncPushRegistration).toBeDefined();
		if (!syncPushRegistration) return;

		const port = fakePort();
		await syncPushRegistration(port, active({ vapidKey }));

		expect(port.register).not.toHaveBeenCalled();
		expect(port.unregister).not.toHaveBeenCalled();
	},
);

test("unregisters the device when invitations notices are turned off", async () => {
	const syncPushRegistration = await loadUseCase();
	expect(syncPushRegistration).toBeDefined();
	if (!syncPushRegistration) return;

	const port = fakePort();
	await syncPushRegistration(port, active({ invitations: false }));

	expect(port.unregister).toHaveBeenCalledExactlyOnceWith(UID);
	expect(port.register).not.toHaveBeenCalled();
});

test("unregisters the device on explicit sign out", async () => {
	const syncPushRegistration = await loadUseCase();
	expect(syncPushRegistration).toBeDefined();
	if (!syncPushRegistration) return;

	const port = fakePort();
	await syncPushRegistration(port, { session: "signed-out", uid: UID });

	expect(port.unregister).toHaveBeenCalledExactlyOnceWith(UID);
	expect(port.register).not.toHaveBeenCalled();
});

test("does nothing when the session only expires", async () => {
	const syncPushRegistration = await loadUseCase();
	expect(syncPushRegistration).toBeDefined();
	if (!syncPushRegistration) return;

	const port = fakePort();
	await syncPushRegistration(port, { session: "expired", uid: UID });

	expect(port.register).not.toHaveBeenCalled();
	expect(port.unregister).not.toHaveBeenCalled();
});
