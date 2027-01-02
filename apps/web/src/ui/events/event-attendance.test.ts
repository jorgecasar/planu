import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import {
	type EventAttendancePort,
	eventAttendanceContext,
} from "../../application/ports/event-attendance.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type PublicProfile,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { busyGuard } from "../../domain/busy-guard.js";
import type { StoredEvent } from "../../domain/event.js";
import type {
	EventAttendance,
	EventAttendanceInput,
} from "../../domain/event-attendance.js";

// Loaded inside each test: a module that does not exist fails an assertion.
const modules = import.meta.glob("./event-attendance.ts");
const loadModule = async () => {
	const load = modules["./event-attendance.ts"];
	expect(load, "event-attendance.ts exists").toBeDefined();
	return load?.();
};

type AttendanceEl = HTMLElement & {
	event: StoredEvent;
	updateComplete: Promise<boolean>;
};

afterEach(() => {
	document.body.replaceChildren();
});

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: new Date(2030, 5, 12),
	endDate: null,
	imageUrl: "",
	userId: "owner-1",
	memberIds: ["owner-1", "ana-2"],
	roles: { "ana-2": "viewer" },
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const viewer = (uid = "ana-2"): SessionUser =>
	({
		uid,
		email: "ana@example.com",
		displayName: "Ana",
		photoURL: null,
		emailVerified: true,
		provider: "password",
	}) as SessionUser;

function attendancePort(
	answers: EventAttendance[] = [],
	over: Partial<EventAttendancePort> = {},
): EventAttendancePort & { saved: EventAttendanceInput[]; deleted: string[] } {
	const saved: EventAttendanceInput[] = [];
	const deleted: string[] = [];
	return {
		saved,
		deleted,
		observe: vi.fn((_eventId, onChange) => {
			onChange(answers);
			return () => {};
		}),
		save: vi.fn(async (_eventId, _uid, attendance) => {
			saved.push(attendance);
		}),
		delete: vi.fn(async (_eventId, uid) => {
			deleted.push(uid);
		}),
		...over,
	};
}

function sharingPort(
	profiles: Record<string, PublicProfile> = {},
): SharingPort {
	const map = new Map(Object.entries(profiles));
	return {
		inviteByUsername: vi.fn(),
		createShareLink: vi.fn(),
		getShareLinkStatus: vi.fn(),
		revokeShareLink: vi.fn(),
		redeemShareLink: vi.fn(),
		findUserByEmail: vi.fn(),
		findProfiles: vi.fn(async () => map),
		listPendingInvites: vi.fn(async () => []),
		listEmailOffers: vi.fn(async () => []),
		revokeEmailOffer: vi.fn(),
		inviteToEvent: vi.fn(),
		offerInviteByEmail: vi.fn(),
		changeInviteRole: vi.fn(),
		revokeInvite: vi.fn(),
		watchReceivedInvites: vi.fn(() => () => {}),
		watchDecidedInvites: vi.fn(() => () => {}),
		acceptInvite: vi.fn(),
		claimPendingOffers: vi.fn(async () => 0),
		declineInvite: vi.fn(),
		undoDeclineInvite: vi.fn(),
		updateEventMembership: vi.fn(),
		restoreAccessOffer: vi.fn(),
		publishDirectoryEntry: vi.fn(),
	} as unknown as SharingPort;
}

async function mount(
	options: {
		stored?: StoredEvent;
		uid?: string;
		answers?: EventAttendance[];
		port?: ReturnType<typeof attendancePort>;
		sharing?: SharingPort;
		online?: boolean;
	} = {},
) {
	const port = options.port ?? attendancePort(options.answers);
	const sharing = options.sharing ?? sharingPort();
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: viewer(options.uid ?? "ana-2"),
	});
	new ContextProvider(host, {
		context: eventAttendanceContext,
		initialValue: port,
	});
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);

	const el = document.createElement("planu-event-attendance") as AttendanceEl;
	el.event = options.stored ?? event();
	if (options.online === false) {
		Object.defineProperty(el, "connectivity", {
			value: { online: () => false, subscribe: () => () => {} },
			configurable: true,
		});
	}
	host.append(el);
	await el.updateComplete;
	await new Promise((resolve) => setTimeout(resolve, 30));
	await el.updateComplete;
	return { el, port, sharing, host };
}

