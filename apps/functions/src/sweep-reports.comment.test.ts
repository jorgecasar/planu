import { describe, expect, it, vi } from "vitest";

interface RateLimitStore {
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
}

const GONE_UID = "MARKER_GONE_UID_HU1506";
const STAYS_UID = "MARKER_STAYS_UID_HU1506";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1506";
const ISSUE_NUMBER = 812;
const COMMENT = "MARKER_COMMENT_HU1506_DELETE";
const NOW = new Date("2026-12-26T10:00:00.000Z");

const VALID_PROBLEM_WITH_COMMENT = {
	kind: "problem",
	screen: "Lista de planes",
	problemType: "No se guarda",
	browser: "Chrome",
	device: "mobile",
	appVersion: "1.2.3",
	comment: COMMENT,
};

const authedCall = (data: unknown) => ({
	auth: { uid: GONE_UID, token: { email_verified: true } },
	data,
});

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

vi.mock("firebase-functions", async (orig) => ({
	...(await orig<object>()),
	logger: loggerMocks,
}));

function createFirestore() {
	const docs = new Map<string, Record<string, unknown>>();
	const ref = (path: string) => ({
		id: path.split("/").at(-1) as string,
		async delete() {
			docs.delete(path);
		},
		async get() {
			const data = docs.get(path);
			return {
				exists: data !== undefined,
				id: path.split("/").at(-1) as string,
				data: () => (data ? { ...data } : undefined),
				get: (field: string) => data?.[field],
			};
		},
		async set(data: Record<string, unknown>) {
			docs.set(path, { ...data });
		},
	});
	const query = (
		collection: string,
		filters: Array<[string, string, unknown]>,
	) => ({
		where: (field: string, op: string, value: unknown) =>
			query(collection, [...filters, [field, op, value]]),
		select: () => ({
			async get() {
				const snapshots = [...docs.entries()]
					.filter(([path]) => path.startsWith(`${collection}/`))
					.filter(([, data]) =>
						filters.every(
							([field, op, value]) => op === "==" && data[field] === value,
						),
					)
					.map(([path]) => ({
						id: path.split("/").at(-1) as string,
						ref: {
							delete: async () => {
								docs.delete(path);
							},
						},
					}));
				return { docs: snapshots };
			},
		}),
		async get() {
			const snapshots = [...docs.entries()]
				.filter(([path]) => path.startsWith(`${collection}/`))
				.filter(([, data]) =>
					filters.every(
						([field, op, value]) => op === "==" && data[field] === value,
					),
				)
				.map(([path, data]) => ({
					id: path.split("/").at(-1) as string,
					ref: {
						delete: async () => {
							docs.delete(path);
						},
					},
					get: (field: string) => data[field],
					data: () => ({ ...data }),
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
				...query(name, []),
				doc: (id: string) => ref(`${name}/${id}`),
			}),
		} as unknown as import("firebase-admin/firestore").Firestore,
		docs,
	};
}

describe("HU-1506 sweep reports", () => {
	it("deletes the report record and its comment for the deleted account and no other account's", async () => {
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
		const { sweepReports } = await import("./sweep-reports.js");
		const { firestore, docs } = createFirestore();
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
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
		const store: RateLimitStore = {
			reserve: vi.fn(async () => true),
		};

		await reportMod.handleReportProblem(
			authedCall(VALID_PROBLEM_WITH_COMMENT),
			{
				store,
				token: CREDENTIAL,
				fetch: fetchMock,
				now: NOW,
				firestore,
			},
		);
		// Another account's report stays.
		docs.set("reports/303", {
			uid: STAYS_UID,
			type: "problem",
			status: "open",
			issueNumber: 303,
			comment: "MARKER_COMMENT_STAYS_HU1506",
			date: NOW,
		});

		expect(docs.get(`reports/${ISSUE_NUMBER}`)).toMatchObject({
			uid: GONE_UID,
			issueNumber: ISSUE_NUMBER,
			comment: COMMENT,
		});

		await sweepReports(GONE_UID, {
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
		});

		expect(docs.has(`reports/${ISSUE_NUMBER}`)).toBe(false);
		expect(docs.has("reports/303")).toBe(true);
		expect(docs.get("reports/303")).toMatchObject({
			uid: STAYS_UID,
			comment: "MARKER_COMMENT_STAYS_HU1506",
		});
	});
});
