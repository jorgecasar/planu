import axe from "axe-core";
import { afterEach, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import type { Shift } from "../../domain/opening-hours.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

const IGNORED_COMPONENTS = new Set([
	"PLANU-SHARE-DIALOG",
	"PLANU-EVENT-REMINDER",
	"PLANU-KIND-QUESTION",
	"PLANU-SUGGESTED-INFO",
]);

/** Period event spanning 2027, with neutral title/location that never collide with hours labels. */
const baseEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Festival de cerámica",
	description: "",
	location: "Centro Cultural",
	startDate: new Date(2027, 0, 1),
	endDate: new Date(2027, 11, 31),
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	kind: "window",
	...overrides,
});

const winterShift: Shift = {
	startDate: new Date(2027, 0, 4),
	endDate: new Date(2027, 3, 19),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
};

const autumnShift: Shift = {
	startDate: new Date(2027, 7, 3),
	endDate: new Date(2027, 11, 22),
	weekdays: [0, 6],
	opens: "17:30",
	closes: "20:45",
};

const midweekShift: Shift = {
	startDate: new Date(2027, 0, 5),
	endDate: new Date(2027, 0, 5),
	weekdays: [2, 4],
	opens: "09:30",
	closes: "13:15",
};

const closedJan6 = new Date(2027, 0, 6);
const closedAug15 = new Date(2027, 7, 15);

afterEach(() => {
	document.body.replaceChildren();
});

async function settle(el: PlanuEventPage): Promise<void> {
	await el.updateComplete;
	const children = [...(el.shadowRoot?.querySelectorAll("*") ?? [])].filter(
		(node): node is HTMLElement & { updateComplete: Promise<unknown> } =>
			node.tagName.startsWith("PLANU-") &&
			!IGNORED_COMPONENTS.has(node.tagName) &&
			"updateComplete" in node,
	);
	await Promise.all(children.map((child) => child.updateComplete));
}

async function mount(stored: StoredEvent, uid = "u1"): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page") as PlanuEventPage;
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid };
	document.body.append(el);
	await settle(el);
	return el;
}

function isVisible(el: HTMLElement): boolean {
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	if (style.display === "contents") {
		return el.parentElement ? isVisible(el.parentElement) : true;
	}
	return el.checkVisibility({
		checkOpacity: true,
		checkVisibilityCSS: true,
	});
}

function collectVisibleTexts(root: ParentNode | null): string[] {
	if (!root) return [];
	const texts: string[] = [];
	const visit = (node: Node) => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.replace(/\s+/g, " ").trim() ?? "";
			if (!text) return;
			const parent = node.parentElement;
			if (!parent) return;
			if (parent.closest("wa-dialog, style, script, .wa-visually-hidden")) {
				return;
			}
			if (!isVisible(parent)) return;
			texts.push(text);
			return;
		}
		if (node instanceof Element) {
			if (
				node.matches("wa-dialog, style, script, .wa-visually-hidden") ||
				IGNORED_COMPONENTS.has(node.tagName)
			) {
				return;
			}
			if (node.tagName.startsWith("PLANU-") && node.shadowRoot) {
				for (const child of node.shadowRoot.childNodes) {
					visit(child);
				}
			}
		}
		for (const child of node.childNodes) {
			visit(child);
		}
	};
	for (const child of root.childNodes) {
		visit(child);
	}
	return texts;
}

function subtractTexts(
	actual: readonly string[],
	baseline: readonly string[],
): string {
	const remaining = new Map<string, number>();
	for (const item of baseline) {
		remaining.set(item, (remaining.get(item) ?? 0) + 1);
	}
	const added: string[] = [];
	for (const item of actual) {
		const count = remaining.get(item) ?? 0;
		if (count > 0) {
			remaining.set(item, count - 1);
		} else {
			added.push(item);
		}
	}
	return added.join(" ");
}

const enDate = (monthShort: string, monthLong: string, day: number) => {
	const d = day < 10 ? `0?${day}` : `${day}`;
	return new RegExp(
		`\\b(?:${monthShort}|${monthLong})\\.?\\s+${d}\\b|\\b${d}\\s+(?:${monthShort}|${monthLong})\\b`,
		"i",
	);
};

