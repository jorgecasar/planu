import { z } from "zod";
import type { AnalyticsPort } from "../../application/ports/analytics.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import { saveEvent } from "../../application/save-event.js";
import { deviceTimeZone } from "../../domain/event-time-zone.js";
import { planInputSchema, toPlan } from "../../domain/plan-input.js";
import { inputError, toolSession, type WebMcpTool } from "./register.js";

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
		const event = toPlan(input, { ownerUid, timeZone: deviceTimeZone() });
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
			"Create a private event for the signed-in user. Dates are YYYY-MM-DD and times HH:MM, local; plannedAt is the chosen day within the period.",
		inputSchema: z.toJSONSchema(planInputSchema, { io: "input" }),
		annotations: { consequentialHint: true },
		execute,
		call: execute,
	};
}

/** The write tool (ADR 0040), for the account `ownerUid`. */
export function registerWebMcpWrite(options: WriterOptions) {
	return toolSession(() => [createEventTool(options)]);
}
