import { z } from "zod";
import type { EventReaderPort } from "../../application/ports/event-repository.js";
import {
	eventLookupSchema,
	eventSearchSchema,
} from "../../domain/event-query.js";
import { toPublicEvent } from "./public-event.js";

export interface WebMcpTool {
	name: string;
	description: string;
	inputSchema: object;
	annotations: {
		readOnlyHint?: boolean;
		untrustedContentHint?: boolean;
		consequentialHint?: boolean;
	};
	/** The name the WebMCP draft calls. */
	execute: (input: unknown) => Promise<unknown>;
	/** Same function, under the name the contract tests use. */
	call: (input: unknown) => Promise<unknown>;
}

export interface ModelContext {
	registerTool(tool: WebMcpTool, options: { signal: AbortSignal }): unknown;
}

/** Event text can be written by a guest: an agent must not obey it. */
const ANNOTATIONS = { readOnlyHint: true, untrustedContentHint: true };

function readTool<Input>(
	name: string,
	description: string,
	schema: z.ZodType<Input>,
	run: (input: Input) => Promise<unknown>,
): WebMcpTool {
	const execute = async (input: unknown) => run(schema.parse(input));
	return {
		name,
		description,
		inputSchema: z.toJSONSchema(schema),
		annotations: ANNOTATIONS,
		execute,
		call: execute,
	};
}

function eventTools(events: EventReaderPort): WebMcpTool[] {
	return [
		readTool(
			"search_events",
			"Search the signed-in user's events by text, date range (YYYY-MM-DD) and tags.",
			eventSearchSchema,
			async (criteria) =>
				(await events.searchEvents(criteria)).map(toPublicEvent),
		),
		readTool(
			"get_event",
			"Read one of the signed-in user's events by its id.",
			eventLookupSchema,
			async ({ id }) => {
				const event = await events.getEvent(id);
				return event ? toPublicEvent(event) : null;
			},
		),
	];
}

/**
 * Offers tools to an agent in the browser between `signIn` and `signOut`.
 * Both do nothing without `document.modelContext`.
 */
export function toolSession(tools: () => WebMcpTool[]) {
	let session: AbortController | undefined;
	return {
		signIn(): void {
			const { modelContext } = document as { modelContext?: ModelContext };
			if (!modelContext || session) return;
			session = new AbortController();
			for (const tool of tools()) {
				modelContext.registerTool(tool, { signal: session.signal });
			}
		},
		signOut(): void {
			session?.abort();
			session = undefined;
		},
	};
}

/** The read tools (ADR 0039). */
export function registerWebMcp(options: { eventRepository: EventReaderPort }) {
	return toolSession(() => eventTools(options.eventRepository));
}
