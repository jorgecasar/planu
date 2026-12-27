import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	eventRepositoryContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

/**
 * HU-926: the event page asks which kind an existing event is. The question is
 * `<planu-kind-question>` in the page's shadow root; its two answers are
 * `[data-kind="multiDay"]` and `[data-kind="window"]` in its own shadow root,
 * and a failed save shows in a `[role="alert"]` there.
 */

afterEach(() => document.body.replaceChildren());

/** Four days and no `kind`: the event the question is about. */
const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Festival de verano",
	description: "MARKER_DESCRIPTION_HU926",
	location: "Recinto ferial",
	startDate: new Date(2030, 6, 7),
	endDate: new Date(2030, 6, 10),
	imageUrl: "",
	infoUrl: "https://example.com/info",
	userId: "ana",
	memberIds: ["ana", "eva", "leo"],
	roles: { eva: "editor", leo: "viewer" },
	allDay: true,
	isPublic: false,
	tags: ["música"],
	createdAt: null,
	...overrides,
});

type Update = EventRepositoryPort["update"];

/** The event page under the contexts the app publishes. */
async function mount(
	options: { stored?: StoredEvent; uid?: string; update?: Update } = {},
) {
	const update = vi.fn<Update>(options.update ?? (async () => {}));
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: {
			uid: options.uid ?? "ana",
			emailVerified: true,
		} as SessionUser,
	});
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: { update } as unknown as EventRepositoryPort,
	});
	document.body.append(host);
	const page = document.createElement("planu-event-page");
	page.event = options.stored ?? event();
	host.append(page);
	await page.updateComplete;
	return { page, update };
}

type Question = HTMLElement & { updateComplete?: Promise<unknown> };

const question = (page: PlanuEventPage) =>
	page.shadowRoot?.querySelector<Question>("planu-kind-question") ?? null;

const options = (page: PlanuEventPage) =>
	[...(question(page)?.shadowRoot?.querySelectorAll("[data-kind]") ?? [])].map(
		(option) => option.getAttribute("data-kind") ?? "",
	);

const answer = (page: PlanuEventPage, kind: "multiDay" | "window") =>
	question(page)?.shadowRoot?.querySelector<HTMLElement>(
		`[data-kind="${kind}"]`,
	) ?? null;

const alertText = (page: PlanuEventPage) =>
	question(page)
		?.shadowRoot?.querySelector('[role="alert"]')
		?.textContent?.trim() ?? "";

