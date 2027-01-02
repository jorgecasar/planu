import { type Context, ContextEvent } from "@lit/context";
import { expect, test, vi } from "vitest";
import { sessionContext, userContext } from "../../application/context.js";

const V = vi.hoisted(() => {
	const v = "MARKER_HU901_VAPID";
	const env = {
		VITE_FIREBASE_API_KEY: "x",
		VITE_FIREBASE_AUTH_DOMAIN: "planu-app.firebaseapp.com",
		VITE_FIREBASE_PROJECT_ID: "planu-app",
		VITE_FIREBASE_APP_ID: "1:000000000000:web:0000000000000000000000",
	};
	for (const [name, value] of Object.entries(env)) {
		(import.meta.env as Record<string, string>)[name] = value;
	}
	(import.meta.env as Record<string, string>)["VITE_FIREBASE_VAPID_KEY"] = v;
	return v;
});

const calls: string[] = [];
const authCbs: Array<(u: unknown) => void> = [];
const fakeAuth = { currentUser: null as unknown };
const order: string[] = [];
const ok = async () => {};
const g = "granted" as const;
let release!: () => void;
const gate = new Promise<void>((resolve) => {
	release = resolve;
});
const startAppCheckAtStartup = vi.fn(async () => {
	calls.push("app-check");
	await gate;
});
const pushPort = { register: vi.fn(), unregister: vi.fn() };
const sync = vi.fn(async (_p: unknown, s: unknown) => {
	if ((s as { session?: string }).session === "signed-out") order.push("out");
});
vi.mock("./app-check.js", () => ({
	startAppCheckAtStartup,
	startAppCheck: vi.fn(),
}));
vi.mock("firebase/auth", async (importOriginal) => {
	const original = await importOriginal<typeof import("firebase/auth")>();
	return {
		...original,
		initializeAuth: () => fakeAuth,
		connectAuthEmulator: vi.fn(),
		onAuthStateChanged: vi.fn((_a: unknown, cb: (u: unknown) => void) => {
			calls.push("auth");
			authCbs.push(cb);
			return () => {};
		}),
		signOut: vi.fn(async () => void order.push("sign-out")),
	};
});
const allOff = {
	invitations: false,
	expiring: false,
	starting: false,
	expiringLeadMin: 2880,
	startingLeadMin: 1440,
	consentVersion: 0,
	updatedAt: null,
};
const sh = { publishDirectoryEntry: ok, claimPendingOffers: ok };
const ns = {
	load: vi.fn(async () => ({
		...allOff,
		invitations: true,
		consentVersion: 1,
	})),
	save: ok,
};
const pm = { state: () => g, request: async () => g };
const bp = { createBrowserPermission: () => pm };
const pr = { syncPushRegistration: sync };
const expMod = {
	createAccountExportAdapter: () => ({ read: ok }),
	createNotificationSettingsAdapter: () => ns,
	createPushRegistrationAdapter: () => pushPort,
	createEventReminderAdapter: () => ({}),
	createEventAttendanceAdapter: () => ({}),
};
vi.mock("./sharing-adapter.js", () => ({ createSharingAdapter: () => sh }));
vi.mock("./account-export-adapter.js", () => expMod);
vi.mock("../notifications/browser-permission.js", () => bp);
vi.mock("../../application/push-registration.js", () => pr);

await import("./firebase-provider.js");
// The provider loads these on the first sign-in. Fetching them is not what is
// under test, and on a loaded machine it outlasts the `vi.waitFor` window.
await Promise.all([
	import("firebase/firestore"),
	import("firebase/storage"),
	import("../local-cache.js"),
	import("./event-repository.js"),
	import("./image-store.js"),
	import("./account-data-adapter.js"),
	import("./account-export-adapter.js"),
	import("./sharing-adapter.js"),
	import("./events-controller.js"),
	import("../notifications/browser-permission.js"),
	import("../../domain/notification-settings.js"),
]);

test("App Check is started before the first Auth call, and not twice", async () => {
	const provider = document.createElement("planu-firebase-provider");
	document.body.append(provider);

	await Promise.resolve();
	expect(calls).toEqual(["app-check"]);

	release();
	await vi.waitFor(() => expect(calls).toEqual(["app-check", "auth"]));
	expect(startAppCheckAtStartup).toHaveBeenCalledTimes(1);
	provider.remove();
});

test.each([
	["only expiring with consent", { expiring: true, consentVersion: 1 }, true],
	["only starting with consent", { starting: true, consentVersion: 1 }, true],
	[
		"invitations without consent",
		{ invitations: true, consentVersion: 0 },
		false,
	],
	["all off with consent", { consentVersion: 1 }, false],
] as const)(
	"sign-in sync computes keepToken=%s for %s",
	async (_label, patch, keepToken) => {
		vi.clearAllMocks();
		ns.load.mockResolvedValueOnce({ ...allOff, ...patch });
		const startCount = authCbs.length;
		const provider = document.createElement("planu-firebase-provider");
		document.body.append(provider);
		await vi.waitFor(() => expect(authCbs.length).toBeGreaterThan(startCount));
		const user = {
			uid: "ana",
			email: null,
			emailVerified: true,
			providerData: [],
		};
		fakeAuth.currentUser = user;
		authCbs.at(-1)?.(user);

		await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
		expect(sync).toHaveBeenCalledWith(pushPort, {
			session: "active",
			uid: "ana",
			keepToken,
			permission: g,
			vapidKey: V,
		});
		provider.remove();
	},
);

test("sign-in syncs push, expired keeps token, sign-out unlinks first", async () => {
	vi.clearAllMocks();
	const startCount = authCbs.length;
	const m = await import("../../application/ports/push-registration.js");
	const ctx = (m as { pushRegistrationContext?: Context<unknown, unknown> })
		.pushRegistrationContext;
	expect(ctx).toBeDefined();
	if (!ctx) return;
	const ask = <T>(el: Element, c: Context<unknown, T>) => {
		const v: T[] = [];
		el.dispatchEvent(new ContextEvent(c, el, (x) => v.push(x)));
		return v[0];
	};
	const mk = () =>
		document.body
			.appendChild(document.createElement("planu-firebase-provider"))
			.appendChild(document.createElement("div"));
	const [eEl, oEl] = [mk(), mk()];
	await vi.waitFor(() => expect(authCbs).toHaveLength(startCount + 2));
	const u = { uid: "ana", email: null, emailVerified: true, providerData: [] };
	fakeAuth.currentUser = u;
	for (const cb of authCbs.slice(startCount)) cb(u);
	await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(2));
	const A = { session: "active", uid: "ana", keepToken: true, permission: g };
	expect(sync).toHaveBeenCalledWith(pushPort, { ...A, vapidKey: V });
	expect(ask(oEl, ctx)).toBe(pushPort);
	const outArg = { session: "signed-out", uid: "ana" };
	vi.clearAllMocks();
	authCbs[startCount]?.(null);
	await vi.waitFor(() => expect(ask(eEl, userContext)).toBeNull());
	expect(sync).not.toHaveBeenCalledWith(pushPort, outArg);
	expect(pushPort.unregister).not.toHaveBeenCalled();
	vi.clearAllMocks();
	await ask(oEl, sessionContext)?.signOut();
	expect(sync).toHaveBeenCalledExactlyOnceWith(pushPort, outArg);
	expect(order).toEqual(["out", "sign-out"]);
	document.body.replaceChildren();
});
