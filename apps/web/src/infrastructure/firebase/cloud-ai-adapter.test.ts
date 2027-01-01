import type { FirebaseApp } from "firebase/app";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { PageReadErrorReason } from "../../domain/page-read-error.js";
import { infoUrlKey, type SuggestedInfo } from "../../domain/suggested-info.js";

class FakeTimestamp {
	constructor(private readonly d: Date) {}
	toDate = () => this.d;
}
const snap = (data?: Record<string, unknown>) => ({
	exists: (): boolean => !!data,
	data: () => data,
});
const getFirestore = vi.fn((..._args: unknown[]) => ({ name: "planu-db" }));
const doc = vi.fn((_db: unknown, ...segs: string[]) => ({
	path: segs.join("/"),
}));
const getDoc = vi.fn(async (_ref: unknown) => snap());

const initializeAppCheck = vi.fn();
const ReCaptchaEnterpriseProvider = vi.fn(function (
	this: { key: string },
	key,
) {
	this.key = key;
});
const callable = vi.fn(async (_data: unknown) => ({
	data: {
		text: "{}",
		usage: {
			model: "gemini-2.5-flash-lite",
			promptTokenCount: 1,
			candidatesTokenCount: 2,
			totalTokenCount: 3,
		},
	},
}));
const httpsCallable = vi.fn((..._args: unknown[]) => callable);
const getFunctions = vi.fn((..._args: unknown[]) => ({}));

vi.mock("firebase/app-check", () => ({
	initializeAppCheck,
	ReCaptchaEnterpriseProvider,
}));
let functionsFactoryCalls = 0;
vi.mock("firebase/functions", () => {
	functionsFactoryCalls++;
	return { getFunctions, httpsCallable };
});
vi.mock("firebase/firestore", () => ({
	getFirestore,
	doc,
	getDoc,
	Timestamp: FakeTimestamp,
}));
vi.mock("../config.js", () => ({
	APP_CHECK_SITE_KEY: "6Lfake-site-key",
	DATABASE_ID: "planu",
	localBackends: () => true,
}));

const cloudAiModule = await import("./cloud-ai-adapter.js");
const functionsLoadedOnModuleImport = functionsFactoryCalls;
const { createCloudAiAdapter } = cloudAiModule;
const { CloudAiError } = await import("../../application/ports/cloud-ai.js");

const app = { name: "[DEFAULT]" } as FirebaseApp;
const input = { parts: [{ text: "hola" }], responseSchema: { type: "object" } };

beforeEach(() => {
	initializeAppCheck.mockClear();
	ReCaptchaEnterpriseProvider.mockClear();
	callable.mockClear();
	getFunctions.mockClear();
	httpsCallable.mockClear();
	getFirestore.mockClear();
	doc.mockClear();
	getDoc.mockReset();
	getDoc.mockResolvedValue(snap());
});

test("App Check is started before the call, with the project's public key", async () => {
	await createCloudAiAdapter(app).generate(input);

	expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith("6Lfake-site-key");
	expect(initializeAppCheck).toHaveBeenCalledWith(
		app,
		expect.objectContaining({ isTokenAutoRefreshEnabled: true }),
	);
	expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
		callable.mock.invocationCallOrder[0] ?? 0,
	);
});

test("calls generateWithCloudAi in europe-west1 and returns what it answers", async () => {
	const result = await createCloudAiAdapter({
		name: "r",
	} as FirebaseApp).generate(input);

	expect(getFunctions).toHaveBeenCalledWith(expect.anything(), "europe-west1");
	expect(httpsCallable).toHaveBeenCalledWith(
		expect.anything(),
		"generateWithCloudAi",
	);
	expect(callable).toHaveBeenCalledWith({
		parts: input.parts,
		responseSchema: input.responseSchema,
	});
	expect(result.text).toBe("{}");
	expect(result.usage.totalTokenCount).toBe(3);
});

test("no schema is sent when none is given", async () => {
	await createCloudAiAdapter({ name: "s" } as FirebaseApp).generate({
		parts: input.parts,
	});
	expect(callable).toHaveBeenCalledWith({ parts: input.parts });
});

