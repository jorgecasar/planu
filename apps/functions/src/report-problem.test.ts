import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HttpsError } from "firebase-functions/v2/https";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface RateLimitStore {
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
}

interface ReportProblemDeps {
	store: RateLimitStore;
	token: string;
	fetch: typeof globalThis.fetch;
	now: Date;
}

interface Module {
	handleReportProblem: (
		call: unknown,
		deps: ReportProblemDeps,
	) => Promise<{ ok: true }>;
}

// Typed as `string`, so typecheck does not depend on the module existing yet.
const MODULE_PATH: string = "./report-problem.js";
const REPO_ISSUES_URL =
	"https://api.github.com/repos/jorgecasar/planu-reports/issues";

const CALLER_UID = "MARKER_CALLER_UID_HU1352";
const CALLER_EMAIL = "marker.reporter@example.com";
const CALLER_NAME = "MARKER_REPORTER_NAME";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1352";
const NOW = new Date("2026-12-26T10:00:00.000Z");
const NEXT_DAY = new Date("2026-12-27T00:00:01.000Z");

const VALID_PROBLEM_DATA = {
	type: "problem",
	answers: {
		action: "MARKER_ACTION_SAVING_PLAN",
		actual: "MARKER_ACTUAL_NOTHING_SAVED",
		expected: "MARKER_EXPECTED_PLAN_SAVED",
	},
	browser: "Mozilla/5.0 MarkerBrowser/1.0",
	screenSize: "390 x 844",
	language: "es-ES",
};

const VALID_IDEA_DATA = {
	type: "idea",
	answers: {
		goal: "MARKER_GOAL_DUPLICATE_PLAN",
		reason: "MARKER_REASON_SAVE_TIME",
		done: "MARKER_DONE_COPY_BUTTON",
	},
	browser: "Mozilla/5.0 MarkerBrowser/1.0",
	screenSize: "1440 x 900",
	language: "en-US",
};

const authedCall = (
	data: unknown,
	uid = CALLER_UID,
	token: Record<string, unknown> = {
		email_verified: true,
		email: CALLER_EMAIL,
		name: CALLER_NAME,
	},
) => ({
	auth: { uid, token },
	data,
});

async function loadModule(): Promise<Module> {
	return (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
}

async function captureError(
	promise: Promise<unknown>,
): Promise<{ code: string; message: string } | undefined> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof HttpsError) {
			return { code: error.code, message: error.message };
		}
		return {
			code: "other",
			message: error instanceof Error ? error.message : String(error),
		};
	}
	return undefined;
}

interface ParsedGithubCall {
	url: string;
	method: string;
	authorization: string;
	title: string;
	body: string;
	labels: string[];
	rawBody: string;
}

function parseGithubCall(
	fetchMock: ReturnType<typeof createFetchMock>,
	index = 0,
): ParsedGithubCall {
	const call = fetchMock.mock.calls[index];
	const input = call?.[0];
	const init = call?.[1];
	const url =
		typeof input === "string"
			? input
			: input instanceof URL
				? input.toString()
				: (input?.url ?? "");
	const headers = new Headers(init?.headers);
	const rawBody = typeof init?.body === "string" ? init.body : "";
	const parsed = rawBody
		? (JSON.parse(rawBody) as {
				title?: string;
				body?: string;
				labels?: string[];
			})
		: {};
	return {
		url,
		method: (init?.method ?? "GET").toUpperCase(),
		authorization: headers.get("authorization") ?? "",
		title: typeof parsed.title === "string" ? parsed.title : "",
		body: typeof parsed.body === "string" ? parsed.body : "",
		labels: Array.isArray(parsed.labels) ? parsed.labels : [],
		rawBody,
	};
}

/**
 * Parses CommonMark fenced code blocks (backtick or tilde) line by line and
 * returns which target snippets appear outside any fenced block, plus whether
 * all opened fences are closed.
 */
