import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { describe, expect, it, type Mock, vi } from "vitest";
import { DEFAULT_LIMITS } from "./cloud-ai-limits.js";
import {
	type GenerateDeps,
	handleCloudAiRequest,
	MAX_PAYLOAD_BYTES,
	ModelBlockedError,
	startOfUtcDay,
} from "./generate-with-cloud-ai.js";
import { ImageError } from "./shrink-image.js";

const NOW = new Date("2026-12-13T15:30:00Z");
const PLAN = { model: "gemini-test-a", price: { in: 0.25, out: 1.5 } };
const premium = { uid: "u1", token: { premium: true } };

function deps(over: Partial<GenerateDeps> = {}): GenerateDeps {
	return {
		gemini: {
			generate: vi.fn(async () => ({
				text: '{"title":"Cena"}',
				usage: {
					promptTokenCount: 10,
					candidatesTokenCount: 5,
					totalTokenCount: 15,
				},
			})),
		},
		usage: {
			reserve: vi.fn(async () => undefined),
			release: vi.fn(async () => {}),
			record: vi.fn(async () => {}),
		},
		models: {
			modelFor: vi.fn(async () => PLAN),
			limits: vi.fn(async (_uid: string) => ({ ...DEFAULT_LIMITS })),
		},
		shrinkImage: vi.fn(async (image) => image),
		now: () => NOW,
		...over,
	};
}

const ok = { parts: [{ text: "hola" }] };

async function code(promise: Promise<unknown>): Promise<string | undefined> {
	try {
		await promise;
	} catch (error) {
		return error instanceof HttpsError ? error.code : "other";
	}
	return undefined;
}

describe("who may call", () => {
	it("rejects an unauthenticated call", async () => {
		const d = deps();
		expect(await code(handleCloudAiRequest({ data: ok }, d))).toBe(
			"unauthenticated",
		);
		expect(d.gemini.generate).not.toHaveBeenCalled();
	});

	it("rejects an account without the premium claim", async () => {
		const d = deps();
		for (const token of [{}, { premium: "true" }, { premium: false }]) {
			expect(
				await code(
					handleCloudAiRequest({ auth: { uid: "u1", token }, data: ok }, d),
				),
			).toBe("permission-denied");
		}
		expect(d.gemini.generate).not.toHaveBeenCalled();
	});
});

describe("input validation", () => {
	const call = (data: unknown) =>
		code(handleCloudAiRequest({ auth: premium, data }, deps()));

	it("rejects anything that is not parts of text or image", async () => {
		for (const data of [
			null,
			"x",
			{},
			{ parts: [] },
			{ parts: "x" },
			{ parts: [{}] },
			{ parts: [{ text: 5 }] },
			{ parts: [{ inlineData: { mimeType: "image/png" } }] },
			{ parts: [{ text: "a", extra: 1 }] },
		]) {
			expect(await call(data)).toBe("invalid-argument");
		}
	});

	it("only accepts jpeg, png and webp images", async () => {
		const image = (mimeType: string) => ({
			parts: [{ inlineData: { mimeType, data: "AAAA" } }],
		});
		for (const type of ["image/jpeg", "image/png", "image/webp"]) {
			expect(await call(image(type))).toBeUndefined();
		}
		for (const type of ["image/gif", "application/pdf", "text/html"]) {
			expect(await call(image(type))).toBe("invalid-argument");
		}
	});

	it("rejects a payload over the cap", async () => {
		const big = "A".repeat(MAX_PAYLOAD_BYTES + 1);
		const bigImage = "A".repeat(Math.ceil((MAX_PAYLOAD_BYTES * 4) / 3) + 8);
		expect(
			await call({
				parts: [{ inlineData: { mimeType: "image/png", data: bigImage } }],
			}),
		).toBe("invalid-argument");
		expect(await call({ parts: [{ text: big }] })).toBe("invalid-argument");
	});

	it("accepts a response schema only as an object", async () => {
		expect(await call({ ...ok, responseSchema: { type: "object" } })).toBe(
			undefined,
		);
		for (const responseSchema of ["x", 3, [], null]) {
			expect(await call({ ...ok, responseSchema })).toBe("invalid-argument");
		}
	});
});

