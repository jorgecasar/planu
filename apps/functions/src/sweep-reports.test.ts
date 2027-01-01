import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { sweepReports } from "./sweep-reports.js";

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
	return {
		firestore: {
			collection: (name: string) => ({
				...query(name, [], Number.POSITIVE_INFINITY),
				doc: (id: string) => ref(`${name}/${id}`),
			}),
		} as unknown as import("firebase-admin/firestore").Firestore,
		docs,
	};
}

const GONE_UID = "MARKER_GONE_UID_HU1369_SWEEP";
const STAYS_UID = "MARKER_STAYS_UID_HU1369_SWEEP";
const CREDENTIAL = "MARKER_GH_CREDENTIAL_HU1369_SWEEP";
const DAY = "2026-12-26";
const ISSUE_A = 101;
const goneHash = createHash("sha256").update(GONE_UID).digest("hex");
const staysHash = createHash("sha256").update(STAYS_UID).digest("hex");

function reportDoc(uid: string, issueNumber: number) {
	return {
		uid,
		type: "problem",
		status: "open",
		date: new Date("2026-12-26T10:00:00.000Z"),
		issueNumber,
	};
}

describe("sweepReports (HU-1369)", () => {
	it("deletes account comments, report records and per-account limit counters for the uid only", async () => {
		const { firestore, docs } = fakeFirestore({
			[`reports/${ISSUE_A}`]: reportDoc(GONE_UID, ISSUE_A),
			[`reports/303`]: reportDoc(STAYS_UID, 303),
			[`rateLimits/report_${goneHash}_${DAY}`]: { count: 2 },
			[`rateLimits/report_${staysHash}_${DAY}`]: { count: 1 },
			[`rateLimits/reportAll_${DAY}`]: { count: 5 },
		});
		const recordExistedAtCommentDelete: boolean[] = [];
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "GET" && url.includes("/comments?")) {
				return new Response(
					JSON.stringify([
						{ id: 7999, body: "Human note: keep me" },
						{ id: 7001, body: `Account: ${GONE_UID}` },
					]),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (method === "DELETE" && url.includes("/issues/comments/")) {
				recordExistedAtCommentDelete.push(docs.has(`reports/${ISSUE_A}`));
				return new Response(null, { status: 204 });
			}
			return new Response(null, { status: 204 });
		});

		await sweepReports(GONE_UID, {
			firestore,
			token: CREDENTIAL,
			fetch: fetchMock,
		});

		expect(docs.has(`reports/${ISSUE_A}`)).toBe(false);
		expect(docs.has("reports/303")).toBe(true);
		expect(docs.has(`rateLimits/report_${goneHash}_${DAY}`)).toBe(false);
		expect(docs.has(`rateLimits/report_${staysHash}_${DAY}`)).toBe(true);
		expect(docs.has(`rateLimits/reportAll_${DAY}`)).toBe(true);
		expect(recordExistedAtCommentDelete).toEqual([true]);

		const calls = (fetchMock.mock.calls as unknown[][]).map((c) => {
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
			calls.some(
				(c) =>
					c.method === "DELETE" &&
					c.url.includes("/issues/comments/7001") &&
					c.url.includes("github.com/repos/jorgecasar/planu-reports"),
			),
		).toBe(true);
		expect(calls.some((c) => c.url.includes("/issues/comments/7999"))).toBe(
			false,
		);
		expect(calls.some((c) => c.url.includes("jorgecasar/planu/issues"))).toBe(
			false,
		);
		for (const c of calls) {
			expect(c.url).not.toContain(GONE_UID);
		}
	});

	it("is repeatable and treats missing comments as already deleted", async () => {
		const { firestore, docs } = fakeFirestore({
			[`reports/${ISSUE_A}`]: reportDoc(GONE_UID, ISSUE_A),
		});
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "GET" && url.includes("/comments?")) {
				return new Response("not found", { status: 404 });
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

		await expect(
			sweepReports(GONE_UID, {
				firestore,
				token: CREDENTIAL,
				fetch: fetchMock,
			}),
		).resolves.toBeUndefined();
		expect(docs.has(`reports/${ISSUE_A}`)).toBe(false);

		await expect(
			sweepReports(GONE_UID, {
				firestore,
				token: CREDENTIAL,
				fetch: fetchMock,
			}),
		).resolves.toBeUndefined();
	});

	it("fails the sweep and keeps the record when comments GET is 404 but the repo is not reachable (HU-1369 A)", async () => {
		const { firestore, docs } = fakeFirestore({
			[`reports/${ISSUE_A}`]: reportDoc(GONE_UID, ISSUE_A),
		});
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "GET" && url.includes("/comments?")) {
				return new Response("not found", { status: 404 });
			}
			if (
				method === "GET" &&
				url ===
					"https://api.github.com/repos/jorgecasar/planu-reports/issues?per_page=1"
			) {
				return new Response("not found", { status: 404 });
			}
			return new Response("unexpected", { status: 500 });
		});

		await expect(
			sweepReports(GONE_UID, {
				firestore,
				token: CREDENTIAL,
				fetch: fetchMock,
			}),
		).rejects.toThrow();

		expect(docs.has(`reports/${ISSUE_A}`)).toBe(true);
		expect(
			fetchMock.mock.calls.some((call) => {
				const input = call[0];
				const url =
					typeof input === "string"
						? input
						: input instanceof URL
							? input.toString()
							: (input as Request).url;
				const init = call[1] as RequestInit | undefined;
				return (
					(init?.method ?? "GET").toUpperCase() === "DELETE" &&
					url.includes("/issues/comments/")
				);
			}),
		).toBe(false);
	});

	it("treats comments GET 410 as gone and still processes following records (HU-1369 B)", async () => {
		const ISSUE_GONE = 4100;
		const ISSUE_NEXT = 4200;
		const { firestore, docs } = fakeFirestore({
			[`reports/${ISSUE_GONE}`]: reportDoc(GONE_UID, ISSUE_GONE),
			[`reports/${ISSUE_NEXT}`]: reportDoc(GONE_UID, ISSUE_NEXT),
		});
		const deletedCommentIds: string[] = [];
		const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "GET" && url.includes(`/issues/${ISSUE_GONE}/comments?`)) {
				return new Response("gone", { status: 410 });
			}
			if (method === "GET" && url.includes(`/issues/${ISSUE_NEXT}/comments?`)) {
				return new Response(
					JSON.stringify([{ id: 7201, body: `Account: ${GONE_UID}` }]),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (method === "DELETE" && url.includes("/issues/comments/")) {
				deletedCommentIds.push(url);
				return new Response(null, { status: 204 });
			}
			return new Response("unexpected", { status: 500 });
		});

		await expect(
			sweepReports(GONE_UID, {
				firestore,
				token: CREDENTIAL,
				fetch: fetchMock,
			}),
		).resolves.toBeUndefined();

		expect(docs.has(`reports/${ISSUE_GONE}`)).toBe(false);
		expect(docs.has(`reports/${ISSUE_NEXT}`)).toBe(false);
		expect(
			deletedCommentIds.some((url) => url.includes("/issues/comments/7201")),
		).toBe(true);
	});
});
