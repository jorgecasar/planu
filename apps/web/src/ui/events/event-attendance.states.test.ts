import { ContextProvider } from "@lit/context";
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
import type { StoredEvent } from "../../domain/event.js";
import type {
	EventAttendance,
	EventAttendanceInput,
} from "../../domain/event-attendance.js";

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
	title: "Summer concert",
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

function button(el: AttendanceEl, label: string): HTMLElement | undefined {
	return [...(el.shadowRoot?.querySelectorAll("wa-button, button") ?? [])].find(
		(node) => node.textContent?.trim() === label,
	) as HTMLElement | undefined;
}

function guestsInput(el: AttendanceEl): HTMLElement | undefined {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(
			"[data-guests], input[type='number'], wa-input[name='guests'], wa-select[name='guests']",
		) ?? undefined
	);
}

function text(el: AttendanceEl): string {
	return el.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

function isDisabled(el: HTMLElement): boolean {
	if ("disabled" in el) {
		return (el as HTMLButtonElement).disabled === true;
	}
	return el.hasAttribute("disabled");
}

function isLoading(el: HTMLElement): boolean {
	if ("loading" in el) {
		return (el as unknown as { loading: boolean }).loading === true;
	}
	return el.hasAttribute("loading");
}

test('the "I\'m going" and "I\'m not going" buttons expose the chosen one with aria-pressed', async () => {
	await loadModule();

	const { el: unanswered } = await mount({
		answers: [],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});
	const going = button(unanswered, "I'm going");
	const notGoing = button(unanswered, "I'm not going");
	expect(going?.hasAttribute("aria-pressed")).toBe(false);
	expect(notGoing?.hasAttribute("aria-pressed")).toBe(false);
	expect(
		going?.shadowRoot
			?.querySelector("[part~=base]")
			?.getAttribute("aria-pressed"),
	).toBe("false");
	expect(
		notGoing?.shadowRoot
			?.querySelector("[part~=base]")
			?.getAttribute("aria-pressed"),
	).toBe("false");

	const { el: yesAnswer } = await mount({
		answers: [
			{ userId: "ana-2", answer: "yes", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});
	const yesGoing = button(yesAnswer, "I'm going");
	const yesNotGoing = button(yesAnswer, "I'm not going");
	expect(yesGoing?.hasAttribute("aria-pressed")).toBe(false);
	expect(yesNotGoing?.hasAttribute("aria-pressed")).toBe(false);
	expect(
		yesGoing?.shadowRoot
			?.querySelector("[part~=base]")
			?.getAttribute("aria-pressed"),
	).toBe("true");
	expect(
		yesNotGoing?.shadowRoot
			?.querySelector("[part~=base]")
			?.getAttribute("aria-pressed"),
	).toBe("false");

	const { el: noAnswer } = await mount({
		answers: [
			{ userId: "ana-2", answer: "no", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});
	const noGoing = button(noAnswer, "I'm going");
	const noNotGoing = button(noAnswer, "I'm not going");
	expect(noGoing?.hasAttribute("aria-pressed")).toBe(false);
	expect(noNotGoing?.hasAttribute("aria-pressed")).toBe(false);
	expect(
		noGoing?.shadowRoot
			?.querySelector("[part~=base]")
			?.getAttribute("aria-pressed"),
	).toBe("false");
	expect(
		noNotGoing?.shadowRoot
			?.querySelector("[part~=base]")
			?.getAttribute("aria-pressed"),
	).toBe("true");
});

test("while an answer is being saved the pressed button shows a loading state", async () => {
	await loadModule();

	let resolveSave: (() => void) | undefined;
	const pending = new Promise<void>((resolve) => {
		resolveSave = resolve;
	});
	const port = attendancePort([], {
		save: vi.fn(async () => pending),
	});
	const { el } = await mount({
		port,
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});

	const going = button(el, "I'm going");
	expect(going).toBeDefined();
	going?.click();
	await settle();
	await el.updateComplete;

	const pressed = button(el, "I'm going");
	expect(pressed).toBeDefined();
	expect(isLoading(pressed as HTMLElement)).toBe(true);

	resolveSave?.();
	await settle();
	await el.updateComplete;
});

test("offline, the buttons and the companions field are disabled and the offline message stays visible", async () => {
	await loadModule();

	const { el } = await mount({
		online: false,
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});

	const going = button(el, "I'm going");
	const notGoing = button(el, "I'm not going");
	const companions = guestsInput(el);

	expect(going).toBeDefined();
	expect(notGoing).toBeDefined();
	expect(companions).toBeDefined();
	expect(isDisabled(going as HTMLElement)).toBe(true);
	expect(isDisabled(notGoing as HTMLElement)).toBe(true);
	expect(isDisabled(companions as HTMLElement)).toBe(true);

	const content = text(el).toLowerCase();
	expect(content).toContain("offline");
	expect(content).toContain("saved");
});

test('with "I\'m not going" chosen the companions field is disabled', async () => {
	await loadModule();

	const { el } = await mount({
		answers: [
			{ userId: "ana-2", answer: "no", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
		}),
	});

	const companions = guestsInput(el);
	expect(companions).toBeDefined();
	expect(isDisabled(companions as HTMLElement)).toBe(true);
});

test("the total of people is hidden when nobody is going", async () => {
	await loadModule();

	const { el } = await mount({
		stored: event({
			memberIds: ["owner-1", "ana-2", "bea-3"],
			roles: { "ana-2": "viewer", "bea-3": "editor" },
		}),
		answers: [
			{ userId: "ana-2", answer: "no", guests: 0, updatedAt: new Date() },
		],
		sharing: sharingPort({
			"owner-1": { displayName: "Owner", photoURL: "" },
			"ana-2": { displayName: "Ana", photoURL: "" },
			"bea-3": { displayName: "Bea", photoURL: "" },
		}),
	});

	expect(text(el)).not.toContain("Total people");
});
