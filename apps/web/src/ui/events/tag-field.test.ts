import { html, render } from "lit";
import { expect, test } from "vitest";
import { MAX_TAG_LENGTH, MAX_TAGS } from "../../domain/tags.js";
import { TagField, tagFieldStyles } from "./tag-field.js";

const LENGTH_ERROR = `A tag must be ${MAX_TAG_LENGTH} characters or fewer.`;

type Updatable = HTMLElement & { updateComplete: Promise<unknown> };
type TagInput = Updatable & { value: string[] };

const settle = () => new Promise((resolve) => setTimeout(resolve));

/** The field in a shadow root with its styles, repainted like in the editor. */
async function mount(tags: readonly string[] = [], known: string[] = []) {
	const element = document.createElement("div");
	document.body.append(element);
	const root = element.attachShadow({ mode: "open" });
	root.adoptedStyleSheets = [tagFieldStyles.styleSheet as CSSStyleSheet];
	const state = { error: "", full: false, submitted: 0 };
	let field: TagField;
	const ai = (full: boolean) => {
		state.full = full;
		return html``;
	};
	const paint = () =>
		render(html`<form>${field.render(known, ai)}</form>`, root);
	field = new TagField(
		{ requestUpdate: paint },
		{
			getError: () => state.error,
			setError: (message) => {
				state.error = message;
				queueMicrotask(paint);
			},
		},
	);
	root.addEventListener(
		"submit",
		(event) => {
			event.preventDefault();
			state.submitted++;
		},
		true,
	);
	field.reset(tags);
	const host = root.querySelector("wa-tag-input") as TagInput;
	await host.updateComplete;
	const input = host.shadowRoot?.querySelector("input") as HTMLInputElement;
	const type = async (text: string) => {
		input.value = text;
		input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
		await settle();
	};
	const press = async (target: Element, key: string) => {
		target.dispatchEvent(
			new KeyboardEvent("keydown", {
				key,
				bubbles: true,
				composed: true,
				cancelable: true,
			}),
		);
		await host.updateComplete;
		await settle();
	};
	const add = async (text: string) => {
		await type(text);
		await press(input, "Enter");
	};
	const chips = () => [
		...(host.shadowRoot?.querySelectorAll<Updatable>("wa-tag") ?? []),
	];
	return {
		element,
		root,
		field,
		state,
		host,
		input,
		type,
		press,
		add,
		chips,
	};
}

test("reset() normaliza las etiquetas y vacía lo escrito", async () => {
	const { element, field, host } = await mount();
	field.draft = "a medias";
	field.reset(["  Música ", "música", "Cine"]);
	await host.updateComplete;
	expect(host.value).toEqual(["música", "cine"]);
	expect(field.draft).toBe("");
	element.remove();
});

test("Intro añade normalizando y no repite, sin distinguir mayúsculas", async () => {
	const { element, field, add, input, host } = await mount();
	await add("  Música  Clásica ");
	expect(host.value).toEqual(["música clásica"]);
	await add("MÚSICA CLÁSICA");
	expect(field.tags).toEqual(["música clásica"]);
	expect(input.value).toBe("");
	element.remove();
});

test("demasiado larga avisa y conserva lo escrito, también al salir del campo", async () => {
	const { element, field, state, add, input } = await mount();
	const long = "x".repeat(MAX_TAG_LENGTH + 1);
	await add(long);
	expect(state.error).toBe(LENGTH_ERROR);
	expect(field.tags).toEqual([]);
	input.dispatchEvent(new FocusEvent("blur"));
	await settle();
	expect(input.value).toBe(long);
	await add("cine");
	expect(state.error).toBe("");
	state.error = "The image could not be uploaded.";
	await add("teatro");
	expect(state.error).toBe("The image could not be uploaded.");
	element.remove();
});

test("una repetida retira el aviso y vuelve a ofrecer las sugerencias", async () => {
	const { element, root, state, add } = await mount(["cine"], ["circo"]);
	await add("x".repeat(MAX_TAG_LENGTH + 1));
	await add("CINE");
	expect(state.error).toBe("");
	expect(root.querySelector("ul.suggestions wa-button")).not.toBeNull();
	element.remove();
});

test("Intro en el campo vacío no envía el formulario", async () => {
	const { element, input, press, state } = await mount(["cine"]);
	await press(input, "Enter");
	await settle();
	expect(state.submitted).toBe(0);
	element.remove();
});

test("se quita con el teclado: flecha a la etiqueta y Suprimir", async () => {
	const { element, field, input, press, chips } = await mount([
		"teatro",
		"cine",
	]);
	input.focus();
	await press(input, "ArrowLeft");
	await press(chips()[1] as Element, "Delete");
	expect(field.tags).toEqual(["teatro"]);
	element.remove();
});

test("se quita con el dedo: el botón de cada etiqueta mide al menos 44 px", async () => {
	const { element, field, chips } = await mount(["teatro", "cine"]);
	await customElements.whenDefined("wa-button");
	const [chip] = chips();
	await chip?.updateComplete;
	const button = chip?.shadowRoot?.querySelector<Updatable>("wa-button");
	await button?.updateComplete;
	const box = button?.shadowRoot
		?.querySelector('[part~="button"], [part~="base"]')
		?.getBoundingClientRect();
	expect(box?.width).toBeGreaterThanOrEqual(44);
	expect(box?.height).toBeGreaterThanOrEqual(44);
	button?.click();
	await settle();
	expect(field.tags).toEqual(["cine"]);
	element.remove();
});

test("sugiere las conocidas que casan y al pulsar una la añade", async () => {
	const { element, root, field, type, input, host } = await mount(
		["teatro"],
		["cine", "circo", "teatro", "museo"],
	);
	await type("ci");
	const offered = () => [
		...root.querySelectorAll<HTMLElement>("ul.suggestions wa-button"),
	];
	expect(offered().map((each) => each.textContent?.trim())).toEqual([
		"cine",
		"circo",
	]);
	offered()[0]?.click();
	await host.updateComplete;
	expect(field.tags).toEqual(["teatro", "cine"]);
	expect(input.value).toBe("");
	element.remove();
});

test("llena, no admite más, deja de sugerir y se lo dice a la IA", async () => {
	const tags = Array.from({ length: MAX_TAGS }, (_, i) => `tag ${i}`);
	const { element, root, state, input, chips } = await mount(tags, ["cine"]);
	expect(input.readOnly).toBe(true);
	expect(root.querySelector("ul.suggestions")).toBeNull();
	expect(state.full).toBe(true);
	expect(chips()).toHaveLength(MAX_TAGS);
	element.remove();
});
