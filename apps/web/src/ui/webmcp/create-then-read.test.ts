import { ContextProvider } from "@lit/context";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
	type EventsSnapshot,
	eventRepositoryContext,
	eventsContext,
	eventsInterestContext,
	userContext,
} from "../../application/context.js";
import {
	analyticsContext,
	noopAnalytics,
} from "../../application/ports/analytics.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import type { ModelContext, WebMcpTool } from "./register.js";
import "./webmcp-element.js";
import type { PlanuWebMcp } from "./webmcp-element.js";

const MARKER_UID = "MARKER_UID_HU1514";
const MARKER_EVENT_ID = "MARKER_EVENT_HU1514";
const MARKER_TITLE = "MARKER Cena de equipo HU1514";
const MARKER_PENDING = "MARKER_PENDING_HU1514";

const SIGNED_IN_USER: SessionUser = {
	uid: MARKER_UID,
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

interface RegisteredTool {
	tool: WebMcpTool;
	signal: AbortSignal;
}

function createFakeModelContext() {
	const tools = new Map<string, RegisteredTool>();
	const modelContext: ModelContext = {
		registerTool(tool, { signal }) {
			tools.set(tool.name, { tool, signal });
		},
	};
	return { modelContext, tools };
}

function setModelContext(value: ModelContext | undefined): void {
	(document as { modelContext?: ModelContext | undefined }).modelContext =
		value;
}

let host: HTMLDivElement | undefined;

afterEach(() => {
	vi.useRealTimers();
	host?.remove();
	host = undefined;
	setModelContext(undefined);
});

interface MountOptions {
	initialSnapshot?: EventsSnapshot | undefined;
	/** Delay in ms before the created event appears in `eventsContext`, or `null` to never publish automatically. */
	publishDelayMs?: number | null;
	/** Publish the created event only after `eventsInterestContext(true)` is called. */
	publishOnInterest?: boolean;
}

async function mountWebMcp(options: MountOptions = {}) {
	const { publishDelayMs = null, publishOnInterest = false } = options;
	// A default would also replace an explicit `undefined`: no listing yet.
	const initialSnapshot: EventsSnapshot | undefined =
		"initialSnapshot" in options
			? options.initialSnapshot
			: { status: "ready", events: [] };

	const { modelContext, tools } = createFakeModelContext();
	setModelContext(modelContext);

	let lastCreated: StoredEvent | undefined;
	let interestRequested = false;

	const publishEvent = (event: StoredEvent) => {
		eventsProvider.setValue({ status: "ready", events: [event] });
	};

	const maybePublishOnInterest = () => {
		if (!publishOnInterest || !interestRequested || !lastCreated) return;
		const toPublish = lastCreated;
		setTimeout(() => publishEvent(toPublish), 10);
	};

	const interest = vi.fn<(interested: boolean) => void>((interested) => {
		if (interested) {
			interestRequested = true;
			maybePublishOnInterest();
		}
	});

	const repository: EventRepositoryPort = {
		create: vi.fn(async (values: PlanuEvent, ownerUid: string) => {
			const stored: StoredEvent = {
				...values,
				id: MARKER_EVENT_ID,
				userId: ownerUid,
				memberIds: [ownerUid],
			};
			lastCreated = stored;
			if (publishDelayMs !== null) {
				setTimeout(() => publishEvent(stored), publishDelayMs);
			}
			maybePublishOnInterest();
			return { id: MARKER_EVENT_ID };
		}),
		update: vi.fn().mockResolvedValue(undefined),
		delete: vi.fn().mockResolvedValue(undefined),
		leave: vi.fn().mockResolvedValue(undefined),
	};

	host = document.createElement("div");
	const userProvider = new ContextProvider(host, {
		context: userContext,
		initialValue: SIGNED_IN_USER,
	});
	const eventsProvider = new ContextProvider(host, {
		context: eventsContext,
		initialValue: initialSnapshot,
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: interest,
	});
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: repository,
	});
	new ContextProvider(host, {
		context: analyticsContext,
		initialValue: noopAnalytics,
	});

	const element = document.createElement("planu-webmcp") as PlanuWebMcp;
	host.append(element);
	document.body.append(host);
	await element.updateComplete;

	return {
		element,
		userProvider,
		eventsProvider,
		interest,
		repository,
		getLastCreated: () => lastCreated,
		publishEvent,
		createTool: tools.get("create_event")?.tool,
		searchTool: tools.get("search_events")?.tool,
		getTool: tools.get("get_event")?.tool,
	};
}

