import { type Context, ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import { notificationSettingsContext } from "../../application/ports/notification-settings.js";
import {
	CURRENT_CONSENT_VERSION,
	defaultNotificationSettings,
} from "../../domain/notification-settings.js";
import "./push-ask-card.js";

/** `eventAlerts` tells the card it is offering event alerts. */
type Card = LitElement & { eventAlerts: boolean; allNotices: boolean };

beforeEach(() => localStorage.clear());

afterEach(() => document.body.replaceChildren());

async function mount(
	eventAlerts: boolean,
	permission = "default",
	settings = defaultNotificationSettings(),
	allNotices = false,
) {
	const host = document.createElement("div");
	const provide = (context: unknown, initialValue: unknown) =>
		new ContextProvider(host, {
			context: context as Context<unknown, unknown>,
			initialValue,
		});
	provide(userContext, { uid: "ana", emailVerified: true });
	provide(notificationSettingsContext, { load: async () => settings });
	provide(notificationPermissionContext, async () => ({
		state: () => permission,
	}));
	document.body.append(host);

	const el = document.createElement("planu-push-ask-card") as unknown as Card;
	el.eventAlerts = eventAlerts;
	el.allNotices = allNotices;
	host.append(el);
	await new Promise((resolve) => setTimeout(resolve, 100));
	return el;
}

const text = (el: Card) => el.querySelector("section")?.textContent ?? "";

test("for event alerts it has its own heading and description", async () => {
	const el = await mount(true);

	expect(text(el)).toMatch(/event|alert|remind/i);
	expect(text(el)).not.toMatch(/invit/i);
});

test("for event alerts it is not offered once both event notices are on", async () => {
	const settings = {
		...defaultNotificationSettings(),
		starting: true,
		expiring: true,
		consentVersion: CURRENT_CONSENT_VERSION,
	};

	const forEvents = await mount(true, "granted", settings);
	const forInvitations = await mount(false, "granted", settings);

	expect(forEvents.querySelector("section")).toBeNull();
	expect(forInvitations.querySelector("section")).not.toBeNull();
});

test.each([
	["event alert", "invitations", true],
	["invitations", "event alert", false],
])(
	"Not now on the %s card does not hide the %s card",
	async (_dismissed, _kept, first) => {
		const dismissed = await mount(first);
		const before = text(dismissed);
		dismissed.querySelector<HTMLButtonElement>("button.wa-plain")?.click();
		document.body.replaceChildren();

		const other = await mount(!first);

		expect(text(other)).not.toBe("");
		expect(text(other)).not.toBe(before);
	},
);

const EVENTS_ON = { starting: true, expiring: true };
const INVITATIONS_ON = { invitations: true };

test.each([
	["invitations", false, false, INVITATIONS_ON],
	["events", true, false, EVENTS_ON],
	["home", false, true, { ...INVITATIONS_ON, ...EVENTS_ON }],
])(
	"the %s card offers nothing for a notice already on with consent version 1",
	async (_card, eventAlerts, allNotices, on) => {
		const settings = {
			...defaultNotificationSettings(),
			...on,
			consentVersion: 1,
		};

		const el = await mount(eventAlerts, "granted", settings, allNotices);

		expect(el.querySelector("section")).toBeNull();
	},
);

test.each([
	["invitations", "off", "granted", false, {}],
	["events", "off", "granted", true, {}],
	["events", "only half on", "granted", true, { starting: true }],
	["invitations", "on, permission not asked", "default", false, INVITATIONS_ON],
	["events", "on, permission not asked", "default", true, EVENTS_ON],
])(
	"the %s card is still offered with consent version 1 and the notice %s",
	async (_card, _state, permission, eventAlerts, on) => {
		const settings = {
			...defaultNotificationSettings(),
			...on,
			consentVersion: 1,
		};

		const el = await mount(eventAlerts, permission, settings);

		expect(el.querySelector("section")).not.toBeNull();
	},
);
