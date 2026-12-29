import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sweepOwnedData } from "./sweep-owned-data.js";

// Runs against the Firestore and Storage emulators: `npm run test:emulators`.
const app = initializeApp(
	{ projectId: "demo-planu", storageBucket: "demo-planu.firebasestorage.app" },
	"sweep-owned-data-test",
);
const firestore = getFirestore(app, "planu");
const bucket = getStorage(app).bucket();

const GONE = "gone-user";
const STAYS = "other-user";

async function seed(uid: string): Promise<void> {
	await firestore
		.collection("events")
		.doc(`${uid}-event`)
		.set({ userId: uid, title: "An event" });
	await firestore
		.collection("userQuotas")
		.doc(uid)
		.set({ events: 3, lastEventId: `${uid}-event` });
	await firestore
		.collection("aiUsage")
		.doc(`${uid}-usage`)
		.set({ userId: uid, model: "m", totalTokenCount: 15 });
	await firestore
		.collection("aiUsage")
		.doc(`modern-${uid.slice(0, 4)}`)
		.set({ userId: uid, model: "m", totalTokenCount: 7 });
	await firestore
		.collection("aiQuota")
		.doc(`${uid}_20261213`)
		.set({ userId: uid, day: "20261213", count: 2 });
	await firestore.collection("adminAudit").doc(`${uid}-granted`).set({
		actorUid: "an-admin",
		action: "grant_premium",
		targetUid: uid,
		// A record from before the hash was dropped.
		targetEmailHash: "abc123",
	});
	await firestore.collection("adminAudit").doc(`${uid}-acted`).set({
		actorUid: uid,
		action: "revoke_premium",
		targetUid: "someone",
	});
	await bucket.file(`events/${uid}/cover.png`).save("png");
}

async function aiUsageIds(): Promise<string[]> {
	return (await firestore.collection("aiUsage").get()).docs.map((d) => d.id);
}

async function usageOwner(uid: string): Promise<string | undefined> {
	const record = await firestore
		.collection("aiUsage")
		.doc(`${uid}-usage`)
		.get();
	return record.data()?.["userId"];
}

async function counterOf(uid: string): Promise<boolean> {
	return (await firestore.collection("userQuotas").doc(uid).get()).exists;
}

async function eventsOf(uid: string): Promise<number> {
	const found = await firestore
		.collection("events")
		.where("userId", "==", uid)
		.get();
	return found.size;
}

async function imagesOf(uid: string): Promise<number> {
	const [files] = await bucket.getFiles({ prefix: `events/${uid}/` });
	return files.length;
}

describe("sweepOwnedData", () => {
	beforeEach(async () => {
		await sweepOwnedData(GONE, { firestore, bucket });
		await sweepOwnedData(STAYS, { firestore, bucket });
		// Anonymised records outlive the sweep by design: start each test clean.
		for (const name of ["aiUsage", "aiQuota", "adminAudit"]) {
			for (const doc of (await firestore.collection(name).get()).docs) {
				await doc.ref.delete();
			}
		}
		await seed(GONE);
		await seed(STAYS);
	});

	afterAll(async () => {
		await deleteApp(app);
	});

	it("deletes the events, the images and the write counter of the deleted account", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });

		expect(await eventsOf(GONE)).toBe(0);
		expect(await imagesOf(GONE)).toBe(0);
		expect(await counterOf(GONE)).toBe(false);
	});

	it("anonymises the AI usage records instead of deleting them, and no id keeps the uid", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });

		// The legacy record had the uid in its id: it was rewritten under another.
		expect(await usageOwner(GONE)).toBeUndefined();
		expect((await aiUsageIds()).filter((id) => id.includes(GONE))).toEqual([]);
		const gone = (await firestore.collection("aiUsage").get()).docs.filter(
			(d) => d.data()["userId"] === "deleted",
		);
		expect(
			gone.map((d) => d.data()["totalTokenCount"]).sort((a, b) => a - b),
		).toEqual([7, 15]);
		expect(gone.every((d) => d.data()["model"] === "m")).toBe(true);
		expect(await usageOwner(STAYS)).toBe(STAYS);
	});

	it("is idempotent for the AI usage records", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });
		const before = (await aiUsageIds()).sort();
		await sweepOwnedData(GONE, { firestore, bucket });
		expect((await aiUsageIds()).sort()).toEqual(before);
	});

	it("anonymises the admin audit records that name the account, and only those", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });

		const read = async (id: string) =>
			(await firestore.collection("adminAudit").doc(id).get()).data();
		expect(await read(`${GONE}-granted`)).toEqual({
			actorUid: "an-admin",
			action: "grant_premium",
			targetUid: "deleted",
		});
		expect(await read(`${GONE}-acted`)).toMatchObject({
			actorUid: "deleted",
			targetUid: "someone",
		});
		expect((await read(`${STAYS}-granted`))?.["targetUid"]).toBe(STAYS);
		// Idempotent.
		await sweepOwnedData(GONE, { firestore, bucket });
		expect((await read(`${GONE}-granted`))?.["targetUid"]).toBe("deleted");
	});

	it("deletes the per-day cap counters of the account only", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });

		const left = (await firestore.collection("aiQuota").get()).docs.map(
			(d) => d.id,
		);
		expect(left).toEqual([`${STAYS}_20261213`]);
	});

	it("leaves the data of every other account alone", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });

		expect(await eventsOf(STAYS)).toBe(1);
		expect(await imagesOf(STAYS)).toBe(1);
		expect(await counterOf(STAYS)).toBe(true);
	});

	it("catches what was written after an earlier listing", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });
		await seed(GONE);

		await sweepOwnedData(GONE, { firestore, bucket });

		expect(await eventsOf(GONE)).toBe(0);
		expect(await imagesOf(GONE)).toBe(0);
	});

	it("deletes the account's notification settings and no one else's", async () => {
		const settings = (uid: string) =>
			firestore.collection("notificationSettings").doc(uid);
		await settings(GONE).set({ invitations: true });
		await settings(STAYS).set({ invitations: true });

		await sweepOwnedData(GONE, { firestore, bucket });

		expect((await settings(GONE).get()).exists).toBe(false);
		expect((await settings(STAYS).get()).exists).toBe(true);
	});

	it("is idempotent: a second run on a clean account does not fail", async () => {
		await sweepOwnedData(GONE, { firestore, bucket });

		await expect(
			sweepOwnedData(GONE, { firestore, bucket }),
		).resolves.toBeUndefined();
	});

	it("does not sweep the account whose uid is the prefix of another", async () => {
		await bucket.file(`events/${GONE}-2/cover.png`).save("png");

		await sweepOwnedData(GONE, { firestore, bucket });

		expect(await imagesOf(`${GONE}-2`)).toBe(1);
		await bucket.deleteFiles({ prefix: `events/${GONE}-2/` });
	});

	it("refuses a uid that is empty or has a slash in it", async () => {
		await expect(sweepOwnedData("", { firestore, bucket })).rejects.toThrow(
			/uid/,
		);
		await expect(sweepOwnedData("a/b", { firestore, bucket })).rejects.toThrow(
			/uid/,
		);
	});
});
