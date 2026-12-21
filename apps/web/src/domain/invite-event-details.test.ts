import { expect, test } from "vitest";
import { inviteEventDetails } from "./invite-event-details.js";

test("copies when and where the event is, so the invitee can place it before accepting", () => {
	const start = new Date(2027, 0, 5, 18, 0);
	const end = new Date(2027, 0, 5, 21, 0);

	expect(
		inviteEventDetails({
			startDate: start,
			endDate: end,
			allDay: false,
			location: "  Plaza Mayor ",
		}),
	).toEqual({
		eventStartDate: start,
		eventEndDate: end,
		eventAllDay: false,
		eventLocation: "Plaza Mayor",
	});
});

test("an event with no date or place says so with null and an empty string", () => {
	expect(inviteEventDetails({ allDay: true })).toEqual({
		eventStartDate: null,
		eventEndDate: null,
		eventAllDay: true,
		eventLocation: "",
	});
});

test("a place longer than the rules allow is cut to 200 characters", () => {
	const { eventLocation } = inviteEventDetails({
		allDay: true,
		location: "x".repeat(250),
	});
	expect(eventLocation).toHaveLength(200);
});