test("App Check is started once for concurrent calls and reused afterwards", async () => {
	let initialized = false;
	initializeAppCheck.mockImplementationOnce(() => {
		initialized = true;
	});
	const seen: boolean[] = [];
	callable.mockImplementation(async () => {
		seen.push(initialized);
		return { data: { text: "", usage: {} as never } };
	});
	const adapter = createCloudAiAdapter({ name: "concurrent" } as FirebaseApp);

	await Promise.all([adapter.generate(input), adapter.generate(input)]);
	await adapter.generate(input);

	expect(initializeAppCheck).toHaveBeenCalledTimes(1);
	expect(seen).toEqual([true, true, true]);
});

test("if starting App Check fails it can be retried", async () => {
	initializeAppCheck.mockImplementationOnce(() => {
		throw new Error("recaptcha unavailable");
	});
	const adapter = createCloudAiAdapter({ name: "retry" } as FirebaseApp);

	await expect(adapter.generate(input)).rejects.toMatchObject({
		cause: { message: "recaptcha unavailable" },
	});
	await expect(adapter.generate(input)).resolves.toBeDefined();
	expect(initializeAppCheck).toHaveBeenCalledTimes(2);
});

test("without a site key the cloud stays closed: fail closed, no unattested call", async () => {
	callable.mockClear();
	const adapter = createCloudAiAdapter({ name: "nokey" } as FirebaseApp, "");

	await expect(adapter.generate(input)).rejects.toMatchObject({
		reason: "app-check",
		cause: { message: expect.stringMatching(/App Check/) },
	});
	expect(callable).not.toHaveBeenCalled();
});

test.each([
	["functions/unauthenticated", "signed-out"],
	["functions/permission-denied", "not-allowed"],
	["functions/resource-exhausted", "daily-cap"],
	["functions/invalid-argument", "too-large"],
	["functions/internal", "service"],
])(
	"a %s failure keeps the original error and carries reason %s",
	async (code, reason) => {
		const original = Object.assign(new Error("server said no"), { code });
		callable.mockRejectedValueOnce(original);

		const error = await createCloudAiAdapter({
			name: `r-${code}`,
		} as FirebaseApp)
			.generate(input)
			.catch((e: unknown) => e);

		expect(error).toBeInstanceOf(CloudAiError);
		expect(error).toMatchObject({ reason, cause: original });
	},
);

test("a failed fetch while offline is reported as offline", async () => {
	const original = new TypeError("Failed to fetch");
	callable.mockRejectedValueOnce(original);
	vi.stubGlobal("navigator", { onLine: false });
	try {
		const error = await createCloudAiAdapter({ name: "off" } as FirebaseApp)
			.generate(input)
			.catch((e: unknown) => e);
		expect(error).toMatchObject({ reason: "offline", cause: original });
	} finally {
		vi.unstubAllGlobals();
	}
});

test.each([
	["functions/internal", true],
	["functions/unavailable", true],
	["functions/unknown", true],
	["functions/resource-exhausted", false],
	["functions/permission-denied", false],
	["functions/failed-precondition", false],
	["functions/unauthenticated", false],
])("reports %s to the error reporter: %s", async (code, reported) => {
	const reporter = { report: vi.fn() };
	callable.mockRejectedValueOnce(Object.assign(new Error("x"), { code }));

	await createCloudAiAdapter(
		{ name: `rep-${code}` } as FirebaseApp,
		"6Lfake-site-key",
		reporter,
	)
		.generate(input)
		.catch(() => {});

	if (reported)
		expect(reporter.report).toHaveBeenCalledWith(expect.any(Error), "cloud-ai");
	else expect(reporter.report).not.toHaveBeenCalled();
});

type SuggestedInfoFactory = (
	app: FirebaseApp,
	siteKey?: string,
) => {
	readCached(infoUrl: string): Promise<SuggestedInfo | null>;
	requestGeneration(eventId: string): Promise<void>;
};
const suggestedInfoFactory = (
	cloudAiModule as { createSuggestedInfoAdapter?: SuggestedInfoFactory }
).createSuggestedInfoAdapter;
const fakeApp = (name: string) => ({ name }) as FirebaseApp;

