import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	eventRepositoryContext,
	eventsContext,
	userContext,
} from "../application/context.js";
import type { EventRepositoryPort } from "../application/ports/event-repository.js";
import type { SessionUser } from "../application/ports/session.js";
import type { StoredEvent } from "../domain/event.js";
import "./app-shell.js";
import type { PlanuApp } from "./app-shell.js";
import { deepQueryAll } from "./deep-query.js";

const MARKER_PLAN_ID = "MARKER_PLAN_HU1181";
const MARKER_PLAN_TITLE = "MARKER Concierto de verano";
const MARKER_UID = "MARKER_UID_HU1181";

const verifiedUser: SessionUser = {
	uid: MARKER_UID,
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const sampleEvent: StoredEvent = {
	id: MARKER_PLAN_ID,
	title: MARKER_PLAN_TITLE,
	description: "",
	location: "Teatro Real",
	startDate: null,
	endDate: null,
	imageUrl: "https://example.com/cover.jpg",
	userId: MARKER_UID,
	memberIds: [MARKER_UID],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
};

function fakeRepository() {
	return {
		create: vi.fn().mockResolvedValue({ id: "created" }),
		update: vi.fn().mockResolvedValue(undefined),
		delete: vi.fn<(id: string, ownerUid: string) => Promise<void>>(
			async () => {},
		),
		leave: vi.fn().mockResolvedValue(undefined),
	} satisfies EventRepositoryPort;
}

let host: HTMLDivElement | undefined;

afterEach(() => {
	vi.useRealTimers();
	host?.remove();
	host = undefined;
});

async function mountOnEventPage(repository: EventRepositoryPort): Promise<{
	app: PlanuApp;
	deleteButton: HTMLElement;
}> {
	window.history.pushState({}, "", `/app/events/${MARKER_PLAN_ID}`);
	host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: verifiedUser,
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [sampleEvent] },
	});
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: repository,
	});
	const app = document.createElement("planu-app") as PlanuApp;
	host.append(app);
	document.body.append(host);

	const deleteButton = await vi.waitFor(
		() => {
			const page = deepQueryAll(host as HTMLElement, "planu-event-page")[0];
			const btn = page?.shadowRoot?.querySelector<HTMLElement>(
				'[data-action="delete"]',
			);
			if (!btn) throw new Error("delete button not ready");
			return btn;
		},
		{ timeout: 5000 },
	);
	return { app, deleteButton };
}

function findUndoToast(app: PlanuApp): {
	status: HTMLElement | undefined;
	undoButton: HTMLElement | undefined;
} {
	const root = app.shadowRoot ?? app;
	const statuses = deepQueryAll<HTMLElement>(root, '[role="status"]');
	const status = statuses.find((el) =>
		/plan deleted/i.test(el.textContent ?? ""),
	);
	const undoButton = status
		? deepQueryAll<HTMLElement>(status, "button, wa-button").find((el) =>
				/^undo$/i.test(el.textContent?.trim() ?? ""),
			)
		: undefined;
	return { status, undoButton };
}

function visibleEventTitles(app: PlanuApp): string[] {
	const root = app.shadowRoot ?? app;
	return deepQueryAll<HTMLElement>(root, "planu-event-card").map(
		(card) => card.shadowRoot?.textContent ?? "",
	);
}

test("deleting a plan shows 'Plan deleted' with 'Undo' without a confirmation dialog and hides the plan", async () => {
	const repository = fakeRepository();
	const { app, deleteButton } = await mountOnEventPage(repository);

	deleteButton.click();

	await vi.waitFor(() => {
		const { status, undoButton } = findUndoToast(app);
		expect(status).toBeDefined();
		expect(undoButton).toBeDefined();
	});

	const deleteDialogs = deepQueryAll<HTMLElement & { open?: boolean }>(
		app.shadowRoot ?? app,
		'wa-dialog[label="Delete event"]',
	);
	expect(deleteDialogs.every((d) => !d.open)).toBe(true);
	expect(repository.delete).not.toHaveBeenCalled();

	await vi.waitFor(() => {
		expect(
			deepQueryAll(app.shadowRoot ?? app, "planu-events-view").length,
		).toBeGreaterThan(0);
	});
	expect(
		visibleEventTitles(app).some((text) => text.includes(MARKER_PLAN_TITLE)),
	).toBe(false);
});

test("clicking Undo restores the plan in the list and never calls repository.delete", async () => {
	const repository = fakeRepository();
	const { app, deleteButton } = await mountOnEventPage(repository);

	vi.useFakeTimers({ shouldAdvanceTime: true });
	deleteButton.click();

	const undoButton = await vi.waitFor(() => {
		const found = findUndoToast(app).undoButton;
		expect(found).toBeDefined();
		return found as HTMLElement;
	});

	undoButton.click();

	await vi.waitFor(() => {
		expect(findUndoToast(app).status).toBeUndefined();
	});
	await vi.waitFor(() => {
		expect(
			visibleEventTitles(app).some((text) => text.includes(MARKER_PLAN_TITLE)),
		).toBe(true);
	});

	await vi.advanceTimersByTimeAsync(12_000);
	expect(repository.delete).not.toHaveBeenCalled();
});

test("if Undo is not clicked, the toast closes after a few seconds and repository.delete runs once", async () => {
	const repository = fakeRepository();
	const { app, deleteButton } = await mountOnEventPage(repository);

	vi.useFakeTimers({ shouldAdvanceTime: true });
	deleteButton.click();

	await vi.waitFor(() => {
		expect(findUndoToast(app).status).toBeDefined();
	});
	expect(repository.delete).not.toHaveBeenCalled();

	await vi.advanceTimersByTimeAsync(10_000);

	await vi.waitFor(() => {
		expect(repository.delete).toHaveBeenCalledTimes(1);
	});
	expect(repository.delete).toHaveBeenCalledWith(MARKER_PLAN_ID, MARKER_UID);
	await vi.waitFor(() => {
		expect(findUndoToast(app).status).toBeUndefined();
	});
});

test("if the app closes before the timer expires, the deletion either completes once or does not delete at all", async () => {
	const repository = fakeRepository();
	const { app, deleteButton } = await mountOnEventPage(repository);

	vi.useFakeTimers({ shouldAdvanceTime: true });
	deleteButton.click();

	await vi.waitFor(() => {
		expect(findUndoToast(app).status).toBeDefined();
	});

	window.dispatchEvent(new Event("pagehide"));
	app.remove();
	await vi.advanceTimersByTimeAsync(12_000);

	const calls = repository.delete.mock.calls.length;
	expect(calls === 0 || calls === 1).toBe(true);
	if (calls === 1) {
		expect(repository.delete).toHaveBeenCalledWith(MARKER_PLAN_ID, MARKER_UID);
	}
});
