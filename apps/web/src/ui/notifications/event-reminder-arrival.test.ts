import { type Context, ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import { eventReminderContext } from "../../application/ports/event-reminder.js";
import type { NotificationPermissionState } from "../../application/ports/notification-permission.js";
import { notificationSettingsContext } from "../../application/ports/notification-settings.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	type EventReminder,
	reminderMilestones,
} from "../../domain/event-reminder.js";
import {
	CURRENT_CONSENT_VERSION as CONSENT,
	defaultNotificationSettings as defaults,
	type NotificationSettings as Settings,
} from "../../domain/notification-settings.js";
import { getLocale } from "../../i18n/localization.js";
import "./event-reminder.js";

type Reminder = HTMLElement & { event: StoredEvent };
type Control = HTMLElement & {
	checked: boolean;
	disabled: boolean;
	value: string;
};
const noop = vi.fn(async () => {});
const settle = () => new Promise((r) => setTimeout(r, 60));

afterEach(() => {
	vi.useRealTimers();
	document.body.replaceChildren();
});

const starting = {
	id: "e1",
	title: "Summer concert",
	startDate: new Date(2030, 5, 12, 18, 0),
	endDate: null,
	allDay: false,
} as StoredEvent;

const allDayStart = {
	id: "e2",
	title: "All day fair",
	startDate: new Date(2030, 5, 12),
	endDate: null,
	allDay: true,
} as StoredEvent;

const endOnly = {
	id: "e3",
	title: "Submission window",
	startDate: null,
	endDate: new Date(2030, 5, 20, 18, 0),
	allDay: false,
} as StoredEvent;

const receiving = (over: Partial<Settings> = {}): Settings => ({
	...defaults(),
	starting: true,
	expiring: true,
	startingLeadMin: 180,
	expiringLeadMin: 180,
	consentVersion: CONSENT,
	...over,
});

interface Opts {
	stored?: StoredEvent;
	reminder?: EventReminder;
	load?: (id: string, uid: string) => Promise<EventReminder>;
	settings?: Settings;
	permission?: NotificationPermissionState;
}

async function mount(o: Opts = {}) {
	const save = vi.fn(async () => {});
	const perm = o.permission ?? "granted";
	const host = document.createElement("div");
	const put = (ctx: unknown, initialValue: unknown) =>
		new ContextProvider(host, {
			context: ctx as Context<unknown, unknown>,
			initialValue,
		});
	put(userContext, { uid: "ana", emailVerified: true });
	put(eventReminderContext, {
		load:
			o.load ??
			vi.fn(async () => o.reminder ?? { notify: true, notifyLeadMin: 180 }),
		save,
		delete: noop,
	});
	put(notificationSettingsContext, {
		load: vi.fn(async () => o.settings ?? receiving()),
		save: noop,
	});
	put(notificationPermissionContext, async () => ({
		state: () => perm,
		request: async () => perm,
	}));
	document.body.append(host);
	const el = document.createElement("planu-event-reminder") as Reminder;
	el.event = o.stored ?? starting;
	host.append(el);
	return { el, save };
}

async function ready(el: Reminder): Promise<Control> {
	await vi.waitFor(() => {
		const sw = el.shadowRoot?.querySelector<Control>("wa-switch");
		if (!sw || sw.disabled) throw new Error("switch not ready");
	});
	await settle();
	return el.shadowRoot?.querySelector<Control>("wa-switch") as Control;
}

const statusCard = (el: Reminder): HTMLElement | null =>
	[
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			"wa-callout:not([role=alert]), wa-card, section, article",
		) ?? []),
	].find((n) => !n.closest("planu-push-ask-card")) ?? null;

const SKIP = new Set(["STYLE", "WA-OPTION", "OPTION"]);
const cardText = (card: Element | null): string => {
	if (!card) return "";
	const walk = (n: Node): string =>
		n.nodeType === Node.TEXT_NODE
			? (n.textContent ?? "")
			: SKIP.has(n.nodeName)
				? ""
				: [...n.childNodes].map(walk).join(" ");
	return walk(card).replace(/\s+/g, " ").trim();
};

const runtimeTimeZone = (): string =>
	Intl.DateTimeFormat().resolvedOptions().timeZone;

function arrivalParts(at: Date): {
	weekday: string;
	day: string;
	month: string;
	time: string;
} {
	const locale = getLocale();
	return {
		weekday: new Intl.DateTimeFormat(locale, { weekday: "long" }).format(at),
		day: new Intl.DateTimeFormat(locale, { day: "numeric" }).format(at),
		month: new Intl.DateTimeFormat(locale, { month: "long" }).format(at),
		time: new Intl.DateTimeFormat(locale, {
			hour: "numeric",
			minute: "2-digit",
		}).format(at),
	};
}

function leadArrival(
	event: StoredEvent,
	leadMin: 60 | 180 | 1440 | 2880 | 4320 | 10080,
): Date {
	const milestones = reminderMilestones(
		{
			startDate: event.startDate,
			endDate: event.endDate,
			allDay: event.allDay,
		},
		{ startingLeadMin: leadMin, expiringLeadMin: leadMin },
		runtimeTimeZone(),
	);
	const arrival =
		event.startDate != null
			? milestones.find((m) => m.kind === "starting")
			: milestones.find((m) => m.kind === "expiring");
	if (!arrival) throw new Error("missing reminder milestone");
	return arrival.at;
}

