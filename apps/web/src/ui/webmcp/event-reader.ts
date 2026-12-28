import type { EventReaderPort } from "../../application/ports/event-repository.js";
import type { StoredEvent } from "../../domain/event.js";
import { filterEvents } from "../../domain/filter-events.js";
import { normalizeTags } from "../../domain/tags.js";

function localDate(day: string | undefined, time: string): Date | null {
	return day ? new Date(`${day}T${time}`) : null;
}

/** The read port over a list of the user's events, loaded on each call. */
export function createEventReader(
	load: () => Promise<readonly StoredEvent[]>,
): EventReaderPort {
	return {
		async searchEvents({ query, from, to, tags }) {
			const range = {
				from: localDate(from, "00:00:00"),
				to: localDate(to, "23:59:59.999"),
			};
			return filterEvents(
				await load(),
				query,
				range,
				"all",
				"",
				normalizeTags(tags ?? []),
			);
		},
		async getEvent(id) {
			return (await load()).find((event) => event.id === id) ?? null;
		},
	};
}
