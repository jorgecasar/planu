import { expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "./event.js";

const MODULE_PATH: string = "./repeat-event.js";

interface RepeatEventModule {
	repeatEventDraft?: (source: PlanuEvent) => Partial<PlanuEvent>;
}

async function loadModule(): Promise<RepeatEventModule | undefined> {
	return (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as RepeatEventModule | undefined;
}

function fullStoredEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "MARKER_ORIGINAL_ID",
		title: "MARKER_SUMMER_EXHIBITION",
		description: "MARKER_EXHIBITION_DESCRIPTION",
		location: "MARKER_MUSEUM_HALL",
		infoUrl: "https://example.com/MARKER_INFO",
		tags: ["art", "weekend"],
		kind: "window",
		plannedDurationMin: 90,
		shifts: [
			{
				startDate: new Date(2026, 5, 1),
				endDate: new Date(2026, 5, 30),
				weekdays: [2, 3, 4, 5, 6],
				opens: "10:00",
				closes: "20:00",
			},
		],
		closedDays: [new Date(2026, 5, 15)],
		startDate: new Date(2026, 5, 1, 10, 0),
		endDate: new Date(2026, 5, 30, 20, 0),
		allDay: false,
		plannedAt: new Date(2026, 5, 12, 17, 30),
		imageUrl: "https://example.com/MARKER_COVER.jpg",
		coverFocus: { x: 25, y: 75 },
		userId: "MARKER_OWNER_UID",
		memberIds: ["MARKER_OWNER_UID", "MARKER_GUEST_UID"],
		roles: { MARKER_GUEST_UID: "viewer" },
		isPublic: true,
		createdAt: new Date(2026, 4, 1, 9, 0),
		...overrides,
	};
}

test("exports repeatEventDraft from domain/repeat-event", async () => {
	const mod = await loadModule();
	expect(mod).toBeDefined();
	expect(mod?.repeatEventDraft).toBeTypeOf("function");
});

test("copies title, description, location, infoUrl, tags, kind, plannedDurationMin, shifts and closedDays", async () => {
	const mod = await loadModule();
	expect(mod?.repeatEventDraft).toBeTypeOf("function");
	if (!mod?.repeatEventDraft) return;

	const source = fullStoredEvent();
	const draft = mod.repeatEventDraft(source);

	expect(draft.title).toBe("MARKER_SUMMER_EXHIBITION");
	expect(draft.description).toBe("MARKER_EXHIBITION_DESCRIPTION");
	expect(draft.location).toBe("MARKER_MUSEUM_HALL");
	expect(draft.infoUrl).toBe("https://example.com/MARKER_INFO");
	expect(draft.tags).toEqual(["art", "weekend"]);
	expect(draft.kind).toBe("window");
	expect(draft.plannedDurationMin).toBe(90);
	expect(draft.shifts).toEqual([
		{
			startDate: new Date(2026, 5, 1),
			endDate: new Date(2026, 5, 30),
			weekdays: [2, 3, 4, 5, 6],
			opens: "10:00",
			closes: "20:00",
		},
	]);
	expect(draft.closedDays).toEqual([new Date(2026, 5, 15)]);

	const multiDayDraft = mod.repeatEventDraft(
		fullStoredEvent({
			kind: "multiDay",
			shifts: undefined,
			closedDays: undefined,
		}),
	);
	expect(multiDayDraft.kind).toBe("multiDay");

	const singleDayDraft = mod.repeatEventDraft(
		fullStoredEvent({ kind: undefined }),
	);
	expect(singleDayDraft.kind).toBeUndefined();
});

test("leaves startDate, endDate and plannedAt empty", async () => {
	const mod = await loadModule();
	expect(mod?.repeatEventDraft).toBeTypeOf("function");
	if (!mod?.repeatEventDraft) return;

	const draft = mod.repeatEventDraft(fullStoredEvent());

	expect(draft.startDate ?? null).toBeNull();
	expect(draft.endDate ?? null).toBeNull();
	expect(draft.plannedAt ?? null).toBeNull();
});

test("omits id, owner, guests, cover, createdAt and public flag so the new plan is private", async () => {
	const mod = await loadModule();
	expect(mod?.repeatEventDraft).toBeTypeOf("function");
	if (!mod?.repeatEventDraft) return;

	const draft = mod.repeatEventDraft(fullStoredEvent());

	expect(draft.id).toBeUndefined();
	expect(draft.userId).toBeUndefined();
	expect(draft.memberIds ?? []).toEqual([]);
	expect(draft.roles ?? {}).toEqual({});
	expect(draft.imageUrl ?? "").toBe("");
	expect(draft.coverFocus).toBeUndefined();
	expect(draft.createdAt ?? null).toBeNull();
	expect(draft.isPublic ?? false).toBe(false);
});

test("does not mutate the original plan and returns independent copies of collections", async () => {
	const mod = await loadModule();
	expect(mod?.repeatEventDraft).toBeTypeOf("function");
	if (!mod?.repeatEventDraft) return;

	const source = fullStoredEvent();
	const before = structuredClone(source);
	const draft = mod.repeatEventDraft(source);

	draft.tags?.push("extra");
	draft.shifts?.[0]?.weekdays.push(0);
	draft.shifts?.[0]?.startDate.setFullYear(2030);
	draft.closedDays?.[0]?.setFullYear(2030);

	expect(source).toEqual(before);
});
