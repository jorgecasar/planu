import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createFirestoreUsageStore } from "./firestore-usage-store.js";

// Runs against the Firestore emulator: `npm run test:emulators`.
const app = initializeApp({ projectId: "demo-planu" }, "usage-store-test");
const firestore = getFirestore(app, "planu");
const store = createFirestoreUsageStore(firestore);

beforeEach(async () => {
	for (const name of ["aiQuota", "aiUsage"]) {
		for (const doc of (await firestore.collection(name).get()).docs) {
			await doc.ref.delete();
		}
	}
});

afterAll(async () => {
	await deleteApp(app);
});

const slots = (day: string, cap: number, hourCap = 100) => [
	{ window: "hour" as const, key: `h${day}00`, cap: hourCap },
	{ window: "day" as const, key: `d${day}`, cap },
	{ window: "week" as const, key: "w20261207", cap: 1000 },
	{ window: "month" as const, key: "m202612", cap: 1000 },
];

describe("createFirestoreUsageStore", () => {
	it("concurrent reservations never exceed the cap", async () => {
		const results = await Promise.all(
			Array.from({ length: 12 }, () =>
				store.reserve("u1", slots("20261213", 5)),
			),
		);
		expect(results.filter((r) => r === undefined)).toHaveLength(5);
	});

	it("reports the full window and takes nothing from the others", async () => {
		// Hour cap 1: the second request is refused by the hour, and must not
		// have counted against the day either.
		expect(await store.reserve("u1", slots("20261213", 5, 1))).toBeUndefined();
		expect(await store.reserve("u1", slots("20261213", 5, 1))).toBe("hour");
		await store.release("u1", slots("20261213", 5, 1));
		const day = await firestore.collection("aiQuota").doc("u1_d20261213").get();
		expect(day.data()?.["count"]).toBe(0);
	});

	it("releases a slot, never below zero, and counts per user and day", async () => {
		await store.reserve("u1", slots("20261213", 1));
		expect(await store.reserve("u1", slots("20261213", 1))).toBe("day");
		expect(await store.reserve("u2", slots("20261213", 1))).toBeUndefined();
		expect(await store.reserve("u1", slots("20261214", 1))).toBeUndefined();

		await store.release("u1", slots("20261213", 1));
		await store.release("u1", slots("20261213", 1));
		expect(await store.reserve("u1", slots("20261213", 1))).toBeUndefined();
	});
	it("records usage under an auto id that never contains the uid", async () => {
		await store.record({
			userId: "uid-with-a-long-name",
			model: "m",
			promptTokenCount: 1,
			candidatesTokenCount: 2,
			totalTokenCount: 3,
			durationMs: 4,
		});
		const docs = (await firestore.collection("aiUsage").get()).docs;
		expect(docs).toHaveLength(1);
		expect(docs[0]?.id).not.toContain("uid-with-a-long-name");
		expect(docs[0]?.data()).toMatchObject({
			userId: "uid-with-a-long-name",
			source: "in_cloud",
		});
	});
});
