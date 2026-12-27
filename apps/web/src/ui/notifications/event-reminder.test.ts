import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import {
	type EventReminderPort,
	eventReminderContext,
} from "../../application/ports/event-reminder.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	type EventReminder,
	parseEventReminder,
} from "../../domain/event-reminder.js";
import {
	defaultNotificationSettings,
	LEAD_TIMES_MIN,
} from "../../domain/notification-settings.js";
import "../events/event-card.js";
import "../events/event-page.js";

// Loaded inside each test: a module that does not exist fails an assertion. A
// glob keeps the URL the app imports, so the element is defined only once.
const modules = import.meta.glob("./event-reminder.ts");
const loadModule = () =>
	modules["./event-reminder.ts"]?.() ??
	Promise.reject(new Error("event-reminder.ts does not exist"));

type Reminder = HTMLElement & {
	event: StoredEvent;
	updateComplete: Promise<boolean>;
};

afterEach(() => document.body.replaceChildren());

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: new Date(2030, 5, 12),
	endDate: null,
	imageUrl: "",
	userId: "ana",
	memberIds: ["ana"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const remindersPort = (
	stored: EventReminder = { notify: false },
	over: Partial<EventReminderPort> = {},
): EventReminderPort => ({
	load: vi.fn(async () => stored),
	save: vi.fn(async () => {}),
	delete: vi.fn(async () => {}),
	...over,
});

/** Lead times that differ from the built-in defaults. */
const settingsPort = (
	over: Partial<NotificationSettingsPort> = {},
): NotificationSettingsPort => ({
	load: vi.fn(async () => ({
		...defaultNotificationSettings(),
		startingLeadMin: 180 as const,
		expiringLeadMin: 4320 as const,
	})),
	save: vi.fn(async () => {}),
	...over,
});

async function mount(
	options: {
		stored?: StoredEvent;
		port?: EventReminderPort;
		settings?: NotificationSettingsPort;
		uid?: string;
		verified?: boolean;
		tag?: "planu-event-page" | "planu-event-card";
	} = {},
) {
	const port = options.port ?? remindersPort();
	const settings = options.settings ?? settingsPort();
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: {
			uid: options.uid ?? "ana",
			emailVerified: options.verified ?? true,
		} as SessionUser,
	});
	new ContextProvider(host, {
		context: eventReminderContext,
		initialValue: port,
	});
	new ContextProvider(host, {
		context: notificationSettingsContext,
		initialValue: settings,
	});
	document.body.append(host);
	const el = document.createElement(
		options.tag ?? "planu-event-reminder",
	) as Reminder;
	el.event = options.stored ?? event();
	host.append(el);
	await el.updateComplete;
	return { el, port, settings };
}

type Control = HTMLElement & {
	checked: boolean;
	disabled: boolean;
	value: string;
};

const find = (el: Reminder, selector: string) =>
	el.shadowRoot?.querySelector<Control>(selector) ?? null;

/** Lets pending loads and saves settle and repaint. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The switch once it can be used. */
async function ready(el: Reminder): Promise<Control> {
	await vi.waitFor(() => {
		const control = find(el, "wa-switch");
		if (!control || control.disabled) throw new Error("switch not ready");
	});
	await settle();
	return find(el, "wa-switch") as Control;
}

function flip(control: Control, checked: boolean): void {
	control.checked = checked;
	control.dispatchEvent(new Event("change"));
}

function choose(control: Control, value: string): void {
	control.value = value;
	control.dispatchEvent(new Event("change"));
}

/** Everything the element says, including hints, minus the switch's label. */
function explanation(el: Reminder): string {
	const root = el.shadowRoot;
	const hints = [...(root?.querySelectorAll("[hint]") ?? [])].map((node) =>
		node.getAttribute("hint"),
	);
	const texts = [...(root?.children ?? [])]
		.filter((node) => node.tagName !== "STYLE")
		.map((node) => node.textContent);
	return [...texts, ...hints].join(" ").replace("Notify me", "").trim();
}

test("the planu-event-reminder tag is a PlanuEventReminder", async () => {
	await expect(loadModule()).resolves.toHaveProperty("PlanuEventReminder");
	const { PlanuEventReminder } =
		(await loadModule()) as typeof import("./event-reminder.js");

	const { el } = await mount();

	expect(el).toBeInstanceOf(PlanuEventReminder);
});

/** What the port reads when there is no eventReminders document. */
const noDocument = () => remindersPort(parseEventReminder(undefined));

