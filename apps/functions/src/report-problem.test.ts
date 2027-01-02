import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HttpsError } from "firebase-functions/v2/https";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface RateLimitStore {
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
}

interface FakeFirestore {
	collection: (name: string) => {
		doc: (id: string) => {
			set: (data: Record<string, unknown>) => Promise<void>;
		};
	};
}

interface ReportProblemDeps {
	store: RateLimitStore;
	token: string;
	fetch: typeof globalThis.fetch;
	now: Date;
	firestore: FakeFirestore;
}

interface Module {
	handleReportProblem: (
		call: unknown,
		deps: ReportProblemDeps,
	) => Promise<{ ok: true }>;
}

const MODULE_PATH: string = "./report-problem.js";
const REPO_ISSUES_URL =
	"https://api.github.com/repos/jorgecasar/planu-reports/issues";

const CALLER_UID = "MARKER_CALLER_UID_HU1501";
const CALLER_EMAIL = "marker.reporter@example.com";
const CALLER_NAME = "MARKER_REPORTER_NAME";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1501";
const NOW = new Date("2026-12-26T10:00:00.000Z");
const NEXT_DAY = new Date("2026-12-27T00:00:01.000Z");

const SCREENS = [
	"Lista de planes",
	"Calendario",
	"Un plan",
	"Crear o editar un plan",
	"Compartir e invitaciones",
	"Avisos",
	"Mi cuenta",
	"Entrar o registrarme",
	"La web",
	"Otra",
] as const;

const PROBLEM_TYPES = [
	"No se guarda",
	"No carga o se queda en blanco",
	"Se ve mal",
	"Un botón no hace nada",
	"Sale un error",
	"Va muy lento",
	"Hace algo que no esperaba",
	"Otra cosa",
] as const;

const BROWSERS = ["Chrome", "Firefox", "Safari", "Edge", "Other"] as const;
const DEVICES = ["mobile", "tablet", "desktop", "other"] as const;

const VALID_PROBLEM_DATA = {
	kind: "problem",
	screen: "Lista de planes",
	problemType: "No se guarda",
	browser: "Chrome",
	device: "mobile",
	appVersion: "1.2.3",
};

