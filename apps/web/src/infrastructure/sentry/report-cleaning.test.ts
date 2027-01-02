import type { BrowserOptions } from "@sentry/browser";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

interface ParsedEnvelopeItem {
	type: string;
	raw: string;
	payload: Record<string, unknown>;
}

const capturedEnvelopes: ParsedEnvelopeItem[] = [];

function parseEnvelopeItem(body: string | Uint8Array): ParsedEnvelopeItem {
	const raw = typeof body === "string" ? body : new TextDecoder().decode(body);
	const [, itemHeader = "{}", itemPayload = "{}"] = raw.split("\n");
	const header = JSON.parse(itemHeader) as { type?: string };
	const payload = JSON.parse(itemPayload) as Record<string, unknown>;
	return { type: header.type ?? "", raw, payload };
}

vi.mock("@sentry/browser", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@sentry/browser")>();
	return {
		...actual,
		init: (options: BrowserOptions) =>
			actual.init({
				...options,
				transport: (transportOptions) =>
					actual.createTransport(transportOptions, (request) => {
						capturedEnvelopes.push(parseEnvelopeItem(request.body));
						return Promise.resolve({ statusCode: 200 });
					}),
			}),
	};
});

const sentry = await import("@sentry/browser");
const { startErrorTracking, stopErrorTracking } = await import("./index.js");

const INVENTED_PLAN = {
	eventId: "MARKER_EVENT_ID_HU1479",
	title: "MARKER_PLAN_TITLE_HU1479",
	description: "MARKER_PLAN_DESC_HU1479",
	location: "MARKER_PLAN_LOC_HU1479",
	imageFile: "MARKER_PLAN_IMG_HU1479.jpg",
	imageUrl: "https://storage.invalid/events/uid-42/MARKER_PLAN_IMG_HU1479.jpg",
	attendeeEmail: "MARKER_ATTENDEE_HU1479@example.invalid",
	firestorePath:
		"projects/planu-app/databases/planu/documents/events/MARKER_EVENT_ID_HU1479",
} as const;

const PLAN_MARKERS = [
	INVENTED_PLAN.eventId,
	INVENTED_PLAN.title,
	INVENTED_PLAN.description,
	INVENTED_PLAN.location,
	INVENTED_PLAN.imageFile,
	INVENTED_PLAN.attendeeEmail,
	"databases/planu/documents",
] as const;

async function flushAndFindEvent(): Promise<ParsedEnvelopeItem | undefined> {
	await sentry.flush(2000);
	return capturedEnvelopes.find((item) => item.type === "event");
}

async function triggerSafeFetch(url: string, body: string): Promise<void> {
	try {
		await fetch(url, { method: "POST", body });
	} catch {
		// Network failures are ignored: only the breadcrumb matters.
	}
}

async function triggerSafeXhr(url: string, body: string): Promise<void> {
	await new Promise<void>((resolve) => {
		try {
			const xhr = new XMLHttpRequest();
			xhr.addEventListener("loadend", () => resolve(), { once: true });
			xhr.addEventListener("error", () => resolve(), { once: true });
			xhr.open("POST", url);
			xhr.send(body);
		} catch {
			resolve();
		}
	});
}

function getBreadcrumbs(
	eventItem: ParsedEnvelopeItem | undefined,
): Array<Record<string, unknown>> {
	const raw = eventItem?.payload["breadcrumbs"];
	if (Array.isArray(raw)) {
		return raw as Array<Record<string, unknown>>;
	}
	if (raw && typeof raw === "object" && "values" in raw) {
		const values = (raw as { values?: unknown }).values;
		if (Array.isArray(values)) {
			return values as Array<Record<string, unknown>>;
		}
	}
	return [];
}

function getExceptionValues(
	eventItem: ParsedEnvelopeItem | undefined,
): Array<Record<string, unknown>> {
	const exception = eventItem?.payload["exception"] as
		| { values?: Array<Record<string, unknown>> }
		| undefined;
	return exception?.values ?? [];
}