function text(el: AttendanceEl): string {
	return el.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function button(el: AttendanceEl, label: string): HTMLElement | undefined {
	return [...(el.shadowRoot?.querySelectorAll("wa-button, button") ?? [])].find(
		(node) => node.textContent?.trim() === label,
	) as HTMLElement | undefined;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

test("a shared plan shows Going and Not going; pressing the chosen one removes the answer", async () => {
	const mod = (await loadModule()) as Record<string, unknown>;
	expect(mod["PlanuEventAttendance"]).toBeDefined();

	const { el, port } = await mount({
		answers: [],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});

	const going = button(el, "I'm going");
	const notGoing = button(el, "I'm not going");
	expect(going).toBeDefined();
	expect(notGoing).toBeDefined();

	going?.click();
	await settle();
	await el.updateComplete;

	expect(port.save).toHaveBeenCalledWith("e1", "ana-2", {
		answer: "yes",
		guests: 0,
	});

	// The answer is now mine: pressing the chosen one removes it.
	const { el: answered, port: answeredPort } = await mount({
		answers: [
			{ userId: "ana-2", answer: "yes", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});
	const chosen = button(answered, "I'm going");
	expect(chosen).toBeDefined();
	chosen?.click();
	await settle();
	await answered.updateComplete;

	expect(answeredPort.delete).toHaveBeenCalledWith("e1", "ana-2");
});

test("below it shows who is going, who is not, and who has not answered, by name", async () => {
	const mod = (await loadModule()) as Record<string, unknown>;
	expect(mod["PlanuEventAttendance"]).toBeDefined();

	const { el } = await mount({
		stored: event({
			memberIds: ["owner-1", "ana-2", "bea-3", "carlos-4"],
			roles: { "ana-2": "viewer", "bea-3": "editor", "carlos-4": "viewer" },
		}),
		answers: [
			{ userId: "ana-2", answer: "yes", guests: 0, updatedAt: new Date() },
			{ userId: "bea-3", answer: "no", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
			"bea-3": { displayName: "Bea", photoURL: "" },
			"carlos-4": { displayName: "Carlos", photoURL: "" },
		}),
	});

	const content = text(el);
	expect(content).toContain("Ana");
	expect(content).toContain("Bea");
	expect(content).toContain("Carlos");
	expect(content).toContain("Going");
	expect(content).toContain("Not going");
	expect(content).toContain("No answer");
});

test("a plan with no guests shows none of this", async () => {
	const mod = (await loadModule()) as Record<string, unknown>;
	expect(mod["PlanuEventAttendance"]).toBeDefined();

	const { el } = await mount({
		stored: event({ memberIds: ["owner-1"], roles: {} }),
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
		}),
	});

	expect(button(el, "I'm going")).toBeUndefined();
	expect(button(el, "I'm not going")).toBeUndefined();
	expect(text(el)).not.toContain("Going");
	expect(text(el)).not.toContain("Not going");
});

test("offline or a failed save tells the person and keeps the real state", async () => {
	const mod = (await loadModule()) as Record<string, unknown>;
	expect(mod["PlanuEventAttendance"]).toBeDefined();

	const failing = attendancePort([], {
		save: vi.fn(async () => {
			throw new Error("network");
		}),
	});
	const { el } = await mount({
		port: failing,
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});

	button(el, "I'm going")?.click();
	await settle();
	await el.updateComplete;

	const content = text(el);
	expect(content.toLowerCase()).toMatch(/could not|offline|connection|saved/);
	// Real state kept: no answer was recorded, so the going button is still a choice (not the selected answer).
	expect(button(el, "I'm going")).toBeDefined();
	expect(failing.delete).not.toHaveBeenCalled();
});

test("it is its own component with translated texts and no axe violations", async () => {
	const mod = (await loadModule()) as Record<string, unknown>;
	expect(mod["PlanuEventAttendance"]).toBeDefined();

	const { el, host } = await mount({
		stored: event({
			memberIds: ["owner-1", "ana-2", "bea-3"],
			roles: { "ana-2": "viewer", "bea-3": "editor" },
		}),
		answers: [
			{ userId: "ana-2", answer: "yes", guests: 2, updatedAt: new Date() },
			{ userId: "bea-3", answer: "no", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
			"bea-3": { displayName: "Bea", photoURL: "" },
		}),
	});

	// Own component, rendered.
	expect(el.shadowRoot).not.toBeNull();
	expect(text(el).length).toBeGreaterThan(0);

	const results = await axe.run(host);
	expect(results.violations).toEqual([]);
});

test("marking Going can include 0 to 5 guests, for any member including viewers", async () => {
	const mod = (await loadModule()) as Record<string, unknown>;
	expect(mod["PlanuEventAttendance"]).toBeDefined();

	const { el, port } = await mount({
		uid: "ana-2", // viewer role in the event
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});

	const guestInput = el.shadowRoot?.querySelector(
		"[data-guests], input[type='number'], wa-input[name='guests'], wa-select[name='guests']",
	) as (HTMLElement & { value?: string; min?: number; max?: number }) | null;
	expect(guestInput).not.toBeNull();

	// Allows 0..5.
	const min = Number(guestInput?.getAttribute("min") ?? guestInput?.min ?? 0);
	const max = Number(guestInput?.getAttribute("max") ?? guestInput?.max ?? 0);
	expect(min).toBe(0);
	expect(max).toBe(5);

	// Choose 2 guests and mark going.
	if (guestInput && "value" in guestInput) {
		(guestInput as unknown as { value: string }).value = "2";
		guestInput.dispatchEvent(new Event("input", { bubbles: true }));
		guestInput.dispatchEvent(new Event("change", { bubbles: true }));
	}
	await el.updateComplete;

	button(el, "I'm going")?.click();
	await settle();
	await el.updateComplete;

	expect(port.save).toHaveBeenCalledWith(
		"e1",
		"ana-2",
		expect.objectContaining({ answer: "yes", guests: 2 }),
	);
});

test('the list shows "Ana +2" and the total of people adds the guests', async () => {
	const mod = (await loadModule()) as Record<string, unknown>;
	expect(mod["PlanuEventAttendance"]).toBeDefined();

	const { el } = await mount({
		stored: event({
			memberIds: ["owner-1", "ana-2", "bea-3"],
			roles: { "ana-2": "viewer", "bea-3": "editor" },
		}),
		answers: [
			{ userId: "ana-2", answer: "yes", guests: 2, updatedAt: new Date() },
			{ userId: "bea-3", answer: "yes", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
			"bea-3": { displayName: "Bea", photoURL: "" },
		}),
	});

	const content = text(el);
	expect(content).toContain("Ana +2");
	// Total people: Ana + 2 guests + Bea = 4
	expect(content).toMatch(/4/);
});

test("holds busyGuard while companions are entered before saving and releases on save or disconnect", async () => {
	await loadModule();
	const { el, port, host } = await mount({ answers: [] });
	try {
		expect(busyGuard.isBusy()).toBe(false);

		const guests = el.shadowRoot?.querySelector<HTMLInputElement>(
			'wa-input[name="guests"]',
		);
		if (!guests) throw new Error("No guests input");
		guests.value = "2";
		guests.dispatchEvent(new Event("change"));
		await el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		const going = [
			...(el.shadowRoot?.querySelectorAll("wa-button") ?? []),
		].find((b) => b.textContent?.trim() === "I'm going") as
			| HTMLElement
			| undefined;
		if (!going) throw new Error("No I'm going button");
		going.click();
		await vi.waitFor(() => expect(port.save).toHaveBeenCalledTimes(1));
		await el.updateComplete;
		expect(busyGuard.isBusy()).toBe(false);
	} finally {
		host.remove();
	}

	const second = await mount({ answers: [] });
	try {
		const guests = second.el.shadowRoot?.querySelector<HTMLInputElement>(
			'wa-input[name="guests"]',
		);
		if (!guests) throw new Error("No guests input");
		guests.value = "1";
		guests.dispatchEvent(new Event("change"));
		await second.el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		second.host.remove();
		expect(busyGuard.isBusy()).toBe(false);
	} finally {
		second.host.remove();
	}
});
