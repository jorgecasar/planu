import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./invite-history.js";

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	DecidedInvite,
	SharingPort,
} from "../../application/ports/sharing.js";
import type { PlanuInviteHistory } from "./invite-history.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const USER: SessionUser = {
	uid: "MARKER_HU1404_UID",
	email: "marker-hu1404@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

function decidedInvite(overrides: Partial<DecidedInvite> = {}): DecidedInvite {
	return {
		id: "MARKER_HU1404_INVITE",
		eventId: "MARKER_HU1404_EVENT",
		eventTitle: "MARKER_HU1404_TITLE",
		inviteeUid: USER.uid,
		invitedByName: "MARKER_HU1404_INVITER",
		role: "viewer",
		status: "declined",
		createdAt: new Date("2026-05-01T10:00:00Z"),
		decidedAt: new Date("2026-05-02T10:00:00Z"),
		...overrides,
	};
}

function fakeSharing(
	invites: DecidedInvite[],
	undoDeclineInvite = vi.fn(async () => undefined),
): SharingPort {
	return {
		watchDecidedInvites: vi.fn(
			(_uid: string, next: (items: DecidedInvite[]) => void) => {
				next(invites);
				return () => {};
			},
		),
		undoDeclineInvite,
	} as unknown as SharingPort;
}

async function mount(
	invites: DecidedInvite[],
	undoDeclineInvite = vi.fn(async () => undefined),
): Promise<{
	el: PlanuInviteHistory;
	undoDeclineInvite: ReturnType<typeof vi.fn>;
}> {
	const el = document.createElement(
		"planu-invite-history",
	) as PlanuInviteHistory;
	Object.assign(el, {
		sharing: fakeSharing(invites, undoDeclineInvite),
		user: USER,
	});
	document.body.append(el);
	await el.updateComplete;
	for (const control of el.shadowRoot?.querySelectorAll<
		HTMLElement & { updateComplete?: Promise<unknown> }
	>("wa-callout, wa-button") ?? []) {
		if (control.updateComplete) await control.updateComplete;
	}
	return { el, undoDeclineInvite };
}

function reconsiderButton(el: PlanuInviteHistory): HTMLElement {
	const buttons = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	];
	const found = buttons.find(
		(btn) => (btn.textContent?.trim() ?? "").length > 0,
	);
	if (!found) throw new Error("No reconsider button");
	return found;
}

function visibleTarget(el: Element | null): boolean {
	if (!el) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

beforeEach(() => {
	document.body.style.margin = "0";
});

afterEach(async () => {
	document.body.replaceChildren();
	document.body.style.margin = "";
	await page.viewport(1280, 800);
});

test("at 320 px wide the answered invitations list has no horizontal overflow with a long plan title and a long name", async () => {
	await page.viewport(320, 640);
	const longTitle = `MARKER_HU1404_LONG_TITLE_${"planificacion".repeat(20)}`;
	const longName = `MARKER_HU1404_LONG_NAME_${"invitador".repeat(20)}`;
	const { el } = await mount([
		decidedInvite({ eventTitle: longTitle, invitedByName: longName }),
	]);

	const list = el.shadowRoot?.querySelector("ul");
	expect(list).not.toBeNull();
	if (!list) return;

	const overflowing = [...(el.shadowRoot?.querySelectorAll("*") ?? [])].filter(
		(node) => {
			const rect = node.getBoundingClientRect();
			return rect.width > 0 && rect.height > 0 && rect.right > 321;
		},
	);

	expect(el.getBoundingClientRect().width).toBeLessThanOrEqual(320);
	expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth + 1);
	expect(list.getBoundingClientRect().right).toBeLessThanOrEqual(321);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth + 1,
	);
	expect(overflowing.map((node) => node.tagName.toLowerCase())).toEqual([]);
});

test("the reconsider button has a touch target of at least 44 px and stays fully visible", async () => {
	await page.viewport(320, 640);
	const { el } = await mount([decidedInvite()]);

	const button = reconsiderButton(el);
	const rect = button.getBoundingClientRect();

	expect(rect.width).toBeGreaterThanOrEqual(44);
	expect(rect.height).toBeGreaterThanOrEqual(44);
	expect(rect.left).toBeGreaterThanOrEqual(0);
	expect(rect.top).toBeGreaterThanOrEqual(0);
	expect(rect.right).toBeLessThanOrEqual(320);
	expect(rect.bottom).toBeLessThanOrEqual(640);
});

test("the callout message part does not clip overflow at 320 px wide", async () => {
	await page.viewport(320, 640);
	const { el } = await mount([
		decidedInvite({
			eventTitle: `MARKER_HU1404_LONG_TITLE_${"planificacion".repeat(20)}`,
		}),
	]);

	const callout = el.shadowRoot?.querySelector("wa-callout");
	expect(callout).not.toBeNull();
	if (!(callout instanceof HTMLElement)) return;
	const message =
		callout.shadowRoot?.querySelector<HTMLElement>("[part~='message']");
	expect(message).not.toBeNull();
	if (!message) return;

	const style = getComputedStyle(message);
	expect(style.overflow).toBe("visible");
});

test("the reconsider button inner part wraps long labels and keeps a 44 px touch target", async () => {
	await page.viewport(320, 640);
	const { el } = await mount([decidedInvite()]);

	const button = reconsiderButton(el);
	const base = button.shadowRoot?.querySelector<HTMLElement>("[part~='base']");
	expect(base).not.toBeNull();
	if (!base) return;

	const style = getComputedStyle(base);
	expect(style.whiteSpace).toBe("normal");
	expect(base.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("after reconsidering an invitation, focus moves to a visible element instead of the document body", async () => {
	await page.viewport(320, 640);
	const invite = decidedInvite();
	let emit: ((items: DecidedInvite[]) => void) | undefined;
	const undoDeclineInvite = vi.fn(async () => {
		emit?.([]);
	});
	const sharing = {
		watchDecidedInvites: vi.fn(
			(_uid: string, next: (items: DecidedInvite[]) => void) => {
				emit = next;
				next([invite]);
				return () => {};
			},
		),
		undoDeclineInvite,
	} as unknown as SharingPort;
	const el = document.createElement(
		"planu-invite-history",
	) as PlanuInviteHistory;
	Object.assign(el, { sharing, user: USER });
	document.body.append(el);
	await el.updateComplete;

	const button = reconsiderButton(el);
	button.focus();
	button.click();

	await vi.waitFor(() =>
		expect(undoDeclineInvite).toHaveBeenCalledWith("MARKER_HU1404_INVITE"),
	);
	await vi.waitFor(() => {
		expect(el.shadowRoot?.querySelector("wa-button")).toBeNull();
	});

	const active = el.shadowRoot?.activeElement ?? document.activeElement;
	expect(active).not.toBe(document.body);
	expect(active).not.toBe(button);
	expect(visibleTarget(active as Element | null)).toBe(true);
});
