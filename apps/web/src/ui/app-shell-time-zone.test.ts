import "./app-shell.js";
import { ContextProvider } from "@lit/context";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { userContext } from "../application/context.js";
import { errorReporterContext } from "../application/ports/error-reporter.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../application/ports/notification-settings.js";
import type { SessionUser } from "../application/ports/session.js";
import {
	defaultNotificationSettings,
	type NotificationSettings,
} from "../domain/notification-settings.js";
import type { PlanuApp } from "./app-shell.js";

const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const otherZone =
	deviceZone === "Europe/Madrid" ? "Asia/Tokyo" : "Europe/Madrid";

const USER: SessionUser = {
	uid: "MARKER_HU1084_UID",
	email: "marker-hu1084@example.invalid",
	displayName: null,
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

/** Accepted an older consent text, with non-default switches and lead times. */
const ACCEPTED: NotificationSettings = {
	invitations: true,
	expiring: false,
	starting: true,
	expiringLeadMin: 10080,
	startingLeadMin: 180,
	consentVersion: 1,
	updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const KEPT = {
	invitations: true,
	expiring: false,
	starting: true,
	expiringLeadMin: 10080,
	startingLeadMin: 180,
	consentVersion: 1,
};

const SIGNAL_TIMEOUT_MS = 3000;
const SETTLE_MS = 300;

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The first call of a spy, bounded so a test fails by assertion. */
function signal() {
	let fire = (): void => {};
	const fired = new Promise<void>((resolve) => {
		fire = resolve;
	});
	return {
		fire: () => fire(),
		wait: () => Promise.race([fired, sleep(SIGNAL_TIMEOUT_MS)]),
	};
}

function fakePort(
	stored: NotificationSettings,
	saveResult: () => Promise<void> = () => Promise.resolve(),
) {
	const loaded = signal();
	const saved = signal();
	const load = vi.fn<NotificationSettingsPort["load"]>(async () => {
		loaded.fire();
		return { ...stored };
	});
	const save = vi.fn<NotificationSettingsPort["save"]>(() => {
		saved.fire();
		return saveResult();
	});
	return { port: { load, save }, load, save, loaded, saved };
}

/** On the profile page: nothing else there reads the alert settings. */
function mount(port: NotificationSettingsPort, user: SessionUser | null) {
	window.history.pushState({}, "", "/app/profile");
	const host = document.createElement("div");
	document.body.append(host);
	const session = new ContextProvider(host, {
		context: userContext,
		initialValue: user,
	});
	new ContextProvider(host, {
		context: notificationSettingsContext,
		initialValue: port,
	});
	const report = vi.fn();
	new ContextProvider(host, {
		context: errorReporterContext,
		initialValue: { report },
	});
	const app = document.createElement("planu-app") as PlanuApp;
	host.append(app);
	return { app, session, report };
}

const globalReport = vi.fn<typeof reportError>();

beforeEach(() => {
	// The real one raises a window error, which would fail the whole run.
	vi.stubGlobal("reportError", globalReport);
});

afterEach(() => {
	document.body.replaceChildren();
	globalReport.mockClear();
	vi.unstubAllGlobals();
	window.history.pushState({}, "", "/app/login");
});

test.each([
	["has no time zone", ACCEPTED],
	["has another time zone", { ...ACCEPTED, timeZone: otherZone }],
])(
	"saves accepted settings again when the stored document %s",
	async (_, stored) => {
		const { port, load, save, saved } = fakePort(stored);

		mount(port, USER);
		await saved.wait();
		await sleep(SETTLE_MS);

		expect(load).toHaveBeenCalledWith(USER.uid);
		expect(save).toHaveBeenCalledExactlyOnceWith(
			USER.uid,
			expect.objectContaining(KEPT),
		);
	},
);

test("writes nothing for someone who has not accepted alerts", async () => {
	const { port, load, save, loaded } = fakePort(defaultNotificationSettings());

	mount(port, USER);
	await loaded.wait();
	await sleep(SETTLE_MS);

	expect(load).toHaveBeenCalledWith(USER.uid);
	expect(save).not.toHaveBeenCalled();
});

test("writes nothing when the stored zone already matches the device", async () => {
	const { port, load, save, loaded } = fakePort({
		...ACCEPTED,
		timeZone: deviceZone,
	});

	mount(port, USER);
	await loaded.wait();
	await sleep(SETTLE_MS);

	expect(load).toHaveBeenCalledWith(USER.uid);
	expect(save).not.toHaveBeenCalled();
});

test("reads and writes nothing until somebody signs in", async () => {
	const { port, load, save, saved } = fakePort(ACCEPTED);

	const { session } = mount(port, null);
	await sleep(SETTLE_MS);
	const callsBeforeSignIn = load.mock.calls.length + save.mock.calls.length;
	session.setValue(USER);
	await saved.wait();

	expect(callsBeforeSignIn).toBe(0);
	expect(save).toHaveBeenCalledExactlyOnceWith(
		USER.uid,
		expect.objectContaining(KEPT),
	);
});

test("does it once per session, even when the same account is reported again", async () => {
	const { port, save, saved } = fakePort(ACCEPTED);

	const { session } = mount(port, USER);
	await saved.wait();
	session.setValue({ ...USER });
	await sleep(SETTLE_MS);

	expect(save).toHaveBeenCalledTimes(1);
});

test("reports a failed save and keeps the app usable", async () => {
	const failure = new Error("MARKER_HU1084_SAVE_FAILED");
	const { port, saved } = fakePort(ACCEPTED, () => Promise.reject(failure));

	const { app, report } = mount(port, USER);
	await saved.wait();
	await sleep(SETTLE_MS);

	const reported = [...globalReport.mock.calls, ...report.mock.calls].map(
		([error]) => error,
	);
	expect(reported).toContain(failure);
	expect(app.shadowRoot?.querySelector("planu-profile-view")).not.toBeNull();
});

test("does not hold the app back while the save is still pending", async () => {
	const { port, save, saved } = fakePort(
		ACCEPTED,
		() => new Promise<void>(() => {}),
	);

	const { app } = mount(port, USER);
	await saved.wait();
	await sleep(SETTLE_MS);

	expect(save).toHaveBeenCalledTimes(1);
	expect(app.shadowRoot?.querySelector("planu-profile-view")).not.toBeNull();
});
