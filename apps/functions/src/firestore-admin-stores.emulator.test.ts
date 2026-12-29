import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
	createFirestoreAuditStore,
	createFirestoreUsageReader,
} from "./firestore-admin-stores.js";

// Runs against the Firestore emulator: `npm run test:emulators`.
const app = initializeApp({ projectId: "demo-planu" }, "admin-stores-test");
const firestore = getFirestore(app, "planu");

async function wipe(name: string): Promise<void> {
	for (const doc of (await firestore.collection(name).get()).docs) {
		await doc.ref.delete();
	}
}

describe("admin stores", () => {
	beforeEach(async () => {
		await wipe("aiUsage");
		await wipe("adminAudit");
	});
	afterAll(async () => {
		await deleteApp(app);
	});

	it("reads only the usage inside the window and skips malformed records", async () => {
		const at = (iso: string) => Timestamp.fromDate(new Date(iso));
		const base = {
			userId: "u1",
			model: "m",
			promptTokenCount: 1,
			candidatesTokenCount: 2,
			totalTokenCount: 3,
		};
		await firestore
			.collection("aiUsage")
			.add({ ...base, createdAt: at("2026-12-01T00:00:00Z") });
		await firestore
			.collection("aiUsage")
			.add({ ...base, createdAt: at("2026-10-01T00:00:00Z") });
		await firestore
			.collection("aiUsage")
			.add({ userId: "u1", createdAt: at("2026-12-02T00:00:00Z") });

		const { rows, truncated } = await createFirestoreUsageReader(
			firestore,
		).since(new Date("2026-11-01T00:00:00Z"));

		expect(rows).toEqual([base]);
		expect(truncated).toBe(false);
	});

	it("appends audit records with auto ids", async () => {
		const store = createFirestoreAuditStore(firestore);
		const entry = {
			actorUid: "a",
			action: "grant_premium" as const,
			targetUid: "t",
			outcome: "attempted" as const,
			at: new Date("2026-12-13T10:00:00Z"),
		};
		await store.append(entry);
		await store.append(entry);
		const docs = (await firestore.collection("adminAudit").get()).docs;
		expect(docs).toHaveLength(2);
		expect(docs[0]?.data()["targetUid"]).toBe("t");
		expect(docs[0]?.data()["outcome"]).toBe("attempted");
		expect(docs[0]?.data()["at"].toDate()).toEqual(entry.at);
	});
});
