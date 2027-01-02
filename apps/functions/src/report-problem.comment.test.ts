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

const CALLER_UID = "MARKER_CALLER_UID_HU1506";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1506";
const NOW = new Date("2026-12-26T10:00:00.000Z");
const ISSUE_NUMBER = 812;

const VALID_PROBLEM_WITH_COMMENT = {
	kind: "problem",
	screen: "Lista de planes",
	problemType: "No se guarda",
	browser: "Chrome",
	device: "mobile",
	appVersion: "1.2.3",
	comment: "MARKER_COMMENT_HU1506_KEEP",
};

const VALID_PROBLEM_WITHOUT_COMMENT = {
	kind: "problem",
	screen: "Lista de planes",
	problemType: "No se guarda",
	browser: "Chrome",
	device: "mobile",
	appVersion: "1.2.3",
};

const authedCall = (data: unknown) => ({
	auth: {
		uid: CALLER_UID,
		token: { email_verified: true },
	},
	data,
});

async function loadModule(): Promise<Module> {
	return (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
}

function createFakeFirestore() {
	const docs = new Map<string, Record<string, unknown>>();
	const firestore: FakeFirestore = {
		collection: (name: string) => ({
			doc: (id: string) => ({
				async set(data: Record<string, unknown>) {
					docs.set(`${name}/${id}`, { ...data });
				},
			}),
		}),
	};
	return { firestore, docs };
}

function createRateLimitStore() {
	const reserve = vi.fn(
		async (_key: string, _cap: number, _expiresAt: Date): Promise<boolean> => {
			return true;
		},
	);
	return { reserve };
}

function createFetchMock() {
	return vi.fn<typeof globalThis.fetch>(
		async () =>
			new Response(JSON.stringify({ number: ISSUE_NUMBER }), {
				status: 201,
				headers: { "content-type": "application/json" },
			}),
	);
}

const authMocks = vi.hoisted(() => ({
	getUser: vi.fn(async (uid: string) => ({
		uid,
		disabled: false,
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
	}));
	loggerMocks.info.mockReset();
	loggerMocks.warn.mockReset();
	loggerMocks.error.mockReset();
	loggerMocks.debug.mockReset();
	loggerMocks.log.mockReset();
});

describe("HU-1506 report storage", () => {
	it("keeps the comment, the account id and the issue number in Firestore and never sends the comment to GitHub", async () => {
		const mod = await loadModule();
		const { firestore, docs } = createFakeFirestore();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const result = await mod.handleReportProblem(
			authedCall(VALID_PROBLEM_WITH_COMMENT),
			{
				store,
				token: CREDENTIAL,
				fetch: fetchMock,
				now: NOW,
				firestore,
			},
		);

		expect(result).toEqual({ ok: true });
		expect(docs.get(`reports/${ISSUE_NUMBER}`)).toEqual({
			uid: CALLER_UID,
			type: "problem",
			date: NOW,
			status: "open",
			issueNumber: ISSUE_NUMBER,
			comment: "MARKER_COMMENT_HU1506_KEEP",
		});

		const call = fetchMock.mock.calls[0];
		const input = call?.[0];
		const init = call?.[1];
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: (input?.url ?? "");
		const rawBody = typeof init?.body === "string" ? init.body : "";
		expect(url).toBe(REPO_ISSUES_URL);
		expect(rawBody).not.toContain("MARKER_COMMENT_HU1506_KEEP");
		expect(rawBody).not.toContain(CALLER_UID);
	});

	it("stores an empty comment field and does not lose the send nor log the comment when storing fails", async () => {
		const mod = await loadModule();
		const store = createRateLimitStore();
		const fetchMock = createFetchMock();
		const stored: Record<string, unknown>[] = [];
		const firestore: FakeFirestore = {
			collection: () => ({
				doc: () => ({
					async set(data: Record<string, unknown>) {
						stored.push({ ...data });
						throw new Error("store unavailable");
					},
				}),
			}),
		};

		const result = await mod.handleReportProblem(
			authedCall(VALID_PROBLEM_WITHOUT_COMMENT),
			{
				store,
				token: CREDENTIAL,
				fetch: fetchMock,
				now: NOW,
				firestore,
			},
		);

		expect(result).toEqual({ ok: true });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(stored[0]).toMatchObject({
			uid: CALLER_UID,
			issueNumber: ISSUE_NUMBER,
			comment: "",
		});
		const rawLogs = JSON.stringify(loggerMocks.error.mock.calls);
		expect(rawLogs).not.toContain("MARKER_COMMENT_HU1506_KEEP");
		expect(rawLogs).not.toContain(CALLER_UID);
	});
});
