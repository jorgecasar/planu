import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./inbox-page.js";
import "../sharing/invitations-inbox.js";

import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import type { PlanuInboxPage } from "./inbox-page.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const USER: SessionUser = {
	uid: "MARKER_UID_HU1331",
	email: "marker-hu1331@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

interface DecidedInviteRecord extends ReceivedInvite {
	status: "accepted" | "declined";
	decidedAt?: Date | null;
}

function makePending(
	id: string,
	eventTitle: string,
	overrides: Partial<ReceivedInvite> = {},
): ReceivedInvite {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle,
		inviteeUid: USER.uid,
		invitedByName: "Ana",
		role: "viewer",
		...overrides,
	};
}

function makeDecided(
	id: string,
	eventTitle: string,
	status: "accepted" | "declined",
	overrides: Partial<DecidedInviteRecord> = {},
): DecidedInviteRecord {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle,
		inviteeUid: USER.uid,
		invitedByName: "Ana",
		role: "viewer",
		status,
		createdAt: new Date(2027, 0, 5, 10, 0),
		decidedAt: new Date(2027, 0, 6, 12, 0),
		...overrides,
	};
}

function formatShortDate(date: Date): string {
	return new Intl.DateTimeFormat(undefined, {
		month: "short",
		day: "numeric",
		year: "numeric",
	}).format(date);
}

/** Collects matching elements in document order across light and shadow DOMs. */
function queryAllDeep<E extends Element = Element>(
	root: ParentNode,
	selector: string,
): E[] {
	const results: E[] = [];
	const visit = (node: ParentNode): void => {
		for (const el of node.children) {
			if (el.matches(selector)) results.push(el as E);
			if (el.shadowRoot) visit(el.shadowRoot);
			visit(el);
		}
	};
	visit(root);
	return results;
}

function foldedText(el: Element): string {
	return el.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function findItem(root: ParentNode, title: string): HTMLLIElement | undefined {
	return queryAllDeep<HTMLLIElement>(root, "li").find((li) =>
		foldedText(li).includes(title),
	);
}

function itemButtons(item: HTMLLIElement): HTMLElement[] {
	return queryAllDeep<HTMLElement>(item, "wa-button, button");
}

function findAlertText(root: ParentNode): string {
	const alert = queryAllDeep<HTMLElement>(root, '[role="alert"]')[0];
	return alert ? foldedText(alert) : "";
}

function createFakeSharing(
	initialPending?: ReceivedInvite[],
	initialDecided?: DecidedInviteRecord[],
) {
	let pushPending: (invites: ReceivedInvite[]) => void = () => {};
	let pushDecided: (invites: DecidedInviteRecord[]) => void = () => {};
	const pendingStops: ReturnType<typeof vi.fn>[] = [];
	const decidedStops: ReturnType<typeof vi.fn>[] = [];

	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			pushPending = next;
			if (initialPending !== undefined) next(initialPending);
			const stop = vi.fn();
			pendingStops.push(stop);
			return stop;
		},
	);
	const watchDecidedInvites = vi.fn(
		(_uid: string, next: (invites: DecidedInviteRecord[]) => void) => {
			pushDecided = next;
			if (initialDecided !== undefined) next(initialDecided);
			const stop = vi.fn();
			decidedStops.push(stop);
			return stop;
		},
	);
	const acceptInvite = vi.fn(async () => {});
	const declineInvite = vi.fn(async () => {});
	const undoDeclineInvite = vi.fn(async () => {});
	const findProfiles = vi.fn(async () => new Map());

	const port = {
		watchReceivedInvites,
		watchDecidedInvites,
		acceptInvite,
		declineInvite,
		undoDeclineInvite,
		findProfiles,
	} as unknown as SharingPort;

	return {
		port,
		watchReceivedInvites,
		watchDecidedInvites,
		acceptInvite,
		declineInvite,
		undoDeclineInvite,
		pendingStops,
		decidedStops,
		pushPending: (invites: ReceivedInvite[]) => pushPending(invites),
		pushDecided: (invites: DecidedInviteRecord[]) => pushDecided(invites),
	};
}

