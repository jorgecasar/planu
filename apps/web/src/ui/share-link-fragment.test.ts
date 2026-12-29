import { afterEach, expect, test, vi } from "vitest";

// Loaded inside each test: a missing module fails a plain assertion.
const modules = import.meta.glob("./share-link-fragment.ts");

type ShareLinkLocation = { pathname: string; search: string; hash: string };
type ShareLinkHistory = { replaceState: (...args: unknown[]) => void };
type ShareLink = { eventId: string; token: string };
type ShareLinkResult = ShareLink | null;
type ConsumeShareLink = (
	location: ShareLinkLocation,
	history: ShareLinkHistory,
) => ShareLinkResult;

interface ShareLinkFragmentModule {
	consumeShareLink: ConsumeShareLink;
	captureShareLink: ConsumeShareLink;
	takeShareLink: () => ShareLinkResult;
	holdShareLink: (link: ShareLink) => void;
	takeLinkToRedeem: () => ShareLinkResult;
}

const CAPTURED_SYMBOL = Symbol.for("planu.share-link");
const HELD_SYMBOL = Symbol.for("planu.share-link-held");
const ONE_HOUR_MS = 60 * 60 * 1000;

let reloadCount = 0;

function clearInMemorySlots(): void {
	const slots = globalThis as Record<symbol, unknown>;
	delete slots[CAPTURED_SYMBOL];
	delete slots[HELD_SYMBOL];
}

function storageContains(storage: Storage, needle: string): boolean {
	for (let i = 0; i < storage.length; i += 1) {
		const key = storage.key(i);
		if (!key) continue;
		if (key.includes(needle)) return true;
		if ((storage.getItem(key) ?? "").includes(needle)) return true;
	}
	return false;
}

async function loadFragmentModule(): Promise<ShareLinkFragmentModule> {
	return (await modules[
		"./share-link-fragment.ts"
	]?.()) as ShareLinkFragmentModule;
}

async function loadConsumeShareLink(): Promise<ConsumeShareLink> {
	const mod = await loadFragmentModule();
	return mod.consumeShareLink;
}

/**
 * Simulates a page reload or opening another tab in the same browser:
 * in-memory state and per-tab sessionStorage are gone, and the module is
 * evaluated fresh, while localStorage persists.
 */
async function reloadFragmentModule(): Promise<ShareLinkFragmentModule> {
	clearInMemorySlots();
	sessionStorage.clear();
	reloadCount += 1;
	const freshUrl = new URL(
		`./share-link-fragment.ts?reload=${reloadCount}`,
		import.meta.url,
	).href;
	return (await import(/* @vite-ignore */ freshUrl)) as ShareLinkFragmentModule;
}

afterEach(() => {
	vi.useRealTimers();
	clearInMemorySlots();
	localStorage.clear();
	sessionStorage.clear();
});

test("returns the event and its credential for /app/share#event=ID&token=TOKEN", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const consumeShareLink = await loadConsumeShareLink();
	const markerEvent = "MARKER_EVT_1131";
	const markerValue = ["MARKER", "SHARE", "VALUE"].join("_");
	const history = { replaceState: vi.fn() };

	const result = consumeShareLink(
		{
			pathname: "/app/share",
			search: "",
			hash: `#event=${markerEvent}&token=${markerValue}`,
		},
		history,
	);

	expect(result?.eventId).toBe(markerEvent);
	expect(result?.token).toBe(markerValue);
});

test("removes the fragment and keeps path and query when the fragment carries a credential", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const consumeShareLink = await loadConsumeShareLink();
	const markerEvent = "MARKER_EVT_1131";
	const markerValue = ["MARKER", "SHARE", "VALUE"].join("_");
	const history = { replaceState: vi.fn() };

	consumeShareLink(
		{
			pathname: "/app/share",
			search: "?ref=MARKER_REF_1",
			hash: `#event=${markerEvent}&token=${markerValue}`,
		},
		history,
	);

	expect(history.replaceState).toHaveBeenCalledTimes(1);
	expect(history.replaceState).toHaveBeenCalledWith(
		null,
		"",
		"/app/share?ref=MARKER_REF_1",
	);
});

test("cleans the fragment and returns null when the link is malformed even if it carries a credential", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const consumeShareLink = await loadConsumeShareLink();
	const markerValue = ["MARKER", "SHARE", "VALUE"].join("_");
	const history = { replaceState: vi.fn() };

	const result = consumeShareLink(
		{
			pathname: "/app/share",
			search: "?ref=MARKER_REF_1",
			hash: `#event=bad/id&token=${markerValue}`,
		},
		history,
	);

	expect(result).toBeNull();
	expect(history.replaceState).toHaveBeenCalledTimes(1);
	expect(history.replaceState).toHaveBeenCalledWith(
		null,
		"",
		"/app/share?ref=MARKER_REF_1",
	);
});

test("rejects an overlong credential, cleans the fragment, and returns null", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const consumeShareLink = await loadConsumeShareLink();
	const markerEvent = "MARKER_EVT_1131";
	const overlongValue = "M".repeat(129);
	const history = { replaceState: vi.fn() };

	const result = consumeShareLink(
		{
			pathname: "/app/share",
			search: "",
			hash: `#event=${markerEvent}&token=${overlongValue}`,
		},
		history,
	);

	expect(result).toBeNull();
	expect(history.replaceState).toHaveBeenCalledTimes(1);
	expect(history.replaceState).toHaveBeenCalledWith(null, "", "/app/share");
});

