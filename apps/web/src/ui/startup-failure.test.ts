import { expect, test } from "vitest";
import { showStartupFailure } from "./startup-failure.js";

test("escribe un aviso con enlace de recarga en el body", () => {
	document.body.replaceChildren();
	showStartupFailure(document);

	const alert = document.body.querySelector("[role=alert]");
	expect(alert).not.toBeNull();
	const link = alert?.querySelector("a");
	expect(link?.getAttribute("href")).toBe(window.location.pathname);
	expect(alert?.textContent).toContain("planu");
});

test("no duplica el aviso si se llama dos veces", () => {
	document.body.replaceChildren();
	showStartupFailure(document);
	showStartupFailure(document);
	expect(document.body.querySelectorAll("[role=alert]").length).toBe(1);
});
