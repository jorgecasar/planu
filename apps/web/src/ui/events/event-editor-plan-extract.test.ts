// Covers the event editor plan extraction/render module.
import { expect, test } from "vitest";

test("readPlanFromForm reads a full plan from form data", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-plan.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-plan.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"readPlanFromForm",
	);
	const { readPlanFromForm } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		readPlanFromForm: (
			how: "single" | "multiDay" | "window",
			data: FormData,
			options: {
				chosenHow: "single" | "multiDay" | "window" | undefined;
				typedDateCount: number;
				existing?: { plannedAt?: Date; plannedDurationMin?: number };
			},
		) => { plannedAt?: Date; plannedDurationMin?: number } | undefined;
	};

	const data = new FormData();
	data.set("plannedDate", "2026-07-08");
	data.set("plannedTime", "18:30");
	data.set("plannedDurationMin", "90");

	const plan = readPlanFromForm("window", data, {
		chosenHow: "window",
		typedDateCount: 0,
	});
	expect(plan?.plannedAt?.toISOString()).toBe(
		new Date("2026-07-08T18:30:00").toISOString(),
	);
	expect(plan?.plannedDurationMin).toBe(90);
});

test("readPlanFromForm keeps an untouched single-day stored plan", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-plan.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-plan.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"readPlanFromForm",
	);
	const { readPlanFromForm } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		readPlanFromForm: (
			how: "single" | "multiDay" | "window",
			data: FormData,
			options: {
				chosenHow: "single" | "multiDay" | "window" | undefined;
				typedDateCount: number;
				existing?: { plannedAt?: Date; plannedDurationMin?: number };
			},
		) => { plannedAt?: Date; plannedDurationMin?: number } | undefined;
	};

	const data = new FormData();
	const plannedAt = new Date(2026, 6, 8, 18, 30);
	const plan = readPlanFromForm("single", data, {
		chosenHow: undefined,
		typedDateCount: 0,
		existing: { plannedAt, plannedDurationMin: 90 },
	});

	expect(plan?.plannedAt?.getTime()).toBe(plannedAt.getTime());
	expect(plan?.plannedDurationMin).toBe(90);
});

test("readHoursForHow carries stored hours for single-day events", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-plan.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-plan.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"readHoursForHow",
	);
	const { readHoursForHow } = (await import(/* @vite-ignore */ modulePath)) as {
		readHoursForHow: (
			how: "single" | "multiDay" | "window",
			stored: { shifts?: unknown[]; closedDays?: unknown[] },
			hoursField: {
				read: (initial: unknown) => { hours: unknown } | { error: string };
			},
		) => { hours: unknown } | { error: string };
	};

	const shifts = [{ opens: "10:00", closes: "14:00" }];
	const result = readHoursForHow(
		"single",
		{ shifts },
		{ read: () => ({ hours: { shifts: [] } }) },
	);
	expect(result).toEqual({ hours: { shifts, closedDays: undefined } });
});

test("kindToSave keeps an untouched saved kind", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-plan.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-plan.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"kindToSave",
	);
	const { kindToSave } = (await import(/* @vite-ignore */ modulePath)) as {
		kindToSave: (options: {
			how: "single" | "multiDay" | "window";
			savedKind: "multiDay" | "window" | undefined;
			chosenHow: "single" | "multiDay" | "window" | undefined;
			spansDays: boolean;
		}) => "multiDay" | "window" | undefined;
	};

	const kind = kindToSave({
		how: "window",
		savedKind: "window",
		chosenHow: undefined,
		spansDays: true,
	});
	expect(kind).toBe("window");
});

test("renderPlanSection returns a renderable value for window plans", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-plan.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-plan.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"renderPlanSection",
	);
	const { renderPlanSection } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		renderPlanSection: (...args: unknown[]) => unknown;
	};

	const rendered = renderPlanSection(
		{ plannedAt: new Date(2026, 6, 8, 18, 30) },
		{
			startDate: "2026-07-07",
			startTime: "",
			endDate: "2026-07-10",
			endTime: "",
		},
		"outsideHours",
		{ render: () => "MARKER_PLAN_RENDER" },
	);
	expect(rendered).not.toBeUndefined();
});
