import { expect, test } from "vitest";
import {
	type AccountExportSource,
	buildAccountExport,
} from "./account-export.js";

const NOW = new Date("2026-12-31T10:00:00.000Z");

type AttendanceExportEntry = { id: string; data: Record<string, unknown> };
type AccountExportSourceWithAttendance = AccountExportSource & {
	eventAttendance?: AttendanceExportEntry[];
};
type AccountExportWithAttendance = ReturnType<typeof buildAccountExport> & {
	eventAttendance?: AttendanceExportEntry[];
};

const source = (
	over: Partial<AccountExportSourceWithAttendance> = {},
): AccountExportSourceWithAttendance => ({
	uid: "me",
	email: "me@example.com",
	displayName: "Me",
	profile: { displayName: "Me", photoURL: "" },
	directoryEntry: { displayName: "Me", photoURL: "" },
	events: [],
	sentInvites: [],
	receivedInvites: [],
	notificationSettings: null,
	eventReminders: [],
	...over,
});

test("the export carries the person's attendance answers, including the number of guests", () => {
	const eventAttendance: AttendanceExportEntry[] = [
		{
			id: "e1_me",
			data: {
				eventId: "e1",
				userId: "me",
				answer: "yes",
				guests: 3,
				updatedAt: "2026-12-30T18:00:00.000Z",
			},
		},
		{
			id: "shared_me",
			data: {
				eventId: "shared",
				userId: "me",
				answer: "no",
				updatedAt: "2026-12-30T19:00:00.000Z",
			},
		},
	];

	const out = buildAccountExport(
		source({ eventAttendance }),
		NOW,
	) as AccountExportWithAttendance;

	expect(out.eventAttendance).toEqual(eventAttendance);
	expect(out.eventAttendance?.[0]?.data["guests"]).toBe(3);
	expect(out.eventAttendance?.[1]?.data["guests"]).toBeUndefined();
});

test("a person with no attendance answers gets an empty eventAttendance list", () => {
	const out = buildAccountExport(source(), NOW) as AccountExportWithAttendance;

	expect(out.eventAttendance).toEqual([]);
});
