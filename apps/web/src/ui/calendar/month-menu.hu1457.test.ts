import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import axe from "axe-core";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./month-menu.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

type Menu = HTMLElement & {
	events: readonly StoredEvent[];
	today?: Date;
	updateComplete: Promise<unknown>;
};

const INITIAL_VIEWPORT = {
	width: window.innerWidth,
	height: window.innerHeight,
};

function mountMenu(setup: (el: Menu) => void = () => {}): Menu {
	const el = document.createElement("planu-month-menu") as unknown as Menu;
	setup(el);
	document.body.append(el);
	return el;
}

function toggleButton(el: Menu): HTMLButtonElement | null {
	return el.shadowRoot?.querySelector<HTMLButtonElement>(".toggle") ?? null;
}

function calendarEl(el: Menu): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>("planu-month-calendar") ?? null
	);
}

/** Visible button text excluding aria-hidden decorative glyphs like ▾ / ▴. */
function visibleToggleText(button: Element): string {
	const clone = button.cloneNode(true) as Element;
	for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
		hidden.remove();
	}
	return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function accessibleName(node: Element): string {
	axe.setup(document.body);
	try {
		return axe.commons.text.accessibleText(node).replace(/\s+/g, " ").trim();
	} finally {
		axe.teardown();
	}
}

function formatMonth(
	locale: string,
	year: number,
	monthIndex: number,
	options: Intl.DateTimeFormatOptions,
): string {
	return new Intl.DateTimeFormat(locale, options).format(
		new Date(year, monthIndex, 1),
	);
}

function expectedAccessibleName(shortLabel: string, fullLabel: string): string {
	return `${shortLabel}, ${fullLabel}`;
}

afterEach(async () => {
	document.body.replaceChildren();
	await page.viewport(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height);
});

test("shows the short month name without year for the current year and exposes the full month and year as its accessible name", async () => {
	await page.viewport(390, 844);
	const el = mountMenu((menu) => {
		menu.events = [];
		menu.today = new Date(2026, 3, 15, 12, 0, 0, 0);
	});
	await el.updateComplete;

	const btn = toggleButton(el);
	expect(btn).not.toBeNull();
	if (!btn) return;

	const expectedShort = formatMonth("en", 2026, 3, { month: "short" });
	const expectedFull = formatMonth("en", 2026, 3, {
		month: "long",
		year: "numeric",
	});
	const expectedName = expectedAccessibleName(expectedShort, expectedFull);

	expect(visibleToggleText(btn)).toBe(expectedShort);
	expect(visibleToggleText(btn)).not.toContain("2026");
	expect(btn.getAttribute("aria-label")).toBe(expectedName);
	expect(accessibleName(btn)).toBe(expectedName);

	const arrow = btn.querySelector('[aria-hidden="true"]');
	expect(arrow).not.toBeNull();
	expect(accessibleName(btn)).not.toMatch(/[▾▴]/);
});

test("adds the year when the shown month is in another year and hides it when returning to the current year", async () => {
	await page.viewport(390, 844);
	const el = mountMenu((menu) => {
		menu.events = [];
		menu.today = new Date(2026, 11, 15, 12, 0, 0, 0);
	});
	await el.updateComplete;

	const btn = toggleButton(el);
	const cal = calendarEl(el);
	expect(btn).not.toBeNull();
	expect(cal).not.toBeNull();
	if (!btn || !cal) return;

	// Move across year boundary: Dec 2026 -> Jan 2027.
	cal.dispatchEvent(
		new CustomEvent("planu-month-changed", {
			detail: new Date(2027, 0, 1),
		}),
	);
	await el.updateComplete;

	const expectedJan2027Short = formatMonth("en", 2027, 0, {
		month: "short",
		year: "numeric",
	});
	const expectedJan2027Full = formatMonth("en", 2027, 0, {
		month: "long",
		year: "numeric",
	});

	const expectedJan2027Name = expectedAccessibleName(
		expectedJan2027Short,
		expectedJan2027Full,
	);

	expect(visibleToggleText(btn)).toBe(expectedJan2027Short);
	expect(visibleToggleText(btn)).toContain("2027");
	expect(btn.getAttribute("aria-label")).toBe(expectedJan2027Name);
	expect(accessibleName(btn)).toBe(expectedJan2027Name);

	// Move to previous year: Sep 2025.
	cal.dispatchEvent(
		new CustomEvent("planu-month-changed", {
			detail: new Date(2025, 8, 1),
		}),
	);
	await el.updateComplete;

	const expectedSep2025Short = formatMonth("en", 2025, 8, {
		month: "short",
		year: "numeric",
	});
	const expectedSep2025Full = formatMonth("en", 2025, 8, {
		month: "long",
		year: "numeric",
	});

	const expectedSep2025Name = expectedAccessibleName(
		expectedSep2025Short,
		expectedSep2025Full,
	);

	expect(visibleToggleText(btn)).toBe(expectedSep2025Short);
	expect(visibleToggleText(btn)).toContain("2025");
	expect(btn.getAttribute("aria-label")).toBe(expectedSep2025Name);
	expect(accessibleName(btn)).toBe(expectedSep2025Name);

	// Return to current year: Dec 2026.
	cal.dispatchEvent(
		new CustomEvent("planu-month-changed", {
			detail: new Date(2026, 11, 1),
		}),
	);
	await el.updateComplete;

	const expectedDec2026Short = formatMonth("en", 2026, 11, { month: "short" });
	const expectedDec2026Full = formatMonth("en", 2026, 11, {
		month: "long",
		year: "numeric",
	});

	const expectedDec2026Name = expectedAccessibleName(
		expectedDec2026Short,
		expectedDec2026Full,
	);

	expect(visibleToggleText(btn)).toBe(expectedDec2026Short);
	expect(visibleToggleText(btn)).not.toContain("2026");
	expect(btn.getAttribute("aria-label")).toBe(expectedDec2026Name);
	expect(accessibleName(btn)).toBe(expectedDec2026Name);
});

test("defaults its reference year to the current local date when today is omitted", async () => {
	await page.viewport(390, 844);
	const now = new Date();
	const el = mountMenu((menu) => {
		menu.events = [];
	});
	await el.updateComplete;

	const btn = toggleButton(el);
	expect(btn).not.toBeNull();
	if (!btn) return;

	const expectedShort = formatMonth("en", now.getFullYear(), now.getMonth(), {
		month: "short",
	});
	const expectedFull = formatMonth("en", now.getFullYear(), now.getMonth(), {
		month: "long",
		year: "numeric",
	});

	const expectedName = expectedAccessibleName(expectedShort, expectedFull);

	expect(visibleToggleText(btn)).toBe(expectedShort);
	expect(visibleToggleText(btn)).not.toContain(String(now.getFullYear()));
	expect(btn.getAttribute("aria-label")).toBe(expectedName);
	expect(accessibleName(btn)).toBe(expectedName);
});
