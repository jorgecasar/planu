import { z } from "zod";
import type { AnalyticsPort } from "../../application/ports/analytics.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import { saveEvent } from "../../application/save-event.js";
import { fromDateFields } from "../../domain/date-fields.js";
import { writableEventSchema } from "../../domain/event-period.js";
import { deviceTimeZone } from "../../domain/event-time-zone.js";
import {
	inputError,
	omitBlank,
	toolSession,
	type WebMcpTool,
} from "./register.js";

const date = z.iso.date({ error: "Expected a YYYY-MM-DD date" }).optional();
const time = z.iso
	.time({ precision: -1, error: "Expected an HH:MM time" })
	.optional();
const PERIOD_FIELDS = ["startDate", "startTime", "endDate", "endTime"];

/**
 * What an agent may set; anything else (owner, members, visibility) is
 * dropped. The lengths are those of `firestore.rules`.
 */
const inputSchema = z
	.object({
		title: z.string().max(200),
		description: z.string().max(5000).default(""),
		location: z.string().max(200).default(""),
		startDate: date,
		startTime: time,
		endDate: date,
		endTime: time,
		tags: z.array(z.string().max(50)).max(20).default([]),
	})
	.refine(
		(input) =>
			(!input.startTime || input.startDate) &&
			(!input.endTime || input.endDate) &&
			Boolean(input.startTime) === Boolean(input.endTime),
		{
			message: "Give both times, each with its date, or neither.",
			path: ["startTime/endTime"],
		},
	);

/** Validates the whole event, before anything is written. */
function toEvent(input: unknown, ownerUid: string) {
	const parsed = inputSchema.safeParse(omitBlank(input, PERIOD_FIELDS));
	if (!parsed.success) return parsed;
	const {
		startDate = "",
		startTime = "",
		endDate = "",
		endTime = "",
		...content
	} = parsed.data;
	const period = fromDateFields({ startDate, startTime, endDate, endTime });
	return writableEventSchema().safeParse({
		...content,
		...period,
		userId: ownerUid,
		timeZone: deviceTimeZone(),
	});
}

interface WriterOptions {
	eventRepository: EventRepositoryPort;
	analytics: AnalyticsPort;
	ownerUid: string;
	isFirstEvent: () => boolean;
	/** Holds the answer until the read tools can see the new event. */
	whenListed?: (id: string) => Promise<void>;
}

function createEventTool(options: WriterOptions): WebMcpTool {
	const { eventRepository, analytics, ownerUid, isFirstEvent, whenListed } =
		options;
	const execute = async (input: unknown) => {
		const event = toEvent(input, ownerUid);
		if (!event.success) return inputError(event.error);
		const id = await saveEvent(eventRepository, analytics, {
			values: event.data,
			ownerUid,
			editingId: undefined,
			isFirstEvent,
		});
		if (id) await whenListed?.(id);
		return { id };
	};
	return {
		name: "create_event",
		description:
			"Create a private event for the signed-in user. Dates are YYYY-MM-DD and times HH:MM, local; a start date needs an end date.",
		inputSchema: z.toJSONSchema(inputSchema, { io: "input" }),
		annotations: { consequentialHint: true },
		execute,
		call: execute,
	};
}

/** The write tool (ADR 0040), for the account `ownerUid`. */
export function registerWebMcpWrite(options: WriterOptions) {
	return toolSession(() => [createEventTool(options)]);
}
