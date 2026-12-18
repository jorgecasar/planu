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
