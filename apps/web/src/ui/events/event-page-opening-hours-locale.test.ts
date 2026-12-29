import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import type { Shift } from "../../domain/opening-hours.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

const IGNORED_COMPONENTS = new Set([
	"PLANU-SHARE-DIALOG",
	"PLANU-EVENT-REMINDER",
	"PLANU-KIND-QUESTION",
	"PLANU-SUGGESTED-INFO",
]);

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

const closedJan6 = new Date(2027, 0, 6);
const closedAug15 = new Date(2027, 7, 15);

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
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

async function mount(stored: StoredEvent): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page") as PlanuEventPage;
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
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

const esDate = (monthShort: string, monthLong: string, day: number) => {
	const d = day < 10 ? `0?${day}` : `${day}`;
	return new RegExp(
		`\\b${d}(?:\\s+de)?\\s+(?:${monthShort}|${monthLong})\\b|\\b(?:${monthShort}|${monthLong})\\.?\\s+${d}\\b`,
		"i",
	);
};

test("en español, traduce las etiquetas, los días de la semana y las fechas de turnos y días cerrados", async () => {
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

	// Spanish labels, never English.
	expect(added).toMatch(/\bhorarios?\b/i);
	expect(added).toMatch(/\b(?:cerrad[oa]s?|cierra)\b/i);
	expect(added).not.toMatch(/\b(?:opening\s+hours|hours|closed)\b/i);

	// Spanish weekdays, never English.
	expect(added).toMatch(/\blun(?:es)?\b/i);
	expect(added).toMatch(/\bmi[eé](?:rc|rcoles)?(?![\p{L}\p{N}_])/iu);
	expect(added).toMatch(/\bvie(?:rnes)?\b/i);
	expect(added).toMatch(/\bs[aá]b(?:ado)?\b/i);
	expect(added).toMatch(/\bdom(?:ingo)?\b/i);
	expect(added).not.toMatch(
		/\b(?:mon|monday|tue|tuesday|wed|wednesday|thu|thursday|fri|friday|sat|saturday|sun|sunday)\b/i,
	);

	// Spanish dates for shifts and closed days, never English months.
	expect(added).toMatch(esDate("ene", "enero", 4));
	expect(added).toMatch(esDate("abr", "abril", 19));
	expect(added).toMatch(esDate("ago", "agosto", 3));
	expect(added).toMatch(esDate("dic", "diciembre", 22));
	expect(added).toMatch(esDate("ene", "enero", 6));
	expect(added).toMatch(esDate("ago", "agosto", 15));
	expect(added).not.toMatch(
		/\b(?:jan|january|apr|april|aug|august|dec|december)\b/i,
	);

	// Shift opening and closing times.
	expect(added).toMatch(/\b10:00\b/);
	expect(added).toMatch(/\b14:00\b/);
	expect(added).toMatch(/\b17:30\b/);
	expect(added).toMatch(/\b20:45\b/);
});

test("en español, un evento sin horarios no muestra secciones de horario ni días cerrados", async () => {
	const absent = await mount(
		baseEvent({ shifts: undefined, closedDays: undefined }),
	);
	const empty = await mount(baseEvent({ shifts: [], closedDays: [] }));

	const absentTexts = collectVisibleTexts(absent.shadowRoot);
	const emptyTexts = collectVisibleTexts(empty.shadowRoot);

	expect(absentTexts.join(" ")).not.toMatch(
		/\b(?:horarios?|cerrad[oa]s?|cierra)\b/i,
	);
	expect(subtractTexts(emptyTexts, absentTexts)).toBe("");
});
