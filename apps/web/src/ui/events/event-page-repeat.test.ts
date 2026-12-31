import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	eventRepositoryContext,
	eventsContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-page.js";
import "./event-route.js";
import type { PlanuEventEditor } from "./event-editor.js";
import type { PlanuEventPage } from "./event-page.js";
import type { PlanuEventRoute } from "./event-route.js";

function fullPlan(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "MARKER_CONCERT_TITLE",
		description: "MARKER_CONCERT_DESCRIPTION",
		location: "MARKER_TEATRO_REAL",
		infoUrl: "https://example.com/MARKER_TICKETS",
		tags: ["music", "night"],
		kind: "window",
		plannedDurationMin: 90,
		shifts: [
			{
				startDate: new Date(2026, 5, 1),
				endDate: new Date(2026, 5, 30),
				weekdays: [4, 5, 6],
				opens: "18:00",
				closes: "23:00",
			},
		],
		closedDays: [new Date(2026, 5, 10)],
		startDate: new Date(2026, 5, 1, 18, 0),
		endDate: new Date(2026, 5, 30, 23, 0),
		allDay: false,
		plannedAt: new Date(2026, 5, 12, 20, 0),
		imageUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
		coverFocus: { x: 20, y: 80 },
		userId: "u1",
		memberIds: ["u1", "u2"],
		roles: { u2: "viewer" },
		isPublic: true,
		createdAt: new Date(2026, 4, 1, 9, 0),
		...overrides,
	};
}

function makeUser(uid: string): SessionUser {
	return {
		uid,
		email: `${uid}@example.com`,
		emailVerified: true,
		displayName: uid,
		photoURL: null,
		provider: "password",
	};
}

function fakeRepository() {
	const create = vi.fn(
		async (
			_values: PlanuEvent,
			_ownerUid: string,
		): Promise<{ id: string }> => ({
			id: "MARKER_CREATED_ID",
		}),
	);
	const update = vi.fn(async () => {});
	const remove = vi.fn(async () => {});
	const leave = vi.fn(async () => {});
	const repository: EventRepositoryPort = {
		create,
		update,
		delete: remove,
		leave,
	};
	return { repository, create, update, remove, leave };
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

async function mountRoute(
	plan: StoredEvent,
	uid: string,
	repository: EventRepositoryPort,
): Promise<PlanuEventRoute> {
	window.history.replaceState(null, "", `/app/events/${plan.id}`);
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [plan] },
	});
	new ContextProvider(host, {
		context: userContext,
		initialValue: makeUser(uid),
	});
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: repository,
	});
	const route = document.createElement("planu-event-route") as PlanuEventRoute;
	route.addEventListener("planu-navigate", (domEvent) => {
		const { path } = (domEvent as CustomEvent<{ path: string }>).detail;
		window.history.replaceState(null, "", path);
	});
	host.append(route);
	document.body.append(host);
	await route.updateComplete;
	return route;
}

async function waitForPage(route: PlanuEventRoute): Promise<PlanuEventPage> {
	let page: PlanuEventPage | null = null;
	await vi.waitFor(
		() => {
			page = route.querySelector("planu-event-page");
			if (!page) throw new Error("planu-event-page not mounted");
		},
		{ timeout: 5000 },
	);
	if (!page) throw new Error("planu-event-page not mounted");
	const found = page as PlanuEventPage;
	await found.updateComplete;
	return found;
}

function findEditor(route: PlanuEventRoute): PlanuEventEditor | null {
	const direct = route.querySelector<PlanuEventEditor>("planu-event-editor");
	if (direct?.open) return direct;
	const newPage = route.querySelector("planu-new-event-page");
	const inNewPage =
		newPage?.shadowRoot?.querySelector<PlanuEventEditor>(
			"planu-event-editor",
		) ?? null;
	if (inNewPage?.open) return inNewPage;
	const eventPage = route.querySelector("planu-event-page");
	const inEventPage =
		eventPage?.shadowRoot?.querySelector<PlanuEventEditor>(
			"planu-event-editor",
		) ?? null;
	return inEventPage?.open ? inEventPage : null;
}

