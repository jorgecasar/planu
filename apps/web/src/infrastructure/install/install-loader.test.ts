import { expect, test } from "vitest";
import {
	catchInstallPrompt,
	earlyInstallPrompt,
	loadInstallPort,
} from "./install-loader.js";

test("guarda el beforeinstallprompt que llega al arrancar y evita la barra", () => {
	const target = new EventTarget();
	catchInstallPrompt(target);
	const event = new Event("beforeinstallprompt", { cancelable: true });
	target.dispatchEvent(event);
	expect(event.defaultPrevented).toBe(true);
	expect(earlyInstallPrompt()).toBe(event);
});

test("carga el puerto una sola vez y le pasa el evento guardado", async () => {
	const first = loadInstallPort();
	expect(loadInstallPort()).toBe(first);
	// The event kept above (same module instance) makes it installable.
	expect((await first).offer()).toBe("invite");
});
