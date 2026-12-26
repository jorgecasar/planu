// Load the app theme so brand, neutral, surface and focus tokens resolve to
// real Web Awesome values when measuring backgrounds, borders and outlines.
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import "./invitations-inbox.js";

import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	ReceivedInvite,
	SharingPort,
} from "../../application/ports/sharing.js";
import type { PlanuInvitationsInbox } from "./invitations-inbox.js";

// HU-974: discreet highlight of the invitation opened from a notification.
// - All invitation cards use a neutral background.
// - The highlighted card stands out with a single brand border and its label,
//   without a double outline when focused programmatically.
// - Keyboard focus stays visible on the buttons and aria-current is kept.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const USER: SessionUser = {
	uid: "MARKER_UID_HU974",
	email: "marker-hu974@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

type Rgb = readonly [number, number, number];

function makeInvite(id: string, eventTitle: string): ReceivedInvite {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle,
		inviteeUid: USER.uid,
		invitedByName: "Ana",
		role: "viewer",
	};
}

function fakeSharing(invites: ReceivedInvite[]): SharingPort {
	return {
		watchReceivedInvites: vi.fn(
			(_uid: string, next: (items: ReceivedInvite[]) => void) => {
				next(invites);
				return () => {};
			},
		),
		acceptInvite: vi.fn(async () => {}),
		declineInvite: vi.fn(async () => {}),
	} as unknown as SharingPort;
}

const nextFrame = (): Promise<void> =>
	new Promise((resolve) => requestAnimationFrame(() => resolve()));

async function mountList(
	invites: ReceivedInvite[],
	highlight = "",
): Promise<PlanuInvitationsInbox> {
	const el = document.createElement(
		"planu-invitations-inbox",
	) as PlanuInvitationsInbox;
	if (highlight) el.highlight = highlight;
	Object.assign(el, { sharing: fakeSharing(invites), user: USER });
	document.body.append(el);
	await el.updateComplete;
	for (const control of el.shadowRoot?.querySelectorAll<
		HTMLElement & { updateComplete?: Promise<unknown> }
	>("wa-callout, wa-button") ?? []) {
		if (control.updateComplete) await control.updateComplete;
	}
	await nextFrame();
	await nextFrame();
	return el;
}

function inviteItem(
	list: PlanuInvitationsInbox,
	id: string,
): HTMLLIElement | null {
	return (
		list.shadowRoot?.querySelector<HTMLLIElement>(
			`li[data-invite="${CSS.escape(id)}"]`,
		) ?? null
	);
}

/** Resolves any CSS color or custom property to its computed sRGB string via Chromium. */
function resolveColor(value: string): string {
	const probe = document.createElement("span");
	probe.style.color = value;
	document.body.append(probe);
	const resolved = getComputedStyle(probe).color;
	probe.remove();
	return resolved;
}

/** Parses any CSS color or custom property to sRGB channels via a 1×1 canvas. */
function colorToRgb(value: string): Rgb {
	const resolved = resolveColor(value);
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext("2d");
	if (!ctx) return [0, 0, 0];
	ctx.fillStyle = resolved;
	ctx.fillRect(0, 0, 1, 1);
	const data = ctx.getImageData(0, 0, 1, 1).data;
	return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
}

