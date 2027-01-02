/**
 * HU-1346, design review at 320 px: the title error stays on screen, keeps the
 * focus, is announced with its field and goes away once the title is fixed.
 */

import { afterEach, beforeEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

type Control = HTMLElement & {
	value?: string;
	updateComplete?: Promise<unknown>;
};

beforeEach(async () => {
	await page.viewport(320, 640);
});

afterEach(async () => {
	document.body.replaceChildren();
	await page.viewport(1280, 800);
});

async function settle(el: PlanuEventEditor): Promise<void> {
	await el.updateComplete;
	const controls = el.shadowRoot?.querySelectorAll<Control>(
		"wa-dialog, wa-input, wa-button, wa-textarea, wa-radio-group, wa-details",
	);
	for (const node of controls ?? []) await node.updateComplete;
	await el.updateComplete;
	// The dialog opens with a transition, and scrolling waits for layout.
	await new Promise((resolve) => setTimeout(resolve, 300));
}

async function mount(): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	const internals = el as unknown as Record<string, unknown>;
	internals["eventRepository"] = {
		create: async () => ({ id: "new-id" }),
		update: async () => {},
	};
	internals["user"] = { uid: "abc" };
	el.open = true;
	document.body.append(el);
	await settle(el);
	return el;
}

function get(el: PlanuEventEditor, selector: string): Control {
	const node = el.shadowRoot?.querySelector<Control>(selector);
	if (!node) throw new Error(`"${selector}" is not in the DOM`);
	return node;
}

const title = (el: PlanuEventEditor) => get(el, '[name="title"]');
const note = (el: PlanuEventEditor) => get(el, '[data-field-error="title"]');

function innerInput(el: PlanuEventEditor): HTMLInputElement {
	const input = title(el).shadowRoot?.querySelector("input");
	if (!input) throw new Error("The title has no inner input");
	return input;
}

async function save(el: PlanuEventEditor): Promise<void> {
	(get(el, "form") as unknown as HTMLFormElement).requestSubmit();
	await settle(el);
}

async function type(
	el: PlanuEventEditor,
	selector: string,
	value: string,
): Promise<void> {
	const control = get(el, selector);
	control.value = value;
	control.dispatchEvent(
		new InputEvent("input", { bubbles: true, composed: true }),
	);
	await settle(el);
}

/** Whether the note is inside the viewport and nothing is painted over it. */
function isUncovered(el: PlanuEventEditor): boolean {
	const node = note(el);
	const box = node.getBoundingClientRect();
	const hit = el.shadowRoot?.elementFromPoint(
		box.left + 2,
		box.top + box.height / 2,
	);
	return box.top >= 0 && box.bottom <= window.innerHeight && hit === node;
}

test("the title error is scrolled into view, clear of the pinned actions", async () => {
	const el = await mount();
	// The screen ends right where the pinned actions leave the title visible,
	// so what follows it falls under them.
	const actions = get(el, ".actions").getBoundingClientRect().height;
	const bottom = title(el).getBoundingClientRect().bottom;
	await page.viewport(320, Math.ceil(bottom + actions) + 2);
	// As with Enter in the empty field: focused already, so focus() won't scroll.
	title(el).focus({ preventScroll: true });
	await settle(el);

	await save(el);

	expect(isUncovered(el)).toBe(true);
});

test("an invalid link after an empty title does not take the focus away", async () => {
	const el = await mount();
	await type(el, '[name="infoUrl"]', "not a link");

	await save(el);

	expect(el.shadowRoot?.activeElement?.getAttribute("name")).toBe("title");
	expect(isUncovered(el)).toBe(true);
});

test("the title is marked invalid and described by its message", async () => {
	const el = await mount();

	await save(el);

	const message = note(el).textContent?.trim();
	expect(title(el).getAttribute("aria-invalid")).toBe("true");
	expect(title(el).getAttribute("aria-describedby")).toBe(note(el).id);
	expect(innerInput(el).getAttribute("aria-invalid")).toBe("true");
	expect(innerInput(el).getAttribute("aria-description")).toBe(message);
});

test("the error and its marks go away once the title is long enough", async () => {
	const el = await mount();
	await save(el);

	await type(el, '[name="title"]', "ab");
	expect(
		el.shadowRoot?.querySelector('[data-field-error="title"]'),
	).not.toBeNull();

	await type(el, '[name="title"]', "Dinner");

	expect(el.shadowRoot?.querySelector('[data-field-error="title"]')).toBeNull();
	expect(title(el).hasAttribute("aria-invalid")).toBe(false);
	expect(innerInput(el).hasAttribute("aria-invalid")).toBe(false);
	expect(innerInput(el).hasAttribute("aria-description")).toBe(false);
});
