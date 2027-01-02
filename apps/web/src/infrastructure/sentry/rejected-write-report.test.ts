import type { BrowserOptions } from "@sentry/browser";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ErrorReporterPort } from "../../application/ports/error-reporter.js";
import type { PlanuEvent } from "../../domain/event.js";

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
const { createSentryErrorReporter } = await import("./error-reporter.js");

interface RejectedWritesModule {
	createRejectedWrites: (deps: { errorReporter?: ErrorReporterPort }) => {
		setOwner(uid: string | null | undefined): void;
		trackPending(entry: {
			ownerUid: string;
			operation: "create" | "update";
			editingId?: string;
			values: PlanuEvent;
		}): string;
		recordRejected(pendingId: string, error: unknown): void;
	};
}

const REJECTED_WRITES_MODULE = "../../application/" + "rejected-writes.js";

const MARKER_UID = "MARKER_UID_SENTRY_HU1550";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_SENTRY_HU1550";
const MARKER_TITLE = "MARKER_TITLE_SENTRY_HU1550";
const MARKER_DESC = "MARKER_DESC_SENTRY_HU1550";
const MARKER_LOC = "MARKER_LOC_SENTRY_HU1550";
const MARKER_FIRESTORE_PATH = `projects/planu-app/databases/planu/documents/events/${MARKER_EVENT_ID}`;

const PLAN_MARKERS = [
	MARKER_UID,
	MARKER_EVENT_ID,
	MARKER_TITLE,
	MARKER_DESC,
	MARKER_LOC,
	"databases/planu/documents",
] as const;

function samplePlan(): PlanuEvent {
	return {
		title: MARKER_TITLE,
		description: MARKER_DESC,
		location: MARKER_LOC,
		startDate: new Date(2027, 5, 1, 18, 0),
		endDate: new Date(2027, 5, 1, 20, 0),
		allDay: false,
		isPublic: false,
		imageUrl: undefined,
		userId: MARKER_UID,
		memberIds: [MARKER_UID],
		roles: {},
		tags: [],
	};
}

beforeEach(() => {
	capturedEnvelopes.length = 0;
	vi.stubEnv("VITE_SENTRY_DSN", "https://public@sentry.invalid/1");
	vi.stubEnv("VITE_RELEASE", "test-release-hu1550");
	sentry.getIsolationScope().clearBreadcrumbs();
	sentry.getCurrentScope().clearBreadcrumbs();
});

afterEach(async () => {
	await stopErrorTracking();
	sentry.getIsolationScope().clearBreadcrumbs();
	sentry.getCurrentScope().clearBreadcrumbs();
	vi.unstubAllEnvs();
});

test("when consented, reporting a rejected write sends a Sentry event with no plan content", async () => {
	const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
		() => ({}),
	)) as Partial<RejectedWritesModule>;
	expect(mod).toHaveProperty("createRejectedWrites");
	const { createRejectedWrites } = mod as RejectedWritesModule;

	await startErrorTracking();
	const controller = createRejectedWrites({
		errorReporter: createSentryErrorReporter(),
	});
	controller.setOwner(MARKER_UID);

	const pendingId = controller.trackPending({
		ownerUid: MARKER_UID,
		operation: "update",
		editingId: MARKER_EVENT_ID,
		values: samplePlan(),
	});
	const leakyError = Object.assign(
		new Error(
			`Permission denied writing ${MARKER_TITLE} (${MARKER_DESC}) at ${MARKER_LOC} on ${MARKER_FIRESTORE_PATH} for ${MARKER_UID}`,
		),
		{ code: "permission-denied" },
	);

	controller.recordRejected(pendingId, leakyError);
	await sentry.flush(2000);

	const eventItem = capturedEnvelopes.find((item) => item.type === "event");
	expect(eventItem).toBeDefined();
	const leaked = PLAN_MARKERS.filter((marker) =>
		(eventItem?.raw ?? "").includes(marker),
	);
	expect(leaked).toEqual([]);
	expect(eventItem?.payload["user"]).toBeUndefined();
});

test("when not consented, reporting a rejected write sends nothing to Sentry", async () => {
	const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
		() => ({}),
	)) as Partial<RejectedWritesModule>;
	expect(mod).toHaveProperty("createRejectedWrites");
	const { createRejectedWrites } = mod as RejectedWritesModule;

	// Consent has not been granted: startErrorTracking() was not called.
	const controller = createRejectedWrites({
		errorReporter: createSentryErrorReporter(),
	});
	controller.setOwner(MARKER_UID);

	const pendingId = controller.trackPending({
		ownerUid: MARKER_UID,
		operation: "update",
		editingId: MARKER_EVENT_ID,
		values: samplePlan(),
	});
	controller.recordRejected(pendingId, new Error("permission-denied"));
	await sentry.flush(500);

	const eventItem = capturedEnvelopes.find((item) => item.type === "event");
	expect(eventItem).toBeUndefined();
});
