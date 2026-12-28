import { expect, test } from "vitest";
import { eventSchema } from "./event.js";

const base = {
	title: "Concierto de verano",
	description: "",
	location: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
};

const parse = (extra: Record<string, unknown> = {}) =>
	eventSchema().safeParse({ ...base, ...extra });

test("el esquema declara coverFocus como campo opcional del evento", () => {
	const shape = eventSchema().shape as { coverFocus?: unknown };
	expect(shape.coverFocus).toBeDefined();
});

test("un evento sin coverFocus se lee con el encuadre centrado por defecto", () => {
	const result = parse();
	expect(result.success).toBe(true);
	expect(
		(result.data as { coverFocus?: { x: number; y: number } }).coverFocus,
	).toEqual({ x: 0.5, y: 0.5 });
});

test("el encuadre elegido se guarda con el evento", () => {
	const result = parse({ coverFocus: { x: 0.2, y: 0.8 } });
	expect(result.success).toBe(true);
	expect(
		(result.data as { coverFocus?: { x: number; y: number } }).coverFocus,
	).toEqual({ x: 0.2, y: 0.8 });
});
