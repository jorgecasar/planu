import "@awesome.me/webawesome/dist/styles/webawesome.css";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./month-menu.js";
import monthMenuStyles from "./month-menu.css?raw";

type Menu = HTMLElement & {
	events: readonly StoredEvent[];
	today?: Date;
	updateComplete: Promise<unknown>;
};

function local(text: string): Date {
	return new Date(text.includes("T") ? text : `${text}T12:00`);
}

function event(
	id: string,
	title: string,
	start: string,
	options: { end?: string; location?: string; allDay?: boolean } = {},
): StoredEvent {
	return {
		id,
		title,
		startDate: local(start),
		endDate: options.end ? local(options.end) : null,
		location: options.location ?? "",
		memberIds: [],
		roles: {},
		allDay: options.allDay ?? false,
		isPublic: false,
		tags: [],
	} as StoredEvent;
}

function mountMenu(setup: (el: Menu) => void = () => {}): Menu {
	const el = document.createElement("planu-month-menu") as unknown as Menu;
	setup(el);
	document.body.append(el);
	return el;
}

function toggle(el: Menu): HTMLButtonElement | null {
	return el.shadowRoot?.querySelector<HTMLButtonElement>(".toggle") ?? null;
}

function panel(el: Menu): HTMLElement | null {
	return el.shadowRoot?.querySelector<HTMLElement>("#panel") ?? null;
}

const OVERRIDDEN = ["innerWidth", "scrollY", "scrollTo"] as const;
const VIEWPORT = { width: window.innerWidth, height: window.innerHeight };
let originals: (PropertyDescriptor | undefined)[] = [];
let originalBodyOverflow = "";
let originalHtmlOverflow = "";

beforeEach(() => {
	originals = OVERRIDDEN.map((key) =>
		Object.getOwnPropertyDescriptor(window, key),
	);
	originalBodyOverflow = document.body.style.overflow;
	originalHtmlOverflow = document.documentElement.style.overflow;
});

afterEach(async () => {
	document.body.innerHTML = "";
	document.body.style.overflow = originalBodyOverflow;
	document.documentElement.style.overflow = originalHtmlOverflow;
	for (const [index, key] of OVERRIDDEN.entries()) {
		const descriptor = originals[index];
		if (descriptor) Object.defineProperty(window, key, descriptor);
		else Reflect.deleteProperty(window, key);
	}
	vi.restoreAllMocks();
	await page.viewport(VIEWPORT.width, VIEWPORT.height);
});

