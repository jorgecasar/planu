import { describe, expect, it, type Mock, vi } from "vitest";
import { DEFAULT_LIMITS } from "./cloud-ai-limits.js";
import {
	createRemoteConfigModelSource,
	type ServerTemplateLike,
} from "./remote-config-model.js";

const warn = vi.hoisted(() => vi.fn());
vi.mock("firebase-functions", () => ({ logger: { warn } }));

const CATALOG = JSON.stringify({
	"gemini-test-a": { in: 0.25, out: 1.5 },
	"gemini-test-b": { in: 2, out: 12 },
});

interface Params {
	model?: (uid: string) => string;
	fallback?: string;
	catalog?: string;
	limits?: string | ((uid: string) => string);
}

/** Fake template: the chosen model is a pure function of the uid, like a percent split. */
function fakeTemplate(
	params: Params = {},
	load: () => Promise<void> = async () => {},
) {
	const model = params.model ?? (() => "gemini-test-a");
	const template: {
		load: Mock<() => Promise<void>>;
		evaluate: Mock<ServerTemplateLike["evaluate"]>;
	} = {
		load: vi.fn(load),
		evaluate: vi.fn(({ randomizationId, uid }) => ({
			getString: (key: string) =>
				key === "cloud_ai_limits"
					? typeof params.limits === "function"
						? params.limits(uid)
						: (params.limits ?? "")
					: key === "cloud_ai_models"
						? (params.catalog ?? CATALOG)
						: key === "cloud_ai_fallback_model"
							? (params.fallback ?? "gemini-test-a")
							: model(randomizationId),
		})),
	};
	return template;
}

function setup(template: ServerTemplateLike, extra = {}) {
	let t = 1_000_000;
	const source = createRemoteConfigModelSource({
		template,
		now: () => t,
		...extra,
	});
	return { source, advance: (ms: number) => (t += ms) };
}

const A = { model: "gemini-test-a", price: { in: 0.25, out: 1.5 } };
const B = { model: "gemini-test-b", price: { in: 2, out: 12 } };

describe("remote config model source", () => {
	it("evaluates with the uid as randomization id and returns the plan", async () => {
		const template = fakeTemplate({ model: () => "gemini-test-b" });
		const { source } = setup(template);
		expect(await source.modelFor("u1")).toEqual({ ...B, fallback: A });
		expect(template.evaluate).toHaveBeenCalledWith({
			randomizationId: "u1",
			uid: "u1",
		});
	});

	it("gives the same user the same model every time", async () => {
		const { source } = setup(
			fakeTemplate({
				model: (uid) => (uid === "a" ? "gemini-test-b" : "gemini-test-a"),
			}),
		);
		const first = await source.modelFor("a");
		for (let i = 0; i < 5; i++)
			expect(await source.modelFor("a")).toEqual(first);
		expect((await source.modelFor("b"))?.model).toBe("gemini-test-a");
	});

	it("never lets a model outside the catalog through; the fallback takes over", async () => {
		const { source } = setup(fakeTemplate({ model: () => "gemini-evil" }));
		expect(await source.modelFor("u1")).toEqual(A);
	});

	it("has no model when nothing valid is configured, and warns without user data", async () => {
		warn.mockClear();
		const { source } = setup(
			fakeTemplate({ model: () => "gemini-evil", fallback: "gemini-evil2" }),
		);
		expect(await source.modelFor("secret-uid")).toBeUndefined();
		expect(await source.modelFor("secret-uid")).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-uid");
	});

	it("has no model when the catalog is invalid", async () => {
		const { source } = setup(fakeTemplate({ catalog: "{" }));
		expect(await source.modelFor("u1")).toBeUndefined();
	});

	it("loads once and refreshes at most every 5 minutes", async () => {
		const template = fakeTemplate();
		const { source, advance } = setup(template);
		await source.modelFor("u1");
		await source.modelFor("u2");
		advance(4 * 60_000);
		await source.modelFor("u3");
		expect(template.load).toHaveBeenCalledTimes(1);
		advance(61_000);
		await source.modelFor("u4");
		expect(template.load).toHaveBeenCalledTimes(2);
	});

	it("has no model and warns when the first load fails", async () => {
		warn.mockClear();
		const template = fakeTemplate({}, async () => {
			throw new Error("PERMISSION_DENIED");
		});
		const { source } = setup(template);
		expect(await source.modelFor("secret-uid")).toBeUndefined();
		expect(template.evaluate).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-uid");
	});

	it("does not hammer a failing API: retries after a minute, warns once a minute", async () => {
		warn.mockClear();
		const template = fakeTemplate({}, async () => {
			throw new Error("down");
		});
		const { source, advance } = setup(template);
		for (let i = 0; i < 5; i++) await source.modelFor("u");
		expect(template.load).toHaveBeenCalledTimes(1);
		advance(61_000);
		await source.modelFor("u");
		expect(template.load).toHaveBeenCalledTimes(2);
		expect(warn).toHaveBeenCalledTimes(2);
	});

	it("keeps serving the last good template when a refresh fails", async () => {
		let fail = false;
		const template = fakeTemplate(
			{ model: () => "gemini-test-b" },
			async () => {
				if (fail) throw new Error("boom");
			},
		);
		const { source, advance } = setup(template);
		await source.modelFor("u");
		fail = true;
		advance(6 * 60_000);
		expect((await source.modelFor("u"))?.model).toBe("gemini-test-b");
	});

	it("gives up on a load that hangs after the timeout", async () => {
		vi.useFakeTimers();
		try {
			const template = fakeTemplate({}, () => new Promise(() => {}));
			const { source } = setup(template, { loadTimeoutMs: 2_000 });
			const answer = source.modelFor("u");
			await vi.advanceTimersByTimeAsync(2_001);
			expect(await answer).toBeUndefined();
		} finally {
			vi.useRealTimers();
		}
	});

	it("has no model when evaluation throws", async () => {
		const template = fakeTemplate();
		template.evaluate.mockImplementation(() => {
			throw new Error("bad template");
		});
		const { source } = setup(template);
		expect(await source.modelFor("u")).toBeUndefined();
	});
});

describe("remote config limits", () => {
	it("reads the per-window limits from the template", async () => {
		const { source } = setup(
			fakeTemplate({ limits: '{"hour":2,"day":5,"week":9,"month":20}' }),
		);
		expect(await source.limits("u1")).toEqual({
			hour: 2,
			day: 5,
			week: 9,
			month: 20,
		});
	});

	it("falls back to the safe defaults, never to no limit", async () => {
		// No parameter at all.
		expect(await setup(fakeTemplate()).source.limits("u1")).toEqual(
			DEFAULT_LIMITS,
		);
		// Remote Config unreadable.
		const down = fakeTemplate({}, async () => {
			throw new Error("down");
		});
		expect(await setup(down).source.limits("u1")).toEqual(DEFAULT_LIMITS);
	});

	it("evaluates the limits for the requesting account, so one account can have its own", async () => {
		const template = fakeTemplate({
			limits: (uid) =>
				uid === "vip"
					? '{"day":500}'
					: '{"hour":2,"day":5,"week":9,"month":20}',
		});
		const { source } = setup(template);
		expect((await source.limits("vip")).day).toBe(500);
		expect((await source.limits("other")).day).toBe(5);
		expect(template.evaluate).toHaveBeenCalledWith({
			randomizationId: "vip",
			uid: "vip",
		});
	});
});
