import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";
import type { SuggestEventInfoDeps } from "./suggest-event-info.js";
import type { SuggestInfoDeps, SuggestInfoRequest } from "./suggest-info-ai.js";
import { infoUrlKey, type SuggestedInfo } from "./suggested-info.js";

/** HU-911: `createFirestoreSuggestedInfoStore(db)` & `suggestEventInfo`. */
type D = Record<string, unknown>;
type Stores = Pick<SuggestEventInfoDeps, "events" | "cache">;
type StoreFn = (db: Firestore) => Stores;
type CallFn = (r: { auth?: D; data: unknown }) => Promise<unknown>;
const MOD: string = "./firestore-suggested-info-store.js";
const [UID, EID] = ["MARKER_UID_HU911", "MARKER_EVENT_HU911"];
const [U, T] = ["https://example.com/MARKER_PATH_HU911", "https://t.test/a"];
const LINKS = [{ label: "T", url: T }];
const AUTH = { uid: UID, token: { email_verified: true, premium: true } };
const FIELDS = "expiresAt,infoUrl,infoUrlKey,links,sources,updatedAt";
const MARKERS = "MARKER_PATH_HU911 example.com MARKER_T MARKER_D MARKER_L";
const META =
	'{"isPublic":true,"title":"MARKER_T","description":"MARKER_D","location":"MARKER_L"}';
const BASE: D = { ...JSON.parse(META), memberIds: [UID], infoUrl: U };
const REC = JSON.parse(
	'{"model":"m","promptTokenCount":1,"candidatesTokenCount":1,"totalTokenCount":2,"durationMs":1}',
);
const INFO_BASE = { infoUrl: U, links: LINKS, sources: [] };
const ts = (d: Date) => Timestamp.fromDate(d);
const asDate = (v: unknown) => (v instanceof Timestamp ? v.toDate() : v);
const fmt = (a: unknown) =>
	a instanceof Error ? a.message : JSON.stringify(a);

function fakeDb(init: Record<string, D> = {}) {
	const docs = new Map<string, D>(Object.entries(init));
	const [reads, added]: [string[], string[]] = [[], []];
	const ref = (path: string) => ({
		path,
		get: async () => {
			reads.push(path);
			const d = docs.get(path);
			return { exists: !!d, data: () => (d ? { ...d } : undefined) };
		},
		set: async (d: D) => void docs.set(path, { ...d }),
	});
	const tx = {
		get: (r: ReturnType<typeof ref>) => r.get(),
		set: (r: ReturnType<typeof ref>, d: D) => docs.set(r.path, { ...d }),
		update: (r: ReturnType<typeof ref>, d: D) =>
			docs.set(r.path, { ...docs.get(r.path), ...d }),
	};
	const db = {
		doc: ref,
		collection: (c: string) => ({
			doc: (id: string) => ref(`${c}/${id}`),
			add: async () => (added.push(c) ? ref(`${c}/a`) : ref(`${c}/a`)),
		}),
		runTransaction: <T>(fn: (t: typeof tx) => Promise<T>) => fn(tx),
	};
	return { db: db as unknown as Firestore, docs, reads, added };
}

const m = vi.hoisted(() => {
	const entries = new Map<unknown, { options: D; handler: CallFn }>();
	const dbs: Array<string | undefined> = [];
	const box: { cur?: ReturnType<typeof fakeDb>; info?: SuggestedInfo } = {};
	const gen = vi.fn(async (_r: SuggestInfoRequest, _d: SuggestInfoDeps) => {
		return box.info as SuggestedInfo;
	});
	const onCall = vi.fn((options: D, handler: CallFn) => {
		const h = { options, handler };
		entries.set(h, h);
		return h;
	});
	const proxy = {
		doc: (p: string) => box.cur?.db.doc(p),
		collection: (c: string) => box.cur?.db.collection(c),
		runTransaction: (fn: never) => box.cur?.db.runTransaction(fn),
	} as unknown as Firestore;
	return { entries, dbs, box, proxy, gen, onCall };
});

vi.mock("firebase-functions/v2/https", async (o) => ({
	...(await o<object>()),
	onCall: m.onCall,
}));
vi.mock("firebase-admin/firestore", async (o) => ({
	...(await o<object>()),
	getFirestore: vi.fn((_a?: unknown, db?: string) => {
		m.dbs.push(db);
		return m.proxy;
	}),
}));
vi.mock("./suggest-info-ai.js", () => ({ generateSuggestedInfo: m.gen }));

const loadStore = () =>
	import(MOD).then(
		(x: D) => x["createFirestoreSuggestedInfoStore"] as StoreFn | undefined,
		() => undefined,
	);
const loadCall = async () =>
	m.entries.get(((await import("./index.js")) as D)["suggestEventInfo"]);
