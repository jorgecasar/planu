// Covers the event editor AI availability module.
import { expect, test, vi } from "vitest";

test("resolveEditorAiAvailability offers AI when local model is available", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-ai.ts"))).toHaveLength(1);
	const modulePath = "./event-editor-ai.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"resolveEditorAiAvailability",
	);
	const { resolveEditorAiAvailability } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		resolveEditorAiAvailability: (options: {
			checkAvailability: () => Promise<
				"available" | "unavailable" | "downloadable"
			>;
			canOffer: (
				availability: "available" | "unavailable" | "downloadable",
			) => boolean;
			cloudReachable: (user: unknown, hasCloudAi: boolean) => Promise<boolean>;
			user: unknown;
			hasCloudAi: boolean;
		}) => Promise<{
			localAvailability: "available" | "unavailable" | "downloadable";
			aiAvailable: boolean;
		}>;
	};

	const result = await resolveEditorAiAvailability({
		checkAvailability: async () => "available",
		canOffer: (availability) => availability === "available",
		cloudReachable: vi.fn(async () => false),
		user: { uid: "MARKER_UID_AI" },
		hasCloudAi: false,
	});

	expect(result.localAvailability).toBe("available");
	expect(result.aiAvailable).toBe(true);
});

test("resolveEditorAiAvailability falls back to cloud reachability", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-ai.ts"))).toHaveLength(1);
	const modulePath = "./event-editor-ai.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"resolveEditorAiAvailability",
	);
	const { resolveEditorAiAvailability } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		resolveEditorAiAvailability: (options: {
			checkAvailability: () => Promise<
				"available" | "unavailable" | "downloadable"
			>;
			canOffer: (
				availability: "available" | "unavailable" | "downloadable",
			) => boolean;
			cloudReachable: (user: unknown, hasCloudAi: boolean) => Promise<boolean>;
			user: unknown;
			hasCloudAi: boolean;
		}) => Promise<{
			localAvailability: "available" | "unavailable" | "downloadable";
			aiAvailable: boolean;
		}>;
	};

	const cloudReachable = vi.fn(async () => true);
	const result = await resolveEditorAiAvailability({
		checkAvailability: async () => "unavailable",
		canOffer: () => false,
		cloudReachable,
		user: { uid: "MARKER_UID_AI" },
		hasCloudAi: true,
	});

	expect(cloudReachable).toHaveBeenCalledWith({ uid: "MARKER_UID_AI" }, true);
	expect(result.aiAvailable).toBe(true);
});
