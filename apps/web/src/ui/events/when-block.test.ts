import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { initLocale } from "../../i18n/localization.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

// app.html puts these theme classes on <html>; the test page has none.
document.documentElement.classList.add(
	"wa-theme-planu",
	"wa-palette-default",
	"wa-light",
);

const initialViewport = {
	width: window.innerWidth,
	height: window.innerHeight,
};

type InputHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(async () => {
	document.body.replaceChildren();
	document.documentElement.removeAttribute("style");
	await page.viewport(initialViewport.width, initialViewport.height);
});

afterAll(() => {
	vi.restoreAllMocks();
});

async function mount(
	setup: (el: PlanuEventEditor) => void,
): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function fakeRepository() {
	const calls: { values: unknown; ownerUid?: string; id?: string }[] = [];
	return {
		calls,
		create: async (values: unknown, ownerUid: string) => {
			calls.push({ values, ownerUid });
			return { id: "new-id" };
		},
		update: async (id: string, values: unknown) => {
			calls.push({ values, id });
		},
	};
}

function setState(el: PlanuEventEditor, key: string, value: unknown): void {
	(el as unknown as Record<string, unknown>)[key] = value;
}

function fieldLabel(input: Element | null): string {
	if (!input) return "";
	return (
		input.getAttribute("label")?.trim() ||
		input.querySelector('[slot="label"]')?.textContent?.trim() ||
		""
	);
}

function queryWhenGroups(el: PlanuEventEditor) {
	const topFieldsets = [
		...(el.shadowRoot?.querySelectorAll(
			"form fieldset:not(fieldset fieldset)",
		) ?? []),
	];
	const whenLocator = page.getByRole("group", { name: "Cuándo", exact: true });
	const whenGroup = whenLocator.query();
	const startGroup = whenLocator
		.getByRole("group", { name: "Empieza (opcional)", exact: true })
		.query();
	const endGroup = whenLocator
		.getByRole("group", { name: "Termina (opcional)", exact: true })
		.query();
	return { topFieldsets, whenGroup, startGroup, endGroup };
}

function inputIn(container: Element | null, name: string): InputHost | null {
	return container?.querySelector<InputHost>(`[name="${name}"]`) ?? null;
}

async function fillTitle(el: PlanuEventEditor, value: string): Promise<void> {
	const host = el.shadowRoot?.querySelector<InputHost>(
		'wa-input[name="title"]',
	);
	await host?.updateComplete;
	const inner = host?.shadowRoot?.querySelector("input");
	if (!inner) throw new Error("Title field is not in the DOM");
	inner.value = value;
	inner.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
}

async function typeInto(
	el: PlanuEventEditor,
	input: InputHost | null,
	value: string,
): Promise<void> {
	if (!input) throw new Error("Date/time input is not in the DOM");
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await input.updateComplete;
	await el.updateComplete;
	await input.updateComplete;
}

function submit(el: PlanuEventEditor): void {
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
}

async function submitAndWaitForClose(el: PlanuEventEditor): Promise<void> {
	const closed = new Promise<void>((resolve) => {
		el.addEventListener("planu-editor-close", () => resolve(), { once: true });
	});
	submit(el);
	await closed;
	await el.updateComplete;
}

async function tabOrderAcrossWhen(el: PlanuEventEditor): Promise<string[]> {
	const inputs = [
		...(el.shadowRoot?.querySelectorAll<InputHost>("wa-input") ?? []),
	];
	await Promise.all(inputs.map((input) => input.updateComplete));
	const title = el.shadowRoot?.querySelector<InputHost>(
		'wa-input[name="title"]',
	);
	title?.focus();

	const visited: string[] = [];
	const record = () => {
		const name = el.shadowRoot?.activeElement?.getAttribute("name");
		if (name && visited.at(-1) !== name) visited.push(name);
		return name;
	};

	record();
	for (let step = 0; step < 40; step++) {
		await userEvent.tab();
		if (record() === "location") break;
	}
	return visited;
}

async function chooseHow(
	el: PlanuEventEditor,
	value: "single" | "multiDay" | "window",
): Promise<void> {
	const radio = el.shadowRoot?.querySelector<InputHost>(
		`wa-radio[value="${value}"], input[type="radio"][value="${value}"]`,
	);
	if (!radio) throw new Error(`Option "${value}" is not in the DOM`);
	radio.click();
	await radio.closest<InputHost>("wa-radio-group")?.updateComplete;
	await radio.updateComplete;
	await Promise.resolve();
	await el.updateComplete;
}