describe("WebMCP create_event followed by read tools (HU-1514)", () => {
	test("search_events finds a newly created plan immediately after create_event resolves", async () => {
		const { createTool, searchTool } = await mountWebMcp({
			publishDelayMs: 25,
		});
		expect(createTool).toBeDefined();
		expect(searchTool).toBeDefined();
		if (!createTool || !searchTool) return;

		const created = (await createTool.execute({ title: MARKER_TITLE })) as {
			id?: string;
		};
		const found = (await searchTool.execute({
			query: MARKER_TITLE,
		})) as Array<{ id?: string; title?: string }>;

		expect(created).toEqual({ id: MARKER_EVENT_ID });
		expect(found).toEqual([
			expect.objectContaining({ id: MARKER_EVENT_ID, title: MARKER_TITLE }),
		]);
	});

	test("get_event finds a newly created plan by id immediately after create_event resolves", async () => {
		const { createTool, getTool } = await mountWebMcp({
			publishDelayMs: 25,
		});
		expect(createTool).toBeDefined();
		expect(getTool).toBeDefined();
		if (!createTool || !getTool) return;

		const created = (await createTool.execute({ title: MARKER_TITLE })) as {
			id?: string;
		};
		const found = await getTool.execute({ id: created.id });

		expect(created).toEqual({ id: MARKER_EVENT_ID });
		expect(found).toEqual(
			expect.objectContaining({ id: MARKER_EVENT_ID, title: MARKER_TITLE }),
		);
	});

	test("create_event does not resolve before the listing snapshot contains the created id", async () => {
		const { createTool, getLastCreated, publishEvent } = await mountWebMcp({
			publishDelayMs: null,
		});
		expect(createTool).toBeDefined();
		if (!createTool) return;

		let outcome: unknown = MARKER_PENDING;
		const pending = createTool
			.execute({ title: MARKER_TITLE })
			.then((value) => {
				outcome = value;
			});

		await new Promise((resolve) => setTimeout(resolve, 25));
		const beforeSnapshot = outcome;

		const created = getLastCreated();
		expect(created).toBeDefined();
		if (created) publishEvent(created);
		await pending;

		expect(beforeSnapshot).toBe(MARKER_PENDING);
		expect(outcome).toEqual({ id: MARKER_EVENT_ID });
	});

	test("create_event requests listing interest when nobody has asked for the listing", async () => {
		const { createTool, interest } = await mountWebMcp({
			initialSnapshot: undefined,
			publishOnInterest: true,
		});
		expect(createTool).toBeDefined();
		if (!createTool) return;

		const created = await createTool.execute({ title: MARKER_TITLE });

		expect(interest).toHaveBeenCalledWith(true);
		expect(created).toEqual({ id: MARKER_EVENT_ID });
	});

	test("create_event answers with { id } after the 5 s bound if the listing never includes it", async () => {
		vi.useFakeTimers();
		const { createTool } = await mountWebMcp({ publishDelayMs: null });
		expect(createTool).toBeDefined();
		if (!createTool) return;

		let outcome: unknown = MARKER_PENDING;
		void createTool.execute({ title: MARKER_TITLE }).then((value) => {
			outcome = value;
		});

		await vi.advanceTimersByTimeAsync(4999);
		const beforeBound = outcome;

		await vi.advanceTimersByTimeAsync(1);
		const atBound = outcome;

		expect(beforeBound).toBe(MARKER_PENDING);
		expect(atBound).toEqual({ id: MARKER_EVENT_ID });
	});

	test("create_event still answers with { id } if the user signs out while waiting", async () => {
		vi.useFakeTimers();
		const { createTool, userProvider, element } = await mountWebMcp({
			publishDelayMs: null,
		});
		expect(createTool).toBeDefined();
		if (!createTool) return;

		let outcome: unknown = MARKER_PENDING;
		void createTool.execute({ title: MARKER_TITLE }).then((value) => {
			outcome = value;
		});

		await vi.advanceTimersByTimeAsync(100);
		const beforeSignOut = outcome;

		userProvider.setValue(null);
		await element.updateComplete;
		await vi.advanceTimersByTimeAsync(0);

		expect(beforeSignOut).toBe(MARKER_PENDING);
		expect(outcome).toEqual({ id: MARKER_EVENT_ID });
	});

	test("create_event still answers with { id } on a listing error while waiting", async () => {
		vi.useFakeTimers();
		const { createTool, eventsProvider, element } = await mountWebMcp({
			publishDelayMs: null,
		});
		expect(createTool).toBeDefined();
		if (!createTool) return;

		let outcome: unknown = MARKER_PENDING;
		void createTool.execute({ title: MARKER_TITLE }).then((value) => {
			outcome = value;
		});

		await vi.advanceTimersByTimeAsync(100);
		const beforeError = outcome;

		eventsProvider.setValue({
			status: "error",
			events: [],
			errorCode: "unavailable",
		});
		await element.updateComplete;
		await vi.advanceTimersByTimeAsync(0);

		expect(beforeError).toBe(MARKER_PENDING);
		expect(outcome).toEqual({ id: MARKER_EVENT_ID });
	});

	test("create_event still answers with { id } if the element disconnects while waiting", async () => {
		vi.useFakeTimers();
		const { createTool, element } = await mountWebMcp({
			publishDelayMs: null,
		});
		expect(createTool).toBeDefined();
		if (!createTool) return;

		let outcome: unknown = MARKER_PENDING;
		void createTool.execute({ title: MARKER_TITLE }).then((value) => {
			outcome = value;
		});

		await vi.advanceTimersByTimeAsync(100);
		const beforeDisconnect = outcome;

		element.remove();
		await vi.advanceTimersByTimeAsync(0);

		expect(beforeDisconnect).toBe(MARKER_PENDING);
		expect(outcome).toEqual({ id: MARKER_EVENT_ID });
	});

	test("create_event answers an input error at once without writing or waiting", async () => {
		const { createTool, repository } = await mountWebMcp({
			initialSnapshot: { status: "loading", events: [] },
			publishDelayMs: null,
		});
		expect(createTool).toBeDefined();
		if (!createTool) return;

		const result = await createTool.execute({ title: "ab" });

		expect(result).toEqual({ error: expect.any(String) });
		expect(repository.create).not.toHaveBeenCalled();
	});
});
