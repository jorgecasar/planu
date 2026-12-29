/**
 * Unit tests for HU-1183: short editor with the usual fields visible (title,
 * when, location, description) and the rest behind two collapsibles ("+ Tags"
 * and "+ Image, link and open to ..."), with no repeated visible titles.
 */

import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, expect, test, vi } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

document.documentElement.classList.add(
	"wa-theme-planu",
	"wa-palette-default",
	"wa-light",
);

type FieldControl = HTMLElement & {
	value?: string | string[] | null;
	checked?: boolean;
	updateComplete?: Promise<unknown>;
};

const SAMPLE_IMAGE =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'%3E%3C/svg%3E";

const TAGS_TRIGGER_RE = /^\+\s*tags$/i;
const EXTRAS_TRIGGER_RE =
	/^\+\s*(cover\s+)?image,\s*link\s*(,\s*)?and\s+open\s+to\s+(the\s+public|anyone)$/i;

afterEach(() => {
	document.body.replaceChildren();
});

function fakeRepository() {
	const calls: { values: PlanuEvent; id?: string }[] = [];
	return {
		calls,
		create: async (values: PlanuEvent) => {
			calls.push({ values });
			return { id: "new-id" };
		},
		update: async (id: string, values: PlanuEvent) => {
			calls.push({ values, id });
		},
	};
}

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "Summer concert",
		startDate: new Date(2027, 6, 4, 20, 0),
		endDate: new Date(2027, 6, 4, 22, 0),
		allDay: false,
		isPublic: false,
		memberIds: ["abc"],
		roles: {},
		tags: [],
		...overrides,
	};
}