function inspectFencing(
	markdown: string,
	snippets: string[],
): { outsideFence: string[]; unclosedFence: boolean } {
	const lines = markdown.split(/\r?\n/);
	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;
	const outsideFence: string[] = [];

	for (const line of lines) {
		if (fenceChar === null) {
			const backtickOpen = /^[ ]{0,3}(`{3,})[^`]*$/.exec(line);
			const tildeOpen = /^[ ]{0,3}(~{3,}).*$/.exec(line);
			if (backtickOpen?.[1]) {
				fenceChar = "`";
				fenceLen = backtickOpen[1].length;
				continue;
			}
			if (tildeOpen?.[1]) {
				fenceChar = "~";
				fenceLen = tildeOpen[1].length;
				continue;
			}
			for (const snippet of snippets) {
				if (line.includes(snippet)) outsideFence.push(snippet);
			}
		} else {
			const closePattern = new RegExp(
				`^[ ]{0,3}${fenceChar}{${fenceLen},}[ ]*$`,
			);
			if (closePattern.test(line)) {
				fenceChar = null;
				fenceLen = 0;
			}
		}
	}

	return { outsideFence, unclosedFence: fenceChar !== null };
}

function createRateLimitStore() {
	const counts = new Map<string, number>();
	const calls: Array<{ key: string; cap: number; expiresAt: Date }> = [];
	const reserve = vi.fn(
		async (key: string, cap: number, expiresAt: Date): Promise<boolean> => {
			calls.push({ key, cap, expiresAt });
			const current = counts.get(key) ?? 0;
			if (current >= cap) return false;
			counts.set(key, current + 1);
			return true;
		},
	);
	return { reserve, counts, calls };
}

function createFetchMock() {
	return vi.fn<typeof globalThis.fetch>(
		async () =>
			new Response(JSON.stringify({ number: 1 }), {
				status: 201,
				headers: { "content-type": "application/json" },
			}),
	);
}

const authMocks = vi.hoisted(() => ({
	getUser: vi.fn(async (uid: string) => ({
		uid,
		disabled: false,
		displayName: CALLER_NAME,
		email: CALLER_EMAIL,
	})),
}));

const loggerMocks = vi.hoisted(() => ({
	info: vi.fn(),
	warn: vi.fn(),
	error: vi.fn(),
	debug: vi.fn(),
	log: vi.fn(),
}));

vi.mock("firebase-admin/auth", async (orig) => ({
	...(await orig<object>()),
	getAuth: vi.fn(() => ({ getUser: authMocks.getUser })),
}));

vi.mock("firebase-functions", async (orig) => ({
	...(await orig<object>()),
	logger: loggerMocks,
}));

beforeEach(() => {
	authMocks.getUser.mockReset();
	authMocks.getUser.mockImplementation(async (uid: string) => ({
		uid,
		disabled: false,
		displayName: CALLER_NAME,
		email: CALLER_EMAIL,
	}));
	loggerMocks.info.mockReset();
	loggerMocks.warn.mockReset();
	loggerMocks.error.mockReset();
	loggerMocks.debug.mockReset();
	loggerMocks.log.mockReset();
});