function findLeakedMarkers(rawEnvelope: string): string[] {
	return PLAN_MARKERS.filter((marker) => rawEnvelope.includes(marker));
}

beforeEach(async () => {
	capturedEnvelopes.length = 0;
	vi.stubEnv("VITE_SENTRY_DSN", "https://public@sentry.invalid/1");
	vi.stubEnv("VITE_RELEASE", "test-release-hu1479");
	sentry.getIsolationScope().clearBreadcrumbs();
	sentry.getCurrentScope().clearBreadcrumbs();
	await startErrorTracking();
});

afterEach(async () => {
	await stopErrorTracking();
	sentry.getIsolationScope().clearBreadcrumbs();
	sentry.getCurrentScope().clearBreadcrumbs();
	vi.unstubAllEnvs();
});

test("full report for an invented plan leaks no plan text, requests no IP, and keeps diagnostic data", async () => {
	const originalUrl = window.location.href;
	const container = document.createElement("div");
	const button = document.createElement("button");
	button.setAttribute("aria-label", `Edit ${INVENTED_PLAN.title}`);
	button.setAttribute("title", INVENTED_PLAN.location);
	button.textContent = INVENTED_PLAN.description;
	const img = document.createElement("img");
	img.setAttribute("alt", INVENTED_PLAN.title);
	button.append(img);
	container.append(button);
	document.body.append(container);

	try {
		button.click();
		img.click();

		console.warn(
			"plan render",
			INVENTED_PLAN.title,
			INVENTED_PLAN.attendeeEmail,
		);
		sentry.addBreadcrumb({
			category: "console",
			level: "warning",
			message: `Loaded ${INVENTED_PLAN.title} for ${INVENTED_PLAN.attendeeEmail}`,
			data: { arguments: [INVENTED_PLAN.description, INVENTED_PLAN.location] },
		});

		const leakyFetchUrl = `${window.location.origin}/api/events/${INVENTED_PLAN.eventId}?q=${encodeURIComponent(INVENTED_PLAN.title)}`;
		const leakyBody = JSON.stringify({
			title: INVENTED_PLAN.title,
			description: INVENTED_PLAN.description,
			location: INVENTED_PLAN.location,
			imageUrl: INVENTED_PLAN.imageUrl,
			attendeeEmail: INVENTED_PLAN.attendeeEmail,
		});
		await triggerSafeFetch(leakyFetchUrl, leakyBody);
		await triggerSafeXhr(
			`${window.location.origin}/api/cover/${INVENTED_PLAN.imageFile}`,
			leakyBody,
		);
		sentry.addBreadcrumb({
			category: "fetch",
			level: "info",
			data: {
				method: "POST",
				url: INVENTED_PLAN.imageUrl,
				body: leakyBody,
				status_code: 200,
			},
		});

		const leakyNavPath = `/events/${INVENTED_PLAN.eventId}?title=${encodeURIComponent(INVENTED_PLAN.title)}&invite=${encodeURIComponent(INVENTED_PLAN.attendeeEmail)}`;
		history.pushState({}, "", leakyNavPath);

		const cause = new Error(
			`Permission denied on ${INVENTED_PLAN.firestorePath} for ${INVENTED_PLAN.attendeeEmail}`,
		);
		const error = new TypeError(
			`Cannot render ${INVENTED_PLAN.title} at ${INVENTED_PLAN.location}`,
			{ cause },
		);

		sentry.withScope((scope) => {
			scope.addEventProcessor((event) => {
				event.request = {
					url: `https://planu.app${leakyNavPath}`,
					headers: {
						Referer: `https://planu.app/events/${INVENTED_PLAN.eventId}`,
						"User-Agent": "TestBrowser/1.0",
					},
				};
				event.contexts = {
					...event.contexts,
					browser: { name: "Chromium", version: "120.0" },
				};
				const existingValues = event.exception?.values ?? [];
				event.exception = {
					values: [...existingValues, { type: "Error", value: cause.message }],
				};
				return event;
			});
			sentry.captureException(error);
		});

		const client = sentry.getClient();
		if (client) {
			client.captureSession(sentry.startSession());
		}
	} finally {
		history.replaceState({}, "", originalUrl);
		container.remove();
	}

	const eventItem = await flushAndFindEvent();
	const sessionItem = capturedEnvelopes.find((item) => item.type === "session");

	expect(eventItem).toBeDefined();
	expect(findLeakedMarkers(eventItem?.raw ?? "")).toEqual([]);

	const sdk = eventItem?.payload["sdk"] as
		| { name?: string; settings?: { infer_ip?: string } }
		| undefined;
	expect(sdk?.settings?.infer_ip).toBe("never");
	expect(eventItem?.payload["user"]).toBeUndefined();

	const sessionAttrs = sessionItem?.payload["attrs"] as
		| { ip_address?: string }
		| undefined;
	expect(sessionItem).toBeDefined();
	expect(sessionAttrs?.ip_address).toBeUndefined();

	const exceptions = getExceptionValues(eventItem);
	const primaryException = exceptions[0];
	const frames = (
		primaryException?.["stacktrace"] as { frames?: unknown[] } | undefined
	)?.frames;
	expect(primaryException?.["type"]).toBe("TypeError");
	expect(frames?.length).toBeGreaterThan(0);
	expect(eventItem?.payload["release"]).toBe("test-release-hu1479");
	expect(eventItem?.payload["platform"]).toBe("javascript");
	expect(sdk?.name).toBe("sentry.javascript.browser");

	const contexts = eventItem?.payload["contexts"] as
		| { browser?: { name?: string; version?: string } }
		| undefined;
	expect(contexts?.browser).toEqual({ name: "Chromium", version: "120.0" });

	const breadcrumbs = getBreadcrumbs(eventItem);
	expect(breadcrumbs.length).toBeGreaterThan(0);
	expect(
		breadcrumbs.every(
			(crumb) =>
				typeof crumb["category"] === "string" &&
				(crumb["category"] as string).length > 0,
		),
	).toBe(true);
	expect(
		breadcrumbs.some(
			(crumb) =>
				typeof crumb["level"] === "string" &&
				(crumb["level"] as string).length > 0,
		),
	).toBe(true);
});

