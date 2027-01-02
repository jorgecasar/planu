import { HttpsError } from "firebase-functions/v2/https";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface RateLimitStore {
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
}

type Data = Record<string, unknown>;
type Filter = readonly [field: string, op: string, value: unknown];

function fakeFirestore(initial: Record<string, Data> = {}) {
	const docs = new Map<string, Data>(
		Object.entries(initial).map(([path, data]) => [path, { ...data }]),
	);
	const ref = (path: string) => ({
		path,
		id: path.split("/").at(-1) as string,
		async delete() {
			docs.delete(path);
		},
		async set(data: Data) {
			docs.set(path, { ...data });
		},
		async get() {
			const data = docs.get(path);
			return {
				exists: data !== undefined,
				id: path.split("/").at(-1) as string,
				ref: ref(path),
				data: () => (data ? { ...data } : undefined),
				get: (field: string) => data?.[field],
			};
		},
	});
	const query = (
		collection: string,
		filters: readonly Filter[],
		max: number,
	) => ({
		where: (field: string, op: string, value: unknown) =>
			query(collection, [...filters, [field, op, value]], max),
		limit: (n: number) => query(collection, filters, n),
		async get() {
			const depth = collection.split("/").length + 1;
			const snapshots = [...docs.entries()]
				.filter(
					([path]) =>
						path.startsWith(`${collection}/`) &&
						path.split("/").length === depth,
				)
				.filter(([, data]) =>
					filters.every(([field, op, value]) => {
						if (op === "==") return data[field] === value;
						throw new Error(`Unsupported query operator: ${op}`);
					}),
				)
				.sort(([a], [b]) => a.localeCompare(b))
				.slice(0, max)
				.map(([path, data]) => ({
					id: path.split("/").at(-1) as string,
					ref: ref(path),
					exists: true,
					data: () => ({ ...data }),
					get: (field: string) => data[field],
				}));
			return {
				docs: snapshots,
				size: snapshots.length,
				empty: snapshots.length === 0,
			};
		},
	});
	const firestore = {
		collection: (name: string) => ({
			...query(name, [], Number.POSITIVE_INFINITY),
			doc: (id: string) => ref(`${name}/${id}`),
		}),
		doc: (path: string) => ref(path),
	};
	return { firestore, docs };
}

interface ReportProblemDeps {
	store: RateLimitStore;
	token: string;
	fetch: typeof globalThis.fetch;
	now: Date;
	firestore: unknown;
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
const CALLER_EMAIL = "marker.reporter.hu1501@example.com";
const CALLER_NAME = "MARKER_REPORTER_NAME_HU1501";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1501";
const NOW = new Date("2026-12-26T10:00:00.000Z");
const ISSUE_NUMBER = 77;

const VALID_PROBLEM_DATA = {
	kind: "problem",
	screen: "Lista de planes",
	problemType: "No se guarda",
	browser: "Chrome",
	device: "mobile",
	appVersion: "1.2.3",
	comment: "MARKER_COMMENT_HU1501",
};

const authedCall = (
	data: unknown,
	uid = CALLER_UID,
	token: Record<string, unknown> = {
		email_verified: true,
		email: CALLER_EMAIL,
		name: CALLER_NAME,
	},
) => ({ auth: { uid, token }, data });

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

function createRateLimitStore() {
	const counts = new Map<string, number>();
	const reserve = vi.fn(
		async (key: string, cap: number, _expiresAt: Date): Promise<boolean> => {
			const current = counts.get(key) ?? 0;
			if (current >= cap) return false;
			counts.set(key, current + 1);
			return true;
		},
	);
	return { reserve };
}

function createFetchMock(issueNumber = ISSUE_NUMBER) {
	return vi.fn<typeof globalThis.fetch>(async (input, init) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		if (method === "POST" && url === REPO_ISSUES_URL) {
			return new Response(JSON.stringify({ number: issueNumber }), {
				status: 201,
				headers: { "content-type": "application/json" },
			});
		}
		if (method === "POST" && url.includes("/comments")) {
			return new Response(JSON.stringify({ id: 501 }), {
				status: 201,
				headers: { "content-type": "application/json" },
			});
		}
		return new Response("{}", { status: 200 });
	});
}

function bodyOf(call: unknown[]): string {
	const init = call?.[1] as RequestInit | undefined;
	return typeof init?.body === "string" ? init.body : "";
}

function urlOf(call: unknown[]): string {
	const input = call?.[0];
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return (input as Request | undefined)?.url ?? "";
}

function methodOf(call: unknown[]): string {
	const init = call?.[1] as RequestInit | undefined;
	return (init?.method ?? "GET").toUpperCase();
}

