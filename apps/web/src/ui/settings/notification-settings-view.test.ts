import { type Context, ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import type { NotificationPermissionState } from "../../application/ports/notification-permission.js";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import { defaultNotificationSettings } from "../../domain/notification-settings.js";
import type { PlanuNotificationSettingsView } from "./notification-settings-view.js";

const [VAPID, sync, pr] = vi.hoisted(() => {
	const v = "MARKER_HU901_VAPID";
	(import.meta.env as Record<string, string>)["VITE_FIREBASE_VAPID_KEY"] = v;
	const fn = vi.fn(async (..._a: unknown[]) => {});
	return [v, fn, { syncPushRegistration: fn }] as const;
});
vi.mock("../../application/push-registration.js", () => pr);

import "./notification-settings-view.js";

const USER = { uid: "ana" } as SessionUser;

afterEach(() => {
	document.body.replaceChildren();
	sync.mockReset();
});

function port(
	over: Partial<NotificationSettingsPort> = {},
): NotificationSettingsPort {
	return {
		load: vi.fn(async () => defaultNotificationSettings()),
		save: vi.fn(async () => {}),
		...over,
	};
}

async function mount(given: NotificationSettingsPort) {
	const el = document.createElement(
		"planu-notification-settings-view",
	) as PlanuNotificationSettingsView;
	Object.assign(el, { user: USER, port: given });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const all = (el: PlanuNotificationSettingsView, selector: string) => [
	...(el.shadowRoot?.querySelectorAll<HTMLElement>(selector) ?? []),
];

const one = <T>(el: PlanuNotificationSettingsView, selector: string) =>
	el.shadowRoot?.querySelector(selector) as unknown as HTMLElement & T;

const status = (el: PlanuNotificationSettingsView) =>
	one(el, "[role=status]")?.textContent?.trim();

const loaded = (el: PlanuNotificationSettingsView) =>
	vi.waitFor(() => expect(all(el, "wa-switch")).toHaveLength(3));

function toggle(el: PlanuNotificationSettingsView, name: string) {
	const control = one<{ checked: boolean }>(el, `wa-switch[name=${name}]`);
	control.checked = !control.checked;
	control.dispatchEvent(new Event("change"));
}

test("each alert type is a fieldset with a described switch, and two have a lead time", async () => {
	const given = port();
	const el = await mount(given);
	await loaded(el);

	expect(given.load).toHaveBeenCalledExactlyOnceWith("ana");
	expect(all(el, "fieldset > legend")).toHaveLength(3);
	expect(all(el, "fieldset wa-switch[hint]")).toHaveLength(3);
	expect(
		all(el, "fieldset wa-select").map((s) => s.getAttribute("name")),
	).toEqual(["expiringLeadMin", "startingLeadMin"]);
	expect(all(el, "wa-select[name=expiringLeadMin] wa-option")).toHaveLength(6);
});

test("changing a switch or a lead time saves everything and confirms it", async () => {
	const given = port();
	const el = await mount(given);
	await loaded(el);

	toggle(el, "expiring");
	const lead = one<{ value: string }>(el, "wa-select[name=startingLeadMin]");
	lead.value = "60";
	lead.dispatchEvent(new Event("change"));

	expect(given.save).toHaveBeenLastCalledWith("ana", {
		...defaultNotificationSettings(),
		expiring: true,
		startingLeadMin: 60,
		consentVersion: 2,
	});
	await vi.waitFor(() => expect(status(el)).toBe("Saved."));
});

test.each(["invitations", "expiring", "starting"] as const)(
	"turning %s on records consent version 2 in the same save",
	async (name) => {
		const given = port();
		const el = await mount(given);
		await loaded(el);

		toggle(el, name);

		expect(given.save).toHaveBeenCalledOnce();
		expect(given.save).toHaveBeenCalledWith(
			"ana",
			expect.objectContaining({ [name]: true, consentVersion: 2 }),
		);
	},
);

test("granting the device permission saves consent version 2", async () => {
	const given = port({
		load: vi.fn(async () => ({
			...defaultNotificationSettings(),
			expiring: true,
			consentVersion: 0,
		})),
	});
	const permission = {
		state: vi.fn(() => "default" as const),
		request: vi.fn(async () => "granted" as const),
	};
	const el = document.createElement(
		"planu-notification-settings-view",
	) as PlanuNotificationSettingsView;
	Object.assign(el, {
		user: USER,
		port: given,
		loadPermission: async () => permission,
	});
	document.body.append(el);
	await loaded(el);
	await vi.waitFor(() => expect(one(el, "#allow")).not.toBeNull());

	one(el, "#allow").click();

	await vi.waitFor(() =>
		expect(given.save).toHaveBeenCalledWith(
			"ana",
			expect.objectContaining({ consentVersion: 2 }),
		),
	);
});

test("a failed save shows an alert and puts the stored value back", async () => {
	const el = await mount(
		port({
			save: async () => {
				throw new Error("permission-denied");
			},
		}),
	);
	await loaded(el);

	toggle(el, "invitations");

	await vi.waitFor(() => expect(one(el, "[role=alert]")).not.toBeNull());
	await el.updateComplete;
	expect(
		one<{ checked: boolean }>(el, "wa-switch[name=invitations]").checked,
	).toBe(false);
	expect(status(el)).toBe("");
});

test("a failed load shows an alert and no controls, and can be retried", async () => {
	const load = vi
		.fn(async () => defaultNotificationSettings())
		.mockRejectedValueOnce(new Error("offline"));
	const el = await mount(port({ load }));
	await vi.waitFor(() => expect(one(el, "[role=alert]")).not.toBeNull());
	expect(all(el, "wa-switch, wa-select, fieldset")).toHaveLength(0);

	one(el, "wa-button").click();

	await loaded(el);
	expect(one(el, "[role=alert]")).toBeNull();
});

type Ctx = Context<unknown, unknown>;
type Opts = Partial<NotificationSettingsPort>;
async function mountDevice(s: NotificationPermissionState, o?: Opts, c?: Ctx) {
	const permission = {
		state: vi.fn(() => s),
		request: vi.fn(async () => "granted" as const),
	};
	const push = { register: vi.fn(), unregister: vi.fn() };
	const el = document.createElement(
		"planu-notification-settings-view",
	) as PlanuNotificationSettingsView;
	Object.assign(el, {
		user: USER,
		port: port(o),
		loadPermission: async () => permission,
	});
	const host = document.body.appendChild(document.createElement("div"));
	if (c) new ContextProvider(host, { context: c, initialValue: push });
	host.append(el);
	await loaded(el);
	await vi.waitFor(() => expect(device(el)).not.toBe(""));
	return { el, permission, push };
}

const device = (el: PlanuNotificationSettingsView) =>
	one(el, "#device-state")?.textContent?.trim() ?? "";

test("the permission is only asked for by its button, never by loading or a switch", async () => {
	const { el, permission } = await mountDevice("default");
	toggle(el, "invitations");
	await el.updateComplete;
	expect(permission.request).not.toHaveBeenCalled();

	one(el, "#allow").click();
	// Synchronous: Safari drops the user gesture after an `await`.
	expect(permission.request).toHaveBeenCalledOnce();
	await vi.waitFor(() => expect(one(el, "#allow")).toBeNull());
	expect(device(el)).toContain("allows notifications");
	expect(el.shadowRoot?.activeElement?.id).toBe("device-title");
});

test.each([
	["granted", "allows notifications"],
	["denied", "are blocked"],
	["unsupported", "cannot show notifications"],
	["needs-install", "Home Screen"],
] as const)("%s is explained and offers no button", async (state, text) => {
	const { el } = await mountDevice(state, {
		load: async () => ({
			...defaultNotificationSettings(),
			starting: true,
			consentVersion: 0,
		}),
	});
	expect(device(el)).toContain(text);
	expect(one(el, "#allow")).toBeNull();
});

test("the device section does not say that nothing is sent yet", async () => {
	const { el } = await mountDevice("default");
	expect(el.shadowRoot?.textContent).not.toMatch(
		/does not send (?:any )?notifications/i,
	);
});

test("HU-901: toggle, save rollback, permission grant, serialized syncs", async () => {
	const m = await import("../../application/ports/push-registration.js");
	const ctx = (m as { pushRegistrationContext?: Ctx }).pushRegistrationContext;
	expect(ctx).toBeDefined();
	if (!ctx) return;
	const wait = vi.waitFor;
	const A = { session: "active", uid: "ana", permission: "granted" };
	const st = (k: boolean) => ({ ...A, keepToken: k, vapidKey: VAPID });
	const seq: string[] = [];
	let done = () => {};
	const hold = new Promise<void>((r) => {
		done = r;
	});
	sync.mockImplementation(async (_p, s) => {
		const x = (s as { keepToken?: boolean }).keepToken;
		seq.push(x ? "on>" : "off>");
		if (x) await hold;
		seq.push(x ? "on<" : "off<");
	});
	const a = await mountDevice("granted", {}, ctx);
	toggle(a.el, "invitations");
	await wait(() => expect(seq).toEqual(["on>"]));
	toggle(a.el, "invitations");
	await new Promise((r) => setTimeout(r, 20));
	expect(sync).toHaveBeenCalledTimes(1);
	done();
	await wait(() => expect(seq).toEqual(["on>", "on<", "off>", "off<"]));
	expect(sync.mock.calls).toEqual([a.push, a.push].map((p, i) => [p, st(!i)]));
	sync.mockReset();
	const bad = { save: () => Promise.reject(new Error("x")) };
	const b = await mountDevice("granted", bad, ctx);
	toggle(b.el, "invitations");
	await wait(() => expect(sync.mock.lastCall).toEqual([b.push, st(false)]));
	sync.mockReset();
	const def = defaultNotificationSettings();
	const on = { ...def, invitations: true, consentVersion: 1 };
	const c = await mountDevice("default", { load: async () => on }, ctx);
	one(c.el, "#allow").click();
	await wait(() => expect(sync.mock.lastCall).toEqual([c.push, st(true)]));
});

async function getPushCtx(): Promise<Ctx> {
	const m = await import("../../application/ports/push-registration.js");
	return (m as { pushRegistrationContext: Ctx }).pushRegistrationContext;
}

const activeState = (keepToken: boolean) => ({
	session: "active",
	uid: "ana",
	keepToken,
	permission: "granted",
	vapidKey: VAPID,
});

test.each(["expiring", "starting"] as const)(
	"turning %s on with granted permission registers with keepToken true",
	async (name) => {
		const ctx = await getPushCtx();
		const { el, push } = await mountDevice("granted", {}, ctx);

		toggle(el, name);

		await vi.waitFor(() =>
			expect(sync).toHaveBeenCalledWith(push, activeState(true)),
		);
	},
);

test("turning off one type keeps the token and consentVersion, and turning off the last one unregisters it", async () => {
	const ctx = await getPushCtx();
	const stored = {
		...defaultNotificationSettings(),
		invitations: true,
		expiring: true,
		consentVersion: 1,
	};
	const save = vi.fn(async () => {});
	const { el, push } = await mountDevice(
		"granted",
		{ load: async () => stored, save },
		ctx,
	);

	toggle(el, "invitations");
	await vi.waitFor(() =>
		expect(save).toHaveBeenCalledWith(
			"ana",
			expect.objectContaining({
				invitations: false,
				expiring: true,
				consentVersion: 1,
			}),
		),
	);
	expect(
		sync.mock.calls.every(
			([, s]) => (s as { keepToken?: boolean }).keepToken === true,
		),
	).toBe(true);

	toggle(el, "expiring");
	await vi.waitFor(() =>
		expect(save).toHaveBeenCalledWith(
			"ana",
			expect.objectContaining({
				invitations: false,
				expiring: false,
				consentVersion: 1,
			}),
		),
	);
	await vi.waitFor(() =>
		expect(sync).toHaveBeenCalledWith(push, activeState(false)),
	);
});

test("save rollback keeps the token when another consented type is still stored", async () => {
	const ctx = await getPushCtx();
	const stored = {
		...defaultNotificationSettings(),
		starting: true,
		consentVersion: 1,
	};
	const { el, push } = await mountDevice(
		"granted",
		{
			load: async () => stored,
			save: () => Promise.reject(new Error("offline")),
		},
		ctx,
	);

	toggle(el, "invitations");

	await vi.waitFor(() => expect(one(el, "[role=alert]")).not.toBeNull());
	await vi.waitFor(() =>
		expect(sync.mock.lastCall).toEqual([push, activeState(true)]),
	);
});

test.each(["expiring", "starting"] as const)(
	"clicking Allow with %s on and consentVersion 0 saves consent and syncs keepToken true",
	async (name) => {
		const ctx = await getPushCtx();
		const stored = {
			...defaultNotificationSettings(),
			[name]: true,
			consentVersion: 0,
		};
		const save = vi.fn(async () => {});
		const { el, push } = await mountDevice(
			"default",
			{ load: async () => stored, save },
			ctx,
		);

		one(el, "#allow").click();

		await vi.waitFor(() =>
			expect(save).toHaveBeenCalledWith(
				"ana",
				expect.objectContaining({ [name]: true, consentVersion: 2 }),
			),
		);
		await vi.waitFor(() =>
			expect(sync).toHaveBeenCalledWith(push, activeState(true)),
		);
	},
);

test("when Allow fails to save consentVersion 2,the device does not stay registered", async () => {
	const ctx = await getPushCtx();
	const stored = {
		...defaultNotificationSettings(),
		invitations: true,
		consentVersion: 0,
	};
	const save = vi.fn(async () => {
		throw new Error("permission-denied");
	});
	const { el, push } = await mountDevice(
		"default",
		{ load: async () => stored, save },
		ctx,
	);

	one(el, "#allow").click();

	await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
	await new Promise((r) => setTimeout(r, 30));
	const calls = sync.mock.calls;
	const kept =
		calls.length > 0 &&
		((calls.at(-1)?.[1] as { keepToken?: boolean; invitations?: boolean })
			?.keepToken === true ||
			(calls.at(-1)?.[1] as { invitations?: boolean })?.invitations === true);
	expect(kept).toBe(false);
	expect(calls.every(([p]) => p === push)).toBe(true);
});

test("legacy settings with consentVersion 0 never get a new consentVersion from opening, lead time change, or turning off a type", async () => {
	const ctx = await getPushCtx();
	const stored = {
		...defaultNotificationSettings(),
		invitations: true,
		expiring: true,
		consentVersion: 0,
	};
	const save = vi.fn(async () => {});
	const { el } = await mountDevice(
		"granted",
		{ load: async () => stored, save },
		ctx,
	);

	expect(save).not.toHaveBeenCalled();
	expect(sync).not.toHaveBeenCalled();

	const lead = one<{ value: string }>(el, "wa-select[name=expiringLeadMin]");
	lead.value = "60";
	lead.dispatchEvent(new Event("change"));
	await vi.waitFor(() =>
		expect(save).toHaveBeenCalledWith(
			"ana",
			expect.objectContaining({ expiringLeadMin: 60, consentVersion: 0 }),
		),
	);

	toggle(el, "invitations");
	await vi.waitFor(() =>
		expect(save).toHaveBeenCalledWith(
			"ana",
			expect.objectContaining({
				invitations: false,
				expiring: true,
				consentVersion: 0,
			}),
		),
	);
	expect(
		sync.mock.calls.some(
			([, s]) => (s as { keepToken?: boolean }).keepToken === true,
		),
	).toBe(false);
});

async function mountPendingPermission() {
	const ctx = await getPushCtx();
	let resolvePermission!: () => void;
	const permissionPort = {
		state: vi.fn(() => "granted" as const),
		request: vi.fn(async () => "granted" as const),
	};
	const push = { register: vi.fn(), unregister: vi.fn() };
	const el = document.createElement(
		"planu-notification-settings-view",
	) as PlanuNotificationSettingsView;
	Object.assign(el, {
		user: USER,
		port: port(),
		loadPermission: () =>
			new Promise<typeof permissionPort>((resolve) => {
				resolvePermission = () => resolve(permissionPort);
			}),
	});
	const host = document.body.appendChild(document.createElement("div"));
	new ContextProvider(host, { context: ctx, initialValue: push });
	host.append(el);
	await loaded(el);
	return { el, push, resolvePermission };
}

test("toggling a type before permission finishes loading waits and syncs with the loaded permission", async () => {
	const { el, push, resolvePermission } = await mountPendingPermission();

	toggle(el, "expiring");
	await new Promise((r) => setTimeout(r, 20));
	expect(sync).not.toHaveBeenCalled();

	resolvePermission();
	await vi.waitFor(() =>
		expect(sync).toHaveBeenCalledWith(push, activeState(true)),
	);
});

test("turning a type on over a version 1 consent records version 2", async () => {
	const save = vi.fn(async () => {});
	const el = await mount(
		port({
			load: async () => ({
				...defaultNotificationSettings(),
				invitations: true,
				consentVersion: 1,
			}),
			save,
		}),
	);
	await new Promise((resolve) => setTimeout(resolve, 50));
	await el.updateComplete;

	toggle(el, "expiring");

	expect(save).toHaveBeenCalledExactlyOnceWith(
		"ana",
		expect.objectContaining({ expiring: true, consentVersion: 2 }),
	);
});

test.each(["disconnect", "sign-out", "account-change"] as const)(
	"a pending sync waiting for permission load is dropped after %s",
	async (reason) => {
		const { el, resolvePermission } = await mountPendingPermission();

		toggle(el, "invitations");
		if (reason === "disconnect") {
			el.remove();
		} else if (reason === "sign-out") {
			Object.assign(el, { user: null });
			await el.updateComplete;
		} else {
			Object.assign(el, { user: { uid: "other" } as SessionUser });
			await el.updateComplete;
		}
		resolvePermission();
		await new Promise((r) => setTimeout(r, 40));

		expect(sync).not.toHaveBeenCalled();
	},
);
