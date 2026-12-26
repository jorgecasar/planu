import type { EventReminder } from "../../domain/event-reminder.js";

/** One person's own alert for one event, kept off the event document. */
export interface EventReminderPort {
	/** Resolves with the alert off when nothing valid is stored. */
	load(eventId: string, uid: string): Promise<EventReminder>;
	save(eventId: string, uid: string, reminder: EventReminder): Promise<void>;
	delete(eventId: string, uid: string): Promise<void>;
}

export { eventReminderContext } from "../context.js";
