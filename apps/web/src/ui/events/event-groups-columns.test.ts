import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, beforeEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import type { HomeSections } from "../../domain/home-sections.js";
import "./event-groups.js";
import type { PlanuEventGroups } from "./event-groups.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'%3E%3Crect width='640' height='360' fill='%232b1f3a'/%3E%3C/svg%3E";

const event = (
	id: string,
	overrides: Partial<StoredEvent> = {},
): StoredEvent => ({
	id,
	title: id,
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "MARKER_OWNER_HU1345",
	memberIds: ["MARKER_OWNER_HU1345"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const groups = (
	overrides: Partial<HomeSections<StoredEvent>> = {},
): HomeSections<StoredEvent> => ({
	byMonth: [],
	anytime: [],
	undated: [],
	past: [],
	...overrides,
});

const june = (...events: StoredEvent[]) => [
	{ month: new Date(2026, 5), events },
];

const mounted: HTMLElement[] = [];

const settle = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

const nextFrames = (): Promise<void> =>
	new Promise((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
	});

async function setViewport(width: number, height: number): Promise<void> {
	await page.viewport(width, height);
	await nextFrames();
	await settle();
	await nextFrames();
}

async function mount(
	setup: (el: PlanuEventGroups) => void,
): Promise<PlanuEventGroups> {
	const el = document.createElement("planu-event-groups") as PlanuEventGroups;
	setup(el);
	document.body.append(el);
	mounted.push(el);
	await el.updateComplete;
	await nextFrames();
	return el;
}

function sectionByClass(
	el: PlanuEventGroups,
	className: string,
): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(`section.${className}`) ?? null
	);
}

beforeEach(async () => {
	await setViewport(1280, 900);
});

afterEach(async () => {
	for (const node of mounted.splice(0)) node.remove();
	await setViewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

test("la tarjeta de Lo próximo arranca en el mismo borde izquierdo que su título y ocupa el ancho de la columna", async () => {
	for (const width of [320, 390, 1280]) {
		await setViewport(width, 900);
		const el = await mount((groupsEl) => {
			groupsEl.sections = groups({
				next: event("MARKER_NEXT_HU1345", {
					startDate: new Date(2026, 11, 25, 20),
					endDate: new Date(2026, 11, 25, 22),
					imageUrl: COVER_SVG,
					description: "A plan with cover to keep layout stable.",
				}),
			});
		});

		const section = sectionByClass(el, "next");
		const heading = section?.querySelector<HTMLElement>(".group-title") ?? null;
		const card =
			section?.querySelector<HTMLElement>("planu-event-card") ?? null;
		const grid = section?.querySelector<HTMLElement>(".grid") ?? null;

		expect(heading).not.toBeNull();
		expect(card).not.toBeNull();
		expect(grid).not.toBeNull();

		const headingRect = (heading as HTMLElement).getBoundingClientRect();
		const cardRect = (card as HTMLElement).getBoundingClientRect();
		const gridRect = (grid as HTMLElement).getBoundingClientRect();

		expect(Math.abs(cardRect.left - headingRect.left)).toBeLessThanOrEqual(2);
		expect(Math.abs(cardRect.right - gridRect.right)).toBeLessThanOrEqual(2);

		el.remove();
		mounted.length = 0;
	}
});

test("las tarjetas de Ideas sin fecha no reservan columna de fecha y arrancan en el borde interior del desplegable", async () => {
	for (const width of [320, 390, 1280]) {
		await setViewport(width, 900);
		const el = await mount((groupsEl) => {
			groupsEl.sections = groups({
				undated: [
					event("MARKER_IDEA_A_HU1345"),
					event("MARKER_IDEA_B_HU1345", { imageUrl: COVER_SVG }),
				],
			});
		});

		const section = sectionByClass(el, "undated");
		const details = section?.querySelector<HTMLElement>("wa-details") ?? null;
		const content =
			details?.shadowRoot?.querySelector<HTMLElement>('[part~="content"]') ??
			null;
		const grid = section?.querySelector<HTMLElement>(".grid") ?? null;
		const cards = [
			...(section?.querySelectorAll<HTMLElement>("planu-event-card") ?? []),
		];
		const dayDate = section?.querySelector(".day-date");

		expect(details).not.toBeNull();
		expect(content).not.toBeNull();
		expect(grid).not.toBeNull();
		expect(cards.length).toBe(2);
		expect(dayDate).toBeNull();

		const contentRect = (content as HTMLElement).getBoundingClientRect();
		const contentPaddingLeft = Number.parseFloat(
			getComputedStyle(content as HTMLElement).paddingLeft,
		);
		const contentInnerLeft = contentRect.left + contentPaddingLeft;
		const gridRect = (grid as HTMLElement).getBoundingClientRect();
		const firstCardRect = (cards[0] as HTMLElement).getBoundingClientRect();
		const columnCount = getComputedStyle(grid as HTMLElement)
			.gridTemplateColumns.trim()
			.split(/\s+/)
			.filter(Boolean).length;

		expect(Math.abs(firstCardRect.left - contentInnerLeft)).toBeLessThanOrEqual(
			2,
		);
		expect(Math.abs(firstCardRect.left - gridRect.left)).toBeLessThanOrEqual(2);
		if (columnCount === 1) {
			expect(
				Math.abs(firstCardRect.right - gridRect.right),
			).toBeLessThanOrEqual(2);
		}

		el.remove();
		mounted.length = 0;
	}
});

test("las tarjetas con la fecha fuera conservan su columna en mes, en cualquier momento y en pasados", async () => {
	for (const width of [320, 390, 1280]) {
		await setViewport(width, 900);
		const el = await mount((groupsEl) => {
			groupsEl.sections = groups({
				byMonth: june(
					event("MARKER_MONTH_HU1345", {
						startDate: new Date(2026, 5, 12, 18),
						endDate: new Date(2026, 5, 12, 20),
						imageUrl: COVER_SVG,
					}),
				),
				anytime: [
					{
						event: event("MARKER_ANYTIME_HU1345", {
							kind: "window",
							startDate: new Date(2026, 5, 1),
							endDate: new Date(2026, 5, 20),
						}),
						daysLeft: 3,
					},
				],
				past: [
					event("MARKER_PAST_HU1345", {
						startDate: new Date(2026, 4, 10),
						endDate: new Date(2026, 4, 10),
					}),
				],
			});
		});

		// Past is folded by default; open it so the layout is measurable.
		const pastSection = sectionByClass(el, "past");
		expect(pastSection).not.toBeNull();
		const pastDetails =
			pastSection?.querySelector<HTMLElement & { open: boolean }>(
				"wa-details",
			) ?? null;
		expect(pastDetails).not.toBeNull();
		(pastDetails as HTMLElement & { open: boolean }).open = true;
		await (pastDetails as unknown as { updateComplete?: Promise<unknown> })
			.updateComplete;
		await nextFrames();

		const monthSection = sectionByClass(el, "by-month");
		const anytimeSection = sectionByClass(el, "anytime");

		for (const section of [monthSection, anytimeSection, pastSection]) {
			expect(section).not.toBeNull();
			const date = section?.querySelector<HTMLElement>(".day-date") ?? null;
			const card =
				section?.querySelector<HTMLElement>("planu-event-card") ?? null;
			expect(date).not.toBeNull();
			expect(card).not.toBeNull();

			const dateRect = (date as HTMLElement).getBoundingClientRect();
			const cardRect = (card as HTMLElement).getBoundingClientRect();

			// The card sits to the right of the date column (column kept).
			expect(cardRect.left).toBeGreaterThan(dateRect.right - 1);
		}

		el.remove();
		mounted.length = 0;
	}
});