test("timed event states the day and time the alert will arrive", async () => {
	const { el } = await mount({
		stored: starting,
		reminder: { notify: true, notifyLeadMin: 180 },
		settings: receiving({ startingLeadMin: 180 }),
	});
	await ready(el);
	const card = statusCard(el);
	const text = cardText(card).toLowerCase();
	const parts = arrivalParts(leadArrival(starting, 180));

	expect(card).not.toBeNull();
	expect(text).toMatch(/will arrive|before/);
	expect(text).toContain(parts.weekday.toLowerCase());
	expect(text).toContain(parts.day.toLowerCase());
	expect(text).toContain(parts.month.toLowerCase());
	expect(text).toContain(parts.time.toLowerCase());
});

test("all-day event states the day and time counted from 09:00 local", async () => {
	const { el } = await mount({
		stored: allDayStart,
		reminder: { notify: true, notifyLeadMin: 180 },
		settings: receiving({ startingLeadMin: 180 }),
	});
	await ready(el);
	const card = statusCard(el);
	const text = cardText(card).toLowerCase();
	const parts = arrivalParts(leadArrival(allDayStart, 180));

	expect(card).not.toBeNull();
	expect(text).toMatch(/will arrive|before/);
	expect(text).toContain(parts.weekday.toLowerCase());
	expect(text).toContain(parts.day.toLowerCase());
	expect(text).toContain(parts.month.toLowerCase());
	expect(text).toContain(parts.time.toLowerCase());
});

test("end-date-only event states the lead alert time, not the day-before reminder", async () => {
	const { el } = await mount({
		stored: endOnly,
		reminder: { notify: true, notifyLeadMin: 180 },
		settings: receiving({ expiringLeadMin: 180 }),
	});
	await ready(el);
	const card = statusCard(el);
	const text = cardText(card).toLowerCase();
	const at = leadArrival(endOnly, 180);
	const parts = arrivalParts(at);
	const dayBefore = reminderMilestones(
		{
			startDate: endOnly.startDate,
			endDate: endOnly.endDate,
			allDay: endOnly.allDay,
		},
		{ startingLeadMin: 180, expiringLeadMin: 180 },
		runtimeTimeZone(),
	).find((m) => m.kind === "expiring" && m.at.getTime() !== at.getTime());

	expect(card).not.toBeNull();
	expect(text).toMatch(/will arrive|before/);
	expect(text).toContain(parts.weekday.toLowerCase());
	expect(text).toContain(parts.day.toLowerCase());
	expect(text).toContain(parts.month.toLowerCase());
	expect(text).toContain(parts.time.toLowerCase());
	if (dayBefore) {
		const beforeParts = arrivalParts(dayBefore.at);
		const showsDayBefore =
			text.includes(beforeParts.weekday.toLowerCase()) &&
			text.includes(beforeParts.day.toLowerCase()) &&
			text.includes(beforeParts.month.toLowerCase()) &&
			text.includes(beforeParts.time.toLowerCase());
		expect(showsDayBefore).toBe(false);
	}
});

test("changing the lead time updates the stated day and time", async () => {
	const { el } = await mount({
		stored: starting,
		reminder: { notify: true, notifyLeadMin: 60 },
		settings: receiving({ startingLeadMin: 60 }),
	});
	await ready(el);

	const before = arrivalParts(leadArrival(starting, 60));
	const beforeText = cardText(statusCard(el)).toLowerCase();
	expect(beforeText).toContain(before.weekday.toLowerCase());
	expect(beforeText).toContain(before.day.toLowerCase());
	expect(beforeText).toContain(before.month.toLowerCase());
	expect(beforeText).toContain(before.time.toLowerCase());

	const card = statusCard(el);
	const select = card?.querySelector<Control>("wa-select, select");
	expect(select).not.toBeNull();
	if (!select) return;
	select.value = "1440";
	select.dispatchEvent(new Event("change"));
	await settle();

	const after = arrivalParts(leadArrival(starting, 1440));
	const afterText = cardText(statusCard(el)).toLowerCase();
	expect(afterText).toContain(after.weekday.toLowerCase());
	expect(afterText).toContain(after.day.toLowerCase());
	expect(afterText).toContain(after.month.toLowerCase());
	expect(afterText).toContain(after.time.toLowerCase());
});

test("when the arrival instant has already passed, the card says so and shows no date", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(2030, 5, 12, 16, 30, 0));
	const pastStart = {
		...starting,
		startDate: new Date(2030, 5, 12, 18, 0),
	} as StoredEvent;
	const { el } = await mount({
		stored: pastStart,
		reminder: { notify: true, notifyLeadMin: 180 },
		settings: receiving({ startingLeadMin: 180 }),
	});
	await vi.waitFor(() => {
		const sw = el.shadowRoot?.querySelector<Control>("wa-switch");
		if (!sw || sw.disabled) throw new Error("switch not ready");
	});
	await vi.advanceTimersByTimeAsync(60);

	const card = statusCard(el);
	const text = cardText(card).toLowerCase();
	const parts = arrivalParts(leadArrival(pastStart, 180));

	expect(text).toMatch(/already passed|ya ha pasado/);
	expect(text).not.toContain(parts.weekday.toLowerCase());
	expect(text).not.toContain(parts.month.toLowerCase());
});