test("DOM click breadcrumbs strip aria-label, title, alt, and element text", async () => {
	const container = document.createElement("div");
	const button = document.createElement("button");
	button.setAttribute("aria-label", `Open ${INVENTED_PLAN.title}`);
	button.setAttribute("title", INVENTED_PLAN.location);
	button.textContent = INVENTED_PLAN.description;
	const img = document.createElement("img");
	img.setAttribute("alt", INVENTED_PLAN.imageFile);
	button.append(img);
	container.append(button);
	document.body.append(container);

	try {
		button.click();
		img.click();
		sentry.captureException(new RangeError("dom click check"));
	} finally {
		container.remove();
	}

	const eventItem = await flushAndFindEvent();
	expect(eventItem).toBeDefined();
	expect(findLeakedMarkers(eventItem?.raw ?? "")).toEqual([]);
	expect(getExceptionValues(eventItem)[0]?.["type"]).toBe("RangeError");
});

test("console breadcrumbs carry no plan content or attendee email", async () => {
	console.warn(INVENTED_PLAN.title, INVENTED_PLAN.attendeeEmail);
	sentry.addBreadcrumb({
		category: "console",
		level: "warning",
		message: `Plan ${INVENTED_PLAN.title} at ${INVENTED_PLAN.location}`,
		data: {
			arguments: [INVENTED_PLAN.description, INVENTED_PLAN.attendeeEmail],
		},
	});
	sentry.captureException(new Error("console breadcrumb check"));

	const eventItem = await flushAndFindEvent();
	expect(eventItem).toBeDefined();
	expect(findLeakedMarkers(eventItem?.raw ?? "")).toEqual([]);
});

