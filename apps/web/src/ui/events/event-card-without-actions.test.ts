import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import { afterEach, expect, test } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-1141: listing card shows cover image, title, time and role badge, with no
// action buttons (neither Web Awesome controls, dropdown items, nor native
// buttons); the whole card opens the event page.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'%3E%3Crect width='640' height='360' fill='%232b1f3a'/%3E%3C/svg%3E";

const ACTION_CONTROL_SELECTOR = [
	"button",
	"wa-button",
	"wa-dropdown",
	"wa-dropdown-item",
	'[role="button"]',
	'[role="menuitem"]',
].join(", ");

const sessionUser = (uid: string): SessionUser => ({
	uid,
	email: `${uid}@example.com`,
	displayName: uid,
	photoURL: null,
	emailVerified: true,
	provider: "password",
});

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "MARKER_DESC_HU1141",
	location: "MARKER_LOC_HU1141",
	startDate: new Date(2026, 5, 12, 21, 30),
	endDate: new Date(2026, 5, 12, 23, 0),
	imageUrl: COVER_SVG,
	userId: "u1",
	memberIds: ["u1", "u2", "u3"],
	roles: { u2: "editor", u3: "viewer" },
	allDay: false,
	isPublic: false,
	tags: ["música"],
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
		widthPx?: number;
	} = {},
): Promise<{ container: HTMLDivElement; card: PlanuEventCard }> {
	const {
		uid = "u1",
		compact = false,
		datedOutside = false,
		widthPx = 420,
	} = options;
	const container = document.createElement("div");
	container.style.boxSizing = "border-box";
	container.style.inlineSize = `${widthPx}px`;
	document.body.append(container);

	const card = document.createElement("planu-event-card") as PlanuEventCard;
	card.event = stored;
	card.compact = compact;
	card.datedOutside = datedOutside;
	(card as unknown as { user: unknown }).user = uid ? sessionUser(uid) : null;
	container.append(card);
	await card.updateComplete;
	const waCard = card.shadowRoot?.querySelector<
		HTMLElement & { updateComplete?: Promise<unknown> }
	>("wa-card");
	if (waCard?.updateComplete) await waCard.updateComplete;
	await new Promise((resolve) => requestAnimationFrame(resolve));
	return { container, card };
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function controlLabel(el: Element): string {
	return [
		el.textContent ?? "",
		el.getAttribute("aria-label") ?? "",
		el.getAttribute("title") ?? "",
		el.getAttribute("value") ?? "",
		el.getAttribute("data-action") ?? "",
	]
		.join(" ")
		.replace(/\s+/g, " ")
		.trim();
}

/** Finds any matching action control (native button, wa-button, dropdown item, or ARIA role). */
function findActionControl(
	card: PlanuEventCard,
	pattern: RegExp,
): Element | null {
	const root = card.shadowRoot;
	if (!root) return null;
	return (
		[...root.querySelectorAll(ACTION_CONTROL_SELECTOR)].find(
			(el) =>
				!el.hasAttribute("data-info-url") && pattern.test(controlLabel(el)),
		) ?? null
	);
}

/** Finds any native `<button>` matching `pattern` inside the card's shadow root. */
function findNativeButton(
	card: PlanuEventCard,
	pattern: RegExp,
): HTMLButtonElement | null {
	return (
		[...(card.shadowRoot?.querySelectorAll("button") ?? [])].find((button) =>
			pattern.test(controlLabel(button)),
		) ?? null
	);
}

/** Every action control inside the card shadow root, excluding the external info link. */
function actionControls(card: PlanuEventCard): Element[] {
	return [
		...(card.shadowRoot?.querySelectorAll(ACTION_CONTROL_SELECTOR) ?? []),
	].filter((el) => !el.hasAttribute("data-info-url"));
}

/** What a pointer at `(x, y)` hits inside the card's shadow root. */
function hitAtPoint(
	card: PlanuEventCard,
	x: number,
	y: number,
): Element | null {
	return card.shadowRoot?.elementFromPoint(x, y) ?? null;
}

/** What a pointer at the centre of `target` hits inside the card's shadow root. */
function hitCenterOf(
	card: PlanuEventCard,
	target: Element | null | undefined,
): Element | null {
	if (target instanceof HTMLElement) {
		target.scrollIntoView({ block: "center", inline: "center" });
	}
	const box = target?.getBoundingClientRect();
	if (!box || box.width === 0 || box.height === 0) return null;
	return hitAtPoint(card, box.left + box.width / 2, box.top + box.height / 2);
}

// ── Visible card content: large image, title, time and role badge ────────────

test.each([
	["completa", false],
	["compacta", true],
] as const)(
	"la tarjeta %s muestra imagen grande, título, hora y etiqueta de rol sin botones de acción",
	async (_label, compact) => {
		const { card } = await mountCard(makeEvent(), {
			uid: "u2",
			compact,
			widthPx: 420,
		});

		const img = card.shadowRoot?.querySelector<HTMLImageElement>("img");
		const imgBox = img?.getBoundingClientRect();
		expect(img).not.toBeNull();
		if (compact) {
			expect(img?.getAttribute("slot")).toBe("media");
		}
		expect(img && getComputedStyle(img).objectFit).toBe("cover");
		expect(imgBox?.width ?? 0).toBeGreaterThanOrEqual(200);
		expect(imgBox?.height ?? 0).toBeGreaterThanOrEqual(100);

		const titleLink =
			card.shadowRoot?.querySelector<HTMLAnchorElement>("h3 a.open");
		expect(normalizedText(titleLink)).toBe("Concierto de verano");
		expect(titleLink?.getAttribute("href")).toBe("/app/events/e1");

		const timeSource = compact
			? normalizedText(card.shadowRoot?.querySelector(".meta"))
			: normalizedText(card.shadowRoot?.querySelector(".relative"));
		expect(timeSource).toMatch(/9:30\s*PM|21:30/);

		const badge = card.shadowRoot?.querySelector("wa-badge");
		expect(normalizedText(badge)).toBe("Shared: you can edit");

		expect(actionControls(card)).toEqual([]);
	},
);

test("la etiqueta de rol distingue editor y visor, y no aparece para quien creó el evento", async () => {
	const viewer = await mountCard(makeEvent(), { uid: "u3", compact: true });
	expect(
		normalizedText(viewer.card.shadowRoot?.querySelector("wa-badge")),
	).toBe("Shared: view only");
	expect(actionControls(viewer.card)).toEqual([]);

	const owner = await mountCard(makeEvent(), { uid: "u1", compact: true });
	expect(owner.card.shadowRoot?.querySelector("wa-badge")).toBeNull();
	expect(actionControls(owner.card)).toEqual([]);
});

// ── Each removed button checked absent separately, including native buttons ──

test("no muestra botón Editar en la tarjeta (ni nativo ni en menú)", async () => {
	const editPattern = /\b(edit|editar)\b/i;

	for (const compact of [false, true]) {
		for (const uid of ["u1", "u2"]) {
			const { card } = await mountCard(makeEvent(), { uid, compact });
			expect(
				findActionControl(card, editPattern),
				`compact=${String(compact)} uid=${uid}`,
			).toBeNull();
			expect(
				findNativeButton(card, editPattern),
				`native compact=${String(compact)} uid=${uid}`,
			).toBeNull();
			expect(
				card.shadowRoot?.querySelector('wa-dropdown-item[value="edit"]'),
				`item compact=${String(compact)} uid=${uid}`,
			).toBeNull();
		}
	}
});

test("no muestra botón Borrar en la tarjeta (ni nativo, ni en menú, ni diálogo)", async () => {
	const deletePattern = /\b(delete|borrar)\b/i;

	for (const compact of [false, true]) {
		const { card } = await mountCard(makeEvent(), { uid: "u1", compact });
		expect(
			findActionControl(card, deletePattern),
			`compact=${String(compact)}`,
		).toBeNull();
		expect(
			findNativeButton(card, deletePattern),
			`native compact=${String(compact)}`,
		).toBeNull();
		expect(
			card.shadowRoot?.querySelector('wa-dropdown-item[value="delete"]'),
			`item compact=${String(compact)}`,
		).toBeNull();
		expect(
			card.shadowRoot?.querySelector('wa-dialog[label="Delete event"]'),
			`dialog compact=${String(compact)}`,
		).toBeNull();
	}
});

test("no muestra botón Compartir en la tarjeta (ni nativo, ni en menú, ni diálogo)", async () => {
	const sharePattern = /\b(share|compartir)\b/i;

	for (const compact of [false, true]) {
		const { card } = await mountCard(makeEvent(), { uid: "u1", compact });
		expect(
			findActionControl(card, sharePattern),
			`compact=${String(compact)}`,
		).toBeNull();
		expect(
			findNativeButton(card, sharePattern),
			`native compact=${String(compact)}`,
		).toBeNull();
		expect(
			card.shadowRoot?.querySelector('wa-dropdown-item[value="share"]'),
			`item compact=${String(compact)}`,
		).toBeNull();
		expect(
			card.shadowRoot?.querySelector("planu-share-dialog"),
			`dialog compact=${String(compact)}`,
		).toBeNull();
	}
});

test("no muestra botón Avísame en la tarjeta (ni nativo, ni en menú, ni diálogo)", async () => {
	const remindPattern = /\b(notify\s+me|remind|av[ií]same)\b/i;

	for (const compact of [false, true]) {
		for (const uid of ["u1", "u2", "u3"]) {
			const { card } = await mountCard(makeEvent(), { uid, compact });
			expect(
				findActionControl(card, remindPattern),
				`compact=${String(compact)} uid=${uid}`,
			).toBeNull();
			expect(
				findNativeButton(card, remindPattern),
				`native compact=${String(compact)} uid=${uid}`,
			).toBeNull();
			expect(
				card.shadowRoot?.querySelector('wa-dropdown-item[value="remind"]'),
				`item compact=${String(compact)} uid=${uid}`,
			).toBeNull();
			expect(
				card.shadowRoot?.querySelector('wa-dialog[label="Notify me"]'),
				`dialog compact=${String(compact)} uid=${uid}`,
			).toBeNull();
		}
	}
});

test("no muestra botón Salir, acciones de calendario ni menú «⋯» en la tarjeta", async () => {
	const leavePattern = /\b(leave|salir)\b/i;
	const calendarPattern = /\b(add to calendar|google calendar|ics|google)\b/i;

	for (const uid of ["u1", "u2", "u3"]) {
		const { card } = await mountCard(makeEvent(), { uid, compact: false });
		expect(findActionControl(card, leavePattern), `leave ${uid}`).toBeNull();
		expect(
			findNativeButton(card, leavePattern),
			`native leave ${uid}`,
		).toBeNull();
		expect(
			findActionControl(card, calendarPattern),
			`calendar ${uid}`,
		).toBeNull();
		expect(
			card.shadowRoot?.querySelector("wa-dropdown"),
			`dropdown ${uid}`,
		).toBeNull();
		expect(
			card.shadowRoot?.querySelector("wa-dialog"),
			`dialog ${uid}`,
		).toBeNull();
		expect(
			card.shadowRoot?.querySelectorAll("button").length ?? 0,
			`native buttons ${uid}`,
		).toBe(0);
	}
});

// ── The whole card opens the event page ──────────────────────────────────────

test.each([
	["estrecho y compacto", 340, true, "u2"],
	["ancho y completo", 760, false, "u3"],
] as const)(
	"toda la tarjeta abre la página del evento (%s): portada, título, hora, etiqueta de rol y esquina superior derecha",
	async (_label, widthPx, compact, uid) => {
		const { card } = await mountCard(makeEvent({ id: "e-full-click" }), {
			uid,
			compact,
			widthPx,
		});
		const navigations: unknown[] = [];
		card.addEventListener("planu-navigate", (e) =>
			navigations.push((e as CustomEvent).detail),
		);

		const targets = [
			["cover", card.shadowRoot?.querySelector("img")],
			["title", card.shadowRoot?.querySelector("h3")],
			[
				"meta",
				compact
					? card.shadowRoot?.querySelector(".meta")
					: card.shadowRoot?.querySelector(".where"),
			],
			["role badge", card.shadowRoot?.querySelector("wa-badge")],
		] as const;

		for (const [name, target] of targets) {
			const hit = hitCenterOf(card, target);
			expect(hit?.closest("a.open"), name).not.toBeNull();
			(hit?.closest("a.open") as HTMLElement | null)?.click();
		}

		// Where the old «⋯» actions button used to sit (top-right inside the card).
		const boxHost = compact ? card.shadowRoot?.querySelector("wa-card") : card;
		const cardBox = boxHost?.getBoundingClientRect();
		expect(cardBox).toBeDefined();
		const cornerHit = cardBox
			? hitAtPoint(card, cardBox.right - 16, cardBox.top + 16)
			: null;
		expect(cornerHit?.closest("a.open"), "top-right corner").not.toBeNull();
		(cornerHit?.closest("a.open") as HTMLElement | null)?.click();

		expect(navigations).toEqual([
			{ path: "/app/events/e-full-click" },
			{ path: "/app/events/e-full-click" },
			{ path: "/app/events/e-full-click" },
			{ path: "/app/events/e-full-click" },
			{ path: "/app/events/e-full-click" },
		]);
	},
);

test("en tarjeta destacada (no compacta) tampoco hay botón «Más información» ni botones de acción", async () => {
	const { card } = await mountCard(
		makeEvent({ infoUrl: "https://feria.example/info" }),
		{ uid: "u1", compact: false, widthPx: 560 },
	);

	expect(card.shadowRoot?.querySelector("wa-card")).toBeNull();
	expect(card.shadowRoot?.querySelector("[data-info-url]")).toBeNull();

	expect(findActionControl(card, /\b(edit|editar)\b/i)).toBeNull();
	expect(findActionControl(card, /\b(delete|borrar)\b/i)).toBeNull();
	expect(findActionControl(card, /\b(share|compartir)\b/i)).toBeNull();
	expect(
		findActionControl(card, /\b(notify\s+me|remind|av[ií]same)\b/i),
	).toBeNull();
	expect(card.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
	expect(card.shadowRoot?.querySelectorAll("button").length ?? 0).toBe(0);
});
