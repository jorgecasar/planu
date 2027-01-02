import { z } from "zod";
import type { EventReaderPort } from "../../application/ports/event-repository.js";
import {
	eventLookupSchema,
	eventSearchSchema,
} from "../../domain/event-query.js";
import { toPublicEvent } from "../../domain/public-event.js";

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

const withoutEmptyItems = (value: unknown): unknown =>
	Array.isArray(value) ? value.filter((item) => item !== "") : value;

const isBlank = (value: unknown) =>
	value === "" || (Array.isArray(value) && value.length === 0);

/**
 * An agent, or the DevTools panel, sends a field left blank as `""` or `[]`:
 * for the optional `keys`, that means absent.
 */
export function omitBlank(input: unknown, keys: readonly string[]): unknown {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		return input;
	}
	return Object.fromEntries(
		Object.entries(input).flatMap(([key, value]: [string, unknown]) => {
			if (!keys.includes(key)) return [[key, value]];
			const kept = withoutEmptyItems(value);
			return isBlank(kept) ? [] : [[key, kept]];
		}),
	);
}

/**
 * Invalid input is the agent's mistake: it gets an answer it can act on, not an
 * exception that would reach error reporting.
 */
export function inputError(error: z.ZodError): { error: string } {
	return {
		error: error.issues
			.map(({ path, message }) => `${path.join(".") || "input"}: ${message}`)
			.join("; "),
	};
}

function readTool<Input>(
	name: string,
	description: string,
	schema: z.ZodType<Input>,
	blankable: readonly string[],
	run: (input: Input) => Promise<unknown>,
): WebMcpTool {
	const execute = async (input: unknown) => {
		const parsed = schema.safeParse(omitBlank(input, blankable));
		return parsed.success ? run(parsed.data) : inputError(parsed.error);
	};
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
			"Search the signed-in user's events by text, date range (YYYY-MM-DD) and tags. A plan may have no date: the date filter does not exclude it, so it is included in every date range when it matches the text and tags.",
			eventSearchSchema,
			["query", "from", "to", "tags"],
			async (criteria) =>
				(await events.searchEvents(criteria)).map(toPublicEvent),
		),
		readTool(
			"get_event",
			"Read one of the signed-in user's events by its id. A plan may have no date; the date filter of search_events does not exclude it.",
			eventLookupSchema,
			// A blank id gets the same answer as a missing one.
			["id"],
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