async function settle(el: PlanuEventEditor): Promise<void> {
	await el.updateComplete;
	const controls = el.shadowRoot?.querySelectorAll<FieldControl>(
		"wa-input, wa-textarea, wa-tag-input, wa-button, wa-callout, wa-tag",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

async function mount(configure: (editor: PlanuEventEditor) => void) {
	const repository = fakeRepository();
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	const internals = el as unknown as Record<string, unknown>;
	internals["eventRepository"] = repository;
	internals["user"] = { uid: "abc" };
	configure(el);
	document.body.append(el);
	await settle(el);
	return { el, repository };
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function isVisuallyShown(node: Element | null | undefined): boolean {
	if (!(node instanceof HTMLElement)) return false;
	if (node.hidden) return false;
	if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
		return false;
	}
	const style = getComputedStyle(node);
	if (style.clipPath === "inset(50%)") return false;
	if (style.clip === "rect(0px, 0px, 0px, 0px)") return false;
	const rect = node.getBoundingClientRect();
	return rect.width > 1 && rect.height > 1;
}

function field(el: PlanuEventEditor, selector: string): FieldControl | null {
	return el.shadowRoot?.querySelector<FieldControl>(selector) ?? null;
}

function disclosureTriggers(el: PlanuEventEditor): HTMLElement[] {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return [];
	return [
		...form.querySelectorAll<HTMLElement>(
			"details > summary, button[aria-expanded], wa-button[aria-expanded]",
		),
	].filter((node) => isVisuallyShown(node));
}

function findTrigger(
	el: PlanuEventEditor,
	pattern: RegExp,
): HTMLElement | undefined {
	return disclosureTriggers(el).find((node) =>
		pattern.test(normalizedText(node)),
	);
}

async function clickTrigger(
	el: PlanuEventEditor,
	trigger: HTMLElement | undefined,
): Promise<void> {
	if (!trigger) throw new Error("Disclosure trigger not found");
	trigger.click();
	await settle(el);
}

function visibleFormTitles(el: PlanuEventEditor): string[] {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return [];
	const titles: string[] = [];

	const add = (raw: string) => {
		const cleaned = raw.replace(/\s+/g, " ").trim();
		if (cleaned) titles.push(cleaned);
	};

	for (const node of form.querySelectorAll("summary, legend, label")) {
		if (!isVisuallyShown(node)) continue;
		add(normalizedText(node));
	}

	for (const control of form.querySelectorAll(
		"wa-input, wa-textarea, wa-tag-input",
	)) {
		if (!isVisuallyShown(control)) continue;
		const labelPart = control.shadowRoot?.querySelector(
			'[part~="form-control-label"], [part~="label"]',
		);
		if (!labelPart || !isVisuallyShown(labelPart)) continue;
		const slotted = control.querySelector('[slot="label"]');
		if (slotted) {
			if (isVisuallyShown(slotted)) add(normalizedText(slotted));
			continue;
		}
		const text = normalizedText(labelPart);
		if (text) add(text);
	}

	return titles;
}

function duplicateTitles(titles: string[]): string[] {
	const seen = new Set<string>();
	const duplicates: string[] = [];
	for (const title of titles) {
		const key = title.replace(/^\+\s*/, "").toLowerCase();
		if (seen.has(key)) {
			duplicates.push(key);
		} else {
			seen.add(key);
		}
	}
	return duplicates;
}

async function setField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = field(el, `[name="${name}"]`);
	if (!input) throw new Error(`Field "${name}" not found`);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await settle(el);
}

test("en un plan nuevo, título, cuándo, dónde y descripción se ven; etiquetas, imagen, enlace y abierto a cualquiera no se ven hasta desplegar", async () => {
	const { el } = await mount((editor) => {
		editor.open = true;
	});

	// Usual fields visible right away.
	expect(isVisuallyShown(field(el, '[name="title"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="startDate"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="location"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="description"]'))).toBe(true);
	expect(field(el, '[name="description"]')?.closest("details")).toBeNull();

	// Optional fields hidden until expanded.
	expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(false);
	expect(isVisuallyShown(field(el, "#cover"))).toBe(false);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(false);
	expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(false);

	// Exactly two collapsibles: tags, and image + link + open to the public.
	const triggers = disclosureTriggers(el);
	const labels = triggers.map((node) => normalizedText(node));
	expect(labels).toHaveLength(2);
	expect(labels[0]).toMatch(TAGS_TRIGGER_RE);
	expect(labels[1]).toMatch(EXTRAS_TRIGGER_RE);

	// Expanding tags reveals only the tags field.
	await clickTrigger(el, triggers[0]);
	expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(true);
	expect(isVisuallyShown(field(el, "#cover"))).toBe(false);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(false);
	expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(false);

	// Expanding the second reveals image, link and open to the public.
	await clickTrigger(el, triggers[1]);
	expect(isVisuallyShown(field(el, "#cover"))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(true);
});

test("sin títulos repetidos al abrir ambos desplegables", async () => {
	const { el } = await mount((editor) => {
		editor.open = true;
	});

	const tagsTrigger = findTrigger(el, TAGS_TRIGGER_RE);
	const extrasTrigger = findTrigger(el, EXTRAS_TRIGGER_RE);
	expect(tagsTrigger).toBeDefined();
	expect(extrasTrigger).toBeDefined();

	await clickTrigger(el, tagsTrigger);
	await clickTrigger(el, extrasTrigger);

	const titles = visibleFormTitles(el);
	expect(duplicateTitles(titles)).toEqual([]);
});

test.each([
	[
		"event",
		(editor: PlanuEventEditor) => {
			editor.event = storedEvent({ tags: ["cinema"] });
		},
	],
	[
		"draft",
		(editor: PlanuEventEditor) => {
			editor.draft = { title: "Film night", tags: ["cinema"] };
		},
	],
])(
	"si el plan ya tiene etiquetas (%s), sale desplegado sólo el bloque de etiquetas",
	async (_kind, configure) => {
		const { el } = await mount((editor) => {
			configure(editor);
			editor.open = true;
		});

		expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(true);
		expect(isVisuallyShown(field(el, "#cover"))).toBe(false);
		expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(false);
		expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(false);
	},
);

test.each([
	["imagen", { imageUrl: SAMPLE_IMAGE }],
	["enlace", { infoUrl: "https://example.com/concert" }],
	["abierto a cualquiera", { isPublic: true }],
])(
	"si el plan ya tiene %s, sale desplegado ese bloque y no el de etiquetas",
	async (_label, overrides) => {
		const { el } = await mount((editor) => {
			editor.event = storedEvent(overrides);
			editor.open = true;
		});

		expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(false);
		expect(isVisuallyShown(field(el, "#cover"))).toBe(true);
		expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(true);
		expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(true);
	},
);

test("si la subida de portada falló en un borrador, sale desplegado el bloque de imagen, enlace y abierto a cualquiera", async () => {
	const { el } = await mount((editor) => {
		editor.draft = { title: "Street fair" };
		editor.coverUploadFailed = true;
		editor.open = true;
	});

	expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(false);
	expect(isVisuallyShown(field(el, "#cover"))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(true);
});

test("un plan con datos en ambos bloques abre los dos al editarlo", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent({
			description: "Bring a jacket",
			tags: ["music"],
			infoUrl: "https://example.com/tickets",
		});
		editor.open = true;
	});

	expect(isVisuallyShown(field(el, '[name="description"]'))).toBe(true);
	expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(true);
	expect(isVisuallyShown(field(el, "#cover"))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(true);
});

test("lo introducido en descripción y al desplegar ambos bloques se guarda", async () => {
	const { el, repository } = await mount((editor) => {
		editor.open = true;
	});

	await setField(el, "title", "Jazz in the park");
	await setField(el, "description", "Bring a blanket");

	const tagsTrigger = findTrigger(el, TAGS_TRIGGER_RE);
	const extrasTrigger = findTrigger(el, EXTRAS_TRIGGER_RE);
	expect(tagsTrigger).toBeDefined();
	expect(extrasTrigger).toBeDefined();

	await clickTrigger(el, tagsTrigger);
	const tagInput = field(el, "wa-tag-input");
	const innerTagInput = tagInput?.shadowRoot?.querySelector("input");
	if (!innerTagInput) throw new Error("Tag input inner <input> not found");
	innerTagInput.value = "jazz";
	innerTagInput.dispatchEvent(
		new Event("input", { bubbles: true, composed: true }),
	);
	innerTagInput.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "Enter",
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	await settle(el);

	await clickTrigger(el, extrasTrigger);
	await setField(el, "infoUrl", "https://example.com/jazz");
	const isPublic = field(el, '[name="isPublic"]') as HTMLInputElement | null;
	if (!isPublic) throw new Error("isPublic checkbox not found");
	isPublic.click();
	await settle(el);

	const form = el.shadowRoot?.querySelector("form");
	if (!form) throw new Error("Form not found");
	const closed = new Promise<void>((resolve) => {
		el.addEventListener("planu-editor-close", () => resolve(), { once: true });
	});
	form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
	await closed;

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		title: "Jazz in the park",
		description: "Bring a blanket",
		tags: ["jazz"],
		infoUrl: "https://example.com/jazz",
		isPublic: true,
	});
});

test("un enlace no válido en el bloque plegado lo despliega al intentar guardar", async () => {
	const { el, repository } = await mount((editor) => {
		editor.open = true;
	});

	await setField(el, "title", "Book fair");
	const extrasTrigger = findTrigger(el, EXTRAS_TRIGGER_RE);
	expect(extrasTrigger).toBeDefined();
	await clickTrigger(el, extrasTrigger);
	await setField(el, "infoUrl", "javascript:alert(1)");
	await clickTrigger(el, extrasTrigger);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(false);

	const form = el.shadowRoot?.querySelector("form");
	if (!form) throw new Error("Form not found");
	form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

	await vi.waitFor(() => {
		expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(true);
	});
	expect(repository.calls).toHaveLength(0);
});
