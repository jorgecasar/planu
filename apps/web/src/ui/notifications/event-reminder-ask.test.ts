import { type Context, ContextProvider } from "@lit/context";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	notificationPermissionContext as permissionContext,
	userContext,
} from "../../application/context.js";
import { eventReminderContext } from "../../application/ports/event-reminder.js";
import type { NotificationPermissionState as Permission } from "../../application/ports/notification-permission.js";
import { notificationSettingsContext } from "../../application/ports/notification-settings.js";
import { pushRegistrationContext } from "../../application/ports/push-registration.js";
import type { StoredEvent } from "../../domain/event.js";
import type { EventReminder } from "../../domain/event-reminder.js";
import {
	CURRENT_CONSENT_VERSION as CONSENT,
	defaultNotificationSettings as defaults,
	type NotificationSettings as Settings,
} from "../../domain/notification-settings.js";
import "./event-reminder.js";

const VAPID = "MARKER_HU957_VAPID";
const NOT_RECEIVED = /this device (will not|won['’]t) (receive|get)/i;
const TURN_ON = /\bturn on\b/i;
const NOT_NOW = /\bnot now\b/i;

type Reminder = HTMLElement & { event: StoredEvent };
type Control = HTMLElement & { checked: boolean; disabled: boolean };

beforeEach(() => {
	localStorage.clear();
	(import.meta.env as Record<string, string>)["VITE_FIREBASE_VAPID_KEY"] =
		VAPID;
});

afterEach(() => document.body.replaceChildren());

const startingEvent = {
	id: "e1",
	title: "Concierto de verano",
	startDate: new Date(2030, 5, 12),
	endDate: null,
} as StoredEvent;
const expiringEvent = {
	...startingEvent,
	startDate: null,
	endDate: new Date(2030, 5, 20),
};

/** Consented, with both event notices on. */
const receiving = (over: Partial<Settings> = {}): Settings => ({
	...defaults(),
	starting: true,
	expiring: true,
	consentVersion: CONSENT,
	...over,
});

interface Options {
	permission?: Permission;
	answer?: Permission;
	settings?: Settings;
	event?: StoredEvent;
	reminder?: EventReminder;
}

/** Lets pending loads and saves settle and repaint. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

async function mount(options: Options = {}) {
	let permission = options.permission ?? "default";
	const request = vi.fn(async () => {
		permission = options.answer ?? "granted";
		return permission;
	});
	// Stateful, so a later load sees what was saved.
	let settings = options.settings ?? defaults();
	const saveSettings = vi.fn(async (_uid: string, next: Settings) => {
		settings = next;
	});
	let reminder = options.reminder ?? { notify: false };
	const saveReminder = vi.fn(
		async (_eventId: string, _uid: string, next: EventReminder) => {
			reminder = next;
		},
	);
	const register = vi.fn(async () => {});

	const host = document.createElement("div");
	const provide = (context: unknown, initialValue: unknown) =>
		new ContextProvider(host, {
			context: context as Context<unknown, unknown>,
			initialValue,
		});
	provide(userContext, { uid: "ana", emailVerified: true });
	provide(eventReminderContext, {
		load: async () => reminder,
		save: saveReminder,
	});
	provide(notificationSettingsContext, {
		load: async () => settings,
		save: saveSettings,
	});
	provide(permissionContext, async () => ({
		state: () => permission,
		request,
	}));
	provide(pushRegistrationContext, { register, unregister: async () => {} });
	document.body.append(host);

	const el = document.createElement("planu-event-reminder") as Reminder;
	el.event = options.event ?? startingEvent;
	host.append(el);
	await vi.waitFor(() => {
		const control = el.shadowRoot?.querySelector<Control>("wa-switch");
		if (!control || control.disabled) throw new Error("switch not ready");
	});
	await settle();
	return { el, host, request, saveSettings, saveReminder, register };
}

const toggle = (el: Reminder) =>
	el.shadowRoot?.querySelector<Control>("wa-switch") as Control;

async function flip(el: Reminder, checked: boolean): Promise<void> {
	const control = toggle(el);
	control.checked = checked;
	control.dispatchEvent(new Event("change"));
	await settle();
}

const card = (el: Reminder) =>
	el.shadowRoot?.querySelector("planu-push-ask-card");

const button = (el: Reminder, label: RegExp): HTMLButtonElement | null =>
	[...(card(el)?.querySelectorAll("button") ?? [])].find((node) =>
		label.test(node.textContent ?? ""),
	) ?? null;

/** What the element says outside the card. */
function said(el: Reminder): string {
	const walk = (node: Node): string => {
		if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
		const name = node.nodeName;
		if (name === "STYLE" || name === "PLANU-PUSH-ASK-CARD") return "";
		return [...node.childNodes].map(walk).join(" ");
	};
	return walk(el.shadowRoot as Node).replace(/\s+/g, " ");
}

const unreachable: [string, Options][] = [
	["permission was never asked", {}],
	[
		"nothing was consented",
		{
			permission: "granted",
			settings: receiving({ consentVersion: 0 }),
		},
	],
	[
		"permission was never asked, with the notices on since consent version 1",
		{ settings: receiving({ consentVersion: 1 }) },
	],
	[
		"the starting notice is off with consent version 1",
		{
			permission: "granted",
			settings: receiving({ starting: false, consentVersion: 1 }),
		},
	],
	[
		"the starting notice is off for an event with a start",
		{ permission: "granted", settings: receiving({ starting: false }) },
	],
	[
		"the expiring notice is off for an event with only an end",
		{
			permission: "granted",
			settings: receiving({ expiring: false }),
			event: expiringEvent,
		},
	],
];

test.each([
	...unreachable,
	["the app is not installed yet", { permission: "needs-install" }],
] satisfies [string, Options][])(
	"switching the alert on offers the card when %s",
	async (_why, options) => {
		const { el, request } = await mount(options);

		await flip(el, true);

		await vi.waitFor(() => expect(button(el, NOT_NOW)).not.toBeNull());
		expect(card(el)?.textContent).not.toMatch(/invit/i);
		expect(request).not.toHaveBeenCalled();
	},
);

test.each([
	["event with a start", receiving({ expiring: false }), startingEvent],
	["event with only an end", receiving({ starting: false }), expiringEvent],
	[
		"event with a start, consent version 1",
		receiving({ expiring: false, consentVersion: 1 }),
		startingEvent,
	],
	[
		"event with only an end, consent version 1",
		receiving({ starting: false, consentVersion: 1 }),
		expiringEvent,
	],
])(
	"a device that receives the alert gets no card: %s",
	async (_why, settings, event) => {
		const able = await mount({ permission: "granted", settings, event });
		await flip(able.el, true);
		const offered = button(able.el, TURN_ON);
		const explained = said(able.el);
		able.host.remove();

		// Control: the same device with nothing turned on is offered the card.
		const unable = await mount({ permission: "granted", event });
		await flip(unable.el, true);

		await vi.waitFor(() => expect(button(unable.el, TURN_ON)).not.toBeNull());
		expect(offered).toBeNull();
		expect(explained).not.toMatch(NOT_RECEIVED);
	},
);

test("Turn on records the consent and both event notices, not invitations", async () => {
	const initial = { ...defaults(), startingLeadMin: 180 as const };
	const { el, request, saveSettings, register } = await mount({
		settings: initial,
	});
	await flip(el, true);
	await vi.waitFor(() => expect(button(el, TURN_ON)).not.toBeNull());

	button(el, TURN_ON)?.click();
	// Synchronous: Safari drops the user gesture after an await.
	expect(request).toHaveBeenCalledTimes(1);
	await settle();

	expect(saveSettings).toHaveBeenCalledExactlyOnceWith("ana", {
		...initial,
		starting: true,
		expiring: true,
		consentVersion: CONSENT,
	});
	expect(register).toHaveBeenCalledExactlyOnceWith("ana", VAPID);
	expect(button(el, TURN_ON)).toBeNull();
	expect(said(el)).not.toMatch(NOT_RECEIVED);
});

test.each([
	["Not now", NOT_NOW, 0],
	["a refused permission", TURN_ON, 1],
])(
	"%s keeps the alert and says this device will not receive it",
	async (_how, label, requests) => {
		const { el, request, saveSettings, saveReminder } = await mount({
			answer: "denied",
		});
		await flip(el, true);
		await vi.waitFor(() => expect(button(el, label)).not.toBeNull());

		button(el, label)?.click();
		await settle();

		expect(said(el)).toMatch(NOT_RECEIVED);
		expect(button(el, TURN_ON)).toBeNull();
		expect(toggle(el).checked).toBe(true);
		expect(saveReminder).toHaveBeenCalledExactlyOnceWith(
			"e1",
			"ana",
			expect.objectContaining({ notify: true }),
		);
		expect(request).toHaveBeenCalledTimes(requests);
		expect(saveSettings).not.toHaveBeenCalled();

		await flip(el, false);
		expect(said(el)).not.toMatch(NOT_RECEIVED);
	},
);

const stored: EventReminder = { notify: true, notifyLeadMin: 1440 };

test.each([
	...unreachable,
	["permission is denied", { permission: "denied" }],
	["notifications are unsupported", { permission: "unsupported" }],
] satisfies [string, Options][])(
	"an alert already on shows the explanation on load when %s",
	async (_why, options) => {
		const { el, request } = await mount({ ...options, reminder: stored });

		await vi.waitFor(() => expect(said(el)).toMatch(NOT_RECEIVED));
		expect(request).not.toHaveBeenCalled();
	},
);

test("an alert already on says nothing on a device that receives it", async () => {
	const able = await mount({
		permission: "granted",
		settings: receiving(),
		reminder: stored,
	});
	const offered = button(able.el, TURN_ON);
	const explained = said(able.el);
	able.host.remove();

	const unable = await mount({ permission: "denied", reminder: stored });

	await vi.waitFor(() => expect(said(unable.el)).toMatch(NOT_RECEIVED));
	expect(offered).toBeNull();
	expect(explained).not.toMatch(NOT_RECEIVED);
});

test("an alert already on says nothing with the notice on since consent version 1", async () => {
	const { el } = await mount({
		permission: "granted",
		settings: receiving({ consentVersion: 1 }),
		reminder: stored,
	});

	expect(said(el)).not.toMatch(NOT_RECEIVED);
	expect(button(el, TURN_ON)).toBeNull();
});

test("the card is offered only while the alert is on", async () => {
	const { el } = await mount();
	const before = button(el, TURN_ON);

	await flip(el, true);
	await vi.waitFor(() => expect(button(el, TURN_ON)).not.toBeNull());
	await flip(el, false);

	expect(before).toBeNull();
	expect(button(el, TURN_ON)).toBeNull();
});