async function flushRender(page: PlanuInboxPage): Promise<void> {
	await page.updateComplete;
	for (const el of queryAllDeep(page, "*")) {
		const lit = el as { updateComplete?: Promise<unknown> };
		if (lit.updateComplete) await lit.updateComplete;
	}
	await page.updateComplete;
}

async function mountInbox(
	sharing: SharingPort,
	initialUser: SessionUser | null = USER,
) {
	const host = document.createElement("div");
	const userProvider = new ContextProvider(host, {
		context: userContext,
		initialValue: initialUser,
	});
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);

	const inboxPage = document.createElement(
		"planu-inbox-page",
	) as PlanuInboxPage;
	host.append(inboxPage);
	await flushRender(inboxPage);
	return { host, inboxPage, userProvider };
}

afterEach(() => {
	document.body.replaceChildren();
});

test("shows accepted and declined invitations below pending ones, newest first, with title, inviter, role and both dates", async () => {
	const oldestCreated = new Date(2027, 0, 2, 9, 0);
	const oldestDecided = new Date(2027, 0, 3, 10, 0);
	const middleCreated = new Date(2027, 1, 8, 11, 0);
	const middleDecided = new Date(2027, 1, 10, 14, 0);
	const newestCreated = new Date(2027, 2, 18, 16, 0);
	const newestDecided = new Date(2027, 2, 20, 18, 0);

	const fake = createFakeSharing(
		[
			makePending("pend-1", "Pending Picnic", {
				invitedByName: "Lucía",
				role: "viewer",
				createdAt: new Date(2027, 2, 25, 10, 0),
			}),
		],
		[
			makeDecided("hist-old", "Old Concert", "accepted", {
				invitedByName: "Carlos",
				role: "editor",
				createdAt: oldestCreated,
				decidedAt: oldestDecided,
			}),
			makeDecided("hist-new", "Newest Hike", "declined", {
				invitedByName: "Marta",
				role: "viewer",
				createdAt: newestCreated,
				decidedAt: newestDecided,
			}),
			makeDecided("hist-mid", "Middle Dinner", "accepted", {
				invitedByName: "",
				role: "viewer",
				createdAt: middleCreated,
				decidedAt: middleDecided,
			}),
		],
	);

	const { inboxPage } = await mountInbox(fake.port);

	expect(fake.watchDecidedInvites).toHaveBeenCalledWith(
		USER.uid,
		expect.any(Function),
	);

	const items = queryAllDeep<HTMLLIElement>(inboxPage, "li");
	const titles = items.map((li) => {
		const text = foldedText(li);
		if (text.includes("Pending Picnic")) return "Pending Picnic";
		if (text.includes("Newest Hike")) return "Newest Hike";
		if (text.includes("Middle Dinner")) return "Middle Dinner";
		if (text.includes("Old Concert")) return "Old Concert";
		return text;
	});
	expect(titles).toEqual([
		"Pending Picnic",
		"Newest Hike",
		"Middle Dinner",
		"Old Concert",
	]);

	const newestItem = findItem(inboxPage, "Newest Hike");
	const middleItem = findItem(inboxPage, "Middle Dinner");
	const oldItem = findItem(inboxPage, "Old Concert");

	expect(newestItem).toBeDefined();
	expect(middleItem).toBeDefined();
	expect(oldItem).toBeDefined();

	const newestText = newestItem ? foldedText(newestItem) : "";
	expect(newestText).toContain("Newest Hike");
	expect(newestText).toContain("Marta");
	expect(newestText).toMatch(/\b(view|viewer|see|read)\b/i);
	expect(newestText).toMatch(/\bdeclined\b/i);
	expect(newestText).toContain(formatShortDate(newestCreated));
	expect(newestText).toContain(formatShortDate(newestDecided));

	const oldText = oldItem ? foldedText(oldItem) : "";
	expect(oldText).toContain("Old Concert");
	expect(oldText).toContain("Carlos");
	expect(oldText).toMatch(/\b(edit|editor)\b/i);
	expect(oldText).toMatch(/\baccepted\b/i);
	expect(oldText).toContain(formatShortDate(oldestCreated));
	expect(oldText).toContain(formatShortDate(oldestDecided));

	const middleText = middleItem ? foldedText(middleItem) : "";
	expect(middleText).toContain("Someone");
	expect(middleText).toContain(formatShortDate(middleCreated));
	expect(middleText).toContain(formatShortDate(middleDecided));
});