test("with no stored reminder the switch shows on, with the account's lead time", async () => {
	const { el, port } = await mount({ port: noDocument() });
	await settle();
	await el.updateComplete;

	expect(find(el, "wa-switch")?.disabled).toBe(false);
	expect(find(el, "wa-switch")?.checked).toBe(true);
	expect(find(el, "wa-select")?.value).toBe("180");
	expect(port.save).not.toHaveBeenCalled();
});

test("switching off an alert with no stored reminder saves notify false", async () => {
	const { el, port } = await mount({ port: noDocument() });
	await settle();
	await el.updateComplete;
	const control = find(el, "wa-switch") as Control;
	expect(control.checked).toBe(true);

	flip(control, false);
	await settle();
	await el.updateComplete;

	expect(port.save).toHaveBeenCalledExactlyOnceWith("e1", "ana", {
		notify: false,
		notifyLeadMin: 180,
	});
	expect(control.checked).toBe(false);
	expect(find(el, "wa-select")).toBeNull();
});

test("an alert already switched off stays off, with no lead time to pick", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el, port } = await mount();
	const control = await ready(el);

	expect(control.textContent?.trim()).toBe("Notify me");
	expect(control.checked).toBe(false);
	expect(find(el, "wa-select")).toBeNull();
	expect(port.load).toHaveBeenCalledWith("e1", "ana");
	expect(port.save).not.toHaveBeenCalled();
});

test("a stored alert shows on, with its own lead time", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el } = await mount({
		port: remindersPort({ notify: true, notifyLeadMin: 10080 }),
	});

	await vi.waitFor(() => {
		expect(find(el, "wa-switch")?.checked).toBe(true);
		expect(find(el, "wa-select")?.value).toBe("10080");
	});
});

test("turning it on saves the account's starting lead time and offers every option", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el, port, settings } = await mount();

	flip(await ready(el), true);

	await vi.waitFor(() =>
		expect(port.save).toHaveBeenCalledWith("e1", "ana", {
			notify: true,
			notifyLeadMin: 180,
		}),
	);
	await vi.waitFor(() => expect(find(el, "wa-select")?.value).toBe("180"));
	expect(settings.load).toHaveBeenCalledWith("ana");
	expect(
		[...(el.shadowRoot?.querySelectorAll("wa-option") ?? [])].map((option) =>
			option.getAttribute("value"),
		),
	).toEqual(LEAD_TIMES_MIN.map(String));
});

test("an event with only an end date starts from the expiring lead time", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el, port } = await mount({
		stored: event({ startDate: null, endDate: new Date(2030, 5, 20) }),
	});

	flip(await ready(el), true);

	await vi.waitFor(() =>
		expect(port.save).toHaveBeenCalledWith("e1", "ana", {
			notify: true,
			notifyLeadMin: 4320,
		}),
	);
	await vi.waitFor(() => expect(find(el, "wa-select")?.value).toBe("4320"));
});

test("picking another lead time saves it", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el, port } = await mount({
		port: remindersPort({ notify: true, notifyLeadMin: 1440 }),
	});
	await ready(el);
	await vi.waitFor(() => expect(find(el, "wa-select")).not.toBeNull());
	// Its options register after the select itself.
	await settle();

	choose(find(el, "wa-select") as Control, "60");

	await vi.waitFor(() =>
		expect(port.save).toHaveBeenLastCalledWith("e1", "ana", {
			notify: true,
			notifyLeadMin: 60,
		}),
	);
});

test("turning it off saves it off and hides the lead time", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el, port } = await mount({
		port: remindersPort({ notify: true, notifyLeadMin: 1440 }),
	});
	const control = await ready(el);
	await vi.waitFor(() => expect(control.checked).toBe(true));

	flip(control, false);

	await vi.waitFor(() =>
		expect(port.save).toHaveBeenCalledWith(
			"e1",
			"ana",
			expect.objectContaining({ notify: false }),
		),
	);
	await vi.waitFor(() => expect(find(el, "wa-select")).toBeNull());
});

const shared = () =>
	event({
		memberIds: ["ana", "bea", "carl"],
		roles: { bea: "viewer", carl: "editor" },
	});

test.each(["ana", "bea"])(
	"the event page lets %s turn the alert on",
	async (uid) => {
		await expect(loadModule()).resolves.toBeDefined();
		const stored = shared();
		const { el, port } = await mount({
			tag: "planu-event-page",
			stored,
			uid,
		});
		const reminder = el.shadowRoot?.querySelector<Reminder>(
			"planu-event-reminder",
		);
		expect(reminder?.event).toBe(stored);

		flip(await ready(reminder as Reminder), true);

		await vi.waitFor(() =>
			expect(port.save).toHaveBeenCalledWith("e1", uid, {
				notify: true,
				notifyLeadMin: 180,
			}),
		);
	},
);