test("un único bloque «Cuándo» (fieldset con legend) muestra Día, Empieza y Termina en «Un día», y agrupa «Empieza (opcional)» y «Termina (opcional)» en varios días", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const { topFieldsets, whenGroup } = queryWhenGroups(el);
	expect(topFieldsets).toHaveLength(1);

	const whenFieldset = topFieldsets[0] ?? null;
	const legend = whenFieldset?.querySelector(":scope > legend");
	expect(legend?.textContent?.trim()).toBe("Cuándo");
	expect(whenGroup).toBe(whenFieldset);

	// In "Un día": Día, Empieza, Termina without endDate.
	expect(inputIn(whenFieldset, "endDate")).toBeNull();
	expect(inputIn(whenFieldset, "startDate")?.getAttribute("type")).toBe("date");
	expect(inputIn(whenFieldset, "startTime")?.getAttribute("type")).toBe("time");
	expect(inputIn(whenFieldset, "endTime")?.getAttribute("type")).toBe("time");
	expect(fieldLabel(inputIn(whenFieldset, "startDate"))).toBe("Día");
	expect(fieldLabel(inputIn(whenFieldset, "startTime"))).toBe("Empieza");
	expect(fieldLabel(inputIn(whenFieldset, "endTime"))).toBe("Termina");

	// In multi-day: "Empieza (opcional)" and "Termina (opcional)" with 4 fields.
	await chooseHow(el, "multiDay");
	const { startGroup, endGroup } = queryWhenGroups(el);
	expect(startGroup).not.toBeNull();
	expect(endGroup).not.toBeNull();
	expect(
		startGroup?.querySelector(":scope > legend")?.textContent?.trim(),
	).toBe("Empieza (opcional)");
	expect(endGroup?.querySelector(":scope > legend")?.textContent?.trim()).toBe(
		"Termina (opcional)",
	);
	const whenText = whenFieldset?.textContent?.replace(/\s+/g, " ") ?? "";
	expect(whenText).toContain("Empieza (opcional)");
	expect(whenText).toContain("Termina (opcional)");

	const startNames = [...(startGroup?.querySelectorAll("[name]") ?? [])].map(
		(node) => node.getAttribute("name"),
	);
	const endNames = [...(endGroup?.querySelectorAll("[name]") ?? [])].map(
		(node) => node.getAttribute("name"),
	);
	expect(startNames).toEqual(["startDate", "startTime"]);
	expect(endNames).toEqual(["endDate", "endTime"]);

	const startDate = inputIn(startGroup, "startDate");
	const startTime = inputIn(startGroup, "startTime");
	const endDate = inputIn(endGroup, "endDate");
	const endTime = inputIn(endGroup, "endTime");

	expect(startDate?.getAttribute("type")).toBe("date");
	expect(startTime?.getAttribute("type")).toBe("time");
	expect(endDate?.getAttribute("type")).toBe("date");
	expect(endTime?.getAttribute("type")).toBe("time");

	expect(fieldLabel(startDate)).toMatch(/^Fecha/i);
	expect(fieldLabel(startTime)).toMatch(/^Hora/i);
	expect(fieldLabel(endDate)).toMatch(/^Fecha/i);
	expect(fieldLabel(endTime)).toMatch(/^Hora/i);
});

test("el bloque «Cuándo» sigue un orden de tabulación natural de inicio a fin", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const { whenGroup } = queryWhenGroups(el);
	expect(whenGroup).not.toBeNull();

	// No positive tabindex overrides natural document order.
	const positiveTabIndexes = [
		...(whenGroup?.querySelectorAll("[tabindex]") ?? []),
	].filter((node) => Number(node.getAttribute("tabindex")) > 0);
	expect(positiveTabIndexes).toEqual([]);

	const visitedOneDay = await tabOrderAcrossWhen(el);
	expect(visitedOneDay).toEqual([
		"title",
		"startDate",
		"startTime",
		"endTime",
		"location",
	]);

	await chooseHow(el, "multiDay");
	const { startGroup, endGroup } = queryWhenGroups(el);
	expect(startGroup).not.toBeNull();
	expect(endGroup).not.toBeNull();

	// DOM order and visual order both place "Empieza (opcional)" before "Termina".
	const followsInDom = Boolean(
		startGroup &&
			endGroup &&
			startGroup.compareDocumentPosition(endGroup) &
				Node.DOCUMENT_POSITION_FOLLOWING,
	);
	expect(followsInDom).toBe(true);

	const startRect = startGroup?.getBoundingClientRect();
	const endRect = endGroup?.getBoundingClientRect();
	const visuallyBefore = Boolean(
		startRect &&
			endRect &&
			(startRect.top < endRect.top ||
				(startRect.top === endRect.top && startRect.left < endRect.left)),
	);
	expect(visuallyBefore).toBe(true);

	const visitedMultiDay = await tabOrderAcrossWhen(el);
	expect(visitedMultiDay).toEqual([
		"title",
		"startDate",
		"startTime",
		"endDate",
		"endTime",
		"location",
	]);
});

