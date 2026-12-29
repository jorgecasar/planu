import { afterEach, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-1149: `planu-event-card` accepts boolean `datedOutside` (false by
// default); when true it omits its date block, when false it paints it as
// today, and the card's actions menu stays untouched.

type DatedOutsideCard = PlanuEventCard & { datedOutside: boolean };

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "MARKER_LOC_HU1149",
	startDate: new Date(2026, 5, 12),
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

afterEach(() => {
	document.body.replaceChildren();
});

async function mountCard(
	stored: StoredEvent,
	options: {
		uid?: string | null;
		compact?: boolean;
		datedOutside?: boolean;
	} = {},
): Promise<DatedOutsideCard> {
	const { uid = "u1", compact = false, datedOutside } = options;
	const el = document.createElement("planu-event-card") as DatedOutsideCard;
	el.event = stored;
	el.compact = compact;
	if (datedOutside !== undefined) {
		el.datedOutside = datedOutside;
	}
	(el as unknown as { user: unknown }).user = uid ? { uid } : null;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const normalizedText = (node: Element | null | undefined): string =>
	node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

const menuValues = (card: PlanuEventCard): (string | null)[] =>
	[
		...(card.shadowRoot?.querySelectorAll("wa-dropdown > wa-dropdown-item") ??
			[]),
	].map((item) => item.getAttribute("value"));

test("datedOutside es false por defecto y pinta el bloque de fecha como hoy", async () => {
	const card = await mountCard(makeEvent());
	const block = card.shadowRoot?.querySelector<HTMLElement>(".date-block");

	expect(card.datedOutside).toBe(false);
	expect(block).not.toBeNull();
	expect(block?.getAttribute("aria-hidden")).toBe("true");
	expect(normalizedText(block)).toBe("12 Jun");
	expect(block?.nextElementSibling?.querySelector("h3")).toBeTruthy();
});

test("con datedOutside en false, todas las variantes del bloque de fecha se pintan como hoy", async () => {
	const variants: {
		label: string;
		stored: StoredEvent;
		expectedText: string;
		expectedClass?: string;
	}[] = [
		{
			label: "single day",
			stored: makeEvent({
				startDate: new Date(2026, 5, 12),
				endDate: null,
			}),
			expectedText: "12 Jun",
		},
		{
			label: "same-month range",
			stored: makeEvent({
				startDate: new Date(2026, 5, 12),
				endDate: new Date(2026, 5, 15),
			}),
			expectedText: "12\u201315 Jun",
			expectedClass: "is-range",
		},
		{
			label: "end-only",
			stored: makeEvent({
				startDate: null,
				endDate: new Date(2026, 4, 30),
			}),
			expectedText: "Until 30 May",
			expectedClass: "is-end-only",
		},
		{
			label: "undated",
			stored: makeEvent({
				startDate: null,
				endDate: null,
			}),
			expectedText: "No date",
			expectedClass: "is-undated",
		},
	];

	for (const { label, stored, expectedText, expectedClass } of variants) {
		const card = await mountCard(stored, { datedOutside: false });
		const block = card.shadowRoot?.querySelector<HTMLElement>(".date-block");

		expect(card.datedOutside, label).toBe(false);
		expect(block, label).not.toBeNull();
		expect(normalizedText(block), label).toBe(expectedText);
		if (expectedClass) {
			expect(block?.classList.contains(expectedClass), label).toBe(true);
		}
		card.remove();
	}
});

test("con datedOutside en true, no pinta el bloque de fecha en ninguna variante ni en compacta ni en completa", async () => {
	const variants: { label: string; stored: StoredEvent }[] = [
		{
			label: "single day",
			stored: makeEvent({
				startDate: new Date(2026, 5, 12),
				endDate: null,
			}),
		},
		{
			label: "same-month range",
			stored: makeEvent({
				startDate: new Date(2026, 5, 12),
				endDate: new Date(2026, 5, 15),
			}),
		},
		{
			label: "cross-month range",
			stored: makeEvent({
				startDate: new Date(2026, 4, 28),
				endDate: new Date(2026, 5, 3),
			}),
		},
		{
			label: "end-only",
			stored: makeEvent({
				startDate: null,
				endDate: new Date(2026, 4, 30),
			}),
		},
		{
			label: "undated",
			stored: makeEvent({
				startDate: null,
				endDate: null,
			}),
		},
	];

	for (const compact of [false, true]) {
		for (const { label, stored } of variants) {
			const tag = `${label} (compact=${String(compact)})`;
			const card = await mountCard(stored, { compact, datedOutside: true });

			expect(card.datedOutside, tag).toBe(true);
			expect(card.shadowRoot?.querySelector(".date-block"), tag).toBeNull();
			expect(
				normalizedText(card.shadowRoot?.querySelector("h3 a.open")),
				tag,
			).toBe("Concierto de verano");
			expect(
				normalizedText(card.shadowRoot?.querySelector(".meta")),
				tag,
			).toContain("MARKER_LOC_HU1149");
			card.remove();
		}
	}
});

test("cambiar datedOutside entre false y true actualiza el bloque de fecha de forma reactiva", async () => {
	const card = await mountCard(makeEvent());

	expect(card.datedOutside).toBe(false);
	expect(normalizedText(card.shadowRoot?.querySelector(".date-block"))).toBe(
		"12 Jun",
	);

	card.datedOutside = true;
	await card.updateComplete;
	expect(card.shadowRoot?.querySelector(".date-block")).toBeNull();

	card.datedOutside = false;
	await card.updateComplete;
	expect(normalizedText(card.shadowRoot?.querySelector(".date-block"))).toBe(
		"12 Jun",
	);
});

test("al ocultar el bloque de fecha, el título ocupa el borde inicial de la cabecera sin hueco vacío", async () => {
	const card = await mountCard(makeEvent(), {
		compact: true,
		datedOutside: true,
	});
	const heading = card.shadowRoot?.querySelector<HTMLElement>(".heading");
	const title = card.shadowRoot?.querySelector<HTMLElement>("h3");

	expect(card.shadowRoot?.querySelector(".date-block")).toBeNull();
	expect(heading).not.toBeNull();
	expect(title).not.toBeNull();

	const headingRect = heading?.getBoundingClientRect();
	const titleRect = title?.getBoundingClientRect();
	expect(
		Math.abs(
			(titleRect?.left ?? Number.POSITIVE_INFINITY) - (headingRect?.left ?? 0),
		),
	).toBeLessThanOrEqual(2);
});

test("datedOutside en true no altera el menú de acciones de la tarjeta", async () => {
	const planned = makeEvent({
		startDate: new Date(2026, 5, 12, 21, 30),
		allDay: false,
	});
	const withBlock = await mountCard(planned, { datedOutside: false });
	const withoutBlock = await mountCard(planned, { datedOutside: true });

	expect(withBlock.shadowRoot?.querySelector(".date-block")).not.toBeNull();
	expect(withoutBlock.shadowRoot?.querySelector(".date-block")).toBeNull();

	const expectedMenu = ["edit", "ics", "google", "remind", "share", "delete"];
	expect(menuValues(withBlock)).toEqual(expectedMenu);
	expect(menuValues(withoutBlock)).toEqual(expectedMenu);
	expect(
		normalizedText(
			withoutBlock.shadowRoot?.querySelector('wa-dropdown [slot="trigger"]'),
		),
	).toBe("More actions for “Concierto de verano”");

	const edits: unknown[] = [];
	withoutBlock.addEventListener("planu-edit-event", (e) =>
		edits.push((e as CustomEvent).detail),
	);
	const editItem = withoutBlock.shadowRoot?.querySelector(
		'wa-dropdown-item[value="edit"]',
	);
	withoutBlock.shadowRoot?.querySelector("wa-dropdown")?.dispatchEvent(
		new CustomEvent("wa-select", {
			detail: { item: editItem },
			bubbles: true,
		}),
	);
	await withoutBlock.updateComplete;
	expect(edits).toEqual([planned]);

	withoutBlock.focusEntry();
	const trigger = withoutBlock.shadowRoot?.querySelector(
		'wa-dropdown [slot="trigger"]',
	);
	expect(withoutBlock.shadowRoot?.activeElement).toBe(trigger);

	const sharedViewer = makeEvent({
		memberIds: ["u1", "u2"],
		roles: { u2: "viewer" },
	});
	const viewerCard = await mountCard(sharedViewer, {
		uid: "u2",
		datedOutside: true,
	});
	expect(menuValues(viewerCard).sort()).toEqual(["leave", "remind"]);
});