test("network request breadcrumbs strip fetch and xhr URLs and bodies", async () => {
	const body = JSON.stringify({
		description: INVENTED_PLAN.description,
		attendee: INVENTED_PLAN.attendeeEmail,
	});
	await triggerSafeFetch(
		`${window.location.origin}/events/${INVENTED_PLAN.eventId}?title=${encodeURIComponent(INVENTED_PLAN.title)}`,
		body,
	);
	await triggerSafeXhr(
		`${window.location.origin}/storage/${INVENTED_PLAN.imageFile}?loc=${encodeURIComponent(INVENTED_PLAN.location)}`,
		body,
	);
	sentry.addBreadcrumb({
		category: "fetch",
		level: "info",
		data: {
			method: "POST",
			url: INVENTED_PLAN.imageUrl,
			body,
			status_code: 200,
		},
	});
	sentry.captureException(new Error("network breadcrumb check"));

	const eventItem = await flushAndFindEvent();
	expect(eventItem).toBeDefined();
	expect(findLeakedMarkers(eventItem?.raw ?? "")).toEqual([]);

	const breadcrumbs = getBreadcrumbs(eventItem);
	expect(breadcrumbs.length).toBeGreaterThan(0);
	expect(
		breadcrumbs.some(
			(crumb) =>
				typeof crumb["category"] === "string" &&
				typeof crumb["level"] === "string",
		),
	).toBe(true);
});

test("navigation breadcrumbs and the event's own URL carry no plan identifiers or text", async () => {
	const originalUrl = window.location.href;
	const leakyPath = `/events/${INVENTED_PLAN.eventId}?title=${encodeURIComponent(INVENTED_PLAN.title)}&invite=${encodeURIComponent(INVENTED_PLAN.attendeeEmail)}`;

	try {
		history.pushState({}, "", leakyPath);
		sentry.withScope((scope) => {
			scope.addEventProcessor((event) => {
				event.request = {
					url: `https://planu.app${leakyPath}`,
					headers: {
						Referer: `https://planu.app/events/${INVENTED_PLAN.eventId}`,
					},
				};
				return event;
			});
			sentry.captureException(new Error("navigation check"));
		});
	} finally {
		history.replaceState({}, "", originalUrl);
	}

	const eventItem = await flushAndFindEvent();
	expect(eventItem).toBeDefined();
	expect(findLeakedMarkers(eventItem?.raw ?? "")).toEqual([]);
});

test("errors whose message or cause embeds plan text or a Firestore path are cleaned while keeping type and stack", async () => {
	const cause = new Error(
		`Permission denied on ${INVENTED_PLAN.firestorePath} for ${INVENTED_PLAN.attendeeEmail}`,
	);
	const error = new TypeError(
		`Failed to save ${INVENTED_PLAN.title} in ${INVENTED_PLAN.location}`,
		{ cause },
	);

	sentry.withScope((scope) => {
		scope.addEventProcessor((event) => {
			const existingValues = event.exception?.values ?? [];
			event.exception = {
				values: [...existingValues, { type: "Error", value: cause.message }],
			};
			return event;
		});
		sentry.captureException(error);
	});

	const eventItem = await flushAndFindEvent();
	expect(eventItem).toBeDefined();
	expect(findLeakedMarkers(eventItem?.raw ?? "")).toEqual([]);

	const exceptions = getExceptionValues(eventItem);
	const primaryException = exceptions[0];
	const frames = (
		primaryException?.["stacktrace"] as { frames?: unknown[] } | undefined
	)?.frames;
	expect(primaryException?.["type"]).toBe("TypeError");
	expect(frames?.length).toBeGreaterThan(0);
});
