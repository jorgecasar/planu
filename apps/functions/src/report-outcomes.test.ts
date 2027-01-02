/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from "vitest";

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

function toMillis(value: unknown): number {
	if (value instanceof Date) return value.getTime();
	if (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { toMillis?: unknown }).toMillis === "function"
	) {
		return (value as { toMillis: () => number }).toMillis();
	}
	if (typeof value === "string") return Date.parse(value);
	return Number.NaN;
}

function matchesFilter(data: Data, [field, op, value]: Filter): boolean {
	const actual = toComparable(data[field]);
	const expected = toComparable(value);
	if (op === "==") return actual === expected;
	if (op === "!=") return actual !== expected;
	if (op === "in") {
		return (
			Array.isArray(value) &&
			value.some((item) => toComparable(item) === actual)
		);
	}
	if (op === "not-in") {
		return (
			Array.isArray(value) &&
			!value.some((item) => toComparable(item) === actual)
		);
	}
	if (typeof actual === "number" && typeof expected === "number") {
		if (op === "<") return actual < expected;
		if (op === "<=") return actual <= expected;
		if (op === ">") return actual > expected;
		if (op === ">=") return actual >= expected;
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
const PRIVATE_ISSUES_URL =
	"https://api.github.com/repos/jorgecasar/planu-reports/issues";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1359";
const UID_A = "MARKER_UID_A_HU1359";
const UID_B = "MARKER_UID_B_HU1359";
const UID_C = "MARKER_UID_C_HU1359";
const DAY_ONE = new Date("2026-12-26T10:00:00.000Z");
const DAY_TWO = new Date("2026-12-27T10:00:00.000Z");

const onScheduleMock = vi.hoisted(() =>
	vi.fn((options: unknown, handler: unknown) => ({
		__options: options,
		__handler: handler,
	})),
);

const loggerMocks = vi.hoisted(() => ({
	info: vi.fn(),
	warn: vi.fn(),
	error: vi.fn(),
	debug: vi.fn(),
	log: vi.fn(),
}));

vi.mock("firebase-functions/v2/scheduler", async (original) => ({
	...(await original<object>()),
	onSchedule: onScheduleMock,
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

function methodOf(init?: RequestInit): string {
	return (init?.method ?? "GET").toUpperCase();
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function isDailySchedule(schedule: unknown): boolean {
	if (typeof schedule !== "string") return false;
	const trimmed = schedule.trim().toLowerCase();
	if (/^\d+\s+\d+\s+\*\s+\*\s+\*$/.test(trimmed)) return true;
	if (trimmed === "every 24 hours") return true;
	if (/^every day(\s+\d{2}:\d{2})?$/.test(trimmed)) return true;
	return false;
}

async function loadModule(): Promise<ReportOutcomesModule> {
	return (await import(/* @vite-ignore */ MODULE_PATH)) as ReportOutcomesModule;
}

describe("HU-1359 report outcomes", () => {
	it("wires a daily scheduled function in europe-west1 with GITHUB_REPORTS_TOKEN", async () => {
		expect(Object.keys(import.meta.glob("./report-outcomes.ts"))).toHaveLength(
			1,
		);
		const mod = await loadModule();
		expect(typeof mod.updateReportOutcomes).toBe("function");

		const indexMod = (await import("./index.js")) as Record<string, unknown>;
		const scheduledExports = Object.values(indexMod).filter(
			(
				value,
			): value is {
				__options?: Record<string, unknown>;
				__handler?: unknown;
			} =>
				typeof value === "object" &&
				value !== null &&
				"__options" in value &&
				"__handler" in value,
		);
		const dailyReportJob = scheduledExports.find((entry) => {
			const opts = entry.__options;
			const secrets = opts?.["secrets"];
			const hasReportsToken =
				Array.isArray(secrets) &&
				secrets.some(
					(s) =>
						typeof s === "object" &&
						s !== null &&
						(s as { name?: unknown }).name === "GITHUB_REPORTS_TOKEN",
				);
			return (
				opts?.["region"] === "europe-west1" &&
				hasReportsToken &&
				isDailySchedule(opts?.["schedule"])
			);
		});

		expect(dailyReportJob).toBeDefined();
		expect(typeof dailyReportJob?.__handler).toBe("function");
	}, 60_000);

	it("reads each open report's private issue, marks completed as resolved and not_planned as discarded with closing date, and leaves open issues open", async () => {
		expect(Object.keys(import.meta.glob("./report-outcomes.ts"))).toHaveLength(
			1,
		);
		const mod = await loadModule();

		const closedCompletedAt = "2026-12-20T12:00:00.000Z";
		const closedNotPlannedAt = "2026-12-21T15:30:00.000Z";
		const createdDate = new Date("2026-12-10T09:00:00.000Z");

		const { firestore, docs } = fakeFirestore({
			"reports/101": {
				uid: UID_A,
				type: "problem",
				date: createdDate,
				status: "open",
			},
			"reports/102": {
				uid: UID_B,
				type: "idea",
				date: createdDate,
				status: "open",
			},
			"reports/103": {
				uid: UID_C,
				type: "problem",
				date: createdDate,
				status: "open",
			},
		});

		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url = urlOf(input);
			const method = methodOf(init);
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/101`) {
				return jsonResponse({
					number: 101,
					state: "closed",
					state_reason: "completed",
					closed_at: closedCompletedAt,
				});
			}
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/102`) {
				return jsonResponse({
					number: 102,
					state: "closed",
					state_reason: "not_planned",
					closed_at: closedNotPlannedAt,
				});
			}
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/103`) {
				return jsonResponse({
					number: 103,
					state: "open",
					state_reason: null,
					closed_at: null,
				});
			}
			return new Response("unexpected", { status: 500 });
		});

		await mod.updateReportOutcomes({
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: DAY_ONE,
		});

		const report101 = docs.get("reports/101");
		const report102 = docs.get("reports/102");
		const report103 = docs.get("reports/103");

		expect(report101).toEqual(
			expect.objectContaining({
				uid: UID_A,
				type: "problem",
				status: "resolved",
			}),
		);
		expect(toMillis(report101?.["closedAt"])).toBe(
			Date.parse(closedCompletedAt),
		);

		expect(report102).toEqual(
			expect.objectContaining({
				uid: UID_B,
				type: "idea",
				status: "discarded",
			}),
		);
		expect(toMillis(report102?.["closedAt"])).toBe(
			Date.parse(closedNotPlannedAt),
		);

		expect(report103).toEqual(
			expect.objectContaining({
				uid: UID_C,
				type: "problem",
				status: "open",
			}),
		);
		expect(report103?.["closedAt"]).toBeUndefined();

		const requestedUrls = fetchMock.mock.calls.map((call) => urlOf(call[0]));
		expect(requestedUrls).toEqual(
			expect.arrayContaining([
				`${PRIVATE_ISSUES_URL}/101`,
				`${PRIVATE_ISSUES_URL}/102`,
				`${PRIVATE_ISSUES_URL}/103`,
			]),
		);
		for (const url of requestedUrls) {
			expect(url).not.toContain("jorgecasar/planu/issues");
		}
	});

	it("closes several reports linked to the same public issue independently on their own private issue", async () => {
		expect(Object.keys(import.meta.glob("./report-outcomes.ts"))).toHaveLength(
			1,
		);
		const mod = await loadModule();

		const closedFirstAt = "2026-12-25T11:00:00.000Z";
		const closedSecondAt = "2026-12-27T08:00:00.000Z";
		const createdDate = new Date("2026-12-15T10:00:00.000Z");

		const { firestore, docs } = fakeFirestore({
			"reports/201": {
				uid: UID_A,
				type: "problem",
				date: createdDate,
				status: "open",
			},
			"reports/202": {
				uid: UID_B,
				type: "problem",
				date: createdDate,
				status: "open",
			},
		});

		let secondClosed = false;
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url = urlOf(input);
			const method = methodOf(init);
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/201`) {
				return jsonResponse({
					number: 201,
					state: "closed",
					state_reason: "completed",
					closed_at: closedFirstAt,
					body: "Linked to jorgecasar/planu#999",
				});
			}
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/202`) {
				return jsonResponse(
					secondClosed
						? {
								number: 202,
								state: "closed",
								state_reason: "not_planned",
								closed_at: closedSecondAt,
								body: "Linked to jorgecasar/planu#999",
							}
						: {
								number: 202,
								state: "open",
								state_reason: null,
								closed_at: null,
								body: "Linked to jorgecasar/planu#999",
							},
				);
			}
			return new Response("unexpected", { status: 500 });
		});

		await mod.updateReportOutcomes({
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: DAY_ONE,
		});

		expect(docs.get("reports/201")?.["status"]).toBe("resolved");
		expect(toMillis(docs.get("reports/201")?.["closedAt"])).toBe(
			Date.parse(closedFirstAt),
		);
		expect(docs.get("reports/202")?.["status"]).toBe("open");
		expect(docs.get("reports/202")?.["closedAt"]).toBeUndefined();

		secondClosed = true;
		fetchMock.mockClear();

		await mod.updateReportOutcomes({
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: DAY_TWO,
		});

		expect(docs.get("reports/201")?.["status"]).toBe("resolved");
		expect(toMillis(docs.get("reports/201")?.["closedAt"])).toBe(
			Date.parse(closedFirstAt),
		);
		expect(docs.get("reports/202")?.["status"]).toBe("discarded");
		expect(toMillis(docs.get("reports/202")?.["closedAt"])).toBe(
			Date.parse(closedSecondAt),
		);
		const dayTwoUrls = fetchMock.mock.calls.map((call) => urlOf(call[0]));
		expect(dayTwoUrls).toContain(`${PRIVATE_ISSUES_URL}/202`);
		expect(dayTwoUrls).not.toContain(`${PRIVATE_ISSUES_URL}/201`);
		for (const url of dayTwoUrls) {
			expect(url).not.toContain("jorgecasar/planu/issues");
		}
	});

	it("deletes the uid comment before the record twelve months after closing, keeps newer closed reports, and treats 410 as gone", async () => {
		expect(Object.keys(import.meta.glob("./report-outcomes.ts"))).toHaveLength(
			1,
		);
		const mod = await loadModule();

		const now = new Date("2027-12-26T10:00:00.000Z");
		const createdDate = new Date("2026-09-01T10:00:00.000Z");

		const { firestore, docs } = fakeFirestore({
			"reports/401": {
				uid: UID_A,
				type: "problem",
				date: createdDate,
				status: "resolved",
				closedAt: new Date("2026-12-20T10:00:00.000Z"),
			},
			"reports/402": {
				uid: UID_B,
				type: "idea",
				date: createdDate,
				status: "discarded",
				closedAt: new Date("2026-11-01T10:00:00.000Z"),
			},
			"reports/403": {
				uid: UID_C,
				type: "problem",
				date: createdDate,
				status: "resolved",
				closedAt: new Date("2027-01-15T10:00:00.000Z"),
			},
			"reports/404": {
				uid: UID_A,
				type: "problem",
				date: createdDate,
				status: "resolved",
				closedAt: new Date("2026-10-01T10:00:00.000Z"),
			},
		});

		const recordExistedAtCommentDelete: Record<string, boolean> = {};
		const deletedCommentUrls: string[] = [];

		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url = urlOf(input);
			const method = methodOf(init);
			if (method === "GET" && url.includes("/issues/401/comments")) {
				return jsonResponse([
					{ id: 8001, body: "Human triage note" },
					{ id: 8002, body: `Account: ${UID_A}` },
				]);
			}
			if (method === "GET" && url.includes("/issues/402/comments")) {
				return jsonResponse([{ id: 8003, body: `Account: ${UID_B}` }]);
			}
			if (method === "GET" && url.includes("/issues/404/comments")) {
				return new Response("gone", { status: 410 });
			}
			if (
				method === "DELETE" &&
				url === `${PRIVATE_ISSUES_URL}/comments/8002`
			) {
				recordExistedAtCommentDelete["401"] = docs.has("reports/401");
				deletedCommentUrls.push(url);
				return new Response(null, { status: 204 });
			}
			if (
				method === "DELETE" &&
				url === `${PRIVATE_ISSUES_URL}/comments/8003`
			) {
				recordExistedAtCommentDelete["402"] = docs.has("reports/402");
				deletedCommentUrls.push(url);
				return new Response(null, { status: 204 });
			}
			return new Response("unexpected", { status: 500 });
		});

		await mod.updateReportOutcomes({
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
			now,
		});

		expect(docs.has("reports/401")).toBe(false);
		expect(docs.has("reports/402")).toBe(false);
		expect(docs.has("reports/404")).toBe(false);
		expect(docs.has("reports/403")).toBe(true);

		expect(recordExistedAtCommentDelete).toEqual({
			"401": true,
			"402": true,
		});
		expect(deletedCommentUrls).toEqual(
			expect.arrayContaining([
				`${PRIVATE_ISSUES_URL}/comments/8002`,
				`${PRIVATE_ISSUES_URL}/comments/8003`,
			]),
		);
		expect(
			deletedCommentUrls.some((url) => url.includes("/comments/8001")),
		).toBe(false);
		expect(
			fetchMock.mock.calls.some((call) => urlOf(call[0]).includes("/403/")),
		).toBe(false);
	});

	it("keeps the record when deleting the uid comment fails so it is retried, without stopping other expired reports", async () => {
		expect(Object.keys(import.meta.glob("./report-outcomes.ts"))).toHaveLength(
			1,
		);
		const mod = await loadModule();

		const now = new Date("2027-12-26T10:00:00.000Z");
		const nextDay = new Date("2027-12-27T10:00:00.000Z");
		const createdDate = new Date("2026-09-01T10:00:00.000Z");

		const { firestore, docs } = fakeFirestore({
			"reports/501": {
				uid: UID_A,
				type: "problem",
				date: createdDate,
				status: "resolved",
				closedAt: new Date("2026-10-01T10:00:00.000Z"),
			},
			"reports/502": {
				uid: UID_B,
				type: "idea",
				date: createdDate,
				status: "discarded",
				closedAt: new Date("2026-10-02T10:00:00.000Z"),
			},
		});

		let failDeleteFirst = true;
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url = urlOf(input);
			const method = methodOf(init);
			if (method === "GET" && url.includes("/issues/501/comments")) {
				return jsonResponse([{ id: 9001, body: `Account: ${UID_A}` }]);
			}
			if (method === "GET" && url.includes("/issues/502/comments")) {
				return jsonResponse([{ id: 9002, body: `Account: ${UID_B}` }]);
			}
			if (
				method === "DELETE" &&
				url === `${PRIVATE_ISSUES_URL}/comments/9001`
			) {
				return failDeleteFirst
					? new Response("server error", { status: 500 })
					: new Response(null, { status: 204 });
			}
			if (
				method === "DELETE" &&
				url === `${PRIVATE_ISSUES_URL}/comments/9002`
			) {
				return new Response(null, { status: 204 });
			}
			return new Response("unexpected", { status: 500 });
		});

		await mod.updateReportOutcomes({
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
			now,
		});

		expect(docs.has("reports/501")).toBe(true);
		expect(docs.has("reports/502")).toBe(false);

		failDeleteFirst = false;

		await mod.updateReportOutcomes({
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
			now: nextDay,
		});

		expect(docs.has("reports/501")).toBe(false);
	});

	it("leaves an open report open on GitHub failure, continues with other reports, retries the next day, and never logs uid or token", async () => {
		expect(Object.keys(import.meta.glob("./report-outcomes.ts"))).toHaveLength(
			1,
		);
		const mod = await loadModule();

		const closedOkAt = "2026-12-25T10:00:00.000Z";
		const closedRetryAAt = "2026-12-26T14:00:00.000Z";
		const closedRetryBAt = "2026-12-26T16:00:00.000Z";
		const createdDate = new Date("2026-12-01T10:00:00.000Z");

		const { firestore, docs } = fakeFirestore({
			"reports/601": {
				uid: UID_A,
				type: "problem",
				date: createdDate,
				status: "open",
			},
			"reports/602": {
				uid: UID_B,
				type: "idea",
				date: createdDate,
				status: "open",
			},
			"reports/603": {
				uid: UID_C,
				type: "problem",
				date: createdDate,
				status: "open",
			},
		});

		let githubRecovered = false;
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url = urlOf(input);
			const method = methodOf(init);
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/601`) {
				if (!githubRecovered) {
					throw new Error(`MARKER_NETWORK_ERR_HU1359 ${CREDENTIAL}`);
				}
				return jsonResponse({
					number: 601,
					state: "closed",
					state_reason: "completed",
					closed_at: closedRetryAAt,
				});
			}
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/602`) {
				if (!githubRecovered) {
					return new Response("service unavailable", { status: 503 });
				}
				return jsonResponse({
					number: 602,
					state: "closed",
					state_reason: "not_planned",
					closed_at: closedRetryBAt,
				});
			}
			if (method === "GET" && url === `${PRIVATE_ISSUES_URL}/603`) {
				return jsonResponse({
					number: 603,
					state: "closed",
					state_reason: "completed",
					closed_at: closedOkAt,
				});
			}
			return new Response("unexpected", { status: 500 });
		});

		const consoleSpies = [
			vi.spyOn(console, "log").mockImplementation(() => {}),
			vi.spyOn(console, "info").mockImplementation(() => {}),
			vi.spyOn(console, "warn").mockImplementation(() => {}),
			vi.spyOn(console, "error").mockImplementation(() => {}),
		];

		try {
			await mod.updateReportOutcomes({
				firestore,
				token: CREDENTIAL,
				fetch: fetchMock,
				now: DAY_ONE,
			});

			expect(docs.get("reports/601")?.["status"]).toBe("open");
			expect(docs.get("reports/601")?.["closedAt"]).toBeUndefined();
			expect(docs.get("reports/602")?.["status"]).toBe("open");
			expect(docs.get("reports/602")?.["closedAt"]).toBeUndefined();
			expect(docs.get("reports/603")?.["status"]).toBe("resolved");
			expect(toMillis(docs.get("reports/603")?.["closedAt"])).toBe(
				Date.parse(closedOkAt),
			);

			githubRecovered = true;

			await mod.updateReportOutcomes({
				firestore,
				token: CREDENTIAL,
				fetch: fetchMock,
				now: DAY_TWO,
			});

			expect(docs.get("reports/601")?.["status"]).toBe("resolved");
			expect(toMillis(docs.get("reports/601")?.["closedAt"])).toBe(
				Date.parse(closedRetryAAt),
			);
			expect(docs.get("reports/602")?.["status"]).toBe("discarded");
			expect(toMillis(docs.get("reports/602")?.["closedAt"])).toBe(
				Date.parse(closedRetryBAt),
			);

			const allLogs = JSON.stringify([
				...loggerMocks.info.mock.calls,
				...loggerMocks.warn.mock.calls,
				...loggerMocks.error.mock.calls,
				...loggerMocks.debug.mock.calls,
				...loggerMocks.log.mock.calls,
				...consoleSpies.flatMap((spy) => spy.mock.calls),
			]);
			expect(allLogs).not.toContain(UID_A);
			expect(allLogs).not.toContain(UID_B);
			expect(allLogs).not.toContain(UID_C);
			expect(allLogs).not.toContain(CREDENTIAL);
		} finally {
			for (const spy of consoleSpies) spy.mockRestore();
		}
	});
});
