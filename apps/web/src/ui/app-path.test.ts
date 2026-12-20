import { expect, test } from "vitest";
import { canonicalAppPath } from "./app-path.js";

test("quita la barra final de las rutas de la app", () => {
	expect(canonicalAppPath("/app/")).toBe("/app");
	expect(canonicalAppPath("/app/login/")).toBe("/app/login");
	expect(canonicalAppPath("/app/profile//")).toBe("/app/profile");
});

test("deja como están las rutas que ya son canónicas", () => {
	expect(canonicalAppPath("/app")).toBeNull();
	expect(canonicalAppPath("/app/login")).toBeNull();
});

test("no toca nada fuera de /app", () => {
	expect(canonicalAppPath("/")).toBeNull();
	expect(canonicalAppPath("/es/")).toBeNull();
	expect(canonicalAppPath("/application/")).toBeNull();
});

test("/app/events no es una página: lleva a la lista, con o sin barra final", () => {
	expect(canonicalAppPath("/app/events")).toBe("/app");
	expect(canonicalAppPath("/app/events/")).toBe("/app");
});

test("la página de evento nuevo es canónica sin barra final", () => {
	expect(canonicalAppPath("/app/events/new")).toBeNull();
	expect(canonicalAppPath("/app/events/new/")).toBe("/app/events/new");
});