test("in landscape the month panel respects the safe area insets", async () => {
	await page.viewport(844, 390);
	const el = mountMenu((view) => {
		view.events = [];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	// The fixed panel must apply env(safe-area-inset-*) so the notch/home
	// indicator does not cover content in landscape.
	expect(monthMenuStyles).toContain("env(safe-area-inset-");
});

test("a very long location wraps inside the panel without horizontal scroll", async () => {
	await page.viewport(390, 744);
	const longLocation = `MARKER_LOCATION_HU1395_${"X".repeat(160)}`;
	const el = mountMenu((view) => {
		view.events = [
			event("p1", "Plan A", "2026-12-31T10:00", {
				location: longLocation,
				allDay: false,
			}),
		];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const panelEl = panel(el);
	expect(panelEl).not.toBeNull();
	if (!panelEl) return;
	expect(panelEl.scrollWidth).toBeLessThanOrEqual(panelEl.clientWidth + 1);

	// The location text itself must wrap inside the panel, not overflow it.
	const details = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			".day-plans .wa-caption-m",
		) ?? []),
	].find((node) => (node.textContent ?? "").includes("MARKER_LOCATION_HU1395"));
	expect(details).not.toBeUndefined();
	if (!details) return;
	const rect = details.getBoundingClientRect();
	const panelRect = panelEl.getBoundingClientRect();
	expect(rect.right).toBeLessThanOrEqual(panelRect.right + 1);
	expect(rect.left).toBeGreaterThanOrEqual(panelRect.left - 1);
	const overflowWrap = getComputedStyle(details).overflowWrap;
	expect(["anywhere", "break-word"]).toContain(overflowWrap);
});

test("location links in the panel have a touch target of at least 44 px", async () => {
	await page.viewport(390, 744);
	const location = "MARKER_LOCATION_HU1395";
	const el = mountMenu((view) => {
		view.events = [
			event("p1", "Plan A", "2026-12-31T10:00", {
				location,
				allDay: false,
			}),
		];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	// A location link (directions/map) in the panel must be easy to tap.
	const locationLinks = [
		...(el.shadowRoot?.querySelectorAll<HTMLAnchorElement>(
			'.day-plans a[href*="maps"]',
		) ?? []),
	];
	expect(locationLinks.length).toBeGreaterThan(0);
	for (const link of locationLinks) {
		const rect = link.getBoundingClientRect();
		expect(rect.height).toBeGreaterThanOrEqual(44);
		expect(rect.width).toBeGreaterThanOrEqual(44);
	}
});

test("when the window grows to desktop width with the panel open, focus moves to a visible element", async () => {
	await page.viewport(390, 744);
	const el = mountMenu((view) => {
		view.events = [
			event("p1", "Plan A", "2026-12-31T10:00", {
				location: "Casa",
				allDay: false,
			}),
		];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	// Focus starts on the toggle (the control used to open the panel).
	const toggleEl = toggle(el);
	expect(toggleEl).not.toBeNull();
	toggleEl?.focus();

	await page.viewport(1280, 800);
	window.dispatchEvent(new Event("resize"));
	await el.updateComplete;
	await new Promise((resolve) => setTimeout(resolve, 50));

	const focused = el.shadowRoot?.activeElement as HTMLElement | null;
	expect(focused).not.toBeNull();
	if (!focused) return;
	expect(focused.getClientRects().length).toBeGreaterThan(0);
	const style = getComputedStyle(focused);
	expect(style.display).not.toBe("none");
	expect(style.visibility).not.toBe("hidden");
});

test("when the window grows to desktop width, focus outside the panel is not moved", async () => {
	await page.viewport(390, 744);
	const host = document.createElement("div");
	const el = document.createElement("planu-month-menu") as unknown as Menu;
	el.events = [];
	el.today = local("2026-12-31");
	host.attachShadow({ mode: "open" }).append(el);
	const outside = document.createElement("button");
	document.body.append(host, outside);
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;
	outside.focus();

	await page.viewport(1280, 800);
	window.dispatchEvent(new Event("resize"));
	await el.updateComplete;
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(document.activeElement).toBe(outside);
	expect(el.shadowRoot?.activeElement ?? null).toBeNull();
});

test("a location made only of spaces renders no directions link", async () => {
	await page.viewport(390, 744);
	const el = mountMenu((view) => {
		view.events = [
			event("p1", "Plan A", "2026-12-31T10:00", {
				location: "   ",
				allDay: false,
			}),
		];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const text =
		el.shadowRoot?.querySelector(".day-plans .plans")?.textContent ?? "";
	expect(text).toContain("Plan A");
	expect(text).not.toContain("·");
	expect(el.shadowRoot?.querySelector('.day-plans a[href*="maps"]')).toBeNull();
});

test("on a phone the panel stops at the bar without repeating the bottom safe area", () => {
	const phone = monthMenuStyles.slice(
		monthMenuStyles.indexOf("@media (max-width: 40rem)"),
		monthMenuStyles.indexOf("@media (min-width: 1024px)"),
	);

	expect(phone).toContain("padding-block-end: 0");
});

test("the directions link encodes the location in a maps search", async () => {
	const { directionsUrl } = await import("../events/plan-line.js");

	expect(directionsUrl("Calle Mayor 1, Madrid & co")).toBe(
		"https://www.google.com/maps/search/?api=1&query=Calle%20Mayor%201%2C%20Madrid%20%26%20co",
	);
});
