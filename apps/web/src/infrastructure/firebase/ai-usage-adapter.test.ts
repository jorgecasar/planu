import type { Firestore } from "firebase/firestore";
import { beforeEach, expect, test, vi } from "vitest";

const addDocMock = vi.fn(async () => ({}));
const collectionMock = vi.fn((_db: unknown, name: string) => ({ name }));

vi.mock("firebase/firestore", () => ({
	addDoc: addDocMock,
	collection: collectionMock,
	serverTimestamp: () => "SERVER_TS",
}));

const { createAiUsageAdapter } = await import("./ai-usage-adapter.js");

beforeEach(() => {
	addDocMock.mockClear();
});

test("creates one aiUsage document with the tokens and a server timestamp", async () => {
	const usage = {
		userId: "u1",
		model: "m",
		promptTokenCount: 1,
		candidatesTokenCount: 2,
		totalTokenCount: 3,
		durationMs: 4,
	};
	await createAiUsageAdapter({} as Firestore).record(usage);

	expect(collectionMock).toHaveBeenCalledWith({}, "aiUsage");
	expect(addDocMock).toHaveBeenCalledWith(
		{ name: "aiUsage" },
		{ ...usage, createdAt: "SERVER_TS" },
	);
});