describe("usage limits", () => {
	it("reserves a slot in every window before the model is called", async () => {
		const d = deps();
		await handleCloudAiRequest({ auth: premium, data: ok }, d);
		expect(d.usage.reserve).toHaveBeenCalledWith("u1", [
			{ window: "hour", key: "h2026121315", cap: 10 },
			{ window: "day", key: "d20261213", cap: 50 },
			{ window: "week", key: "w20261207", cap: 200 },
			{ window: "month", key: "m202612", cap: 600 },
		]);
		expect((d.usage.reserve as Mock).mock.invocationCallOrder[0]).toBeLessThan(
			(d.gemini.generate as Mock).mock.invocationCallOrder[0] ?? 0,
		);
	});

	it("rejects with resource-exhausted when no slot is left, before calling the model", async () => {
		const d = deps({
			usage: {
				reserve: vi.fn(async () => "week" as const),
				release: vi.fn(async () => {}),
				record: vi.fn(async () => {}),
			},
		});
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: ok }, d)),
		).toBe("resource-exhausted");
		expect(d.gemini.generate).not.toHaveBeenCalled();
		expect(d.usage.release).not.toHaveBeenCalled();
	});

	it("says which window is full", async () => {
		const d = deps({
			usage: {
				reserve: vi.fn(async () => "hour" as const),
				release: vi.fn(async () => {}),
				record: vi.fn(async () => {}),
			},
		});
		await expect(
			handleCloudAiRequest({ auth: premium, data: ok }, d),
		).rejects.toThrow(/hourly/);
	});

	it("uses the limits Remote Config gives", async () => {
		const d = deps({
			models: {
				modelFor: vi.fn(async () => PLAN),
				limits: vi.fn(async (_uid: string) => ({
					hour: 1,
					day: 2,
					week: 3,
					month: 4,
				})),
			},
		});
		await handleCloudAiRequest({ auth: premium, data: ok }, d);
		const slots = (d.usage.reserve as Mock).mock.calls[0]?.[1] as {
			cap: number;
		}[];
		expect(slots.map((slot) => slot.cap)).toEqual([1, 2, 3, 4]);
	});

	it("releases the slot when the model fails", async () => {
		const d = deps({
			gemini: {
				generate: vi.fn(async () => {
					throw new Error("vertex down");
				}),
			},
		});
		await code(handleCloudAiRequest({ auth: premium, data: ok }, d));
		expect(d.usage.release).toHaveBeenCalledWith(
			"u1",
			expect.arrayContaining([
				expect.objectContaining({ window: "day", key: "d20261213" }),
			]),
		);
	});

	it("does not reserve for an invalid request", async () => {
		const d = deps();
		await code(handleCloudAiRequest({ auth: premium, data: {} }, d));
		expect(d.usage.reserve).not.toHaveBeenCalled();
	});

	it("concurrent requests never exceed the cap", async () => {
		let used = 0;
		const d = deps({
			usage: {
				// Atomic like the Firestore transaction: no await between check and increment.
				reserve: vi.fn(async (_u: string, slots: { cap: number }[]) => {
					await Promise.resolve();
					if (used >= (slots[1]?.cap ?? 0)) return "day" as const;
					used++;
					return undefined;
				}),
				release: vi.fn(async () => {
					used--;
				}),
				record: vi.fn(async () => {}),
			},
		});
		const results = await Promise.allSettled(
			Array.from({ length: DEFAULT_LIMITS.day + 20 }, () =>
				handleCloudAiRequest({ auth: premium, data: ok }, d),
			),
		);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(
			DEFAULT_LIMITS.day,
		);
		expect(d.gemini.generate).toHaveBeenCalledTimes(DEFAULT_LIMITS.day);
	});

	it("startOfUtcDay truncates to 00:00 UTC", () => {
		expect(startOfUtcDay(new Date("2026-12-13T23:59:59Z"))).toEqual(
			new Date("2026-12-13T00:00:00Z"),
		);
	});
});

