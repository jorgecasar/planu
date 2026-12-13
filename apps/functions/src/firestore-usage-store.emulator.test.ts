import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createFirestoreUsageStore } from "./firestore-usage-store.js";

// Runs against the Firestore emulator: `npm run test:emulators`.
const app = initializeApp({ projectId: "planu-app" }, "usage-store-test");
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

describe("createFirestoreUsageStore", () => {
	it("concurrent reservations never exceed the cap", async () => {
		const results = await Promise.all(
			Array.from({ length: 12 }, () => store.reserve("u1", "20261213", 5)),
		);
		expect(results.filter(Boolean)).toHaveLength(5);
	});

	it("releases a slot, never below zero, and counts per user and day", async () => {
		await store.reserve("u1", "20261213", 1);
		expect(await store.reserve("u1", "20261213", 1)).toBe(false);
		expect(await store.reserve("u2", "20261213", 1)).toBe(true);
		expect(await store.reserve("u1", "20261214", 1)).toBe(true);

		await store.release("u1", "20261213");
		await store.release("u1", "20261213");
		expect(await store.reserve("u1", "20261213", 1)).toBe(true);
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
