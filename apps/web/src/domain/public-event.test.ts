import { describe, expect, test } from "vitest";
import { eventSchema, type StoredEvent } from "./event.js";

/**
 * Loaded dynamically so the test file compiles and runs before the coder
 * creates `domain/public-event.ts`, and every test case fails by assertion.
 */
const PUBLIC_EVENT_MODULE = `./${"public-event.js"}`;

const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU1468";
const MARKER_UID = "MARKER_UID_HU1468";
const MARKER_EDITOR_UID = "MARKER_EDITOR_UID_HU1468";
const MARKER_MEMBER_UID = "MARKER_MEMBER_UID_HU1468";
const MARKER_COVER = "MARKER_COVER_HU1468";
const MARKER_EMAIL = "MARKER_EMAIL_HU1468@example.com";

interface PublicEventModule {
	PUBLIC_EVENT_FIELDS?: readonly string[];
	EXCLUDED_EVENT_FIELDS?: readonly string[];
	toPublicEvent?: (event: StoredEvent) => Record<string, unknown>;
}

async function loadPublicEvent(): Promise<PublicEventModule> {
	try {
		return (await import(
			/* @vite-ignore */ PUBLIC_EVENT_MODULE
		)) as PublicEventModule;
	} catch {
		return {};
	}
}

function makeEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: MARKER_EVENT_ID,
		title: "Jazz festival",
		allDay: true,
		memberIds: [MARKER_UID],
		roles: {},
		isPublic: false,
		tags: [],
		...overrides,
	};
}

