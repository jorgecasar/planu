import { type Context, ContextProvider } from "@lit/context";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import {
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import { eventReminderContext } from "../../application/ports/event-reminder.js";
import type { NotificationPermissionState } from "../../application/ports/notification-permission.js";
import { notificationSettingsContext } from "../../application/ports/notification-settings.js";
import type { StoredEvent } from "../../domain/event.js";
import type { EventReminder } from "../../domain/event-reminder.js";
import {
	CURRENT_CONSENT_VERSION as CONSENT,
	defaultNotificationSettings as defaults,
	type NotificationSettings as Settings,
} from "../../domain/notification-settings.js";
import { initLocale } from "../../i18n/localization.js";
import { NOTIFICATIONS_PATH } from "../auth/guard.js";
import "./event-reminder.js";

type Reminder = HTMLElement & { event: StoredEvent };
type Control = HTMLElement & {
	checked: boolean;
	disabled: boolean;
	value: string;
};
const noop = vi.fn(async () => {});
const settle = () => new Promise((r) => setTimeout(r, 60));

afterEach(() => document.body.replaceChildren());
afterAll(() => vi.restoreAllMocks());

const starting = {
	id: "e1",
	title: "Summer concert",
	startDate: new Date(2030, 5, 12, 18, 0),
	endDate: null,
	allDay: false,
} as StoredEvent;
const expiring = {
	...starting,
	startDate: null,
	endDate: new Date(2030, 5, 20, 18, 0),
};
const receiving = (over: Partial<Settings> = {}): Settings => ({
	...defaults(),
	starting: true,
	expiring: true,
	startingLeadMin: 180,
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

const linkToNotifications = (card: Element | null): HTMLElement | null =>
	card?.querySelector<HTMLElement>(
		`a[href="${NOTIFICATIONS_PATH}"], wa-button[href="${NOTIFICATIONS_PATH}"]`,
	) ?? null;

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

const unreachable: [string, Opts][] = [
	["permission is not granted", { permission: "default" }],
	["permission is denied", { permission: "denied" }],
	["no consent", { settings: receiving({ consentVersion: 0 }) }],
	["starting notices are off", { settings: receiving({ starting: false }) }],
	[
		"expiring notices are off",
		{ stored: expiring, settings: receiving({ expiring: false }) },
	],
];

test.each(unreachable)(
	"shows a highlighted card with reason and Notifications link when %s",
	async (_why, options) => {
		const { el } = await mount(options);
		await ready(el);
		const card = statusCard(el);
		const link = linkToNotifications(card);
		const label = link?.textContent?.trim() ?? "";

		expect(card).not.toBeNull();
		expect(cardText(card).replace(label, "").trim()).not.toBe("");
		expect(link).not.toBeNull();
		expect(label).toMatch(
			/\b(turn(\s+them)?\s+on|enable(\s+them)?|activarlas)\b/i,
		);
	},
);

test("shows no card while loading, then renders it once loaded", async () => {
	let resolve!: (v: EventReminder) => void;
	const pending = new Promise<EventReminder>((r) => {
		resolve = r;
	});
	const { el } = await mount({ permission: "default", load: () => pending });
	await settle();
	const whileLoading = statusCard(el);
	resolve({ notify: true, notifyLeadMin: 180 });
	await ready(el);

	expect(whileLoading).toBeNull();
	expect(statusCard(el)).not.toBeNull();
});

test("shows no status card on load failure, only after a successful load", async () => {
	const load = vi.fn(async (id: string): Promise<EventReminder> => {
		if (id === "e1") throw new Error("MARKER_HU1229_LOAD_FAIL");
		return { notify: true, notifyLeadMin: 180 };
	});
	const { el } = await mount({ permission: "default", load });
	await vi.waitFor(() => {
		if (!el.shadowRoot?.querySelector("[role=alert]")) throw new Error("wait");
	});
	await settle();
	const onFailure = statusCard(el);
	el.event = { ...starting, id: "e2" };
	await ready(el);
	expect(onFailure).toBeNull();
	expect(statusCard(el)).not.toBeNull();
});

test("shows no card while the switch is off", async () => {
	const { el } = await mount({ reminder: { notify: false } });
	const sw = await ready(el);
	const initiallyOff = statusCard(el);
	for (const checked of [true, false]) {
		sw.checked = checked;
		sw.dispatchEvent(new Event("change"));
		await settle();
		if (checked) expect(statusCard(el)).not.toBeNull();
	}

	expect(initiallyOff).toBeNull();
	expect(statusCard(el)).toBeNull();
});

test("when the alert will arrive, the card says when and lets the user change it", async () => {
	const { el, save } = await mount();
	await ready(el);
	const card = statusCard(el);
	const beforeText = cardText(card);
	let select = card?.querySelector<Control>("wa-select, select") ?? null;
	if (!select) {
		card?.querySelector<HTMLElement>("button, wa-button, summary")?.click();
		await settle();
		select = card?.querySelector<Control>("wa-select, select") ?? null;
	}

	expect(card).not.toBeNull();
	expect(linkToNotifications(card)).toBeNull();
	expect(beforeText).toMatch(/\b(alert|reminder|notice|notification|aviso)\b/i);
	expect(beforeText).toMatch(/3\s*hours?|15:00|3:00\s*pm|jun/i);
	expect(select).not.toBeNull();

	if (select) {
		select.value = "1440";
		select.dispatchEvent(new Event("change"));
		await settle();
	}
	expect(save).toHaveBeenCalledWith("e1", "ana", {
		notify: true,
		notifyLeadMin: 1440,
	});
	expect(cardText(statusCard(el))).toMatch(/1\s*day|24\s*hours?|jun\s*11|11/i);
});

test("in Spanish, uses Activarlas on the unreachable card and Aviso when it will arrive", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	const warn = await mount({ permission: "default" });
	const ok = await mount({ permission: "granted" });
	await Promise.all([ready(warn.el), ready(ok.el)]);
	const warnCard = statusCard(warn.el);
	const okCard = statusCard(ok.el);

	expect(locale).toBe("es");
	expect(warnCard).not.toBeNull();
	expect(linkToNotifications(warnCard)?.textContent?.trim()).toMatch(
		/^activarlas$/i,
	);
	expect(okCard).not.toBeNull();
	expect(cardText(okCard)).toMatch(/\baviso\b/i);
});