const infoOf = (d: string, u: Date, e: Date): SuggestedInfo => ({
	...INFO_BASE,
	infoUrlKey: d,
	updatedAt: u,
	expiresAt: e,
});
const onlyPlanu = () => m.dbs.length > 0 && m.dbs.every((x) => x === "planu");

afterEach(() => {
	vi.restoreAllMocks();
	m.gen.mockClear();
});

describe("HU-911 suggested info store and callable", () => {
	it("reads events/{eventId} and reads/writes suggestedInfo/{infoUrlKey}", async () => {
		const create = await loadStore();
		expect(create).toBeTypeOf("function");
		if (!create) return;
		const [end, u, e] = [new Date(18e11), new Date(17e11), new Date(19e11)];
		const d = (await infoUrlKey(U)) as string;
		const info = infoOf(d, u, e);
		const stub = fakeDb({
			[`events/${EID}`]: { ...BASE, endDate: ts(end) },
			"events/no": BASE,
			[`suggestedInfo/${d}`]: { ...info, updatedAt: ts(u), expiresAt: ts(e) },
			"suggestedInfo/bad": { ...info, userId: UID },
		});
		const { events, cache } = create(stub.db);
		const got = await events.get(EID);
		expect(got).toMatchObject({ memberIds: [UID], isPublic: true, infoUrl: U });
		expect(got?.endDate).toEqual(end);
		expect((await events.get("no"))?.endDate ?? null).toBeNull();
		expect(await events.get("x")).toBeUndefined();
		expect(await cache.get(d)).toEqual(info);
		expect(await cache.get("bad")).toBeUndefined();
		expect(await cache.get("x")).toBeUndefined();
		stub.docs.delete(`suggestedInfo/${d}`);
		await cache.set(info);
		const saved = stub.docs.get(`suggestedInfo/${d}`);
		const cols = Object.keys(saved ?? {}).sort();
		expect(cols.join(",")).toBe(FIELDS);
		const dates = [asDate(saved?.["updatedAt"]), asDate(saved?.["expiresAt"])];
		expect([dates, await cache.get(d)]).toEqual([[u, e], info]);
	});

	it("enforces App Check in EU (30s), uses planu, and avoids logging", async () => {
		const entry = await loadCall();
		expect(entry).toBeDefined();
		expect(entry?.options?.["region"]).toBe(FUNCTIONS_REGION);
		expect(entry?.options?.["enforceAppCheck"]).toBe(true);
		expect(entry?.options?.["timeoutSeconds"]).toBe(30);
		if (!entry) return;
		const run = (eventId: string) =>
			entry.handler({ auth: AUTH, data: { eventId } });
		const lvls = ["debug", "info", "warn", "error", "log"] as const;
		const spies = lvls.flatMap((l) => [
			vi.spyOn(logger, l).mockImplementation(() => {}),
			vi.spyOn(console, l).mockImplementation(() => {}),
		]);
		const d = (await infoUrlKey(U)) as string;
		const [u, fut] = [new Date(Date.now() - 6e4), new Date(Date.now() + 7e8)];
		const ev = { ...BASE, endDate: ts(fut) };
		const info = infoOf(d, u, fut);
		m.box.info = info;
		const db = fakeDb({
			[`events/${EID}`]: ev,
			"events/p": { ...ev, isPublic: false },
			[`suggestedInfo/${d}`]: { ...info, updatedAt: ts(u), expiresAt: ts(fut) },
		});
		m.box.cur = db;
		await run(EID);
		expect([onlyPlanu(), m.gen.mock.calls.length]).toEqual([true, 0]);
		expect(db.reads).toContain(`events/${EID}`);
		expect(db.reads).toContain(`suggestedInfo/${d}`);
		db.docs.delete(`suggestedInfo/${d}`);
		await run(EID);
		const deps = m.gen.mock.calls[0]?.[1];
		const slotId = "d";
		await deps?.usage.reserve(UID, [{ window: "day", key: slotId, cap: 5 }]);
		await deps?.usage.record({ userId: UID, ...REC });
		const saved = db.docs.get(`suggestedInfo/${d}`);
		expect([onlyPlanu(), m.gen.mock.calls.length]).toEqual([true, 1]);
		expect(deps?.models.modelFor).toBeTypeOf("function");
		expect([saved?.["infoUrlKey"], saved?.["links"]]).toEqual([d, LINKS]);
		expect([
			db.docs.has(`aiQuota/${UID}_d`),
			db.added.includes("aiUsage"),
		]).toEqual([true, true]);
		await run("p").catch(() => {});
		db.docs.delete(`suggestedInfo/${d}`);
		m.gen.mockRejectedValueOnce(new Error("boom"));
		await run(EID).catch(() => {});
		const flat = spies.flatMap((s) => s.mock.calls).flat();
		const out = flat.map(fmt).join(" ");
		for (const k of MARKERS.split(" ")) expect(out).not.toContain(k);
	});
});