test("leaves other paths untouched", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const consumeShareLink = await loadConsumeShareLink();
	const markerEvent = "MARKER_EVT_1131";
	const markerValue = ["MARKER", "SHARE", "VALUE"].join("_");
	const history = { replaceState: vi.fn() };

	const result = consumeShareLink(
		{
			pathname: "/app/events",
			search: "",
			hash: `#event=${markerEvent}&token=${markerValue}`,
		},
		history,
	);

	expect(result).toBeNull();
	expect(history.replaceState).not.toHaveBeenCalled();
});

test("leaves a /app/share fragment without a credential untouched", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const consumeShareLink = await loadConsumeShareLink();
	const history = { replaceState: vi.fn() };

	const result = consumeShareLink(
		{
			pathname: "/app/share",
			search: "?ref=MARKER_REF_1",
			hash: "#event=MARKER_EVT_1131",
		},
		history,
	);

	expect(result).toBeNull();
	expect(history.replaceState).not.toHaveBeenCalled();
});

test("keeps a held share link pending after reloading the module, and expires it after 1 hour", async () => {
	vi.useFakeTimers();
	const start = new Date("2026-07-04T12:00:00.000Z");
	vi.setSystemTime(start);

	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const firstLoad = await loadFragmentModule();
	const markerEvent = "MARKER_EVT_1153";
	const markerValue = ["MARKER", "SHARE", "1153"].join("_");

	firstLoad.holdShareLink({ eventId: markerEvent, token: markerValue });

	vi.setSystemTime(new Date(start.getTime() + 59 * 60 * 1000));
	const reloadedWithinHour = await reloadFragmentModule();
	const pending = reloadedWithinHour.takeLinkToRedeem();

	expect(pending).toEqual({ eventId: markerEvent, token: markerValue });
	expect(document.cookie).not.toContain(markerValue);

	reloadedWithinHour.holdShareLink({
		eventId: markerEvent,
		token: markerValue,
	});
	vi.setSystemTime(
		new Date(start.getTime() + 59 * 60 * 1000 + ONE_HOUR_MS + 1),
	);
	const reloadedAfterHour = await reloadFragmentModule();
	const expired = reloadedAfterHour.takeLinkToRedeem();

	expect(expired).toBeNull();
	expect(storageContains(localStorage, markerValue)).toBe(false);
	expect(storageContains(sessionStorage, markerValue)).toBe(false);
});

test("keeps a captured share link pending after reloading the module", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date("2026-07-04T12:00:00.000Z"));

	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const firstLoad = await loadFragmentModule();
	const markerEvent = "MARKER_EVT_1153_CAP";
	const markerValue = ["MARKER", "CAPTURED", "1153"].join("_");
	const history = { replaceState: vi.fn() };

	firstLoad.captureShareLink(
		{
			pathname: "/app/share",
			search: "",
			hash: `#event=${markerEvent}&token=${markerValue}`,
		},
		history,
	);

	const reloaded = await reloadFragmentModule();
	const taken = reloaded.takeLinkToRedeem();

	expect(taken).toEqual({ eventId: markerEvent, token: markerValue });
	expect(reloaded.takeLinkToRedeem()).toBeNull();
	expect(storageContains(localStorage, markerValue)).toBe(false);
	expect(storageContains(sessionStorage, markerValue)).toBe(false);
});

test("removes the persisted share link once taken so a later reload returns null", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const firstLoad = await loadFragmentModule();
	const markerEvent = "MARKER_EVT_1153_ONCE";
	const markerValue = ["MARKER", "ONCE", "1153"].join("_");

	firstLoad.holdShareLink({ eventId: markerEvent, token: markerValue });
	const firstTake = firstLoad.takeLinkToRedeem();

	expect(firstTake).toEqual({ eventId: markerEvent, token: markerValue });
	expect(storageContains(localStorage, markerValue)).toBe(false);

	const reloaded = await reloadFragmentModule();
	expect(reloaded.takeLinkToRedeem()).toBeNull();
});

test("replaces an earlier pending share link when a new one is captured", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const firstLoad = await loadFragmentModule();
	const firstValue = ["MARKER", "OLD", "1153"].join("_");
	const secondValue = ["MARKER", "NEW", "1153"].join("_");
	const history = { replaceState: vi.fn() };

	firstLoad.holdShareLink({
		eventId: "MARKER_EVT_OLD_1153",
		token: firstValue,
	});
	firstLoad.captureShareLink(
		{
			pathname: "/app/share",
			search: "",
			hash: `#event=MARKER_EVT_NEW_1153&token=${secondValue}`,
		},
		history,
	);

	const reloaded = await reloadFragmentModule();
	const taken = reloaded.takeLinkToRedeem();

	expect(taken).toEqual({
		eventId: "MARKER_EVT_NEW_1153",
		token: secondValue,
	});
	expect(reloaded.takeLinkToRedeem()).toBeNull();
	expect(storageContains(localStorage, firstValue)).toBe(false);
	expect(storageContains(localStorage, secondValue)).toBe(false);
});