describe("HU-1352 reportProblem", () => {
	it("rejects calls without a signed-in account or without a verified email without calling GitHub", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const deps = { store, token: CREDENTIAL, fetch: fetchMock, now: NOW };

		const unauthedErr = await captureError(
			mod.handleReportProblem({ data: VALID_PROBLEM_DATA }, deps),
		);
		const unverifiedErr = await captureError(
			mod.handleReportProblem(
				authedCall(VALID_PROBLEM_DATA, CALLER_UID, { email_verified: false }),
				deps,
			),
		);

		expect(unauthedErr?.code).toBe("unauthenticated");
		expect(unverifiedErr?.code).toBe("permission-denied");
		expect(store.reserve).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("rejects invalid type, missing required answers, or answers over 2000 characters without calling GitHub", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const deps = { store, token: CREDENTIAL, fetch: fetchMock, now: NOW };

		const invalidPayloads: unknown[] = [
			null,
			{},
			{ ...VALID_PROBLEM_DATA, type: "bug" },
			{ ...VALID_PROBLEM_DATA, type: "" },
			{ ...VALID_PROBLEM_DATA, answers: null },
			{
				...VALID_PROBLEM_DATA,
				answers: { actual: "x", expected: "y" },
			},
			{
				...VALID_PROBLEM_DATA,
				answers: { action: "   ", actual: "x", expected: "y" },
			},
			{
				...VALID_PROBLEM_DATA,
				answers: { action: "x", expected: "y" },
			},
			{
				...VALID_PROBLEM_DATA,
				answers: { action: "x", actual: "y" },
			},
			{
				...VALID_IDEA_DATA,
				answers: { reason: "y" },
			},
			{
				...VALID_IDEA_DATA,
				answers: { goal: "x", reason: "   " },
			},
			{
				...VALID_PROBLEM_DATA,
				answers: {
					action: "a".repeat(1000),
					actual: "b".repeat(1000),
					expected: "c",
				},
			},
			{
				...VALID_IDEA_DATA,
				answers: {
					goal: "a".repeat(1000),
					reason: "b".repeat(1000),
					done: "c",
				},
			},
		];

		for (const payload of invalidPayloads) {
			const err = await captureError(
				mod.handleReportProblem(authedCall(payload), deps),
			);
			expect(err?.code).toBe("invalid-argument");
		}
		expect(store.reserve).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();

		const boundaryResult = await mod.handleReportProblem(
			authedCall({
				...VALID_PROBLEM_DATA,
				answers: {
					action: "a".repeat(1000),
					actual: "b".repeat(999),
					expected: "c",
				},
			}),
			deps,
		);
		expect(boundaryResult).toEqual({ ok: true });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("enforces at most 10 reports per account per day and sends nothing over the limit", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const deps = { store, token: CREDENTIAL, fetch: fetchMock, now: NOW };

		for (let i = 0; i < 10; i++) {
			const res = await mod.handleReportProblem(
				authedCall(VALID_PROBLEM_DATA, CALLER_UID),
				deps,
			);
			expect(res).toEqual({ ok: true });
		}

		const overLimitErr = await captureError(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA, CALLER_UID), deps),
		);
		expect(overLimitErr?.code).toBe("resource-exhausted");
		expect(fetchMock).toHaveBeenCalledTimes(10);
	});

	it("enforces at most 30 reports per day across all accounts and resets the next UTC day", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const deps = { store, token: CREDENTIAL, fetch: fetchMock, now: NOW };

		for (const uid of ["MARKER_UID_A", "MARKER_UID_B", "MARKER_UID_C"]) {
			for (let i = 0; i < 10; i++) {
				const res = await mod.handleReportProblem(
					authedCall(VALID_PROBLEM_DATA, uid),
					deps,
				);
				expect(res).toEqual({ ok: true });
			}
		}

		const globalLimitErr = await captureError(
			mod.handleReportProblem(
				authedCall(VALID_PROBLEM_DATA, "MARKER_UID_D"),
				deps,
			),
		);
		expect(globalLimitErr?.code).toBe("resource-exhausted");
		expect(fetchMock).toHaveBeenCalledTimes(30);

		const nextDayRes = await mod.handleReportProblem(
			authedCall(VALID_PROBLEM_DATA, "MARKER_UID_D"),
			{ store, token: CREDENTIAL, fetch: fetchMock, now: NEXT_DAY },
		);
		expect(nextDayRes).toEqual({ ok: true });
		expect(fetchMock).toHaveBeenCalledTimes(31);
	});

	it("creates the issue in jorgecasar/planu-reports with por-revisar and bug or enhancement labels and only answers plus device metadata", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const deps = { store, token: CREDENTIAL, fetch: fetchMock, now: NOW };

		const problemRes = await mod.handleReportProblem(
			authedCall(VALID_PROBLEM_DATA),
			deps,
		);
		const ideaRes = await mod.handleReportProblem(
			authedCall(VALID_IDEA_DATA),
			deps,
		);

		expect(problemRes).toEqual({ ok: true });
		expect(ideaRes).toEqual({ ok: true });

		const problemCall = parseGithubCall(fetchMock, 0);
		expect(problemCall.url).toBe(REPO_ISSUES_URL);
		expect(problemCall.method).toBe("POST");
		expect(problemCall.authorization).toContain(CREDENTIAL);
		expect(problemCall.title.trim().length).toBeGreaterThan(0);
		expect(problemCall.labels).toHaveLength(2);
		expect(problemCall.labels).toEqual(
			expect.arrayContaining(["por-revisar", "bug"]),
		);
		expect(problemCall.body).toContain(VALID_PROBLEM_DATA.answers.action);
		expect(problemCall.body).toContain(VALID_PROBLEM_DATA.answers.actual);
		expect(problemCall.body).toContain(VALID_PROBLEM_DATA.answers.expected);
		expect(problemCall.body).toContain(VALID_PROBLEM_DATA.browser);
		expect(problemCall.body).toContain(VALID_PROBLEM_DATA.screenSize);
		expect(problemCall.body).toContain(VALID_PROBLEM_DATA.language);

		const ideaCall = parseGithubCall(fetchMock, 1);
		expect(ideaCall.url).toBe(REPO_ISSUES_URL);
		expect(ideaCall.method).toBe("POST");
		expect(ideaCall.title.trim().length).toBeGreaterThan(0);
		expect(ideaCall.labels).toHaveLength(2);
		expect(ideaCall.labels).toEqual(
			expect.arrayContaining(["por-revisar", "enhancement"]),
		);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.answers.goal);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.answers.reason);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.answers.done);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.browser);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.screenSize);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.language);
	});

	it("stores no email, name, uid or plan data in the issue and logs no uid, email or report text", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const consoleSpies = [
			vi.spyOn(console, "log").mockImplementation(() => {}),
			vi.spyOn(console, "info").mockImplementation(() => {}),
			vi.spyOn(console, "warn").mockImplementation(() => {}),
			vi.spyOn(console, "error").mockImplementation(() => {}),
		];

		try {
			await mod.handleReportProblem(
				authedCall({
					...VALID_PROBLEM_DATA,
					email: "marker.extra@example.com",
					name: "MARKER_EXTRA_NAME",
					uid: CALLER_UID,
					planTitle: "MARKER_PLAN_TITLE_PRIVATE",
					eventId: "MARKER_EVENT_ID_999",
				}),
				{ store, token: CREDENTIAL, fetch: fetchMock, now: NOW },
			);

			const sent = parseGithubCall(fetchMock, 0).rawBody;
			expect(sent).not.toContain(CALLER_UID);
			expect(sent).not.toContain(CALLER_EMAIL);
			expect(sent).not.toContain(CALLER_NAME);
			expect(sent).not.toContain("marker.extra@example.com");
			expect(sent).not.toContain("MARKER_EXTRA_NAME");
			expect(sent).not.toContain("MARKER_PLAN_TITLE_PRIVATE");
			expect(sent).not.toContain("MARKER_EVENT_ID_999");

			const allLogs = JSON.stringify([
				...loggerMocks.info.mock.calls,
				...loggerMocks.warn.mock.calls,
				...loggerMocks.error.mock.calls,
				...loggerMocks.debug.mock.calls,
				...loggerMocks.log.mock.calls,
				...consoleSpies.flatMap((spy) => spy.mock.calls),
			]);
			expect(allLogs).not.toContain(CALLER_UID);
			expect(allLogs).not.toContain(CALLER_EMAIL);
			expect(allLogs).not.toContain(VALID_PROBLEM_DATA.answers.action);
			expect(allLogs).not.toContain(VALID_PROBLEM_DATA.answers.actual);
			expect(allLogs).not.toContain(VALID_PROBLEM_DATA.answers.expected);
			expect(allLogs).not.toContain(CREDENTIAL);
		} finally {
			for (const spy of consoleSpies) spy.mockRestore();
		}
	});

	it("places user text in a fenced block that the text itself cannot close", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();

		const breakoutAttempt = [
			"before",
			"```",
			"`````",
			"~~~",
			"~~~~~",
			"@jorgecasar please see #42 [click](https://evil.example) ![x](https://evil.example/p.png)",
		].join("\n");

		await mod.handleReportProblem(
			authedCall({
				...VALID_PROBLEM_DATA,
				answers: {
					action: breakoutAttempt,
					actual: "````\n@someone-else #99",
					expected: "~~~~\n**bold** [link](https://evil.example/2)",
				},
			}),
			{ store, token: CREDENTIAL, fetch: fetchMock, now: NOW },
		);

		const { body } = parseGithubCall(fetchMock, 0);
		const result = inspectFencing(body, [
			"@jorgecasar",
			"#42",
			"[click](https://evil.example)",
			"@someone-else",
			"[link](https://evil.example/2)",
		]);
		expect(body).toContain("@jorgecasar");
		expect(result.outsideFence).toEqual([]);
		expect(result.unclosedFence).toBe(false);
	});

	it("expires limit counters by TTL and denies client read/write access in firestore.rules", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();

		await mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), {
			store,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: NOW,
		});

		expect(store.calls.length).toBeGreaterThanOrEqual(2);
		for (const call of store.calls) {
			expect(call.expiresAt).toBeInstanceOf(Date);
			expect(call.expiresAt.getTime()).toBeGreaterThan(NOW.getTime());
		}

		const root = join(import.meta.dirname, "..", "..", "..");
		const indexes = JSON.parse(
			readFileSync(join(root, "firestore.indexes.json"), "utf8"),
		) as {
			fieldOverrides?: Array<{
				collectionGroup?: string;
				fieldPath?: string;
				ttl?: boolean;
			}>;
		};
		const ttlOverride = indexes.fieldOverrides?.find(
			(entry) =>
				entry.collectionGroup === "rateLimits" &&
				entry.fieldPath === "expiresAt",
		);
		expect(ttlOverride?.ttl).toBe(true);

		const rules = readFileSync(join(root, "firestore.rules"), "utf8")
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
		expect(rules).toMatch(
			/match\s+\/rateLimits\/\{limitId\}\s*\{\s*allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;\s*\}/,
		);
	});

	it("propagates GitHub HTTP and network failures as HttpsError without leaking the credential or report text", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const store = createRateLimitStore();

		const httpFailFetch = vi.fn<typeof globalThis.fetch>(
			async () =>
				new Response(`GitHub error with ${CREDENTIAL}`, {
					status: 502,
				}),
		);
		const httpErr = await captureError(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), {
				store,
				token: CREDENTIAL,
				fetch: httpFailFetch,
				now: NOW,
			}),
		);

		const networkFailFetch = vi.fn<typeof globalThis.fetch>(async () => {
			throw new Error(`connect failed using ${CREDENTIAL}`);
		});
		const networkErr = await captureError(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), {
				store,
				token: CREDENTIAL,
				fetch: networkFailFetch,
				now: NOW,
			}),
		);

		expect(httpErr).toBeDefined();
		expect(httpErr?.code).not.toBe("other");
		expect(httpErr?.message).not.toContain(CREDENTIAL);
		expect(httpErr?.message).not.toContain(VALID_PROBLEM_DATA.answers.action);

		expect(networkErr).toBeDefined();
		expect(networkErr?.code).not.toBe("other");
		expect(networkErr?.message).not.toContain(CREDENTIAL);
		expect(networkErr?.message).not.toContain(
			VALID_PROBLEM_DATA.answers.action,
		);

		const allLogs = JSON.stringify([
			...loggerMocks.info.mock.calls,
			...loggerMocks.warn.mock.calls,
			...loggerMocks.error.mock.calls,
			...loggerMocks.debug.mock.calls,
			...loggerMocks.log.mock.calls,
		]);
		expect(allLogs).not.toContain(CREDENTIAL);
		expect(allLogs).not.toContain(CALLER_UID);
		expect(allLogs).not.toContain(CALLER_EMAIL);
		expect(allLogs).not.toContain(VALID_PROBLEM_DATA.answers.action);
	});
});
