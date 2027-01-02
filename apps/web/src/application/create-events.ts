import { writableEventSchema } from "../domain/event-period.js";
import { deviceTimeZone } from "../domain/event-time-zone.js";
import type { GeneratedEvent } from "../domain/generated-event.js";
import type { AnalyticsPort } from "./ports/analytics.js";
import type { EventRepositoryPort } from "./ports/event-repository.js";
import { saveEvent } from "./save-event.js";

/** What became of each confirmed event, by title, in the order given. */
export interface CreateEventsResult {
	created: string[];
	failed: string[];
}

export interface CreateEventsRequest {
	/** The events the person confirmed from one analysis (HU-784). */
	events: readonly GeneratedEvent[];
	ownerUid: string;
	/** Read once, before the first write; see `SaveEventRequest`. */
	isFirstEvent: () => boolean;
}

/**
 * Creates every confirmed event. One that does not validate or whose write
 * fails is reported, never stops the others.
 */
export async function createEvents(
	repository: EventRepositoryPort,
	analytics: AnalyticsPort,
	{ events, ownerUid, isFirstEvent }: CreateEventsRequest,
): Promise<CreateEventsResult> {
	const first = isFirstEvent();
	const outcomes = await Promise.allSettled(
		// Async, so a validation throw rejects this one instead of escaping.
		events.map(async (event, index) =>
			saveEvent(repository, analytics, {
				values: writableValues(event, ownerUid),
				ownerUid,
				editingId: undefined,
				isFirstEvent: () => first && index === 0,
			}),
		),
	);
	const titles = (status: PromiseSettledResult<unknown>["status"]) =>
		events
			.filter((_, index) => outcomes[index]?.status === status)
			.map(({ title }) => title);
	return { created: titles("fulfilled"), failed: titles("rejected") };
}

/** The same rules the editor applies on save. Throws when they fail. */
function writableValues(event: GeneratedEvent, ownerUid: string) {
	return writableEventSchema().parse({
		title: event.title,
		description: event.description,
		location: event.location,
		startDate: event.startDate,
		endDate: event.endDate,
		allDay: event.allDay,
		kind: event.kind,
		infoUrl: event.infoUrl ?? "",
		imageUrl: "",
		tags: event.tags,
		userId: ownerUid,
		isPublic: false,
		timeZone: deviceTimeZone(),
	});
}