describe("generation", () => {
	it("calls the pinned model and returns text and usage", async () => {
		const d = deps();
		const schema = { type: "object" };
		const result = await handleCloudAiRequest(
			{ auth: premium, data: { ...ok, responseSchema: schema } },
			d,
		);

		expect(d.gemini.generate).toHaveBeenCalledWith({
			model: PLAN.model,
			parts: ok.parts,
			responseSchema: schema,
		});
		expect(result).toEqual({
			text: '{"title":"Cena"}',
			usage: {
				model: PLAN.model,
				promptTokenCount: 10,
				candidatesTokenCount: 5,
				totalTokenCount: 15,
				price: {
					inputPerMillion: 0.25,
					outputPerMillion: 1.5,
					verified: false,
				},
			},
		});
	});

	it("uses the model chosen for the verified uid, for the call and for the record", async () => {
		const modelFor = vi.fn(async () => ({
			model: "gemini-test-b",
			price: { in: 2, out: 12 },
		}));
		const d = deps({
			models: {
				modelFor,
				limits: vi.fn(async (_uid: string) => ({ ...DEFAULT_LIMITS })),
			},
		});
		const result = await handleCloudAiRequest(
			{ auth: premium, data: { ...ok, userId: "attacker" } },
			d,
		);
		expect(modelFor).toHaveBeenCalledWith("u1");
		expect(d.gemini.generate).toHaveBeenCalledWith(
			expect.objectContaining({ model: "gemini-test-b" }),
		);
		expect(d.usage.record).toHaveBeenCalledWith(
			expect.objectContaining({ model: "gemini-test-b" }),
		);
		expect(result.usage.model).toBe("gemini-test-b");
		expect(result.usage.price).toEqual({
			inputPerMillion: 2,
			outputPerMillion: 12,
			verified: false,
		});
	});

	it("does not ask for a model before the checks pass", async () => {
		const d = deps();
		await code(handleCloudAiRequest({ data: ok }, d));
		expect(d.models.modelFor).not.toHaveBeenCalled();
	});

	it("is unavailable, without taking a slot or calling the model, when no model is configured", async () => {
		const d = deps({
			models: {
				modelFor: vi.fn(async () => undefined),
				limits: vi.fn(async (_uid: string) => ({ ...DEFAULT_LIMITS })),
			},
		});
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: ok }, d)),
		).toBe("unavailable");
		expect(d.usage.reserve).not.toHaveBeenCalled();
		expect(d.usage.release).not.toHaveBeenCalled();
		expect(d.gemini.generate).not.toHaveBeenCalled();
	});

	it("records the usage with the verified uid, never one from the input", async () => {
		const d = deps();
		await handleCloudAiRequest(
			{ auth: premium, data: { ...ok, userId: "attacker" } },
			d,
		);
		expect(d.usage.record).toHaveBeenCalledWith({
			userId: "u1",
			model: PLAN.model,
			promptTokenCount: 10,
			candidatesTokenCount: 5,
			totalTokenCount: 15,
			durationMs: expect.any(Number),
		});
	});

	it("does not record a call whose model failed, and reports an internal error", async () => {
		const d = deps({
			gemini: {
				generate: vi.fn(async () => {
					throw new Error("vertex down");
				}),
			},
		});
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: ok }, d)),
		).toBe("internal");
		expect(d.usage.record).not.toHaveBeenCalled();
	});

	it("still answers when the usage record cannot be written, and the reservation held", async () => {
		// The slot was taken before the call and is not given back: a failing
		// usage write cannot be used to get around the daily cap.
		const d = deps({
			usage: {
				reserve: vi.fn(async () => undefined),
				release: vi.fn(async () => {}),
				record: vi.fn(async () => {
					throw new Error("firestore down");
				}),
			},
		});
		await expect(
			handleCloudAiRequest({ auth: premium, data: ok }, d),
		).resolves.toMatchObject({ text: '{"title":"Cena"}' });
		expect(d.usage.reserve).toHaveBeenCalledTimes(1);
		expect(d.usage.release).not.toHaveBeenCalled();
	});
});

describe("provider failures map to precise codes", () => {
	const failing = (error: unknown) =>
		deps({
			gemini: {
				generate: vi.fn(async () => {
					throw error;
				}),
			},
		});
	const timeout = Object.assign(new Error("timed out"), {
		name: "TimeoutError",
	});
	const cases: [string, unknown, string][] = [
		[
			"HTTP 429",
			Object.assign(new Error("quota"), { status: 429 }),
			"resource-exhausted",
		],
		[
			"RESOURCE_EXHAUSTED",
			Object.assign(new Error("q"), { status: "RESOURCE_EXHAUSTED" }),
			"resource-exhausted",
		],
		[
			"HTTP 503",
			Object.assign(new Error("down"), { status: 503 }),
			"unavailable",
		],
		[
			"UNAVAILABLE",
			Object.assign(new Error("d"), { code: "UNAVAILABLE" }),
			"unavailable",
		],
		["HTTP 504", Object.assign(new Error("d"), { status: 504 }), "unavailable"],
		["the call timeout", timeout, "unavailable"],
		["a safety block", new ModelBlockedError("SAFETY"), "failed-precondition"],
		["anything else", new Error("boom"), "internal"],
	];
	it.each(cases)("%s", async (_name, error, expected) => {
		const d = failing(error);
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: ok }, d)),
		).toBe(expected);
		expect(d.usage.release).toHaveBeenCalledTimes(1);
		expect(d.usage.record).not.toHaveBeenCalled();
	});
});