test("a declined invitation in history can be moved back to pending and then accepted", async () => {
	const declined = makeDecided("inv-declined", "Weekend Trip", "declined", {
		invitedByName: "Ana",
		role: "editor",
	});
	const fake = createFakeSharing([], [declined]);

	fake.undoDeclineInvite.mockImplementationOnce(async () => {
		fake.pushDecided([]);
		fake.pushPending([
			makePending("inv-declined", "Weekend Trip", {
				invitedByName: "Ana",
				role: "editor",
			}),
		]);
	});
	fake.acceptInvite.mockImplementationOnce(async () => {
		fake.pushPending([]);
		fake.pushDecided([
			makeDecided("inv-declined", "Weekend Trip", "accepted", {
				invitedByName: "Ana",
				role: "editor",
			}),
		]);
	});

	const { inboxPage } = await mountInbox(fake.port);

	const declinedItem = findItem(inboxPage, "Weekend Trip");
	expect(declinedItem).toBeDefined();
	const moveButton = declinedItem ? itemButtons(declinedItem)[0] : undefined;
	expect(moveButton).toBeDefined();

	moveButton?.click();
	await vi.waitFor(() =>
		expect(fake.undoDeclineInvite).toHaveBeenCalledExactlyOnceWith(
			"inv-declined",
		),
	);
	await flushRender(inboxPage);

	const pendingItem = await vi.waitFor(() => {
		const item = findItem(inboxPage, "Weekend Trip");
		const acceptBtn = item
			? itemButtons(item).find((btn) => btn.textContent?.trim() === "Accept")
			: undefined;
		if (!acceptBtn) throw new Error("Accept button not yet rendered");
		return acceptBtn;
	});

	pendingItem.click();
	await vi.waitFor(() =>
		expect(fake.acceptInvite).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				id: "inv-declined",
				eventId: "event-inv-declined",
				role: "editor",
			}),
			USER.email,
		),
	);
});

test("moving a declined invitation back to pending locks its action while loading and recovers cleanly on error", async () => {
	let finish: () => void = () => {};
	let fail: (error: Error) => void = () => {};
	const declined = makeDecided("inv-retry", "Board Games", "declined");
	const fake = createFakeSharing([], [declined]);

	fake.undoDeclineInvite
		.mockReturnValueOnce(
			new Promise<void>((_resolve, reject) => {
				fail = reject;
			}),
		)
		.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				finish = resolve;
			}),
		);

	const { inboxPage } = await mountInbox(fake.port);

	const item = findItem(inboxPage, "Board Games");
	expect(item).toBeDefined();
	const actionBtn = item ? itemButtons(item)[0] : undefined;
	expect(actionBtn).toBeDefined();

	// Loading state: button is disabled and ignores a second click.
	actionBtn?.click();
	await flushRender(inboxPage);
	expect(actionBtn?.hasAttribute("disabled")).toBe(true);
	actionBtn?.click();
	expect(fake.undoDeclineInvite).toHaveBeenCalledTimes(1);

	// Error state: alert is shown and button is re-enabled for retry.
	fail(new Error("permission-denied"));
	await vi.waitFor(() => expect(findAlertText(inboxPage)).not.toBe(""));
	await flushRender(inboxPage);
	const retryItem = findItem(inboxPage, "Board Games");
	const retryBtn = retryItem ? itemButtons(retryItem)[0] : undefined;
	expect(retryBtn?.hasAttribute("disabled")).toBe(false);

	// Retry succeeds and clears the alert.
	retryBtn?.click();
	await flushRender(inboxPage);
	expect(fake.undoDeclineInvite).toHaveBeenCalledTimes(2);
	finish();
	await vi.waitFor(() => expect(findAlertText(inboxPage)).toBe(""));
});

