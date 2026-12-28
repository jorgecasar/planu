import { expect, test } from "vitest";
import {
	type GeneratedEvent,
	GenerationError,
	parseGeneratedEvent,
} from "./generated-event.js";

function eventPayload(extra: Record<string, unknown>): string {
	return JSON.stringify({
		title: "MARKER_EVENT_HU784",
		description: "MARKER_DESC_HU784",
		location: "MARKER_LOC_HU784",
		startDate: "2026-07-20",
		endDate: "2026-07-20",
		tags: ["MARKER_TAG_HU784"],
		...extra,
	});
}

test("a list schema is parsed in a single request without rejecting", () => {
	const text = JSON.stringify([
		eventPayload({ title: "MARKER_FIRST_HU784" }),
		eventPayload({ title: "MARKER_SECOND_HU784" }),
	]);
	// HU-784: the model may return a list instead of a single object; it must be
	// parsed with a single AI request and without error.
	// Today `parseGeneratedEvent` rejects anything that is not an object.
	expect(() => parseGeneratedEvent(text)).not.toThrow(GenerationError);
});

test("a list schema returns as many events as valid entries", () => {
	const text = JSON.stringify([
		eventPayload({ title: "MARKER_ONE_HU784" }),
		eventPayload({ title: "MARKER_TWO_HU784" }),
		eventPayload({ title: "MARKER_THREE_HU784" }),
	]);
	// It must return the three events from a single analysis.
	const read = () => parseGeneratedEvent(text);
	expect(read).not.toThrow(GenerationError);
	const events = read() as unknown as GeneratedEvent[];
	expect(events).toHaveLength(3);
});

test("an empty list does not throw and produces no events", () => {
	// HU-784: an empty list is a valid analysis with no events.
	expect(() => parseGeneratedEvent("[]")).not.toThrow(GenerationError);
});

test("a single object still parses as a single event", () => {
	// HU-784: with a single event the flow does not change.
	const result = parseGeneratedEvent(eventPayload({}));
	expect(result.title).toBe("MARKER_EVENT_HU784");
	expect(result.description).toBe("MARKER_DESC_HU784");
});
