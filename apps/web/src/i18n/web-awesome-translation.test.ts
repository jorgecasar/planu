import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import { registerTranslation } from "@awesome.me/webawesome/dist/utilities/localize.js";
import { afterEach, expect, test } from "vitest";
import { translation } from "./web-awesome-es.js";
import { loadWebAwesomeTranslation } from "./web-awesome-translation.js";

type Updatable = HTMLElement & { updateComplete: Promise<unknown> };

const previousLang = document.documentElement.lang;

afterEach(() => {
	document.documentElement.lang = previousLang;
	document.body.replaceChildren();
});

async function mount(markup: string): Promise<Updatable> {
	document.body.insertAdjacentHTML("beforeend", markup);
	const el = document.body.lastElementChild as Updatable;
	await el.updateComplete;
	return el;
}

const closeLabel = (dialog: Updatable) =>
	dialog.shadowRoot?.querySelector(".close wa-icon")?.getAttribute("label");

const counter = (textarea: Updatable) =>
	textarea.shadowRoot?.querySelector("[part='count']")?.textContent?.trim();

test("en español, el «Close» de un diálogo y el contador del textarea se traducen", async () => {
	document.documentElement.lang = "es";
	const dialog = await mount("<wa-dialog label='x'></wa-dialog>");
	const textarea = await mount("<wa-textarea with-count></wa-textarea>");

	await loadWebAwesomeTranslation("es", registerTranslation);
	await dialog.updateComplete;
	await textarea.updateComplete;

	expect(closeLabel(dialog)).toBe("Cerrar");
	expect(counter(textarea)).toBe("0 caracteres");
});

test("en español, un término que no copiamos sigue en inglés, nunca vacío", async () => {
	expect(translation).not.toHaveProperty("showPassword");
	document.documentElement.lang = "es";
	const input = await mount(
		"<wa-input type='password' password-toggle></wa-input>",
	);

	await loadWebAwesomeTranslation("es", registerTranslation);
	await input.updateComplete;

	const toggle = input.shadowRoot?.querySelector(
		"[part='password-toggle-button']",
	);
	expect(toggle?.getAttribute("aria-label")).toBe("Show password");
	const dialog = await mount("<wa-dialog label='x'></wa-dialog>");
	expect(closeLabel(dialog)).toBe("Cerrar");
});

test("en inglés no se descarga nada y los textos siguen en inglés", async () => {
	document.documentElement.lang = "en";
	const dialog = await mount("<wa-dialog label='x'></wa-dialog>");

	await loadWebAwesomeTranslation("en", registerTranslation);

	expect(closeLabel(dialog)).toBe("Close");
});
