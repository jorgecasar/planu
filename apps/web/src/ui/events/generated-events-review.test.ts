import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	eventRepositoryContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import { busyGuard } from "../../domain/busy-guard.js";
import type { GeneratedEvent } from "../../domain/generated-event.js";
import "./generated-events-review.js";

const USER = {
	uid: "u1",
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
} as SessionUser;

const EVENTS: readonly GeneratedEvent[] = [
	{
		title: "Jazz night",
		description: "",
		location: "Club",
		startDate: new Date(2030, 5, 12, 20, 0),
		endDate: null,
		allDay: false,
		tags: [],
	},
	{
		title: "Sunday brunch",
		description: "",
		location: "Cafe",
		startDate: new Date(2030, 5, 13, 11, 0),
		endDate: null,
		allDay: false,
		tags: [],
	},
];

afterEach(() => {
	document.body.replaceChildren();
});

async function mount() {
	const host = document.createElement("div");
	const eventRepository = {
		create: vi.fn(async () => "created-id"),
	} as unknown as EventRepositoryPort;
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: eventRepository,
	});
	document.body.append(host);

	const el = document.createElement("planu-generated-events-review");
	el.events = EVENTS;
	el.connectivity = { online: () => true, subscribe: () => () => {} };
	host.append(el);
	await el.updateComplete;
	return { el, host, eventRepository };
}

test("holds busyGuard while generated plans are being reviewed and releases on save or disconnect", async () => {
	const { el, host } = await mount();
	try {
		const checkbox = el.shadowRoot?.querySelector<HTMLInputElement>(
			'input[type="checkbox"]',
		);
		if (!checkbox) throw new Error("No event selection checkbox");
		checkbox.click();
		await el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		el.shadowRoot?.querySelector<HTMLElement>("wa-button")?.click();
		await vi.waitFor(() =>
			expect(el.shadowRoot?.querySelector('[role="status"]')).not.toBeNull(),
		);
		expect(busyGuard.isBusy()).toBe(false);
	} finally {
		host.remove();
	}

	const second = await mount();
	try {
		const checkbox = second.el.shadowRoot?.querySelector<HTMLInputElement>(
			'input[type="checkbox"]',
		);
		if (!checkbox) throw new Error("No event selection checkbox");
		checkbox.click();
		await second.el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		second.host.remove();
		expect(busyGuard.isBusy()).toBe(false);
	} finally {
		second.host.remove();
	}
});