async function clickRepeatAndWaitForEditor(
	route: PlanuEventRoute,
): Promise<PlanuEventEditor | null> {
	const page = await waitForPage(route);
	page.shadowRoot
		?.querySelector<HTMLElement>('wa-dropdown [slot="trigger"]')
		?.click();
	await page.updateComplete;
	const repeatItem = page.shadowRoot?.querySelector<HTMLElement>(
		'wa-dropdown [data-action="repeat"]',
	);
	if (!repeatItem) return null;
	repeatItem.click();
	await page.updateComplete;

	let editor: PlanuEventEditor | null = null;
	await vi.waitFor(
		() => {
			editor = findEditor(route);
			if (!editor) throw new Error("editor did not open");
		},
		{ timeout: 5000 },
	);
	if (!editor) return null;
	const opened = editor as PlanuEventEditor;
	await opened.updateComplete;
	return opened;
}

function fieldValue(editor: PlanuEventEditor, selector: string): string {
	const node = editor.shadowRoot?.querySelector<
		HTMLElement & { value?: string }
	>(selector);
	return node?.value ?? "";
}

test("the ⋯ menu on the plan page has Repeat for signed-in users and hides it without a session", async () => {
	const page = document.createElement("planu-event-page") as PlanuEventPage;
	page.event = fullPlan();
	(page as unknown as { user: unknown }).user = makeUser("u1");
	document.body.append(page);
	await page.updateComplete;

	const item = page.shadowRoot?.querySelector<HTMLElement>(
		'wa-dropdown [data-action="repeat"]',
	);
	expect(item).not.toBeNull();
	expect(item?.textContent?.trim()).toBe("Repeat");

	const guestPage = document.createElement(
		"planu-event-page",
	) as PlanuEventPage;
	guestPage.event = fullPlan();
	(guestPage as unknown as { user: unknown }).user = null;
	document.body.append(guestPage);
	await guestPage.updateComplete;

	expect(
		guestPage.shadowRoot?.querySelector('wa-dropdown [data-action="repeat"]'),
	).toBeNull();
});

test("choosing Repeat opens a new-plan editor with title, description, location, link, tags, kind, duration and hours copied", async () => {
	const { repository } = fakeRepository();
	const route = await mountRoute(fullPlan(), "u1", repository);
	const editor = await clickRepeatAndWaitForEditor(route);

	expect(editor).not.toBeNull();
	if (!editor) return;
	expect(editor.open).toBe(true);
	expect(editor.event).toBeUndefined();
	expect(
		editor.shadowRoot?.querySelector("section")?.getAttribute("aria-label"),
	).toBe("New plan");
	expect(editor.shadowRoot?.textContent ?? "").not.toMatch(/generated by ai/i);

	expect(fieldValue(editor, '[name="title"]')).toBe("MARKER_CONCERT_TITLE");
	expect(fieldValue(editor, '[name="description"]')).toBe(
		"MARKER_CONCERT_DESCRIPTION",
	);
	expect(fieldValue(editor, '[name="location"]')).toBe("MARKER_TEATRO_REAL");
	expect(fieldValue(editor, '[name="infoUrl"]')).toBe(
		"https://example.com/MARKER_TICKETS",
	);

	const tagInput = editor.shadowRoot?.querySelector<
		HTMLElement & { value?: string[] }
	>("wa-tag-input");
	expect(tagInput?.value).toEqual(["music", "night"]);

	const kindGroup = editor.shadowRoot?.querySelector<
		HTMLElement & { value?: string }
	>('wa-radio-group[name="kind"]');
	expect(kindGroup?.value).toBe("window");
	expect(fieldValue(editor, '[name="plannedDurationMin"]')).toBe("90");
	expect(editor.shadowRoot?.querySelectorAll("[data-shift]").length).toBe(1);
	expect(editor.shadowRoot?.querySelectorAll("[data-closed-day]").length).toBe(
		1,
	);
});

