import { afterEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import "../events/event-card.js";
import type { PlanuEventCard } from "../events/event-card.js";
import "../events/event-page.js";
import "../sharing/share-dialog.js";

const modules = import.meta.glob(
	"../../../scripts-support/landing-selectors.*",
);
/** The names the capture script imports; typed so each is read by name. */
type Selectors = Record<
	| "cardSelector"
	| "cardOpenSelector"
	| "shareActionSelector"
	| "shareDialogSelector"
	| "inviteEmailLabel"
	| "inviteButtonSelector"
	| "exportCalendarName",
	unknown
>;

const loadModule = async () => {
	const loader = Object.values(modules)[0];
	expect(loader).toBeTypeOf("function");
	const mod = await (loader as () => Promise<Selectors>)();
	expect(mod).toBeTypeOf("object");
	return mod;
};

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

async function mountCard(): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.event = event();
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const OWNER = {
	uid: "owner-uid",
	email: "owner@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
} satisfies SessionUser;

function fakeSharing() {
	return {
		findUserByEmail: vi.fn(async () => null),
		findProfiles: vi.fn().mockResolvedValue(new Map()),
		listPendingInvites: vi.fn().mockResolvedValue([]),
		listEmailOffers: vi.fn().mockResolvedValue([]),
		revokeEmailOffer: vi.fn().mockResolvedValue(undefined),
		revokeInvite: vi.fn().mockResolvedValue(undefined),
		inviteToEvent: vi.fn().mockResolvedValue(undefined),
		offerInviteByEmail: vi.fn().mockResolvedValue(undefined),
		updateEventMembership: vi.fn().mockResolvedValue(undefined),
		restoreAccessOffer: vi.fn().mockResolvedValue(undefined),
	};
}

async function mountShareDialog() {
	const el = document.createElement("planu-share-dialog") as HTMLElement & {
		updateComplete: Promise<boolean>;
	};
	Object.assign(el, {
		user: OWNER,
		sharing: fakeSharing(),
		event: {
			...event({ id: "event-1", title: "Concert" }),
			userId: OWNER.uid,
			memberIds: [OWNER.uid],
		},
		open: true,
	});
	document.body.append(el);
	await vi.waitFor(() => {
		const form = el.shadowRoot?.querySelector("form");
		expect(form).not.toBeNull();
	});
	await (el as HTMLElement & { updateComplete: Promise<boolean> })
		.updateComplete;
	return el;
}

afterEach(() => {
	document.body.replaceChildren();
});

test("card selector finds the plan card and open selector finds its open control", async () => {
	const m = await loadModule();
	const el = await mountCard();

	const cardSelector = m.cardSelector as string;
	expect(typeof cardSelector).toBe("string");
	expect(document.querySelector(cardSelector)).toBe(el);

	const cardOpenSelector = m.cardOpenSelector as string;
	expect(typeof cardOpenSelector).toBe("string");
	const open = el.shadowRoot?.querySelector(cardOpenSelector);
	expect(open).not.toBeNull();
	expect(open?.getAttribute("href")).toBe("/app/events/e1");

	el.remove();
});

test("share action selector finds the share control on the event page", async () => {
	const m = await loadModule();

	const page = document.createElement("planu-event-page") as HTMLElement & {
		event: StoredEvent;
		updateComplete: Promise<boolean>;
	};
	page.event = event({ id: "e1", userId: "u1", memberIds: ["u1"] });
	(page as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(page);
	await page.updateComplete;

	const shareActionSelector = m.shareActionSelector as string;
	expect(typeof shareActionSelector).toBe("string");
	const share = page.shadowRoot?.querySelector(shareActionSelector);
	expect(share).not.toBeNull();
	expect(share?.getAttribute("data-action")).toBe("share");

	page.remove();
});

test("share dialog selectors find the invite email control and invite button", async () => {
	const m = await loadModule();
	const el = await mountShareDialog();

	const shareDialogSelector = m.shareDialogSelector as string;
	expect(typeof shareDialogSelector).toBe("string");
	expect(document.querySelector(shareDialogSelector)).toBe(el);

	const inviteEmailLabel = m.inviteEmailLabel as string;
	expect(typeof inviteEmailLabel).toBe("string");
	const field = el.shadowRoot?.querySelector("wa-input[name=email]") as
		| (HTMLElement & { label?: string })
		| null;
	expect(field).not.toBeNull();
	expect(field?.getAttribute("label") ?? field?.label).toBe(inviteEmailLabel);

	const inviteButtonSelector = m.inviteButtonSelector as string;
	expect(typeof inviteButtonSelector).toBe("string");
	const inviteButton = el.shadowRoot?.querySelector(inviteButtonSelector);
	expect(inviteButton).not.toBeNull();
	expect(inviteButton?.textContent?.trim()).toBe("Invite");

	el.remove();
});

test("export calendar labels cover the current Spanish and English names", async () => {
	const m = await loadModule();
	const exportCalendarName = m.exportCalendarName as RegExp;
	expect(exportCalendarName).toBeInstanceOf(RegExp);
	expect(exportCalendarName.test("Export calendar")).toBe(true);
	expect(exportCalendarName.test("Exportar el calendario")).toBe(true);
});