describe("domain/public-event", () => {
	test("exports PUBLIC_EVENT_FIELDS, EXCLUDED_EVENT_FIELDS and toPublicEvent", async () => {
		const mod = await loadPublicEvent();
		expect(mod.PUBLIC_EVENT_FIELDS).toBeDefined();
		expect(mod.EXCLUDED_EVENT_FIELDS).toBeDefined();
		expect(mod.toPublicEvent).toBeTypeOf("function");
	});

	test("every key of eventSchema() (including id) is in exactly one of PUBLIC_EVENT_FIELDS or EXCLUDED_EVENT_FIELDS", async () => {
		const mod = await loadPublicEvent();
		expect(mod.PUBLIC_EVENT_FIELDS).toBeDefined();
		expect(mod.EXCLUDED_EVENT_FIELDS).toBeDefined();
		if (!mod.PUBLIC_EVENT_FIELDS || !mod.EXCLUDED_EVENT_FIELDS) return;

		const schemaKeys = Object.keys(eventSchema().shape).sort();
		const publicFields = [...mod.PUBLIC_EVENT_FIELDS];
		const excludedFields = [...mod.EXCLUDED_EVENT_FIELDS];

		expect(schemaKeys).toContain("id");
		expect(new Set(publicFields).size).toBe(publicFields.length);
		expect(new Set(excludedFields).size).toBe(excludedFields.length);

		const overlap = publicFields.filter((key) => excludedFields.includes(key));
		expect(overlap).toEqual([]);

		const covered = [...publicFields, ...excludedFields].sort();
		expect(covered).toEqual(schemaKeys);

		for (const field of ["timeZone", "shifts", "closedDays"]) {
			expect(publicFields).toContain(field);
		}
		for (const field of [
			"userId",
			"updatedBy",
			"memberIds",
			"roles",
			"createdAt",
			"imageUrl",
			"coverFocus",
			"isPublic",
		]) {
			expect(excludedFields).toContain(field);
		}
	});

	test("strips private fields and masks email addresses in free text", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		expect(mod.EXCLUDED_EVENT_FIELDS).toBeDefined();
		if (!mod.toPublicEvent || !mod.EXCLUDED_EVENT_FIELDS) return;

		const event = makeEvent({
			title: `Contact ${MARKER_EMAIL} for tickets`,
			description: `Write to ${MARKER_EMAIL}`,
			location: `Hall (${MARKER_EMAIL})`,
			tags: ["music", MARKER_EMAIL],
			userId: MARKER_UID,
			updatedBy: MARKER_EDITOR_UID,
			memberIds: [MARKER_UID, MARKER_MEMBER_UID],
			roles: { [MARKER_MEMBER_UID]: "editor" },
			createdAt: new Date("2027-01-01T10:00:00.000Z"),
			imageUrl: `https://example.com/${MARKER_COVER}.jpg`,
			coverFocus: { x: 40, y: 60 },
			isPublic: true,
		});

		const result = mod.toPublicEvent(event);

		for (const key of mod.EXCLUDED_EVENT_FIELDS) {
			expect(result[key]).toBeUndefined();
			expect(Object.hasOwn(result, key)).toBe(false);
		}

		expect(result["title"]).toBe("Contact [email] for tickets");
		expect(result["description"]).toBe("Write to [email]");
		expect(result["location"]).toBe("Hall ([email])");
		expect(result["tags"]).toEqual(["music", "[email]"]);

		const serialized = JSON.stringify(result);
		expect(serialized).not.toContain(MARKER_UID);
		expect(serialized).not.toContain(MARKER_EDITOR_UID);
		expect(serialized).not.toContain(MARKER_MEMBER_UID);
		expect(serialized).not.toContain(MARKER_COVER);
		expect(serialized).not.toContain(MARKER_EMAIL);
	});

	test("formats timed dates in the plan's timeZone with offset in winter and summer (DST)", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const winter = mod.toPublicEvent(
			makeEvent({
				allDay: false,
				timeZone: "Europe/Madrid",
				startDate: new Date("2027-01-02T17:00:00.000Z"),
				endDate: new Date("2027-01-02T19:30:00.000Z"),
				plannedAt: new Date("2027-01-02T18:15:00.000Z"),
			}),
		);
		expect(winter["timeZone"]).toBe("Europe/Madrid");
		expect(winter["startDate"]).toBe("2027-01-02T18:00:00+01:00");
		expect(winter["endDate"]).toBe("2027-01-02T20:30:00+01:00");
		expect(winter["plannedAt"]).toBe("2027-01-02T19:15:00+01:00");

		const summer = mod.toPublicEvent(
			makeEvent({
				allDay: false,
				timeZone: "Europe/Madrid",
				startDate: new Date("2027-07-15T16:00:00.000Z"),
				endDate: new Date("2027-07-15T18:00:00.000Z"),
			}),
		);
		expect(summer["timeZone"]).toBe("Europe/Madrid");
		expect(summer["startDate"]).toBe("2027-07-15T18:00:00+02:00");
		expect(summer["endDate"]).toBe("2027-07-15T20:00:00+02:00");
	});

	test("formats timed dates with negative offsets and across midnight boundaries", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const nyWinter = mod.toPublicEvent(
			makeEvent({
				allDay: false,
				timeZone: "America/New_York",
				startDate: new Date("2027-01-03T02:30:00.000Z"),
				endDate: new Date("2027-01-03T04:00:00.000Z"),
			}),
		);
		expect(nyWinter["timeZone"]).toBe("America/New_York");
		expect(nyWinter["startDate"]).toBe("2027-01-02T21:30:00-05:00");
		expect(nyWinter["endDate"]).toBe("2027-01-02T23:00:00-05:00");

		const nySummer = mod.toPublicEvent(
			makeEvent({
				allDay: false,
				timeZone: "America/New_York",
				startDate: new Date("2027-07-15T22:00:00.000Z"),
			}),
		);
		expect(nySummer["startDate"]).toBe("2027-07-15T18:00:00-04:00");

		const madridMidnight = mod.toPublicEvent(
			makeEvent({
				allDay: false,
				timeZone: "Europe/Madrid",
				startDate: new Date("2027-01-02T23:30:00.000Z"),
			}),
		);
		expect(madridMidnight["startDate"]).toBe("2027-01-03T00:30:00+01:00");
	});

	test("keeps toISOString() for timed events without a timeZone and omits timeZone", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const result = mod.toPublicEvent(
			makeEvent({
				allDay: false,
				startDate: new Date("2027-01-02T17:00:00.000Z"),
				endDate: new Date("2027-01-02T19:00:00.000Z"),
				plannedAt: new Date("2027-01-02T18:00:00.000Z"),
			}),
		);

		expect(Object.hasOwn(result, "timeZone")).toBe(false);
		expect(result["startDate"]).toBe("2027-01-02T17:00:00.000Z");
		expect(result["endDate"]).toBe("2027-01-02T19:00:00.000Z");
		expect(result["plannedAt"]).toBe("2027-01-02T18:00:00.000Z");
	});

	test("formats all-day event dates as YYYY-MM-DD without shifting local midnight", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const result = mod.toPublicEvent(
			makeEvent({
				allDay: true,
				startDate: new Date(2027, 4, 10),
				endDate: new Date(2027, 4, 12),
			}),
		);

		expect(result["startDate"]).toBe("2027-05-10");
		expect(result["endDate"]).toBe("2027-05-12");
	});

	test("keeps the planned visit time of an all-day plan with a zone, in the plan's zone", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const result = mod.toPublicEvent(
			makeEvent({
				allDay: true,
				timeZone: "Europe/Madrid",
				startDate: new Date(2027, 0, 5),
				endDate: new Date(2027, 0, 8),
				plannedAt: new Date("2027-01-07T18:00:00.000Z"),
			}),
		);

		expect(result["plannedAt"]).toBe("2027-01-07T19:00:00+01:00");
		expect(result["startDate"]).toBe("2027-01-05");
		expect(result["endDate"]).toBe("2027-01-08");
	});

	test("keeps the planned visit time of an all-day plan without a zone", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const result = mod.toPublicEvent(
			makeEvent({
				allDay: true,
				startDate: new Date(2027, 0, 5),
				endDate: new Date(2027, 0, 8),
				plannedAt: new Date("2027-01-07T18:00:00.000Z"),
			}),
		);

		expect(result["plannedAt"]).toBe("2027-01-07T18:00:00.000Z");
		expect(result["startDate"]).toBe("2027-01-05");
		expect(result["endDate"]).toBe("2027-01-08");
	});

	test("keeps the start and end dates of an all-day plan date only", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const result = mod.toPublicEvent(
			makeEvent({
				allDay: true,
				timeZone: "Europe/Madrid",
				startDate: new Date(2027, 0, 5),
				endDate: new Date(2027, 0, 8),
				plannedAt: new Date("2027-01-07T18:00:00.000Z"),
			}),
		);

		expect(result["startDate"]).toBe("2027-01-05");
		expect(result["endDate"]).toBe("2027-01-08");
	});

	test("returns shifts and closedDays as YYYY-MM-DD days when present and omits them when absent", async () => {
		const mod = await loadPublicEvent();
		expect(mod.toPublicEvent).toBeTypeOf("function");
		if (!mod.toPublicEvent) return;

		const withoutHours = mod.toPublicEvent(makeEvent());
		expect(Object.hasOwn(withoutHours, "shifts")).toBe(false);
		expect(Object.hasOwn(withoutHours, "closedDays")).toBe(false);

		const withHours = mod.toPublicEvent(
			makeEvent({
				allDay: false,
				timeZone: "Europe/Madrid",
				startDate: new Date("2027-04-01T08:00:00.000Z"),
				shifts: [
					{
						startDate: new Date(2027, 3, 1),
						endDate: new Date(2027, 5, 30),
						weekdays: [2, 3, 4, 5, 6],
						opens: "10:00",
						closes: "19:00",
					},
				],
				closedDays: [new Date(2027, 4, 1), new Date(2027, 4, 15)],
			}),
		);

		expect(withHours["shifts"]).toEqual([
			{
				startDate: "2027-04-01",
				endDate: "2027-06-30",
				weekdays: [2, 3, 4, 5, 6],
				opens: "10:00",
				closes: "19:00",
			},
		]);
		expect(withHours["closedDays"]).toEqual(["2027-05-01", "2027-05-15"]);
	});
});
