import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	type EventsSnapshot,
	eventsContext,
	eventsInterestContext,
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import type { NotificationPermissionState } from "../../application/ports/notification-permission.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../../application/ports/notification-settings.js";
import {
	type PushRegistrationPort,
	pushRegistrationContext,
} from "../../application/ports/push-registration.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	defaultNotificationSettings,
	type NotificationSettings,
} from "../../domain/notification-settings.js";
// The view must bring the card itself (statically or lazily): not imported here.
import "./events-view.js";
import type { PlanuEventsView } from "./events-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const USER: SessionUser = {
	uid: "MARKER_HU1073_UID",
	email: "marker-hu1073@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const TURN_ON = /turn on/i;
const NOT_NOW = /not now/i;

const FIRST_EVENT: StoredEvent = {
	id: "MARKER_HU1073_EVENT",
	title: "MARKER_HU1073_EVENT",
	description: "",
	location: "",
	startDate: new Date("2030-03-10T18:00:00Z"),
	endDate: new Date("2030-03-10T20:00:00Z"),
	imageUrl: "",
	userId: USER.uid,
	memberIds: [USER.uid],
	roles: {},
	allDay: false,
	isPublic: false,
	tags: [],
	createdAt: null,
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cardOf = (view: PlanuEventsView) =>
	view.shadowRoot?.querySelector<LitElement>("planu-push-ask-card") ?? null;

const buttonOf = (view: PlanuEventsView, label: RegExp) =>
	[...(cardOf(view)?.querySelectorAll<HTMLElement>("button") ?? [])].find(
		(button) => label.test(button.textContent ?? ""),
	);

/** The card's text without its `<style>`. */
const offerText = (view: PlanuEventsView) =>
	(cardOf(view)?.querySelector("section")?.textContent ?? "")
		.replace(/\s+/g, " ")
		.trim();

/** Waits, with a bound, for the offer to show up: the card may load lazily. */
async function settle(view: PlanuEventsView): Promise<void> {
	for (let turn = 0; turn < 40 && offerText(view) === ""; turn++) {
		await view.updateComplete;
		await cardOf(view)?.updateComplete;
		await pause(25);
	}
}

interface Options {
	settings?: NotificationSettings;
	permission?: NotificationPermissionState;
	events?: StoredEvent[];
}

async function mount(options: Options = {}) {
	let permission = options.permission ?? "default";
	const request = vi.fn(async () => {
		permission = "granted";
		return permission;
	});
	const save = vi.fn<NotificationSettingsPort["save"]>(async () => {});
	const register = vi.fn<PushRegistrationPort["register"]>(async () => {});

	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	const events = new ContextProvider(host, {
		context: eventsContext,
		initialValue: {
			status: "ready",
			events: options.events ?? [],
		} as EventsSnapshot,
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: () => {},
	});
	new ContextProvider(host, {
		context: notificationSettingsContext,
		initialValue: {
			load: async () => options.settings ?? defaultNotificationSettings(),
			save,
		},
	});
	new ContextProvider(host, {
		context: notificationPermissionContext,
		initialValue: async () => ({ state: () => permission, request }),
	});
	new ContextProvider(host, {
		context: pushRegistrationContext,
		initialValue: { register, unregister: async () => {} },
	});
	document.body.append(host);

	const view = document.createElement("planu-events-view") as PlanuEventsView;
	host.append(view);
	await view.updateComplete;
	return { host, view, events, request, save, register };
}

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
});

test("home offers Turn on and Not now to somebody who has not decided, without prompting", async () => {
	const { view, request, save } = await mount();
	await settle(view);

	expect(buttonOf(view, TURN_ON)).toBeDefined();
	expect(buttonOf(view, NOT_NOW)).toBeDefined();
	expect(request).not.toHaveBeenCalled();
	expect(save).not.toHaveBeenCalled();
});

test("the offer says it alerts about every event", async () => {
	const { view } = await mount();
	await settle(view);

	expect(offerText(view)).toMatch(
		/\b(all (of )?(your |the )?|every |each )(event|plan)/i,
	);
});

test("the offer shows up after the first event is created", async () => {
	const { view, events } = await mount();
	events.setValue({ status: "ready", events: [FIRST_EVENT] });
	await settle(view);

	expect(view.shadowRoot?.querySelector("planu-event-groups")).not.toBeNull();
	expect(buttonOf(view, TURN_ON)).toBeDefined();
});

test("accepting turns on invitations, expiring and starting", async () => {
	(import.meta.env as Record<string, string>)["VITE_FIREBASE_VAPID_KEY"] =
		"MARKER_HU1073_VAPID";
	const { view, request, save, register } = await mount({
		events: [FIRST_EVENT],
	});
	await settle(view);

	buttonOf(view, TURN_ON)?.click();
	await pause(100);

	expect(request).toHaveBeenCalledOnce();
	expect(save).toHaveBeenCalledExactlyOnceWith(USER.uid, {
		...defaultNotificationSettings(),
		invitations: true,
		expiring: true,
		starting: true,
		consentVersion: 2,
	});
	expect(register).toHaveBeenCalledOnce();
	expect(offerText(view)).toBe("");
});

test("once dismissed it is not offered again on this device, not even after the first event", async () => {
	const first = await mount();
	await settle(first.view);
	const notNow = buttonOf(first.view, NOT_NOW);
	expect(notNow).toBeDefined();
	notNow?.click();
	await pause(50);
	expect(offerText(first.view)).toBe("");
	first.host.remove();

	const second = await mount({ events: [FIRST_EVENT] });
	await pause(200);

	expect(offerText(second.view)).toBe("");
	expect(second.save).not.toHaveBeenCalled();
});

test.each([1, 2])(
	"somebody who already decided (consent version %s) is not offered it",
	async (consentVersion) => {
		// Control: the same home offers it while nothing has been decided.
		const undecided = await mount({ permission: "granted" });
		await settle(undecided.view);
		expect(buttonOf(undecided.view, TURN_ON)).toBeDefined();
		undecided.host.remove();

		const { view } = await mount({
			settings: { ...defaultNotificationSettings(), consentVersion },
		});
		await pause(200);

		expect(offerText(view)).toBe("");
	},
);