describe("createSuggestedInfoAdapter (HU-858)", () => {
	const rawUrl = "  HTTPS://Example.COM:443/festival/2026/?utm_source=ig#top ";
	const canonicalUrl = "https://example.com/festival/2026";
	const updatedAt = new Date("2026-12-24T10:00:00.000Z");
	const future = new Date(Date.now() + 86_400_000);
	const expired = new Date(Date.now() - 60_000);
	const base = {
		infoUrl: canonicalUrl,
		links: [{ label: "Tickets", url: "https://tickets.example/festival" }],
		sources: [{ title: "Official", url: canonicalUrl }],
		updatedAt,
	};
	const stored = (key: string, expiresAt: Date) => ({
		...base,
		infoUrlKey: key,
		updatedAt: new FakeTimestamp(updatedAt),
		expiresAt: new FakeTimestamp(expiresAt),
	});

	test("readCached reads suggestedInfo/{infoUrlKey} from planu and validates it", async () => {
		expect(typeof suggestedInfoFactory).toBe("function");
		if (!suggestedInfoFactory) return;
		const key = (await infoUrlKey(rawUrl)) as string;
		getDoc.mockResolvedValueOnce(snap(stored(key, future)));
		const freshApp = fakeApp("suggested-hit");
		const result = await suggestedInfoFactory(freshApp).readCached(rawUrl);
		expect(getFirestore).toHaveBeenCalledWith(freshApp, "planu");
		expect(getDoc).toHaveBeenCalledWith({ path: `suggestedInfo/${key}` });
		expect(result).toEqual({ ...base, infoUrlKey: key, expiresAt: future });
		expect(getFunctions).not.toHaveBeenCalled();
	});

	test("readCached returns null for invalid URL, absent, invalid schema, or expired entry", async () => {
		expect(typeof suggestedInfoFactory).toBe("function");
		if (!suggestedInfoFactory) return;
		const key = (await infoUrlKey(canonicalUrl)) as string;
		const adapter = suggestedInfoFactory(fakeApp("suggested-miss"));
		await expect(adapter.readCached("javascript:alert(1)")).resolves.toBeNull();
		expect(getFirestore).not.toHaveBeenCalled();
		expect(getDoc).not.toHaveBeenCalled();
		await expect(adapter.readCached(canonicalUrl)).resolves.toBeNull();
		getDoc.mockResolvedValueOnce(
			snap({ ...stored(key, future), userId: "MARKER_USER_HU858" }),
		);
		await expect(adapter.readCached(canonicalUrl)).resolves.toBeNull();
		getDoc.mockResolvedValueOnce(snap(stored(key, expired)));
		await expect(adapter.readCached(canonicalUrl)).resolves.toBeNull();
	});

	test("requestGeneration starts App Check and calls suggestEventInfo in europe-west1", async () => {
		expect(typeof suggestedInfoFactory).toBe("function");
		if (!suggestedInfoFactory) return;
		const freshApp = fakeApp("suggested-gen");
		await suggestedInfoFactory(freshApp).requestGeneration(
			"MARKER_EVENT_HU858",
		);
		expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
			callable.mock.invocationCallOrder[0] ?? 0,
		);
		expect(getFunctions).toHaveBeenCalledWith(freshApp, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"suggestEventInfo",
		);
		expect(callable).toHaveBeenCalledWith({ eventId: "MARKER_EVENT_HU858" });
		expect(getFirestore).not.toHaveBeenCalled();
	});

	test("requestGeneration fails closed without site key and propagates callable errors", async () => {
		expect(typeof suggestedInfoFactory).toBe("function");
		if (!suggestedInfoFactory) return;
		await expect(
			suggestedInfoFactory(fakeApp("suggested-nokey"), "").requestGeneration(
				"MARKER_EVENT_HU858",
			),
		).rejects.toThrow(/App Check/);
		expect(callable).not.toHaveBeenCalled();
		const boom = Object.assign(new Error("MARKER_ERR_HU858"), {
			code: "functions/permission-denied",
		});
		callable.mockRejectedValueOnce(boom);
		await expect(
			suggestedInfoFactory(fakeApp("suggested-err")).requestGeneration(
				"MARKER_EVENT_HU858",
			),
		).rejects.toBe(boom);
	});
});

