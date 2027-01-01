import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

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
		async update(data: Data) {
			const next = { ...(docs.get(path) ?? {}) };
			for (const [k, v] of Object.entries(data)) next[k] = v;
			docs.set(path, next);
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
		bulkWriter() {
			return {
				async delete(target: { path: string }) {
					docs.delete(target.path);
				},
				async set(target: { path: string }, data: Data) {
					docs.set(target.path, { ...data });
				},
				async update(target: { path: string }, data: Data) {
					const next = { ...(docs.get(target.path) ?? {}) };
					for (const [k, v] of Object.entries(data)) next[k] = v;
					docs.set(target.path, next);
				},
				async flush() {},
				async close() {},
			};
		},
	};
	return { firestore, docs };
}

function fakeBucket() {
	return { deleteFiles: vi.fn(async () => {}) };
}

const GONE = "MARKER_GONE_UID_HU1369";
const STAYS = "MARKER_STAYS_UID_HU1369";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1369";
const DAY = "2026-12-26";
const ISSUE_A = 101;
const ISSUE_B = 202;
const goneAccountHash = createHash("sha256").update(GONE).digest("hex");
const staysAccountHash = createHash("sha256").update(STAYS).digest("hex");

function reportDoc(uid: string, issueNumber: number) {
	return {
		uid,
		type: "problem",
		status: "open",
		date: new Date("2026-12-26T10:00:00.000Z"),
		issueNumber,
	};
}

type Sweep = (
	uid: string,
	deps: {
		firestore: unknown;
		bucket: {
			deleteFiles: (o: { prefix: string; force: boolean }) => Promise<unknown>;
		};
		token?: string;
		fetch?: typeof globalThis.fetch;
	},
) => Promise<void>;

async function loadSweep(): Promise<Sweep> {
	const mod = (await import("./sweep-owned-data.js")) as {
		sweepOwnedData: Sweep;
	};
	return mod.sweepOwnedData;
}

