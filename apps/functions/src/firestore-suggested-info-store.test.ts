import { describe, expect, it, vi } from "vitest";

const MARKER_UID = "MARKER_UID_HU911";
const MARKER_EVENT_ID = "MARKER_EVENT_HU911";
const MARKER_MISSING_ID = "MARKER_MISSING_HU911";
const MARKER_KEY = "MARKER_KEY_HU911";

function stubFirestore() {
	const collectionCalls: string[] = [];
	const docCalls: [string, string][] = [];
	const setCalls: [string, string, Record<string, unknown>][] = [];
	const stored = new Map<string, Record<string, unknown>>();
	const collection = vi.fn((path: string) => {
		collectionCalls.push(path);
		return {
			doc: vi.fn((id: string) => {
				docCalls.push([path, id]);
				const key = `${path}/${id}`;
				return {
					get: vi.fn(async () => ({
						exists: stored.has(key),
						data: () => ({ ...(stored.get(key) ?? {}) }),
					})),
					set: vi.fn(async (data: Record<string, unknown>) => {
						setCalls.push([path, id, { ...data }]);
						stored.set(key, { ...data });
					}),
				};
			}),
		};
	});
	return {
		collection,
		collectionCalls,
		docCalls,
		setCalls,
		seed: (path: string, id: string, data: Record<string, unknown>) => {
			stored.set(`${path}/${id}`, { ...data });
		},
	};
}

async function loadStore() {
	try {
		return await import("./firestore-suggested-info-store.js");
	} catch (error) {
		expect.fail(
			`firestore-suggested-info-store.js must exist and export the stores: ${
				(error as Error).message
			}`,
		);
	}
}

describe("firestore-suggested-info-store", () => {
	it("createFirestoreEventStore reads events/{eventId} and returns undefined when absent", async () => {
		const mod = await loadStore();
		const firestore = stubFirestore();
		firestore.seed("events", MARKER_EVENT_ID, {
			userId: MARKER_UID,
			memberIds: [MARKER_UID],
			isPublic: true,
			infoUrl: "https://example.com/fest",
			endDate: new Date("2027-01-10T22:00:00Z"),
		});
		const store = mod.createFirestoreEventStore(firestore);
		const event = await store.get(MARKER_EVENT_ID);
		expect(event).toMatchObject({
			userId: MARKER_UID,
			memberIds: [MARKER_UID],
			isPublic: true,
		});
		expect(firestore.collectionCalls).toContain("events");
		expect(firestore.docCalls).toContainEqual(["events", MARKER_EVENT_ID]);
		expect(await store.get(MARKER_MISSING_ID)).toBeUndefined();
	});

	it("createFirestoreSuggestedInfoStore reads/writes suggestedInfo/{infoUrlKey}", async () => {
		const mod = await loadStore();
		const firestore = stubFirestore();
		const store = mod.createFirestoreSuggestedInfoStore(firestore);
		expect(await store.get(MARKER_KEY)).toBeUndefined();
		const info = {
			infoUrlKey: MARKER_KEY,
			infoUrl: "https://example.com/fest",
			links: [{ label: "Tickets", url: "https://tickets.example.com/fest" }],
			sources: [{ title: "Fest", url: "https://example.com/fest" }],
			updatedAt: new Date("2026-12-25T10:00:00Z"),
			expiresAt: new Date("2027-01-24T10:00:00Z"),
		};
		await store.set(info);
		expect(firestore.collectionCalls).toContain("suggestedInfo");
		expect(firestore.docCalls).toContainEqual(["suggestedInfo", MARKER_KEY]);
		expect(firestore.setCalls).toHaveLength(1);
		const [path, id, data] = firestore.setCalls[0];
		expect(path).toBe("suggestedInfo");
		expect(id).toBe(MARKER_KEY);
		expect(data.infoUrlKey).toBe(MARKER_KEY);
		const got = await store.get(MARKER_KEY);
		expect(got).toBeDefined();
		expect(got?.infoUrlKey).toBe(MARKER_KEY);
		expect(got?.infoUrl).toBe(info.infoUrl);
	});
});
