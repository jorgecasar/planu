import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import { registerTranslation } from "@awesome.me/webawesome/dist/utilities/localize.js";
import { afterEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../application/ports/session.js";
import afterFirstPaint, { onSession } from "./shell-deferred.js";

const locale = vi.hoisted(() => ({ current: "es" }));
vi.mock("../i18n/localization.js", () => ({ getLocale: () => locale.current }));

type Updatable = HTMLElement & { updateComplete: Promise<unknown> };

const previousLang = document.documentElement.lang;

afterEach(() => {
	document.documentElement.lang = previousLang;
	document.body.replaceChildren();
});

async function dialogCloseLabel(): Promise<string | null | undefined> {
	document.body.insertAdjacentHTML(
		"beforeend",
		"<wa-dialog label='x'></wa-dialog>",
	);
	const dialog = document.body.lastElementChild as Updatable;
	await dialog.updateComplete;
	await afterFirstPaint(registerTranslation);
	await dialog.updateComplete;
	return dialog.shadowRoot
		?.querySelector(".close wa-icon")
		?.getAttribute("label");
}

test("en inglés, los textos de Web Awesome siguen en inglés", async () => {
	locale.current = "en";
	document.documentElement.lang = "en";
	expect(await dialogCloseLabel()).toBe("Close");
});

test("traduce los textos de Web Awesome al idioma de la interfaz", async () => {
	locale.current = "es";
	document.documentElement.lang = "es";
	expect(await dialogCloseLabel()).toBe("Cerrar");
});

test("define el aviso de instalación, que pide el puerto solo con sesión", () => {
	expect(customElements.get("planu-install-toast")).toBeDefined();
});

test("trae la comprobación del claim admin", async () => {
	expect(await onSession(null)).toBe(false);
});

test("la bandeja se carga solo cuando hay sesión", async () => {
	await onSession(null);
	expect(customElements.get("planu-inbox-link")).toBeUndefined();

	await onSession({ uid: "u1" } as SessionUser);
	await customElements.whenDefined("planu-inbox-link");
	expect(customElements.get("planu-inbox-page")).toBeDefined();
});
