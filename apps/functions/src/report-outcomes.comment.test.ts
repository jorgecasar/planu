import { beforeEach, describe, expect, it, vi } from "vitest";

interface RateLimitStore {
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
}

type Data = Record<string, unknown>;
type Filter = readonly [field: string, op: string, value: unknown];

function toComparable(value: unknown): unknown {
	if (value instanceof Date) return value.getTime();
	if (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { toMillis?: unknown }).toMillis === "function"
	) {
		return (value as { toMillis: () => number }).toMillis();
	}
	return value;
}

function matchesFilter(data: Data, [field, op, value]: Filter): boolean {
	const actual = toComparable(data[field]);
	const expected = toComparable(value);
	if (op === "==") return actual === expected;
	if (op === "in") {
		return (
			Array.isArray(value) &&
			value.some((item) => toComparable(item) === actual)
		);
	}
	throw new Error(`Unsupported query operator: ${op}`);
}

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
		async set(data: Data, options?: { merge?: boolean }) {
			if (options?.merge) {
				const prev = docs.get(path) ?? {};
				docs.set(path, { ...prev, ...data });
				return;
			}
			docs.set(path, { ...data });
		},
		async update(patch: Data) {
			const prev = docs.get(path);
			if (!prev) throw new Error(`Document does not exist: ${path}`);
			docs.set(path, { ...prev, ...patch });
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
		select: () => query(collection, filters, max),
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
					filters.every((filter) => matchesFilter(data, filter)),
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
	return {
		firestore: {
			collection: (name: string) => ({
				...query(name, [], Number.POSITIVE_INFINITY),
				doc: (id: string) => ref(`${name}/${id}`),
			}),
			doc: (path: string) => ref(path),
		} as unknown as import("firebase-admin/firestore").Firestore,
		docs,
	};
}

interface ReportOutcomesDeps {
	readonly firestore: import("firebase-admin/firestore").Firestore;
	readonly token: string;
	readonly fetch: typeof globalThis.fetch;
	readonly now: Date;
}

interface ReportOutcomesModule {
	updateReportOutcomes: (deps: ReportOutcomesDeps) => Promise<void>;
}

const MODULE_PATH: string = "./report-outcomes.js";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1506";
const NOW = new Date("2026-12-26T10:00:00.000Z");
const TWELVE_MONTHS_AGO = new Date("2025-12-26T10:00:00.000Z");
const ELEVEN_MONTHS_AGO = new Date("2026-01-26T10:00:00.000Z");
const ISSUE_NUMBER = 812;
const CALLER_UID = "MARKER_UID_RETENTION_HU1506";
const COMMENT = "MARKER_COMMENT_RETENTION_HU1506";

const authMocks = vi.hoisted(() => ({
	getUser: vi.fn(async (uid: string) => ({ uid, disabled: false })),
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

vi.mock("firebase-functions", async (original) => ({
	...(await original<object>()),
	logger: loggerMocks,
}));

beforeEach(() => {
	loggerMocks.info.mockReset();
	loggerMocks.warn.mockReset();
	loggerMocks.error.mockReset();
	loggerMocks.debug.mockReset();
	loggerMocks.log.mockReset();
});

function urlOf(input: unknown): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return (input as Request | undefined)?.url ?? "";
}

async function loadModule(): Promise<ReportOutcomesModule> {
	return (await import(/* @vite-ignore */ MODULE_PATH)) as ReportOutcomesModule;
}

describe("HU-1506 report retention", () => {
	it("deletes a closed report and its stored comment 12 months after close, and keeps open or recently closed reports", async () => {
		const reportMod = (await import(
			/* @vite-ignore */ "./report-problem.js"
		)) as {
			handleReportProblem: (
				call: unknown,
				deps: {
					store: RateLimitStore;
					token: string;
					fetch: typeof globalThis.fetch;
					now: Date;
					firestore: unknown;
				},
			) => Promise<{ ok: true }>;
		};
		const mod = await loadModule();
		const { firestore, docs } = fakeFirestore({
			"reports/102": {
				uid: "MARKER_UID_RECENT_HU1506",
				type: "problem",
				status: "resolved",
				issueNumber: 102,
				comment: "MARKER_COMMENT_RECENT_HU1506",
				date: new Date("2026-01-01T10:00:00.000Z"),
				closedAt: ELEVEN_MONTHS_AGO,
			},
			"reports/103": {
				uid: "MARKER_UID_OPEN_HU1506",
				type: "problem",
				status: "open",
				issueNumber: 103,
				comment: "MARKER_COMMENT_OPEN_HU1506",
				date: new Date("2025-01-01T10:00:00.000Z"),
			},
		});
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url = urlOf(input);
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "POST") {
				return new Response(JSON.stringify({ number: ISSUE_NUMBER }), {
					status: 201,
					headers: { "content-type": "application/json" },
				});
			}
			if (method === "GET" && url.includes("/comments?")) {
				return new Response(JSON.stringify([]), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			if (
				method === "GET" &&
				url ===
					"https://api.github.com/repos/jorgecasar/planu-reports/issues?per_page=1"
			) {
				return new Response("[]", {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(null, { status: 204 });
		});
		const store: RateLimitStore = { reserve: vi.fn(async () => true) };

		await reportMod.handleReportProblem(
			{
				auth: { uid: CALLER_UID, token: { email_verified: true } },
				data: {
					kind: "problem",
					screen: "Lista de planes",
					problemType: "No se guarda",
					browser: "Chrome",
					device: "mobile",
					appVersion: "1.2.3",
					comment: COMMENT,
				},
			},
			{
				store,
				token: CREDENTIAL,
				fetch: fetchMock,
				now: new Date("2025-01-01T10:00:00.000Z"),
				firestore,
			},
		);

		// The stored report must include the comment before expiry is evaluated.
		expect(docs.get(`reports/${ISSUE_NUMBER}`)).toMatchObject({
			uid: CALLER_UID,
			issueNumber: ISSUE_NUMBER,
			comment: COMMENT,
			status: "open",
		});

		// Close it 12 months before NOW so the outcome job expires it.
		docs.set(`reports/${ISSUE_NUMBER}`, {
			...(docs.get(`reports/${ISSUE_NUMBER}`) as Data),
			status: "resolved",
			closedAt: TWELVE_MONTHS_AGO,
		});

		await mod.updateReportOutcomes({
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: NOW,
		});

		expect(docs.has(`reports/${ISSUE_NUMBER}`)).toBe(false);
		expect(docs.has("reports/102")).toBe(true);
		expect(docs.get("reports/102")).toMatchObject({
			comment: "MARKER_COMMENT_RECENT_HU1506",
			status: "resolved",
			issueNumber: 102,
		});
		expect(docs.has("reports/103")).toBe(true);
		expect(docs.get("reports/103")).toMatchObject({
			comment: "MARKER_COMMENT_OPEN_HU1506",
			status: "open",
			issueNumber: 103,
		});
	});
});
