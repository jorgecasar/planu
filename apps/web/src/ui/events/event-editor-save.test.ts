// Covers the event editor save submission module.
import { expect, test, vi } from "vitest";

function fakeRepository() {
	const calls: { values: unknown; ownerUid?: string; id?: string }[] = [];
	return {
		calls,
		create: async (values: unknown, ownerUid: string) => {
			calls.push({ values, ownerUid });
			return { id: "new-id" };
		},
		update: async (id: string, values: unknown) => {
			calls.push({ values, id });
		},
	};
}

test("submitEventEditor saves a valid new event", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-save.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-save.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"submitEventEditor",
	);
	const { submitEventEditor } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		submitEventEditor: (
			options: Record<string, unknown>,
		) => Promise<
			{ ok: true } | { ok: false; message: string; field?: PropertyKey }
		>;
	};

	const repository = fakeRepository();
	const form = document.createElement("form");
	form.innerHTML = `
		<input name="title" value="Summer plan" />
		<input name="kind" value="single" />
		<input name="startDate" value="2026-07-07" />
		<input name="startTime" value="" />
		<input name="endDate" value="" />
		<input name="endTime" value="" />
		<input name="location" value="Beach" />
		<textarea name="description">Fun</textarea>
		<input name="infoUrl" value="" />
	`;

	const result = await submitEventEditor({
		form,
		eventRepository: repository,
		user: { uid: "MARKER_UID_HU1314" },
		analytics: {
			trackFirstEventCreated: vi.fn(),
			trackSignUp: vi.fn(),
			trackShare: vi.fn(),
			trackAiUsed: vi.fn(),
		},
		event: undefined,
		draft: undefined,
		isFirstEvent: false,
		connectivity: { online: () => true },
		how: "single",
		currentDates: {
			startDate: "2026-07-07",
			startTime: "",
			endDate: "2026-07-07",
			endTime: "",
		},
		planField: { read: () => ({}) },
		hoursField: { read: () => ({ hours: {} }) },
		coverField: { imageUrl: "", coverFocus: undefined },
		tagField: { tags: [] },
		chosenHow: undefined,
		typedDates: {},
	});

	expect(result).toEqual({ ok: true });
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.ownerUid).toBe("MARKER_UID_HU1314");
});

test("submitEventEditor reports offline new-event save", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-save.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-save.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"submitEventEditor",
	);
	const { submitEventEditor } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		submitEventEditor: (
			options: Record<string, unknown>,
		) => Promise<
			{ ok: true } | { ok: false; message: string; field?: PropertyKey }
		>;
	};

	const repository = fakeRepository();
	const form = document.createElement("form");
	form.innerHTML = `<input name="title" value="Summer plan" />`;

	const result = await submitEventEditor({
		form,
		eventRepository: repository,
		user: { uid: "MARKER_UID_HU1314" },
		analytics: {
			trackFirstEventCreated: vi.fn(),
			trackSignUp: vi.fn(),
			trackShare: vi.fn(),
			trackAiUsed: vi.fn(),
		},
		event: undefined,
		draft: undefined,
		isFirstEvent: false,
		connectivity: { online: () => false },
		how: "single",
		currentDates: { startDate: "", startTime: "", endDate: "", endTime: "" },
		planField: { read: () => ({}) },
		hoursField: { read: () => ({ hours: {} }) },
		coverField: { imageUrl: "", coverFocus: undefined },
		tagField: { tags: [] },
		chosenHow: undefined,
		typedDates: {},
	});

	expect(result.ok).toBe(false);
	expect(repository.calls).toHaveLength(0);
});