describe("sweepOwnedData — report trail (HU-1369)", () => {
	it("deletes uid comments from private issues, deletes reports records and report limit counters, is repeatable and safe on errors", async () => {
		const sweepOwnedData = await loadSweep();
		const { firestore, docs } = fakeFirestore({
			[`reports/${ISSUE_A}`]: reportDoc(GONE, ISSUE_A),
			[`reports/${ISSUE_B}`]: reportDoc(GONE, ISSUE_B),
			[`reports/303`]: reportDoc(STAYS, 303),
			// per-account report limit counter key shape used by report-problem
			[`rateLimits/report_${goneAccountHash}_${DAY}`]: {
				count: 2,
				expiresAt: new Date("2026-12-27T00:00:00.000Z"),
			},
			[`rateLimits/reportAll_${DAY}`]: {
				count: 5,
				expiresAt: new Date("2026-12-27T00:00:00.000Z"),
			},
			[`rateLimits/report_${staysAccountHash}_${DAY}`]: {
				count: 1,
				expiresAt: new Date("2026-12-27T00:00:00.000Z"),
			},
		});
		const events: string[] = [];
		const recordExistedAtCommentDelete: boolean[] = [];
		const accountCommentIdA = 7001;
		const accountCommentIdB = 7002;
		const unrelatedCommentId = 7999;
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const method = (init?.method ?? "GET").toUpperCase();
			events.push(`${method} ${url}`);
			if (method === "GET" && url.includes("/comments?")) {
				const issue = url.includes(`/issues/${ISSUE_A}/comments`)
					? ISSUE_A
					: ISSUE_B;
				const accountCommentId =
					issue === ISSUE_A ? accountCommentIdA : accountCommentIdB;
				return new Response(
					JSON.stringify([
						{ id: unrelatedCommentId, body: "Human note: keep me" },
						{ id: accountCommentId, body: `Account: ${GONE}` },
					]),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				);
			}
			// delete comment before deleting its report record
			if (method === "DELETE" && url.includes("/comments/")) {
				const issue =
					url.includes(String(accountCommentIdA)) ||
					url.includes(String(ISSUE_A))
						? ISSUE_A
						: url.includes(String(accountCommentIdB)) ||
								url.includes(String(ISSUE_B))
							? ISSUE_B
							: undefined;
				if (issue !== undefined) {
					recordExistedAtCommentDelete.push(docs.has(`reports/${issue}`));
				}
				return new Response(null, { status: 204 });
			}
			return new Response(null, { status: 204 });
		});

		await sweepOwnedData(GONE, {
			firestore,
			bucket: fakeBucket(),
			token: CREDENTIAL,
			fetch: fetchMock,
		});

		expect(docs.has(`reports/${ISSUE_A}`)).toBe(false);
		expect(docs.has(`reports/${ISSUE_B}`)).toBe(false);
		expect(docs.has("reports/303")).toBe(true);
		expect(docs.has(`rateLimits/report_${goneAccountHash}_${DAY}`)).toBe(false);
		expect(docs.has(`rateLimits/reportAll_${DAY}`)).toBe(true);
		expect(docs.has(`rateLimits/report_${staysAccountHash}_${DAY}`)).toBe(true);

		const deleteCalls = (fetchMock.mock.calls as unknown[][]).map((c) => {
			const input = c[0];
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: (input as Request).url;
			const init = c[1] as RequestInit | undefined;
			return { url, method: (init?.method ?? "GET").toUpperCase() };
		});
		expect(
			deleteCalls.some(
				(c) =>
					c.method === "GET" &&
					c.url.includes("github.com/repos/jorgecasar/planu-reports") &&
					c.url.includes(`/issues/${ISSUE_A}/comments`),
			),
		).toBe(true);
		expect(
			deleteCalls.some(
				(c) =>
					c.method === "GET" &&
					c.url.includes("github.com/repos/jorgecasar/planu-reports") &&
					c.url.includes(`/issues/${ISSUE_B}/comments`),
			),
		).toBe(true);
		expect(
			deleteCalls.some(
				(c) =>
					c.method === "DELETE" &&
					c.url.includes(
						"github.com/repos/jorgecasar/planu-reports/issues/comments/",
					) &&
					c.url.includes(String(accountCommentIdA)),
			),
		).toBe(true);
		expect(
			deleteCalls.some(
				(c) =>
					c.method === "DELETE" &&
					c.url.includes(
						"github.com/repos/jorgecasar/planu-reports/issues/comments/",
					) &&
					c.url.includes(String(accountCommentIdB)),
			),
		).toBe(true);
		expect(
			deleteCalls.some(
				(c) =>
					c.method === "DELETE" &&
					c.url.includes(`/issues/comments/${accountCommentIdA}`),
			),
		).toBe(true);
		expect(
			deleteCalls.some(
				(c) =>
					c.method === "DELETE" &&
					c.url.includes(`/issues/comments/${accountCommentIdB}`),
			),
		).toBe(true);
		expect(
			deleteCalls.some(
				(c) =>
					c.method === "DELETE" &&
					c.url.includes(`/issues/comments/${unrelatedCommentId}`),
			),
		).toBe(false);
		expect(
			deleteCalls.some((c) => c.url.includes("jorgecasar/planu/issues")),
		).toBe(false);
		for (const c of deleteCalls) {
			expect(c.url).not.toContain(GONE);
		}
		const firstCommentDelete = events.findIndex(
			(e) => e.startsWith("DELETE ") && e.includes("/comments/"),
		);
		expect(firstCommentDelete).toBeGreaterThanOrEqual(0);
		expect(recordExistedAtCommentDelete.length).toBeGreaterThan(0);
		expect(recordExistedAtCommentDelete.every(Boolean)).toBe(true);

		// idempotent: second run finds nothing and does nothing
		await expect(
			sweepOwnedData(GONE, {
				firestore,
				bucket: fakeBucket(),
				token: CREDENTIAL,
				fetch: fetchMock,
			}),
		).resolves.toBeUndefined();

		// 404 counts as already deleted
		const { firestore: db404, docs: docs404 } = fakeFirestore({
			[`reports/${ISSUE_B}`]: reportDoc(GONE, ISSUE_B),
		});
		const fetch404 = vi.fn<typeof globalThis.fetch>(async (input) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			if (
				url ===
				"https://api.github.com/repos/jorgecasar/planu-reports/issues?per_page=1"
			) {
				return new Response("[]", {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response("not found", { status: 404 });
		});
		await expect(
			sweepOwnedData(GONE, {
				firestore: db404,
				bucket: fakeBucket(),
				token: CREDENTIAL,
				fetch: fetch404,
			}),
		).resolves.toBeUndefined();
		expect(docs404.has(`reports/${ISSUE_B}`)).toBe(false);

		// other failure must make the deletion fail (no silent fallback)
		const { firestore: db500, docs: docs500 } = fakeFirestore({
			[`reports/303`]: { ...reportDoc(GONE, 303), commentId: 9001 },
		});
		const fetch500 = vi.fn<typeof globalThis.fetch>(
			async () => new Response("oops", { status: 500 }),
		);
		await expect(
			sweepOwnedData(GONE, {
				firestore: db500,
				bucket: fakeBucket(),
				token: CREDENTIAL,
				fetch: fetch500,
			}),
		).rejects.toBeDefined();
		expect(docs500.has("reports/303")).toBe(true);
	});
});