test("an accepted invitation cannot be undone from history, and a removed record offers no way back in", async () => {
	const accepted = makeDecided("inv-acc", "Accepted Gala", "accepted", {
		invitedByName: "Ana",
		role: "editor",
	});
	// ADR 0015 tombstone shape cast through as a defensive check at the UI boundary.
	const tombstone = {
		id: "inv-removed",
		eventId: "event-inv-removed",
		eventTitle: "",
		inviteeUid: USER.uid,
		invitedByName: "",
		role: "viewer",
		status: "removed",
		decidedAt: new Date(2027, 0, 8),
	} as unknown as DecidedInviteRecord;

	const fake = createFakeSharing([], [accepted, tombstone]);
	const { inboxPage } = await mountInbox(fake.port);

	const acceptedItem = findItem(inboxPage, "Accepted Gala");
	expect(acceptedItem).toBeDefined();
	expect(acceptedItem ? itemButtons(acceptedItem) : []).toEqual([]);

	const allItems = queryAllDeep<HTMLLIElement>(inboxPage, "li");
	expect(allItems).toHaveLength(1);
	expect(fake.undoDeclineInvite).not.toHaveBeenCalled();
	expect(fake.acceptInvite).not.toHaveBeenCalled();
	expect(fake.declineInvite).not.toHaveBeenCalled();
});

test("when there is no history, no history section is shown, and it disappears if history empties", async () => {
	const fake = createFakeSharing([makePending("pend-1", "Pending Only")], []);
	const { inboxPage } = await mountInbox(fake.port);

	const initialItems = queryAllDeep<HTMLLIElement>(inboxPage, "li");
	expect(initialItems).toHaveLength(1);
	const initialHeadings = queryAllDeep<HTMLElement>(inboxPage, "h2, h3, h4");
	expect(initialHeadings.map((h) => foldedText(h))).toEqual([
		expect.stringContaining("Inbox"),
		"Pending Only",
	]);

	// Adding a decided invite reveals the history section; emptying removes it again.
	fake.pushDecided([makeDecided("hist-1", "Past Meetup", "declined")]);
	await flushRender(inboxPage);
	expect(findItem(inboxPage, "Past Meetup")).toBeDefined();
	const withHistoryHeadings = queryAllDeep<HTMLElement>(
		inboxPage,
		"h2, h3, h4",
	);
	expect(withHistoryHeadings.length).toBeGreaterThan(2);

	fake.pushDecided([]);
	await flushRender(inboxPage);
	expect(findItem(inboxPage, "Past Meetup")).toBeUndefined();
	const afterEmptyHeadings = queryAllDeep<HTMLElement>(inboxPage, "h2, h3, h4");
	expect(afterEmptyHeadings.map((h) => foldedText(h))).toEqual([
		expect.stringContaining("Inbox"),
		"Pending Only",
	]);
});

test("unsubscribes from history on unmount and switches or clears on user change", async () => {
	const fake = createFakeSharing(
		[],
		[makeDecided("hist-1", "Past Meetup", "accepted")],
	);
	const { inboxPage, userProvider } = await mountInbox(fake.port);

	expect(fake.watchDecidedInvites).toHaveBeenCalledTimes(1);
	expect(fake.decidedStops[0]).not.toHaveBeenCalled();

	userProvider.setValue({ ...USER, uid: "MARKER_UID_HU1331_OTHER" });
	await flushRender(inboxPage);
	expect(fake.decidedStops[0]).toHaveBeenCalledOnce();
	expect(fake.watchDecidedInvites).toHaveBeenLastCalledWith(
		"MARKER_UID_HU1331_OTHER",
		expect.any(Function),
	);

	userProvider.setValue(null);
	await flushRender(inboxPage);
	expect(fake.decidedStops[1]).toHaveBeenCalledOnce();
	expect(findItem(inboxPage, "Past Meetup")).toBeUndefined();

	inboxPage.remove();
	for (const stop of fake.decidedStops) expect(stop).toHaveBeenCalledOnce();
});