async function loadModule(): Promise<Module> {
	return (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
}

describe("HU-1501 reportProblem account trail", () => {
	it("never writes an account comment on the GitHub issue and never puts any uid in the issue", async () => {
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const db = fakeFirestore();
		const deps = {
			store,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: NOW,
			firestore: db.firestore,
		} as unknown as ReportProblemDeps;

		await expect(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), deps),
		).resolves.toEqual({ ok: true });
		const calls = fetchMock.mock.calls as unknown[][];
		expect(calls).toHaveLength(1);
		const issueCall = calls.find(
			(c) => methodOf(c) === "POST" && urlOf(c) === REPO_ISSUES_URL,
		);
		const commentCalls = calls.filter((c) => urlOf(c).includes("/comments"));
		expect(issueCall).toBeDefined();
		expect(commentCalls).toHaveLength(0);
		expect(bodyOf(issueCall as unknown[])).not.toContain(CALLER_UID);
	});

	it("stores reports/{issueNumber} with uid, type, date and status open and never posts a GitHub comment even if storing succeeds or fails", async () => {
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const db = fakeFirestore();
		const deps = {
			store,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: NOW,
			firestore: db.firestore,
		} as unknown as ReportProblemDeps;

		await expect(
			mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), deps),
		).resolves.toEqual({ ok: true });

		const record = db.docs.get(`reports/${ISSUE_NUMBER}`);
		expect(record).toEqual(
			expect.objectContaining({
				uid: CALLER_UID,
				type: "problem",
				status: "open",
			}),
		);
		const date = (record as Data | undefined)?.["date"];
		const dateMs =
			date instanceof Date
				? date.getTime()
				: typeof (date as { toMillis?: () => number } | undefined)?.toMillis ===
						"function"
					? (date as { toMillis: () => number }).toMillis()
					: NaN;
		expect(dateMs).toBe(NOW.getTime());
		const okCommentCalls = (fetchMock.mock.calls as unknown[][]).filter((c) =>
			urlOf(c).includes("/comments"),
		);
		expect(okCommentCalls).toHaveLength(0);

		const failingStore = createRateLimitStore();
		const failingFetch = createFetchMock(88);
		const failingDb = {
			firestore: {
				collection: () => ({
					doc: () => ({
						set: async () => {
							throw new Error("MARKER_STORE_FAIL_HU1501");
						},
						get: async () => ({ exists: false, data: () => undefined }),
					}),
				}),
				doc: () => ({
					set: async () => {
						throw new Error("MARKER_STORE_FAIL_HU1501");
					},
					get: async () => ({ exists: false, data: () => undefined }),
				}),
			},
		};
		await expect(
			mod.handleReportProblem(
				authedCall({
					...VALID_PROBLEM_DATA,
					comment: "MARKER_COMMENT_FAIL_HU1501",
				}),
				{
					store: failingStore,
					token: CREDENTIAL,
					fetch: failingFetch,
					now: NOW,
					firestore: failingDb.firestore,
				} as unknown as ReportProblemDeps,
			),
		).resolves.toEqual({ ok: true });
		const failCommentCalls = (failingFetch.mock.calls as unknown[][]).filter(
			(c) => urlOf(c).includes("/comments"),
		);
		expect(failCommentCalls).toHaveLength(0);
	});

	it("never leaks the uid to jorgecasar/planu or any log and never logs the token or comment", async () => {
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock(99);
		const db = fakeFirestore();
		const consoleSpies = [
			vi.spyOn(console, "log").mockImplementation(() => {}),
			vi.spyOn(console, "info").mockImplementation(() => {}),
			vi.spyOn(console, "warn").mockImplementation(() => {}),
			vi.spyOn(console, "error").mockImplementation(() => {}),
		];
		try {
			await expect(
				mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), {
					store,
					token: CREDENTIAL,
					fetch: fetchMock,
					now: NOW,
					firestore: db.firestore,
				} as unknown as ReportProblemDeps),
			).resolves.toEqual({ ok: true });

			const calls = fetchMock.mock.calls as unknown[][];
			expect(calls).toHaveLength(1);
			for (const call of calls) {
				const url = urlOf(call);
				expect(url).not.toContain("github.com/repos/jorgecasar/planu/issues");
				expect(url).not.toContain("/comments");
				expect(bodyOf(call)).not.toContain(CALLER_UID);
				expect(bodyOf(call)).not.toContain(VALID_PROBLEM_DATA.comment);
			}

			const allLogs = JSON.stringify([
				...loggerMocks.info.mock.calls,
				...loggerMocks.warn.mock.calls,
				...loggerMocks.error.mock.calls,
				...loggerMocks.debug.mock.calls,
				...loggerMocks.log.mock.calls,
				...consoleSpies.flatMap((spy) => spy.mock.calls),
			]);
			expect(allLogs).not.toContain(CALLER_UID);
			expect(allLogs).not.toContain(VALID_PROBLEM_DATA.comment);
			expect(allLogs).not.toContain(CREDENTIAL);
		} finally {
			for (const spy of consoleSpies) spy.mockRestore();
		}

		const failStore = createRateLimitStore();
		const failFetch = vi.fn<typeof globalThis.fetch>(async () => {
			throw new Error(`MARKER_NETWORK_HU1501 ${CREDENTIAL}`);
		});
		const err = await (async () => {
			try {
				await mod.handleReportProblem(authedCall(VALID_PROBLEM_DATA), {
					store: failStore,
					token: CREDENTIAL,
					fetch: failFetch,
					now: NOW,
					firestore: fakeFirestore().firestore,
				} as unknown as ReportProblemDeps);
			} catch (error) {
				return error;
			}
			return undefined;
		})();
		expect(err).toBeInstanceOf(HttpsError);
		const errText = JSON.stringify(err);
		expect(errText).not.toContain(CREDENTIAL);
		expect(errText).not.toContain(VALID_PROBLEM_DATA.comment);
		const allLogsAfterFail = JSON.stringify([
			...loggerMocks.info.mock.calls,
			...loggerMocks.warn.mock.calls,
			...loggerMocks.error.mock.calls,
			...loggerMocks.debug.mock.calls,
			...loggerMocks.log.mock.calls,
		]);
		expect(allLogsAfterFail).not.toContain(CREDENTIAL);
		expect(allLogsAfterFail).not.toContain(CALLER_UID);
	});
});