type PageContent = { url: string; title: string; text: string };
type PageReaderFactory = (
	app: FirebaseApp,
	siteKey?: string,
) => {
	read(url: string): Promise<PageContent>;
};
type PageReadErrorCtor = new (
	reason: PageReadErrorReason,
	options: { cause: unknown },
) => Error & { readonly reason: PageReadErrorReason };

const pageReaderFactory = (
	cloudAiModule as { createPageReaderAdapter?: PageReaderFactory }
).createPageReaderAdapter;
const PAGE_READER_PORT = "../../application/ports/page-reader.ts";

async function loadPageReaderPort(): Promise<{
	PageReadError?: PageReadErrorCtor;
	pageReaderContext?: unknown;
}> {
	try {
		return (await import(/* @vite-ignore */ PAGE_READER_PORT)) as {
			PageReadError?: PageReadErrorCtor;
			pageReaderContext?: unknown;
		};
	} catch {
		return {};
	}
}

describe("createPageReaderAdapter (HU-931)", () => {
	test("page-reader port exports PageReadError (preserving reason and cause) and pageReaderContext", async () => {
		const { PageReadError, pageReaderContext } = await loadPageReaderPort();
		expect(PageReadError).toBeDefined();
		expect(pageReaderContext).toBeDefined();
		if (!PageReadError) return;

		const cause = new Error("MARKER_CAUSE_HU931");
		const error = new PageReadError("timeout", { cause });

		expect(error).toBeInstanceOf(Error);
		expect(error).toBeInstanceOf(PageReadError);
		expect(error.name).toBe("PageReadError");
		expect(error.reason).toBe("timeout");
		expect(error.cause).toBe(cause);
		expect(error.message).toContain("timeout");
	});

	test("defers firebase/functions and does not start App Check before read() is called", () => {
		expect(functionsLoadedOnModuleImport).toBe(0);
		expect(typeof pageReaderFactory).toBe("function");
		if (!pageReaderFactory) return;

		pageReaderFactory(fakeApp("page-lazy"));

		expect(initializeAppCheck).not.toHaveBeenCalled();
		expect(getFunctions).not.toHaveBeenCalled();
		expect(httpsCallable).not.toHaveBeenCalled();
		expect(callable).not.toHaveBeenCalled();
	});

	test("read starts App Check first, calls readPageFromUrl in europe-west1, and returns the page content", async () => {
		expect(typeof pageReaderFactory).toBe("function");
		if (!pageReaderFactory) return;

		const page: PageContent = {
			url: "https://example.com/final",
			title: "MARKER_TITLE_HU931",
			text: "MARKER_TEXT_HU931",
		};
		callable.mockResolvedValueOnce({ data: page } as never);

		const freshApp = fakeApp("page-ok");
		const result = await pageReaderFactory(freshApp).read(
			"https://example.com/short",
		);

		expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith("6Lfake-site-key");
		expect(initializeAppCheck).toHaveBeenCalledWith(
			freshApp,
			expect.objectContaining({ isTokenAutoRefreshEnabled: true }),
		);
		expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
			callable.mock.invocationCallOrder[0] ?? 0,
		);
		expect(getFunctions).toHaveBeenCalledWith(freshApp, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"readPageFromUrl",
		);
		expect(callable).toHaveBeenCalledWith({
			url: "https://example.com/short",
		});
		expect(result).toEqual(page);
	});

	test("read fails closed with PageReadError(app-check) without a site key and never calls Functions", async () => {
		const { PageReadError } = await loadPageReaderPort();
		expect(PageReadError).toBeDefined();
		expect(typeof pageReaderFactory).toBe("function");
		if (!PageReadError || !pageReaderFactory) return;

		const error = await pageReaderFactory(fakeApp("page-nokey"), "")
			.read("https://example.com/event")
			.catch((e: unknown) => e);

		expect(error).toBeInstanceOf(PageReadError);
		expect(error).toMatchObject({
			name: "PageReadError",
			reason: "app-check",
			cause: { message: expect.stringMatching(/App Check/) },
		});
		expect(getFunctions).not.toHaveBeenCalled();
		expect(httpsCallable).not.toHaveBeenCalled();
		expect(callable).not.toHaveBeenCalled();
	});

	test.each<[string, unknown, PageReadErrorReason]>([
		["functions/invalid-argument", { reason: "invalid-url" }, "invalid-url"],
		[
			"functions/invalid-argument",
			{ reason: "blocked-address" },
			"blocked-address",
		],
		["functions/failed-precondition", { reason: "too-large" }, "too-large"],
		["functions/failed-precondition", { reason: "unreadable" }, "unreadable"],
		["functions/deadline-exceeded", { reason: "timeout" }, "timeout"],
		["functions/unauthenticated", undefined, "signed-out"],
		["functions/resource-exhausted", undefined, "rate-limited"],
		["functions/internal", undefined, "service"],
		["functions/unavailable", undefined, "service"],
	])(
		"read wraps %s (%j) in PageReadError with reason %s and preserves cause",
		async (code, details, reason) => {
			const { PageReadError } = await loadPageReaderPort();
			expect(PageReadError).toBeDefined();
			expect(typeof pageReaderFactory).toBe("function");
			if (!PageReadError || !pageReaderFactory) return;

			const original = Object.assign(new Error("MARKER_ERR_HU931"), {
				code,
				...(details !== undefined ? { details } : {}),
			});
			callable.mockRejectedValueOnce(original);

			const error = await pageReaderFactory(fakeApp(`page-${code}-${reason}`))
				.read("https://example.com/event")
				.catch((e: unknown) => e);

			expect(error).toBeInstanceOf(PageReadError);
			expect(error).toMatchObject({
				name: "PageReadError",
				reason,
				cause: original,
			});
		},
	);

	test("read wraps a failed fetch while offline in PageReadError(offline) keeping cause", async () => {
		const { PageReadError } = await loadPageReaderPort();
		expect(PageReadError).toBeDefined();
		expect(typeof pageReaderFactory).toBe("function");
		if (!PageReadError || !pageReaderFactory) return;

		const original = new TypeError("Failed to fetch");
		callable.mockRejectedValueOnce(original);
		vi.stubGlobal("navigator", { onLine: false });
		try {
			const error = await pageReaderFactory(fakeApp("page-offline"))
				.read("https://example.com/event")
				.catch((e: unknown) => e);

			expect(error).toBeInstanceOf(PageReadError);
			expect(error).toMatchObject({
				name: "PageReadError",
				reason: "offline",
				cause: original,
			});
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

type ReportProblemAdapterPayload =
	| {
			type: "problem";
			answers: { action: string; actual: string; expected: string };
			browser: string;
			screenSize: string;
			language: string;
	  }
	| {
			type: "idea";
			answers: { goal: string; reason: string; done?: string };
			browser: string;
			screenSize: string;
			language: string;
	  };

type ReportProblemAdapter = {
	send(
		payload: ReportProblemAdapterPayload,
	): Promise<{ kind: "ok" } | { kind: "limit-reached" }>;
};

type ReportProblemAdapterFactory = (
	app: FirebaseApp,
	siteKey?: string,
) => ReportProblemAdapter;

const REPORT_PROBLEM_PORT = "../../application/ports/report-problem.js";

describe("createReportProblemAdapter (HU-1358)", () => {
	const problemPayload: ReportProblemAdapterPayload = {
		type: "problem",
		answers: {
			action: "MARKER_ACTION_HU1358",
			actual: "MARKER_ACTUAL_HU1358",
			expected: "MARKER_EXPECTED_HU1358",
		},
		browser: "MARKER_BROWSER_HU1358",
		screenSize: "1280 × 800",
		language: "es",
	};

	const ideaPayload: ReportProblemAdapterPayload = {
		type: "idea",
		answers: {
			goal: "MARKER_GOAL_HU1358",
			reason: "MARKER_REASON_HU1358",
		},
		browser: "MARKER_BROWSER_HU1358",
		screenSize: "1280 × 800",
		language: "en",
	};

	test("report-problem port exports reportProblemContext", async () => {
		let portModule: Record<string, unknown> | undefined;
		try {
			portModule = (await import(
				/* @vite-ignore */ REPORT_PROBLEM_PORT
			)) as Record<string, unknown>;
		} catch {
			portModule = undefined;
		}
		expect(portModule).toBeDefined();
		expect(portModule).toHaveProperty("reportProblemContext");
	});

	test("defers firebase/functions and does not start App Check before send() is called", () => {
		expect(functionsLoadedOnModuleImport).toBe(0);
		expect(cloudAiModule).toHaveProperty("createReportProblemAdapter");
		const factory = (
			cloudAiModule as unknown as {
				createReportProblemAdapter?: ReportProblemAdapterFactory;
			}
		).createReportProblemAdapter;
		if (!factory) return;

		factory(fakeApp("report-lazy"));

		expect(initializeAppCheck).not.toHaveBeenCalled();
		expect(getFunctions).not.toHaveBeenCalled();
		expect(httpsCallable).not.toHaveBeenCalled();
		expect(callable).not.toHaveBeenCalled();
	});

	test("send starts App Check first, calls reportProblem in europe-west1, and returns ok", async () => {
		expect(cloudAiModule).toHaveProperty("createReportProblemAdapter");
		const factory = (
			cloudAiModule as unknown as {
				createReportProblemAdapter?: ReportProblemAdapterFactory;
			}
		).createReportProblemAdapter;
		if (!factory) return;

		callable.mockResolvedValueOnce({ data: { ok: true } } as never);
		const freshApp = fakeApp("report-ok");

		const result = await factory(freshApp).send(problemPayload);

		expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith("6Lfake-site-key");
		expect(initializeAppCheck).toHaveBeenCalledWith(
			freshApp,
			expect.objectContaining({ isTokenAutoRefreshEnabled: true }),
		);
		expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
			callable.mock.invocationCallOrder[0] ?? 0,
		);
		expect(getFunctions).toHaveBeenCalledWith(freshApp, "europe-west1");
		expect(httpsCallable).toHaveBeenCalledWith(
			expect.anything(),
			"reportProblem",
		);
		expect(callable).toHaveBeenCalledWith(problemPayload);
		expect(result).toEqual({ kind: "ok" });
	});

	test("send returns limit-reached when reportProblem rejects with resource-exhausted", async () => {
		expect(cloudAiModule).toHaveProperty("createReportProblemAdapter");
		const factory = (
			cloudAiModule as unknown as {
				createReportProblemAdapter?: ReportProblemAdapterFactory;
			}
		).createReportProblemAdapter;
		if (!factory) return;

		callable.mockRejectedValueOnce(
			Object.assign(new Error("Daily report limit reached"), {
				code: "functions/resource-exhausted",
			}),
		);

		const result = await factory(fakeApp("report-limit")).send(ideaPayload);

		expect(result).toEqual({ kind: "limit-reached" });
	});

	test("send rejects when reportProblem fails with another error", async () => {
		expect(cloudAiModule).toHaveProperty("createReportProblemAdapter");
		const factory = (
			cloudAiModule as unknown as {
				createReportProblemAdapter?: ReportProblemAdapterFactory;
			}
		).createReportProblemAdapter;
		if (!factory) return;

		const cause = Object.assign(new Error("MARKER_UNAVAILABLE_HU1358"), {
			code: "functions/unavailable",
		});
		callable.mockRejectedValueOnce(cause);

		await expect(
			factory(fakeApp("report-fail")).send(problemPayload),
		).rejects.toThrow("MARKER_UNAVAILABLE_HU1358");
	});
});