test("dates and planned day stay empty when repeating a plan", async () => {
	const { repository } = fakeRepository();
	const route = await mountRoute(fullPlan(), "u1", repository);
	const editor = await clickRepeatAndWaitForEditor(route);

	expect(editor).not.toBeNull();
	if (!editor) return;
	expect(fieldValue(editor, '[name="startDate"]')).toBe("");
	expect(fieldValue(editor, '[name="startTime"]')).toBe("");
	expect(fieldValue(editor, '[name="endDate"]')).toBe("");
	expect(fieldValue(editor, '[name="endTime"]')).toBe("");
	expect(fieldValue(editor, '[name="plannedDate"]')).toBe("");
	expect(fieldValue(editor, '[name="plannedTime"]')).toBe("");
});

test("cover, guests and public flag are not copied: saving creates a private plan owned by whoever repeats it", async () => {
	const { repository, create, update } = fakeRepository();
	const route = await mountRoute(fullPlan(), "u1", repository);
	const editor = await clickRepeatAndWaitForEditor(route);

	expect(editor).not.toBeNull();
	if (!editor) return;
	expect(editor.shadowRoot?.querySelector("img")).toBeNull();
	const publicBox = editor.shadowRoot?.querySelector<HTMLInputElement>(
		'input[name="isPublic"]',
	);
	expect(publicBox?.checked).toBe(false);

	const form = editor.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
	await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));

	const [savedValues, ownerUid] = create.mock.calls[0] ?? [];
	expect(ownerUid).toBe("u1");
	expect(savedValues?.title).toBe("MARKER_CONCERT_TITLE");
	expect(savedValues?.imageUrl ?? "").toBe("");
	expect(savedValues?.coverFocus).toBeUndefined();
	expect(savedValues?.isPublic).toBe(false);
	expect(savedValues?.memberIds).toEqual([]);
	expect(savedValues?.roles).toEqual({});
	expect(update).not.toHaveBeenCalled();
});

test("nothing is saved until clicking Save, and cancelling leaves the original plan unchanged", async () => {
	const plan = fullPlan();
	const snapshot = structuredClone(plan);
	const { repository, create, update } = fakeRepository();
	const route = await mountRoute(plan, "u1", repository);
	const editor = await clickRepeatAndWaitForEditor(route);

	expect(editor).not.toBeNull();
	if (!editor) return;
	expect(create).not.toHaveBeenCalled();
	expect(update).not.toHaveBeenCalled();

	editor.shadowRoot?.querySelector<HTMLElement>("[data-cancel]")?.click();
	await editor.updateComplete;

	expect(create).not.toHaveBeenCalled();
	expect(update).not.toHaveBeenCalled();
	expect(plan).toEqual(snapshot);
});

test("a viewer can repeat a shared plan and owns the new private copy", async () => {
	const plan = fullPlan({
		userId: "u1",
		memberIds: ["u1", "u2"],
		roles: { u2: "viewer" },
	});
	const { repository, create, update } = fakeRepository();
	const route = await mountRoute(plan, "u2", repository);
	const editor = await clickRepeatAndWaitForEditor(route);

	expect(editor).not.toBeNull();
	if (!editor) return;
	expect(editor.open).toBe(true);
	expect(editor.event).toBeUndefined();
	expect(fieldValue(editor, '[name="title"]')).toBe("MARKER_CONCERT_TITLE");
	expect(fieldValue(editor, '[name="startDate"]')).toBe("");
	expect(editor.shadowRoot?.querySelector("img")).toBeNull();

	const form = editor.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
	await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));

	const [savedValues, ownerUid] = create.mock.calls[0] ?? [];
	expect(ownerUid).toBe("u2");
	expect(savedValues?.userId).toBe("u2");
	expect(savedValues?.memberIds).toEqual([]);
	expect(savedValues?.roles).toEqual({});
	expect(savedValues?.imageUrl ?? "").toBe("");
	expect(savedValues?.isPublic).toBe(false);
	expect(update).not.toHaveBeenCalled();
});