test("desde el bloque «Cuándo» vacío permite guardar un evento sin fecha", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	const { whenGroup } = queryWhenGroups(el);
	expect(whenGroup).not.toBeNull();
	expect(inputIn(whenGroup, "startDate")?.value).toBe("");
	expect(inputIn(whenGroup, "endDate")).toBeNull();

	await fillTitle(el, "Plan sin fecha");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: null,
		endDate: null,
		allDay: true,
	});
});

test("permite guardar solo con «Termina», tanto día completo como con hora", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await chooseHow(el, "window");
	const first = queryWhenGroups(el);
	expect(first.startGroup).not.toBeNull();
	expect(first.endGroup).not.toBeNull();

	await fillTitle(el, "Entrega sin hora");
	await typeInto(el, inputIn(first.endGroup, "endDate"), "2026-07-04");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: null,
		endDate: new Date(2026, 6, 4),
		allDay: true,
	});

	el.open = true;
	await el.updateComplete;

	await chooseHow(el, "window");
	const second = queryWhenGroups(el);
	expect(second.endGroup).not.toBeNull();

	await fillTitle(el, "Entrega con hora");
	await typeInto(el, inputIn(second.endGroup, "endDate"), "2026-07-04");
	await typeInto(el, inputIn(second.endGroup, "endTime"), "18:30");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(2);
	expect(repository.calls[1]?.values).toMatchObject({
		startDate: null,
		endDate: new Date(2026, 6, 4, 18, 30),
		allDay: false,
	});
});

test("rellenar «Empieza (opcional)» actualiza «Termina» (followStart) y guarda inicio y fin", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	const { whenGroup } = queryWhenGroups(el);
	expect(whenGroup).not.toBeNull();

	await fillTitle(el, "Cena de verano");
	await typeInto(el, inputIn(whenGroup, "startDate"), "2026-07-04");
	expect(inputIn(whenGroup, "endDate")).toBeNull();
	expect(inputIn(whenGroup, "endTime")?.value).toBe("");

	await typeInto(el, inputIn(whenGroup, "startTime"), "19:30");
	expect(inputIn(whenGroup, "endDate")).toBeNull();
	expect(inputIn(whenGroup, "endTime")?.value).toBe("20:30");

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: new Date(2026, 6, 4, 19, 30),
		endDate: new Date(2026, 6, 4, 20, 30),
		allDay: false,
	});
});

test("nunca guarda solo «Empieza (opcional)» sin fecha en «Termina» (HU-786)", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await chooseHow(el, "multiDay");
	const { startGroup, endGroup } = queryWhenGroups(el);
	expect(startGroup).not.toBeNull();
	expect(endGroup).not.toBeNull();

	await fillTitle(el, "Solo inicio");
	await typeInto(el, inputIn(startGroup, "startDate"), "2026-07-04");
	await typeInto(el, inputIn(endGroup, "endDate"), "");
	submit(el);
	await el.updateComplete;

	expect(repository.calls).toHaveLength(0);
	const alertText = el.shadowRoot
		?.querySelector('wa-callout[variant="danger"][role="alert"]')
		?.textContent?.trim();
	expect(alertText).toBe(
		"Un evento con fecha de inicio necesita fecha de fin.",
	);
});

test("a 320 px de ancho en español el bloque «Cuándo» no provoca desbordamiento horizontal", async () => {
	await page.viewport(320, 640);
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Cena con amigos",
			startDate: new Date(2026, 6, 4, 19, 30),
			endDate: new Date(2026, 6, 4, 23, 0),
			allDay: false,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	const { whenGroup } = queryWhenGroups(el);
	expect(whenGroup).not.toBeNull();
	expect(inputIn(whenGroup, "endDate")).toBeNull();

	const inputs = [
		inputIn(whenGroup, "startDate"),
		inputIn(whenGroup, "startTime"),
		inputIn(whenGroup, "endTime"),
	];
	await Promise.all(inputs.map((input) => input?.updateComplete));
	await new Promise((resolve) => requestAnimationFrame(resolve));

	const viewportWidth = document.documentElement.clientWidth;
	expect(viewportWidth).toBe(320);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		viewportWidth,
	);
	expect(whenGroup?.scrollWidth ?? 0).toBeLessThanOrEqual(
		whenGroup?.clientWidth ?? 0,
	);
	expect(whenGroup?.getBoundingClientRect().right ?? 0).toBeLessThanOrEqual(
		viewportWidth + 0.5,
	);

	for (const input of inputs) {
		const rect = input?.getBoundingClientRect();
		expect(rect?.width ?? 0).toBeGreaterThan(0);
		expect(rect?.left ?? -1).toBeGreaterThanOrEqual(0);
		expect(rect?.right ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
			viewportWidth + 0.5,
		);
	}
});