/** Lets the page and the question paint until `done`, for a bounded time. */
async function settle(
	page: PlanuEventPage,
	done: () => boolean,
	attempts = 200,
): Promise<void> {
	for (let attempt = 0; attempt < attempts && !done(); attempt++) {
		await page.updateComplete;
		await question(page)?.updateComplete;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

/** The answers on offer, once the question had time to show up. */
async function offered(page: PlanuEventPage): Promise<string[]> {
	await settle(page, () => options(page).length === 2);
	return options(page).sort();
}

/** The answers on a page that must not ask, after it has had time to paint. */
async function unasked(page: PlanuEventPage): Promise<string[]> {
	await settle(page, () => false, 10);
	return options(page);
}

const BOTH = ["multiDay", "window"];

test.each([
	["su dueña", "ana"],
	["quien es editor", "eva"],
])("la página pregunta el tipo a %s", async (_who, uid) => {
	const { page, update } = await mount({ uid });

	expect(await offered(page)).toEqual(BOTH);
	expect(answer(page, "multiDay")?.textContent?.trim()).not.toBe("");
	expect(answer(page, "window")?.textContent?.trim()).not.toBe("");
	expect(alertText(page)).toBe("");
	expect(update).not.toHaveBeenCalled();
});

test("un evento de varios días con horas también se pregunta", async () => {
	const { page } = await mount({
		stored: event({
			startDate: new Date(2030, 6, 7, 18),
			endDate: new Date(2030, 6, 8, 2),
			allDay: false,
		}),
	});

	expect(await offered(page)).toEqual(BOTH);
});

test.each(["multiDay", "window"] as const)(
	"un clic guarda el tipo %s sin perder el resto del evento",
	async (kind) => {
		const stored = event();
		const { page, update } = await mount({ stored });
		expect(await offered(page)).toEqual(BOTH);

		answer(page, kind)?.click();
		await settle(page, () => update.mock.calls.length > 0);

		expect(update).toHaveBeenCalledTimes(1);
		const [id, values] = update.mock.calls[0] ?? [];
		expect(id).toBe("e1");
		// `update` clears the optional fields it does not get: all must travel.
		expect(values).toMatchObject({
			kind,
			title: stored.title,
			description: stored.description,
			location: stored.location,
			startDate: stored.startDate,
			endDate: stored.endDate,
			allDay: true,
			imageUrl: "",
			infoUrl: stored.infoUrl,
			isPublic: false,
			tags: ["música"],
		});
		expect(alertText(page)).toBe("");
	},
);

test("elegir «window» conserva el plan que el evento ya tenía", async () => {
	const stored = event({
		plannedAt: new Date(2030, 6, 8, 18, 0),
		plannedDurationMin: 90,
	});
	const { page, update } = await mount({ stored });
	expect(await offered(page)).toEqual(BOTH);

	answer(page, "window")?.click();
	await settle(page, () => update.mock.calls.length > 0);

	expect(update.mock.calls[0]?.[1]).toMatchObject({
		kind: "window",
		plannedAt: stored.plannedAt,
		plannedDurationMin: 90,
	});
});

// A `multiDay` event with a plan is rejected on save (ADR 0032).
test("elegir «multiDay» guarda el evento sin el plan que tenía", async () => {
	const { page, update } = await mount({
		stored: event({
			plannedAt: new Date(2030, 6, 8, 18, 0),
			plannedDurationMin: 90,
		}),
	});
	expect(await offered(page)).toEqual(BOTH);

	answer(page, "multiDay")?.click();
	await settle(page, () => update.mock.calls.length > 0);

	const values = update.mock.calls[0]?.[1];
	expect(values?.kind).toBe("multiDay");
	expect(values?.plannedAt ?? null).toBeNull();
	expect(values?.plannedDurationMin ?? null).toBeNull();
});

test("si guardar falla se ve el error y se puede volver a intentar", async () => {
	let fails = true;
	const { page, update } = await mount({
		update: async () => {
			if (fails) throw new Error("MARKER_UPDATE_FAILED_HU926");
		},
	});
	expect(await offered(page)).toEqual(BOTH);

	answer(page, "multiDay")?.click();
	await settle(page, () => alertText(page) !== "");

	expect(alertText(page)).not.toBe("");
	expect(await offered(page)).toEqual(BOTH);

	fails = false;
	answer(page, "window")?.click();
	await settle(page, () => update.mock.calls.length > 1);
	await settle(page, () => alertText(page) === "");

	expect(update).toHaveBeenCalledTimes(2);
	expect(update.mock.calls[1]?.[1]).toMatchObject({ kind: "window" });
	expect(alertText(page)).toBe("");
});

test("a quien sólo puede leer no se le pregunta", async () => {
	const editor = await mount({ uid: "eva" });
	expect(await offered(editor.page)).toEqual(BOTH);

	const reader = await mount({ uid: "leo" });

	expect(await unasked(reader.page)).toEqual([]);
});

test.each([
	[
		"empieza y acaba el mismo día",
		{
			startDate: new Date(2030, 6, 7, 10, 0),
			endDate: new Date(2030, 6, 7, 23, 0),
			allDay: false,
		},
	],
	["no tiene fecha de fin", { endDate: null }],
	["no tiene fechas", { startDate: null, endDate: null }],
	["ya es multiDay", { kind: "multiDay" as const }],
	["ya es window", { kind: "window" as const }],
])("no se pregunta si el evento %s", async (_case, overrides) => {
	const asked = await mount();
	expect(await offered(asked.page)).toEqual(BOTH);

	const { page } = await mount({ stored: event(overrides) });

	expect(await unasked(page)).toEqual([]);
});

test("la pregunta desaparece cuando el evento llega ya con su tipo", async () => {
	const { page } = await mount();
	expect(await offered(page)).toEqual(BOTH);

	page.event = event({ kind: "multiDay" });
	await settle(page, () => options(page).length === 0);

	expect(options(page)).toEqual([]);
});