test("muestra todos los turnos y los días cerrados cuando existen, de forma accesible", async () => {
	const baseline = await mount(baseEvent());
	const el = await mount(
		baseEvent({
			shifts: [winterShift, autumnShift],
			closedDays: [closedJan6, closedAug15],
		}),
	);

	const added = subtractTexts(
		collectVisibleTexts(el.shadowRoot),
		collectVisibleTexts(baseline.shadowRoot),
	);

	expect(added).toMatch(/\b(?:opening\s+hours|hours|schedule)\b/i);

	// First shift: Jan 4 – Apr 19, Mon/Wed/Fri, 10:00 – 14:00.
	expect(added).toMatch(enDate("Jan", "January", 4));
	expect(added).toMatch(enDate("Apr", "April", 19));
	expect(added).toMatch(/\bmon(?:day)?\b/i);
	expect(added).toMatch(/\bwed(?:nesday)?\b/i);
	expect(added).toMatch(/\bfri(?:day)?\b/i);
	expect(added).toMatch(/\b10:00(?:\s*AM)?\b/i);
	expect(added).toMatch(/\b(?:14:00|2:00\s*PM)\b/i);

	// Second shift: Aug 3 – Dec 22, Sat/Sun (0 is Sunday), 17:30 – 20:45.
	expect(added).toMatch(enDate("Aug", "August", 3));
	expect(added).toMatch(enDate("Dec", "December", 22));
	expect(added).toMatch(/\bsun(?:day)?\b/i);
	expect(added).toMatch(/\bsat(?:urday)?\b/i);
	expect(added).toMatch(/\b(?:17:30|5:30\s*PM)\b/i);
	expect(added).toMatch(/\b(?:20:45|8:45\s*PM)\b/i);

	// Closed days: Jan 6 and Aug 15.
	expect(added).toMatch(/\bclosed\b/i);
	expect(added).toMatch(enDate("Jan", "January", 6));
	expect(added).toMatch(enDate("Aug", "August", 15));

	const audit = await axe.run(el, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect([audit.violations, audit.passes.length > 0]).toEqual([[], true]);
});

test("trata un evento sin kind como window y muestra su horario también a un lector", async () => {
	const baseline = await mount(
		baseEvent({
			kind: undefined,
			memberIds: ["u1", "u2"],
			roles: { u2: "viewer" },
		}),
		"u2",
	);
	const el = await mount(
		baseEvent({
			kind: undefined,
			memberIds: ["u1", "u2"],
			roles: { u2: "viewer" },
			shifts: [winterShift],
			closedDays: [closedJan6],
		}),
		"u2",
	);

	const added = subtractTexts(
		collectVisibleTexts(el.shadowRoot),
		collectVisibleTexts(baseline.shadowRoot),
	);

	expect(added).toMatch(/\bmon(?:day)?\b/i);
	expect(added).toMatch(/\b10:00(?:\s*AM)?\b/i);
	expect(added).toMatch(/\b(?:14:00|2:00\s*PM)\b/i);
	expect(added).toMatch(/\bclosed\b/i);
	expect(added).toMatch(enDate("Jan", "January", 6));
});

test("muestra sólo los turnos sin mención de días cerrados cuando no hay días cerrados", async () => {
	const baseline = await mount(baseEvent());
	const withoutClosed = await mount(
		baseEvent({ shifts: [midweekShift], closedDays: undefined }),
	);
	const emptyClosed = await mount(
		baseEvent({ shifts: [midweekShift], closedDays: [] }),
	);

	const addedWithout = subtractTexts(
		collectVisibleTexts(withoutClosed.shadowRoot),
		collectVisibleTexts(baseline.shadowRoot),
	);
	const addedEmpty = subtractTexts(
		collectVisibleTexts(emptyClosed.shadowRoot),
		collectVisibleTexts(baseline.shadowRoot),
	);

	expect(addedWithout).toMatch(/\b(?:opening\s+hours|hours|schedule)\b/i);
	expect(addedWithout).toMatch(/\btue(?:s|sday)?\b/i);
	expect(addedWithout).toMatch(/\bthu(?:r|rs|rsday)?\b/i);
	expect(addedWithout).toMatch(/\b0?9:30(?:\s*AM)?\b/i);
	expect(addedWithout).toMatch(/\b(?:13:15|1:15\s*PM)\b/i);
	expect(addedWithout).toMatch(enDate("Jan", "January", 5));
	expect(addedWithout).not.toMatch(/\bclosed\b/i);
	expect(addedEmpty).not.toMatch(/\bclosed\b/i);
	expect(addedEmpty).toMatch(/\b0?9:30(?:\s*AM)?\b/i);
});

test("muestra los días cerrados aunque no haya turnos", async () => {
	const baseline = await mount(baseEvent());
	const el = await mount(
		baseEvent({
			shifts: [],
			closedDays: [closedJan6, closedAug15],
		}),
	);

	const added = subtractTexts(
		collectVisibleTexts(el.shadowRoot),
		collectVisibleTexts(baseline.shadowRoot),
	);

	expect(added).toMatch(/\bclosed\b/i);
	expect(added).toMatch(enDate("Jan", "January", 6));
	expect(added).toMatch(enDate("Aug", "August", 15));
});

test("no muestra horario ni días cerrados cuando el evento no los tiene", async () => {
	const absent = await mount(
		baseEvent({ shifts: undefined, closedDays: undefined }),
	);
	const empty = await mount(baseEvent({ shifts: [], closedDays: [] }));

	const absentTexts = collectVisibleTexts(absent.shadowRoot);
	const emptyTexts = collectVisibleTexts(empty.shadowRoot);

	expect(absentTexts.join(" ")).not.toMatch(
		/\b(?:opening\s+hours|hours|closed)\b/i,
	);
	expect(subtractTexts(emptyTexts, absentTexts)).toBe("");
});

test("nunca muestra horarios en un evento multiDay aunque los lleve en el objeto", async () => {
	const plainMultiDay = await mount(baseEvent({ kind: "multiDay" }));
	const multiDayWithHours = await mount(
		baseEvent({
			kind: "multiDay",
			shifts: [winterShift],
			closedDays: [closedJan6],
		}),
	);

	const added = subtractTexts(
		collectVisibleTexts(multiDayWithHours.shadowRoot),
		collectVisibleTexts(plainMultiDay.shadowRoot),
	);

	expect(added).toBe("");
	expect(
		collectVisibleTexts(multiDayWithHours.shadowRoot).join(" "),
	).not.toMatch(/\b(?:opening\s+hours|hours|closed|10:00|14:00)\b/i);
});

test("actualiza y limpia el horario al cambiar el evento", async () => {
	const baseline = await mount(baseEvent());
	const baselineTexts = collectVisibleTexts(baseline.shadowRoot);

	const el = await mount(
		baseEvent({ shifts: [winterShift], closedDays: [closedJan6] }),
	);
	const initial = subtractTexts(
		collectVisibleTexts(el.shadowRoot),
		baselineTexts,
	);
	expect(initial).toMatch(/\b10:00(?:\s*AM)?\b/i);
	expect(initial).toMatch(enDate("Jan", "January", 6));

	el.event = baseEvent();
	await settle(el);
	const cleared = subtractTexts(
		collectVisibleTexts(el.shadowRoot),
		baselineTexts,
	);
	expect(cleared).toBe("");

	el.event = baseEvent({
		shifts: [autumnShift],
		closedDays: [closedAug15],
	});
	await settle(el);
	const updated = subtractTexts(
		collectVisibleTexts(el.shadowRoot),
		baselineTexts,
	);
	expect(updated).toMatch(/\b(?:17:30|5:30\s*PM)\b/i);
	expect(updated).toMatch(enDate("Aug", "August", 15));
	expect(updated).not.toMatch(/\b10:00(?:\s*AM)?\b/i);
	expect(updated).not.toMatch(enDate("Jan", "January", 6));
});
