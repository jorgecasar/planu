import { expect, test, vi } from "vitest";

// Loaded inside each test: a missing module fails a plain assertion.
const modules = import.meta.glob("./share-link-fragment.ts");

type ShareLinkLocation = { pathname: string; search: string; hash: string };
type ShareLinkHistory = { replaceState: (...args: unknown[]) => void };
type ShareLinkResult = { eventId: string; token: string } | null;
type ConsumeShareLink = (
	location: ShareLinkLocation,
	history: ShareLinkHistory,
) => ShareLinkResult;

async function loadConsumeShareLink(): Promise<ConsumeShareLink> {
	const mod = (await modules["./share-link-fragment.ts"]?.()) as {
		consumeShareLink: ConsumeShareLink;
	};
	return mod.consumeShareLink;
}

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