const VALID_IDEA_DATA = {
	kind: "idea",
	screen: "Calendario",
	browser: "Safari",
	device: "desktop",
	appVersion: "1.2.3",
	comment: "MARKER_IDEA_COMMENT_HU1501",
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

function createFakeFirestore(): FakeFirestore {
	const docs = new Map<string, Record<string, unknown>>();
	return {
		collection: (name: string) => ({
			doc: (id: string) => ({
				async set(data: Record<string, unknown>) {
					docs.set(`${name}/${id}`, { ...data });
				},
			}),
		}),
	};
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

function makeDeps(
	overrides: Partial<ReportProblemDeps> = {},
): ReportProblemDeps & {
	store: ReturnType<typeof createRateLimitStore>;
	fetch: ReturnType<typeof createFetchMock>;
} {
	const store = createRateLimitStore();
	const fetch = createFetchMock();
	return {
		store,
		token: CREDENTIAL,
		fetch,
		now: NOW,
		firestore: createFakeFirestore(),
		...overrides,
	} as ReportProblemDeps & {
		store: ReturnType<typeof createRateLimitStore>;
		fetch: ReturnType<typeof createFetchMock>;
	};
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

describe("HU-1501 reportProblem", () => {
	it("rejects calls without a signed-in account or without a verified email without calling GitHub", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();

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
		expect(deps.store.reserve).not.toHaveBeenCalled();
		expect(deps.fetch).not.toHaveBeenCalled();
	});

	it("accepts every screen, problem type, browser family, device type and valid app version", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();

		for (const screen of SCREENS) {
			const deps = makeDeps();
			await expect(
				mod.handleReportProblem(
					authedCall({ ...VALID_PROBLEM_DATA, screen }),
					deps,
				),
			).resolves.toEqual({ ok: true });
		}

		for (const problemType of PROBLEM_TYPES) {
			const deps = makeDeps();
			await expect(
				mod.handleReportProblem(
					authedCall({ ...VALID_PROBLEM_DATA, problemType }),
					deps,
				),
			).resolves.toEqual({ ok: true });
		}

		for (const browser of BROWSERS) {
			const deps = makeDeps();
			await expect(
				mod.handleReportProblem(
					authedCall({ ...VALID_PROBLEM_DATA, browser }),
					deps,
				),
			).resolves.toEqual({ ok: true });
		}

		for (const device of DEVICES) {
			const deps = makeDeps();
			await expect(
				mod.handleReportProblem(
					authedCall({ ...VALID_PROBLEM_DATA, device }),
					deps,
				),
			).resolves.toEqual({ ok: true });
		}

		for (const appVersion of ["0.0.0", "1.2.3"]) {
			const deps = makeDeps();
			await expect(
				mod.handleReportProblem(
					authedCall({ ...VALID_PROBLEM_DATA, appVersion }),
					deps,
				),
			).resolves.toEqual({ ok: true });
		}
	});

	it("rejects values outside the closed lists, invalid app versions, missing required fields and any unknown fields without calling GitHub", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();

		const { problemType: _omitProblemType, ...problemWithoutType } =
			VALID_PROBLEM_DATA;
		const { screen: _omitScreen, ...problemWithoutScreen } = VALID_PROBLEM_DATA;
		const { browser: _omitBrowser, ...problemWithoutBrowser } =
			VALID_PROBLEM_DATA;
		const { device: _omitDevice, ...problemWithoutDevice } = VALID_PROBLEM_DATA;
		const { appVersion: _omitVersion, ...problemWithoutVersion } =
			VALID_PROBLEM_DATA;

		const invalidPayloads: unknown[] = [
			null,
			{},
			{ ...VALID_PROBLEM_DATA, kind: "bug" },
			{ ...VALID_PROBLEM_DATA, kind: "" },
			{ ...VALID_PROBLEM_DATA, kind: 123 },
			problemWithoutScreen,
			{ ...VALID_PROBLEM_DATA, screen: "Inicio" },
			{ ...VALID_PROBLEM_DATA, screen: "Otra pantalla" },
			problemWithoutType,
			{ ...VALID_PROBLEM_DATA, problemType: "No funciona" },
			{ ...VALID_PROBLEM_DATA, problemType: "" },
			{ ...VALID_IDEA_DATA, problemType: "No se guarda" },
			problemWithoutBrowser,
			{ ...VALID_PROBLEM_DATA, browser: "Mozilla/5.0 MarkerBrowser/1.0" },
			{ ...VALID_PROBLEM_DATA, browser: "Chrome 124.0.6367.91" },
			{ ...VALID_PROBLEM_DATA, browser: "Brave" },
			problemWithoutDevice,
			{ ...VALID_PROBLEM_DATA, device: "iPhone 15 Pro" },
			{ ...VALID_PROBLEM_DATA, device: "390 x 844" },
			{ ...VALID_PROBLEM_DATA, device: "phone" },
			problemWithoutVersion,
			{ ...VALID_PROBLEM_DATA, appVersion: "" },
			{ ...VALID_PROBLEM_DATA, appVersion: "v1.2.3" },
			{ ...VALID_PROBLEM_DATA, appVersion: "1.2" },
			{ ...VALID_PROBLEM_DATA, appVersion: "latest" },
			{ ...VALID_PROBLEM_DATA, appVersion: "1.2.3 https://evil.example" },
			{ ...VALID_PROBLEM_DATA, appVersion: "1.2.3\n@jorgecasar" },
			{ ...VALID_PROBLEM_DATA, appVersion: "MARKER_FREE_TEXT_VERSION" },
			{ ...VALID_PROBLEM_DATA, appVersion: 123 },
			{ ...VALID_PROBLEM_DATA, comment: 123 },
			{ ...VALID_PROBLEM_DATA, comment: { text: "MARKER_OBJECT_COMMENT" } },
			{ ...VALID_PROBLEM_DATA, type: "problem" },
			{
				...VALID_PROBLEM_DATA,
				answers: { action: "x", actual: "y", expected: "z" },
			},
			{ ...VALID_PROBLEM_DATA, screenSize: "390 x 844" },
			{ ...VALID_PROBLEM_DATA, language: "es-ES" },
			{ ...VALID_PROBLEM_DATA, url: "https://planu.app/events/123" },
			{ ...VALID_PROBLEM_DATA, uid: CALLER_UID },
			{ ...VALID_PROBLEM_DATA, email: CALLER_EMAIL },
			{ ...VALID_PROBLEM_DATA, planTitle: "MARKER_PLAN_TITLE" },
			{ ...VALID_PROBLEM_DATA, eventId: "MARKER_EVENT_ID" },
			{ ...VALID_PROBLEM_DATA, extraField: "MARKER_UNKNOWN_FIELD" },
		];

		for (const payload of invalidPayloads) {
			const err = await captureError(
				mod.handleReportProblem(authedCall(payload), deps),
			);
			expect(err?.code).toBe("invalid-argument");
		}
		expect(deps.store.reserve).not.toHaveBeenCalled();
		expect(deps.fetch).not.toHaveBeenCalled();
	});

	it("allows an optional comment up to 2000 characters for problems and requires a non-empty comment up to 2000 characters for ideas", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();

		const { comment: _omitComment, ...ideaWithoutComment } = VALID_IDEA_DATA;
		const invalidComments: unknown[] = [
			{ ...VALID_PROBLEM_DATA, comment: "a".repeat(2001) },
			ideaWithoutComment,
			{ ...VALID_IDEA_DATA, comment: "" },
			{ ...VALID_IDEA_DATA, comment: "   \n\t  " },
			{ ...VALID_IDEA_DATA, comment: "b".repeat(2001) },
		];

		for (const payload of invalidComments) {
			const err = await captureError(
				mod.handleReportProblem(authedCall(payload), deps),
			);
			expect(err?.code).toBe("invalid-argument");
		}
		expect(deps.fetch).not.toHaveBeenCalled();

		await expect(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), deps),
		).resolves.toEqual({ ok: true });
		await expect(
			mod.handleReportProblem(
				authedCall({ ...VALID_PROBLEM_DATA, comment: "a".repeat(2000) }),
				deps,
			),
		).resolves.toEqual({ ok: true });
		await expect(
			mod.handleReportProblem(
				authedCall({ ...VALID_IDEA_DATA, comment: "b".repeat(2000) }),
				deps,
			),
		).resolves.toEqual({ ok: true });
		expect(deps.fetch).toHaveBeenCalledTimes(3);
	});

	it("sends to GitHub only the closed-list values, version, browser, device and whether there is a comment, with no account comment", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();

		await expect(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), deps),
		).resolves.toEqual({ ok: true });
		await expect(
			mod.handleReportProblem(
				authedCall({
					...VALID_PROBLEM_DATA,
					comment: "MARKER_PROBLEM_COMMENT_ONE_HU1501",
				}),
				deps,
			),
		).resolves.toEqual({ ok: true });
		await expect(
			mod.handleReportProblem(
				authedCall({
					...VALID_PROBLEM_DATA,
					comment: "MARKER_PROBLEM_COMMENT_TWO_HU1501",
				}),
				deps,
			),
		).resolves.toEqual({ ok: true });
		await expect(
			mod.handleReportProblem(authedCall(VALID_IDEA_DATA), deps),
		).resolves.toEqual({ ok: true });
		expect(deps.fetch).toHaveBeenCalledTimes(4);

		const problemNoComment = parseGithubCall(deps.fetch, 0);
		expect(problemNoComment.url).toBe(REPO_ISSUES_URL);
		expect(problemNoComment.method).toBe("POST");
		expect(problemNoComment.authorization).toContain(CREDENTIAL);
		expect(problemNoComment.title.trim().length).toBeGreaterThan(0);
		expect(problemNoComment.labels).toHaveLength(2);
		expect(problemNoComment.labels).toEqual(
			expect.arrayContaining(["por-revisar", "bug"]),
		);
		expect(problemNoComment.body).toContain(VALID_PROBLEM_DATA.screen);
		expect(problemNoComment.body).toContain(VALID_PROBLEM_DATA.problemType);
		expect(problemNoComment.body).toContain(VALID_PROBLEM_DATA.browser);
		expect(problemNoComment.body).toContain(VALID_PROBLEM_DATA.device);
		expect(problemNoComment.body).toContain(VALID_PROBLEM_DATA.appVersion);

		const problemCommentOne = parseGithubCall(deps.fetch, 1);
		const problemCommentTwo = parseGithubCall(deps.fetch, 2);
		expect(problemCommentOne.rawBody).not.toContain(
			"MARKER_PROBLEM_COMMENT_ONE_HU1501",
		);
		expect(problemCommentTwo.rawBody).not.toContain(
			"MARKER_PROBLEM_COMMENT_TWO_HU1501",
		);
		expect(problemCommentOne.body).not.toBe(problemNoComment.body);
		expect(problemCommentOne.body).toBe(problemCommentTwo.body);

		const ideaCall = parseGithubCall(deps.fetch, 3);
		expect(ideaCall.url).toBe(REPO_ISSUES_URL);
		expect(ideaCall.method).toBe("POST");
		expect(ideaCall.title.trim().length).toBeGreaterThan(0);
		expect(ideaCall.labels).toHaveLength(2);
		expect(ideaCall.labels).toEqual(
			expect.arrayContaining(["por-revisar", "enhancement"]),
		);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.screen);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.browser);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.device);
		expect(ideaCall.body).toContain(VALID_IDEA_DATA.appVersion);
		expect(ideaCall.rawBody).not.toContain(VALID_IDEA_DATA.comment);
	});

	it("blocks hostile values in every field so no free text, account id, plan data, URL, language or screen size reaches GitHub or logs", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();
		const hostileComment = [
			"```",
			"@jorgecasar #42",
			"https://planu.app/events/MARKER_HOSTILE_EVENT_ID",
			"MARKER_HOSTILE_PLAN_TITLE",
			"MARKER_HOSTILE_FREE_TEXT",
			"es-ES 390 x 844",
			CALLER_UID,
			CALLER_EMAIL,
		].join("\n");

		const consoleSpies = [
			vi.spyOn(console, "log").mockImplementation(() => {}),
			vi.spyOn(console, "info").mockImplementation(() => {}),
			vi.spyOn(console, "warn").mockImplementation(() => {}),
			vi.spyOn(console, "error").mockImplementation(() => {}),
		];

		try {
			const hostilePayloads: unknown[] = [
				{ ...VALID_PROBLEM_DATA, kind: "problem @jorgecasar" },
				{
					...VALID_PROBLEM_DATA,
					screen: "Lista de planes https://evil.example",
				},
				{ ...VALID_PROBLEM_DATA, problemType: "No se guarda #42" },
				{ ...VALID_PROBLEM_DATA, browser: "Chrome (MARKER_HOSTILE_UA)" },
				{ ...VALID_PROBLEM_DATA, device: "mobile 390x844" },
				{ ...VALID_PROBLEM_DATA, appVersion: "1.2.3-MARKER_HOSTILE_VER" },
				{ ...VALID_PROBLEM_DATA, url: "https://planu.app/events/MARKER_URL" },
				{ ...VALID_PROBLEM_DATA, language: "es-ES" },
				{ ...VALID_PROBLEM_DATA, screenSize: "390 x 844" },
				{ ...VALID_PROBLEM_DATA, planTitle: "MARKER_HOSTILE_PLAN_TITLE" },
				{ ...VALID_PROBLEM_DATA, eventId: "MARKER_HOSTILE_EVENT_ID" },
				{ ...VALID_PROBLEM_DATA, uid: CALLER_UID },
				{ ...VALID_PROBLEM_DATA, email: CALLER_EMAIL },
			];

			for (const payload of hostilePayloads) {
				const err = await captureError(
					mod.handleReportProblem(authedCall(payload), deps),
				);
				expect(err?.code).toBe("invalid-argument");
			}
			expect(deps.fetch).not.toHaveBeenCalled();

			await expect(
				mod.handleReportProblem(
					authedCall({ ...VALID_PROBLEM_DATA, comment: hostileComment }),
					deps,
				),
			).resolves.toEqual({ ok: true });
			await expect(
				mod.handleReportProblem(
					authedCall({ ...VALID_IDEA_DATA, comment: hostileComment }),
					deps,
				),
			).resolves.toEqual({ ok: true });
			expect(deps.fetch).toHaveBeenCalledTimes(2);

			const sentToGithub = [
				parseGithubCall(deps.fetch, 0).rawBody,
				parseGithubCall(deps.fetch, 1).rawBody,
			].join("\n");

			expect(sentToGithub).not.toContain("MARKER_HOSTILE_FREE_TEXT");
			expect(sentToGithub).not.toContain("MARKER_HOSTILE_PLAN_TITLE");
			expect(sentToGithub).not.toContain("MARKER_HOSTILE_EVENT_ID");
			expect(sentToGithub).not.toContain("@jorgecasar");
			expect(sentToGithub).not.toContain("https://planu.app");
			expect(sentToGithub).not.toContain("es-ES");
			expect(sentToGithub).not.toContain("390 x 844");
			expect(sentToGithub).not.toContain(CALLER_UID);
			expect(sentToGithub).not.toContain(CALLER_EMAIL);
			expect(sentToGithub).not.toContain(CALLER_NAME);
			expect(sentToGithub).not.toContain(CREDENTIAL);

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
			expect(allLogs).not.toContain("MARKER_HOSTILE_FREE_TEXT");
			expect(allLogs).not.toContain(CREDENTIAL);
		} finally {
			for (const spy of consoleSpies) spy.mockRestore();
		}
	});

	it("enforces at most 10 reports per account per day and sends nothing over the limit", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();

		for (let i = 0; i < 10; i++) {
			await expect(
				mod.handleReportProblem(
					authedCall(VALID_PROBLEM_DATA, CALLER_UID),
					deps,
				),
			).resolves.toEqual({ ok: true });
		}

		const overLimitErr = await captureError(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA, CALLER_UID), deps),
		);
		expect(overLimitErr?.code).toBe("resource-exhausted");
		expect(deps.fetch).toHaveBeenCalledTimes(10);
	});

	it("enforces at most 30 reports per day across all accounts and resets the next UTC day", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();

		for (const uid of ["MARKER_UID_A", "MARKER_UID_B", "MARKER_UID_C"]) {
			for (let i = 0; i < 10; i++) {
				await expect(
					mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA, uid), deps),
				).resolves.toEqual({ ok: true });
			}
		}

		const globalLimitErr = await captureError(
			mod.handleReportProblem(
				authedCall(VALID_PROBLEM_DATA, "MARKER_UID_D"),
				deps,
			),
		);
		expect(globalLimitErr?.code).toBe("resource-exhausted");
		expect(deps.fetch).toHaveBeenCalledTimes(30);

		await expect(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA, "MARKER_UID_D"), {
				...deps,
				now: NEXT_DAY,
			}),
		).resolves.toEqual({ ok: true });
		expect(deps.fetch).toHaveBeenCalledTimes(31);
	});

	it("expires limit counters by TTL and denies client read/write access in firestore.rules", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const deps = makeDeps();

		await expect(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), deps),
		).resolves.toEqual({ ok: true });

		expect(deps.store.calls.length).toBeGreaterThanOrEqual(2);
		for (const call of deps.store.calls) {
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

	it("propagates GitHub HTTP and network failures as HttpsError without leaking the credential or comment", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleReportProblem");
		const mod = await loadModule();
		const comment = "MARKER_FAIL_COMMENT_HU1501";

		const httpFailFetch = vi.fn<typeof globalThis.fetch>(
			async () =>
				new Response(`GitHub error with ${CREDENTIAL}`, {
					status: 502,
				}),
		);
		const httpErr = await captureError(
			mod.handleReportProblem(
				authedCall({ ...VALID_PROBLEM_DATA, comment }),
				makeDeps({ fetch: httpFailFetch }),
			),
		);

		const networkFailFetch = vi.fn<typeof globalThis.fetch>(async () => {
			throw new Error(`connect failed using ${CREDENTIAL}`);
		});
		const networkErr = await captureError(
			mod.handleReportProblem(
				authedCall({ ...VALID_PROBLEM_DATA, comment }),
				makeDeps({ fetch: networkFailFetch }),
			),
		);

		expect(httpFailFetch).toHaveBeenCalledTimes(1);
		expect(httpErr?.code).toBe("unavailable");
		expect(httpErr?.message).not.toContain(CREDENTIAL);
		expect(httpErr?.message).not.toContain(comment);

		expect(networkFailFetch).toHaveBeenCalledTimes(1);
		expect(networkErr?.code).toBe("unavailable");
		expect(networkErr?.message).not.toContain(CREDENTIAL);
		expect(networkErr?.message).not.toContain(comment);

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
		expect(allLogs).not.toContain(comment);
	});
});