test.each(["ana", "bea", "carl"])(
	"the event menu lets %s turn the alert on and pick how early",
	async (uid) => {
		const stored = shared();
		const { el, port } = await mount({
			tag: "planu-event-card",
			stored,
			uid,
		});
		const item = find(el, 'wa-dropdown > wa-dropdown-item[value="remind"]');
		expect(item?.textContent?.trim()).toBe("Notify me");

		find(el, "wa-dropdown")?.dispatchEvent(
			new CustomEvent("wa-select", { detail: { item }, bubbles: true }),
		);
		await el.updateComplete;
		const dialog = el.shadowRoot?.querySelector<
			HTMLElement & { open: boolean }
		>('wa-dialog[label="Notify me"]');
		expect(dialog?.open).toBe(true);
		const reminder = dialog?.querySelector<Reminder>(
			"planu-event-reminder",
		) as Reminder;
		expect(reminder?.event).toBe(stored);

		flip(await ready(reminder), true);
		await vi.waitFor(() => expect(find(reminder, "wa-select")).not.toBeNull());
		await settle();
		const select = find(reminder, "wa-select") as Control;
		choose(select, "10080");
		await vi.waitFor(() =>
			expect(port.save).toHaveBeenLastCalledWith("e1", uid, {
				notify: true,
				notifyLeadMin: 10080,
			}),
		);

		// The list of lead times closing must not close the dialog around it.
		select.dispatchEvent(
			new CustomEvent("wa-hide", { bubbles: true, composed: true }),
		);
		await el.updateComplete;
		expect(dialog?.open).toBe(true);
	},
);

test("with no date the switch is disabled and says why", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el, port } = await mount({
		stored: event({ startDate: null, endDate: null }),
	});

	await vi.waitFor(() => expect(find(el, "wa-switch")).not.toBeNull());
	await settle();

	expect(find(el, "wa-switch")?.disabled).toBe(true);
	expect(find(el, "wa-switch")?.checked).toBe(false);
	expect(explanation(el)).toMatch(/date/i);
	expect(port.save).not.toHaveBeenCalled();
});

test("an unverified account gets a disabled switch that says why, and no read", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el, port } = await mount({ verified: false });

	await vi.waitFor(() => expect(find(el, "wa-switch")).not.toBeNull());
	await settle();

	expect(find(el, "wa-switch")?.disabled).toBe(true);
	expect(explanation(el)).toMatch(/verif/i);
	expect(port.load).not.toHaveBeenCalled();
	expect(port.save).not.toHaveBeenCalled();
});

test("a failed load of the alert is shown", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el } = await mount({
		port: remindersPort(undefined, {
			load: vi.fn(async () => {
				throw new Error("MARKER_HU1016_LOAD");
			}),
		}),
	});

	await vi.waitFor(() => expect(find(el, "[role=alert]")).not.toBeNull());
});

test("a failed load of the account settings is shown", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const { el } = await mount({
		settings: settingsPort({
			load: vi.fn(async () => {
				throw new Error("MARKER_HU1016_SETTINGS");
			}),
		}),
	});

	await vi.waitFor(() => expect(find(el, "[role=alert]")).not.toBeNull());
});

test("a failed save shows an error and puts the switch back", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const save = vi.fn(async () => {
		throw new Error("MARKER_HU1016_SAVE");
	});
	const { el } = await mount({ port: remindersPort(undefined, { save }) });

	flip(await ready(el), true);

	await vi.waitFor(() => {
		expect(save).toHaveBeenCalled();
		expect(find(el, "[role=alert]")).not.toBeNull();
		expect(find(el, "wa-switch")?.checked).toBe(false);
		expect(find(el, "wa-select")).toBeNull();
	});
});

test("given another event, it shows that event's alert", async () => {
	await expect(loadModule()).resolves.toBeDefined();
	const load = vi.fn(
		async (eventId: string): Promise<EventReminder> =>
			eventId === "e1"
				? { notify: true, notifyLeadMin: 60 }
				: { notify: false },
	);
	const { el } = await mount({ port: remindersPort(undefined, { load }) });
	await vi.waitFor(() => expect(find(el, "wa-switch")?.checked).toBe(true));

	el.event = event({ id: "e2" });

	await vi.waitFor(() => {
		expect(load).toHaveBeenCalledWith("e2", "ana");
		expect(find(el, "wa-switch")?.checked).toBe(false);
	});
});