describe("payload accounting", () => {
	it("counts text in UTF-8 bytes, not characters", async () => {
		// 3-byte characters: under the cap by length, over it by bytes.
		const text = "€".repeat(Math.floor(MAX_PAYLOAD_BYTES / 3) + 1);
		expect(text.length).toBeLessThan(MAX_PAYLOAD_BYTES);
		expect(
			await code(
				handleCloudAiRequest(
					{ auth: premium, data: { parts: [{ text }] } },
					deps(),
				),
			),
		).toBe("invalid-argument");
	});

	it("counts an image by its decoded size, not its base64 length", async () => {
		// Base64 of exactly the cap in decoded bytes is under; 4/3 longer as text.
		const decoded = MAX_PAYLOAD_BYTES - 3;
		const data = Buffer.alloc(decoded).toString("base64");
		expect(data.length).toBeGreaterThan(MAX_PAYLOAD_BYTES);
		expect(
			await code(
				handleCloudAiRequest(
					{
						auth: premium,
						data: { parts: [{ inlineData: { mimeType: "image/png", data } }] },
					},
					deps(),
				),
			),
		).toBeUndefined();
	});
});

describe("retired model fallback", () => {
	const usage = {
		promptTokenCount: 1,
		candidatesTokenCount: 1,
		totalTokenCount: 2,
	};
	const FB = { model: "gemini-test-fb", price: { in: 0.5, out: 3 } };
	const configured = (
		generate: GenerateDeps["gemini"]["generate"],
		fallback: typeof FB | null = FB,
	) =>
		deps({
			gemini: { generate },
			models: {
				modelFor: vi.fn(async () => ({
					model: "gemini-old",
					price: { in: 1, out: 2 },
					...(fallback ? { fallback } : {}),
				})),
				limits: vi.fn(async (_uid: string) => ({ ...DEFAULT_LIMITS })),
			},
		});

	it("retries ONCE with the fallback on 404 and records the model that answered", async () => {
		const generate = vi
			.fn()
			.mockRejectedValueOnce(Object.assign(new Error("nf"), { status: 404 }))
			.mockResolvedValueOnce({ text: "ok", usage });
		const d = configured(generate);
		const result = await handleCloudAiRequest({ auth: premium, data: ok }, d);
		expect(generate).toHaveBeenCalledTimes(2);
		expect(generate.mock.calls[0]?.[0].model).toBe("gemini-old");
		expect(generate.mock.calls[1]?.[0].model).toBe(FB.model);
		expect(d.usage.reserve).toHaveBeenCalledTimes(1);
		expect(d.usage.record).toHaveBeenCalledWith(
			expect.objectContaining({ model: FB.model }),
		);
		expect(result.usage.model).toBe(FB.model);
		expect(result.usage.price.inputPerMillion).toBe(0.5);
		expect(d.usage.release).not.toHaveBeenCalled();
	});

	it("also recognises NOT_FOUND", async () => {
		const generate = vi
			.fn()
			.mockRejectedValueOnce({ status: "NOT_FOUND" })
			.mockResolvedValueOnce({ text: "ok", usage });
		await handleCloudAiRequest(
			{ auth: premium, data: ok },
			configured(generate),
		);
		expect(generate).toHaveBeenCalledTimes(2);
	});

	it("does not retry on other errors", async () => {
		const generate = vi
			.fn()
			.mockRejectedValue(Object.assign(new Error("x"), { status: 500 }));
		const d = configured(generate);
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: ok }, d)),
		).toBe("internal");
		expect(generate).toHaveBeenCalledTimes(1);
		expect(d.usage.release).toHaveBeenCalled();
	});

	it("does not retry when there is no fallback, and gives the slot back", async () => {
		const generate = vi.fn().mockRejectedValue({ status: 404 });
		const d = configured(generate, null);
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: ok }, d)),
		).toBe("internal");
		expect(generate).toHaveBeenCalledTimes(1);
		expect(d.usage.release).toHaveBeenCalledTimes(1);
	});

	it("gives the slot back when the retry fails too", async () => {
		const generate = vi.fn().mockRejectedValue({ status: 404 });
		const d = configured(generate);
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: ok }, d)),
		).toBe("internal");
		expect(generate).toHaveBeenCalledTimes(2);
		expect(d.usage.release).toHaveBeenCalledTimes(1);
	});
});