function colorDistance(a: Rgb, b: Rgb): number {
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function isTransparent(color: string): boolean {
	return color === "transparent" || color === "rgba(0, 0, 0, 0)";
}

/** Returns the background color painted on the callout or its wrapping list item. */
function cardBackground(item: Element, callout: Element): string {
	const calloutBg = getComputedStyle(callout).backgroundColor;
	if (!isTransparent(calloutBg)) return calloutBg;
	return getComputedStyle(item).backgroundColor;
}

function neutralBackgroundTokens(): string[] {
	return [
		"var(--wa-color-neutral-fill-quiet)",
		"var(--wa-color-neutral-fill-normal)",
		"var(--wa-color-surface-default)",
		"var(--wa-color-surface-raised)",
		"var(--wa-color-surface-lowered)",
	].map(resolveColor);
}

function brandFillTokens(): string[] {
	return [
		"var(--wa-color-brand-fill-quiet)",
		"var(--wa-color-brand-fill-normal)",
		"var(--wa-color-brand-fill-loud)",
	].map(resolveColor);
}

function visibleBorderSides(el: Element): { side: string; color: string }[] {
	const style = getComputedStyle(el);
	const sides = [
		{
			side: "top",
			width: Number.parseFloat(style.borderTopWidth),
			line: style.borderTopStyle,
			color: style.borderTopColor,
		},
		{
			side: "right",
			width: Number.parseFloat(style.borderRightWidth),
			line: style.borderRightStyle,
			color: style.borderRightColor,
		},
		{
			side: "bottom",
			width: Number.parseFloat(style.borderBottomWidth),
			line: style.borderBottomStyle,
			color: style.borderBottomColor,
		},
		{
			side: "left",
			width: Number.parseFloat(style.borderLeftWidth),
			line: style.borderLeftStyle,
			color: style.borderLeftColor,
		},
	];
	return sides
		.filter((s) => s.width > 0 && s.line !== "none" && !isTransparent(s.color))
		.map(({ side, color }) => ({ side, color }));
}

function hasVisibleOutline(el: Element): boolean {
	const style = getComputedStyle(el);
	return (
		style.outlineStyle !== "none" &&
		Number.parseFloat(style.outlineWidth) > 0 &&
		!isTransparent(style.outlineColor)
	);
}

function neutralBorderTokens(): string[] {
	return [
		"var(--wa-color-neutral-border-quiet)",
		"var(--wa-color-neutral-border-normal)",
		"var(--wa-color-neutral-border-loud)",
		"var(--wa-color-surface-border)",
	].map(resolveColor);
}

function minDistance(color: string, palette: readonly string[]): number {
	const rgb = colorToRgb(color);
	return Math.min(
		...palette.map((token) => colorDistance(rgb, colorToRgb(token))),
	);
}

function isBrandTintedBorder(color: string, siblingColor: string): boolean {
	const brandPalette = [
		"var(--wa-color-brand-border-normal)",
		"var(--wa-color-brand-border-loud)",
	];
	return (
		color !== siblingColor &&
		!neutralBorderTokens().includes(color) &&
		minDistance(color, brandPalette) < minDistance(siblingColor, brandPalette)
	);
}

function isVisibleElement(el: Element | null | undefined): boolean {
	if (!el) return false;
	if (el.closest('[aria-hidden="true"], .wa-visually-hidden')) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

function findLabelElement(item: Element, text: string): Element | null {
	const matches = [...item.querySelectorAll("*")].filter(
		(el) =>
			el.tagName !== "STYLE" &&
			el.children.length === 0 &&
			(el.textContent?.trim() ?? "") === text,
	);
	return matches[0] ?? null;
}

function buttonFor(
	item: Element,
	label: "Accept" | "Decline",
): HTMLElement | null {
	return (
		[...item.querySelectorAll<HTMLElement>("wa-button")].find(
			(btn) => btn.textContent?.trim() === label,
		) ?? null
	);
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
	document.documentElement.classList.remove("wa-dark");
	document.documentElement.classList.add("wa-light");
});

test("all invitation cards use a neutral background in light and dark themes", async () => {
	for (const theme of ["wa-light", "wa-dark"] as const) {
		document.documentElement.classList.remove("wa-light", "wa-dark");
		document.documentElement.classList.add(theme);

		const list = await mountList(
			[makeInvite("MARKER_INV_1", "Cena"), makeInvite("MARKER_INV_2", "Viaje")],
			"MARKER_INV_2",
		);

		const regular = inviteItem(list, "MARKER_INV_1");
		const highlighted = inviteItem(list, "MARKER_INV_2");
		const regularCallout = regular?.querySelector("wa-callout");
		const highlightedCallout = highlighted?.querySelector("wa-callout");
		expect(regularCallout, theme).not.toBeNull();
		expect(highlightedCallout, theme).not.toBeNull();

		const neutrals = neutralBackgroundTokens();
		const brands = brandFillTokens();
		const regularBg = cardBackground(
			regular as Element,
			regularCallout as Element,
		);
		const highlightedBg = cardBackground(
			highlighted as Element,
			highlightedCallout as Element,
		);

		expect(brands, `${theme} regular`).not.toContain(regularBg);
		expect(brands, `${theme} highlighted`).not.toContain(highlightedBg);
		expect(
			isTransparent(regularBg) || neutrals.includes(regularBg),
			`${theme} regular bg ${regularBg}`,
		).toBe(true);
		expect(
			isTransparent(highlightedBg) || neutrals.includes(highlightedBg),
			`${theme} highlighted bg ${highlightedBg}`,
		).toBe(true);
		expect(highlightedBg, theme).toBe(regularBg);

		list.remove();
	}
});

test("the notification invitation is distinguished by a single brand border and its label without a double outline when focused by code", async () => {
	for (const theme of ["wa-light", "wa-dark"] as const) {
		document.documentElement.classList.remove("wa-light", "wa-dark");
		document.documentElement.classList.add(theme);

		const list = await mountList(
			[makeInvite("MARKER_INV_1", "Cena"), makeInvite("MARKER_INV_2", "Viaje")],
			"MARKER_INV_2",
		);

		const sibling = inviteItem(list, "MARKER_INV_1");
		const target = inviteItem(list, "MARKER_INV_2");
		const siblingCallout = sibling?.querySelector("wa-callout");
		const targetCallout = target?.querySelector("wa-callout");
		expect(sibling, theme).not.toBeNull();
		expect(target, theme).not.toBeNull();
		expect(siblingCallout, theme).not.toBeNull();
		expect(targetCallout, theme).not.toBeNull();

		await vi.waitFor(() => {
			expect(list.shadowRoot?.activeElement, theme).toBe(target);
		});
		await nextFrame();

		// No focus outline drawn around the item or its callout when focused by code.
		expect(hasVisibleOutline(target as Element), `${theme} li outline`).toBe(
			false,
		);
		expect(
			hasVisibleOutline(targetCallout as Element),
			`${theme} callout outline`,
		).toBe(false);

		// Exactly one element draws a visible border on the highlighted card (no double border).
		const targetBordered = [target as Element, targetCallout as Element].filter(
			(el) => visibleBorderSides(el).length > 0,
		);
		expect(targetBordered, `${theme} single border container`).toHaveLength(1);

		// The regular sibling has a neutral border.
		const neutralBorders = neutralBorderTokens();
		const siblingBordered = [
			sibling as Element,
			siblingCallout as Element,
		].filter((el) => visibleBorderSides(el).length > 0);
		const siblingBorders = siblingBordered.flatMap((el) =>
			visibleBorderSides(el),
		);
		expect(siblingBorders.length, theme).toBeGreaterThan(0);
		expect(
			siblingBorders.every((b) => neutralBorders.includes(b.color)),
			`${theme} sibling borders ${JSON.stringify(siblingBorders)}`,
		).toBe(true);

		const siblingColor = siblingBorders[0]?.color ?? "";
		const targetBorders = visibleBorderSides(targetBordered[0] as Element);
		expect(targetBorders.length, theme).toBeGreaterThan(0);
		expect(
			targetBorders.every((b) => isBrandTintedBorder(b.color, siblingColor)),
			`${theme} target borders ${JSON.stringify(targetBorders)} vs sibling ${siblingColor}`,
		).toBe(true);

		// Visible label only on the highlighted invitation.
		const targetLabel = findLabelElement(
			target as Element,
			"From your notification",
		);
		expect(isVisibleElement(targetLabel), theme).toBe(true);
		expect(
			findLabelElement(sibling as Element, "From your notification"),
			theme,
		).toBeNull();

		// Blurring leaves the single brand border intact.
		(target as HTMLElement).blur();
		await nextFrame();
		const blurredBordered = [
			target as Element,
			targetCallout as Element,
		].filter((el) => visibleBorderSides(el).length > 0);
		expect(blurredBordered, `${theme} after blur`).toHaveLength(1);
		expect(
			visibleBorderSides(blurredBordered[0] as Element).every((b) =>
				isBrandTintedBorder(b.color, siblingColor),
			),
			theme,
		).toBe(true);

		list.remove();
	}
});

test("keyboard focus remains visible on the action buttons and aria-current is kept", async () => {
	const list = await mountList(
		[makeInvite("MARKER_INV_1", "Cena"), makeInvite("MARKER_INV_2", "Viaje")],
		"MARKER_INV_2",
	);

	const sibling = inviteItem(list, "MARKER_INV_1");
	const target = inviteItem(list, "MARKER_INV_2");
	expect(sibling).not.toBeNull();
	expect(target).not.toBeNull();

	await vi.waitFor(() => {
		expect(list.shadowRoot?.activeElement).toBe(target);
	});

	expect(target?.getAttribute("aria-current")).toBe("true");
	expect(sibling?.hasAttribute("aria-current")).toBe(false);

	// Tab from the focused highlighted item into its Accept button.
	await userEvent.tab();
	const acceptBtn = buttonFor(target as Element, "Accept");
	expect(acceptBtn).not.toBeNull();
	expect(list.shadowRoot?.activeElement).toBe(acceptBtn);
	const acceptNative = acceptBtn?.shadowRoot?.querySelector("button");
	expect(acceptNative).not.toBeNull();
	expect(acceptNative?.matches(":focus-visible")).toBe(true);
	expect(hasVisibleOutline(acceptNative as Element)).toBe(true);

	// Tab to its Decline button.
	await userEvent.tab();
	const declineBtn = buttonFor(target as Element, "Decline");
	expect(declineBtn).not.toBeNull();
	expect(list.shadowRoot?.activeElement).toBe(declineBtn);
	const declineNative = declineBtn?.shadowRoot?.querySelector("button");
	expect(declineNative).not.toBeNull();
	expect(declineNative?.matches(":focus-visible")).toBe(true);
	expect(hasVisibleOutline(declineNative as Element)).toBe(true);

	// aria-current stays on the highlighted card throughout keyboard navigation.
	expect(target?.getAttribute("aria-current")).toBe("true");
	expect(sibling?.hasAttribute("aria-current")).toBe(false);
});
