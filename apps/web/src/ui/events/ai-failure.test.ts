import { expect, test } from "vitest";
import { CloudAiError } from "../../application/ports/cloud-ai.js";
import { PageReadError } from "../../application/ports/page-reader.js";
import { explainFailure } from "./ai-failure.js";
import { GenerationError } from "./generate-event.js";
import { TextInputError } from "./generate-from-text.js";

const fallo = (over: Partial<Parameters<typeof explainFailure>[0]> = {}) =>
	explainFailure({
		cause: new Error("boom"),
		unreadable: "No event could be found in that text.",
		modelReady: true,
		...over,
	});

test("con el modelo listo, la culpa es del texto y no de la IA", () => {
	// Measured against Gemini Nano: "Remember to buy milk and batteries" makes
	// the model throw an error instead of returning the empty title it's
	// asked for. Without this, that text would announce a failure that
	// doesn't exist.
	expect(fallo()).toMatch(/No event could be found/);
});

test("sin modelo, se dice que la IA no está y que se puede seguir a mano", () => {
	const mensaje = fallo({ modelReady: false });

	expect(mensaje).toMatch(/unavailable/i);
	expect(mensaje).toMatch(/by hand/i);
});

test("un texto ilegible por el modelo se explica igual haya IA o no", () => {
	const causa = new GenerationError("nope");

	expect(fallo({ cause: causa })).toMatch(/No event could be found/);
	expect(fallo({ cause: causa, modelReady: false })).toMatch(
		/No event could be found/,
	);
});

test("lo que falla en la entrada se dice antes de culpar a nadie más", () => {
	expect(fallo({ cause: new TextInputError("too-long") })).toMatch(/too long/i);
	expect(fallo({ cause: new TextInputError("empty") })).toMatch(/Paste/i);
	// And it doesn't depend on whether there's a model: the text is just as
	// long without AI.
	expect(
		fallo({ cause: new TextInputError("too-long"), modelReady: false }),
	).toMatch(/too long/i);
});

test("each cloud reason gets its own message, never the generic one", () => {
	const reasons = [
		"app-check",
		"signed-out",
		"not-allowed",
		"daily-cap",
		"too-large",
		"offline",
		"service",
		"blocked",
	] as const;
	const messages = reasons.map((reason) =>
		fallo({
			cause: new CloudAiError(reason, { cause: new Error("secret detail") }),
			modelReady: false,
		}),
	);

	expect(new Set(messages).size).toBe(reasons.length);
	for (const m of messages) {
		expect(m).not.toMatch(/unavailable right now/i);
		expect(m).not.toMatch(/secret detail/);
	}
	expect(messages[3]).toMatch(/limit of AI generations/i);
	expect(messages[5]).toMatch(/offline|connection/i);
});

test("an unknown cloud reason keeps the generic message", () => {
	expect(
		fallo({
			cause: new CloudAiError("unknown", { cause: new Error("x") }),
			modelReady: false,
		}),
	).toMatch(/unavailable right now/i);
});

test("a cloud failure is explained even if the model looks ready", () => {
	expect(
		fallo({
			cause: new CloudAiError("daily-cap", { cause: new Error("x") }),
			modelReady: true,
		}),
	).toMatch(/limit of AI generations/i);
});

test("each page read error reason gets a distinct explanation without leaking cause details", () => {
	const reasons = [
		"invalid-url",
		"blocked-address",
		"too-large",
		"unreadable",
		"timeout",
		"signed-out",
		"rate-limited",
		"app-check",
		"offline",
		"service",
	] as const;
	const messages = reasons.map((reason) =>
		fallo({
			cause: new PageReadError(reason, {
				cause: new Error("MARKER_PRIVATE_DETAIL"),
			}),
			modelReady: true,
		}),
	);

	expect(new Set(messages).size).toBe(reasons.length);
	for (const message of messages) {
		expect(message).not.toMatch(/unavailable right now/i);
		expect(message).not.toMatch(/No event could be found/i);
		expect(message).not.toContain("MARKER_PRIVATE_DETAIL");
	}
});

test("an unknown page read error explains the failure without leaking details and offers manual entry", () => {
	const message = fallo({
		cause: new PageReadError("unknown", {
			cause: new Error("MARKER_UNKNOWN_DETAIL"),
		}),
		modelReady: true,
	});

	expect(message).not.toContain("MARKER_UNKNOWN_DETAIL");
	expect(message).toMatch(/by hand/i);
});