describe("image shrinking", () => {
	const withImage = {
		parts: [
			{ text: "mira" },
			{ inlineData: { mimeType: "image/png", data: "AAAA" } },
		],
	};

	it("sends the shrunk image to the model, text untouched", async () => {
		const d = deps({
			shrinkImage: vi.fn(async () => ({
				mimeType: "image/webp",
				data: "SMALL",
			})),
		});
		await handleCloudAiRequest({ auth: premium, data: withImage }, d);
		expect(d.gemini.generate).toHaveBeenCalledWith(
			expect.objectContaining({
				parts: [
					{ text: "mira" },
					{ inlineData: { mimeType: "image/webp", data: "SMALL" } },
				],
			}),
		);
	});

	it("refuses an unreadable image, gives the slot back and never calls the model", async () => {
		const d = deps({
			shrinkImage: vi.fn(async () => {
				throw new ImageError("bad");
			}),
		});
		expect(
			await code(handleCloudAiRequest({ auth: premium, data: withImage }, d)),
		).toBe("invalid-argument");
		expect(d.usage.release).toHaveBeenCalledTimes(1);
		expect(d.gemini.generate).not.toHaveBeenCalled();
	});

	it("does not shrink for a request the limits refuse", async () => {
		const d = deps({
			usage: {
				reserve: vi.fn(async () => "hour" as const),
				release: vi.fn(async () => {}),
				record: vi.fn(async () => {}),
			},
		});
		await code(handleCloudAiRequest({ auth: premium, data: withImage }, d));
		expect(d.shrinkImage).not.toHaveBeenCalled();
	});

	it("does not touch a text-only request", async () => {
		const d = deps();
		await handleCloudAiRequest({ auth: premium, data: ok }, d);
		expect(d.shrinkImage).not.toHaveBeenCalled();
	});
});

describe("error logging for Cloud Error Reporting", () => {
	/** Every `logger.error` call must carry an Error, so the stack is logged. */
	const loggedErrors = (spy: { mock: { calls: unknown[][] } }) =>
		spy.mock.calls.map((call) => call[1]);

	it("logs a model failure as an Error with a stack, without the request text", async () => {
		const spy = vi.spyOn(logger, "error").mockImplementation(() => {});
		const d = deps({
			gemini: {
				generate: vi.fn(async () => {
					throw "provider said: hola";
				}),
			},
		});
		await code(handleCloudAiRequest({ auth: premium, data: ok }, d));
		const [logged] = loggedErrors(spy);
		expect(logged).toBeInstanceOf(Error);
		expect((logged as Error).stack).toBeTruthy();
		expect(JSON.stringify(spy.mock.calls)).not.toContain("hola");
		spy.mockRestore();
	});

	it("logs a failed slot release and a failed usage record as Errors", async () => {
		const spy = vi.spyOn(logger, "error").mockImplementation(() => {});
		const failing = vi.fn(async () => {
			throw new Error("firestore down");
		});
		await handleCloudAiRequest(
			{ auth: premium, data: ok },
			deps({
				usage: {
					reserve: vi.fn(async () => undefined),
					release: failing,
					record: failing,
				},
			}),
		);
		expect(loggedErrors(spy)).toHaveLength(1);
		expect(loggedErrors(spy)[0]).toBeInstanceOf(Error);

		spy.mockClear();
		await code(
			handleCloudAiRequest(
				{ auth: premium, data: ok },
				deps({
					gemini: {
						generate: vi.fn(async () => {
							throw new Error("model down");
						}),
					},
					usage: {
						reserve: vi.fn(async () => undefined),
						release: failing,
						record: failing,
					},
				}),
			),
		);
		expect(loggedErrors(spy)).toHaveLength(2);
		for (const logged of loggedErrors(spy))
			expect(logged).toBeInstanceOf(Error);
		spy.mockRestore();
	});
});
