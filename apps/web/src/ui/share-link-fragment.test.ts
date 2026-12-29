import { expect, test, vi } from "vitest";

type ShareLocation = { pathname: string; search: string; hash: string };
type ShareHistory = {
	replaceState: (
		data: unknown,
		unused: string,
		url?: string | URL | null,
	) => void;
};

type ConsumeShareLink = (
	location: ShareLocation,
	history: ShareHistory,
) => { eventId: string; token: string } | null;

// Loaded inside each test: a module that does not exist fails an assertion. A
// glob keeps the URL the app imports, so the element is defined only once.
const modules = import.meta.glob<{ consumeShareLink: ConsumeShareLink }>(
	"./share-link-fragment.ts",
);
const loadModule = () =>
	modules["./share-link-fragment.ts"]?.() ??
	Promise.reject(new Error("share-link-fragment.ts does not exist"));

function makeLocation(overrides: Partial<ShareLocation> = {}): ShareLocation {
	return {
		pathname: "/app/share",
		search: "",
		hash: "#event=MARKER_EVT_1&token=MARKER_VALUE_1",
		...overrides,
	};
}

test("exposes consumeShareLink as a pure function", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const mod = await loadModule();
	expect(typeof mod.consumeShareLink).toBe("function");
});

test("reads the share token from the URL fragment and returns eventId and token", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	const result = consumeShareLink(
		makeLocation({
			search: "?from=invite",
			hash: "#event=MARKER_EVT_1&token=MARKER_VALUE_1",
		}),
		history,
	);

	expect(result).toEqual({ eventId: "MARKER_EVT_1", token: "MARKER_VALUE_1" });
});

test("removes the fragment with history.replaceState, keeping path and query", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	consumeShareLink(
		makeLocation({
			pathname: "/app/share",
			search: "?from=invite",
			hash: "#event=MARKER_EVT_2&token=MARKER_VALUE_2",
		}),
		history,
	);

	expect(replaceState).toHaveBeenCalledTimes(1);
	expect(replaceState).toHaveBeenCalledWith(null, "", "/app/share?from=invite");
});

test("cleans the address even when the link is malformed and null is returned", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	const result = consumeShareLink(
		makeLocation({ search: "?q=1", hash: "#token=MARKER_VALUE_ONLY" }),
		history,
	);

	expect(result).toBeNull();
	expect(replaceState).toHaveBeenCalledTimes(1);
	expect(replaceState).toHaveBeenCalledWith(null, "", "/app/share?q=1");
});

test("rejects an empty eventId and cleans the fragment when a token is present", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	const result = consumeShareLink(
		makeLocation({ hash: "#event=&token=MARKER_VALUE_3" }),
		history,
	);

	expect(result).toBeNull();
	expect(replaceState).toHaveBeenCalledTimes(1);
});

test("rejects an eventId containing a slash and cleans the fragment when a token is present", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	const result = consumeShareLink(
		makeLocation({ hash: "#event=MARKER/EVT&token=MARKER_VALUE_4" }),
		history,
	);

	expect(result).toBeNull();
	expect(replaceState).toHaveBeenCalledTimes(1);
});

test("rejects an empty token and cleans the fragment when a token is present", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	const result = consumeShareLink(
		makeLocation({ hash: "#event=MARKER_EVT_5&token=" }),
		history,
	);

	expect(result).toBeNull();
	expect(replaceState).toHaveBeenCalledTimes(1);
	expect(replaceState).toHaveBeenCalledWith(null, "", "/app/share");
});

test("accepts a token of exactly 128 characters", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };
	const token128 = "M".repeat(128);

	const result = consumeShareLink(
		makeLocation({ hash: `#event=MARKER_EVT_6&token=${token128}` }),
		history,
	);

	expect(result).toEqual({ eventId: "MARKER_EVT_6", token: token128 });
});

test("rejects a token longer than 128 characters and cleans the fragment", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };
	const token129 = "M".repeat(129);

	const result = consumeShareLink(
		makeLocation({ hash: `#event=MARKER_EVT_7&token=${token129}` }),
		history,
	);

	expect(result).toBeNull();
	expect(replaceState).toHaveBeenCalledTimes(1);
});

test("leaves other paths untouched even when the fragment carries a token", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	const result = consumeShareLink(
		makeLocation({
			pathname: "/app/events",
			hash: "#event=MARKER_EVT_8&token=MARKER_VALUE_8",
		}),
		history,
	);

	expect(result).toBeNull();
	expect(replaceState).not.toHaveBeenCalled();
});

test("leaves /app/share fragments without a token untouched", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };

	const result = consumeShareLink(
		makeLocation({ hash: "#event=MARKER_EVT_9" }),
		history,
	);

	expect(result).toBeNull();
	expect(replaceState).not.toHaveBeenCalled();
});

test("never puts the token back into the address", async () => {
	expect(modules["./share-link-fragment.ts"]).toBeDefined();
	const { consumeShareLink } = (await loadModule()) as {
		consumeShareLink: ConsumeShareLink;
	};
	const replaceState = vi.fn();
	const history: ShareHistory = { replaceState };
	const markerToken = "MARKER_VALUE_10";

	consumeShareLink(
		makeLocation({
			search: "?keep=yes",
			hash: `#event=MARKER_EVT_10&token=${markerToken}`,
		}),
		history,
	);

	expect(replaceState).toHaveBeenCalledTimes(1);
	const cleanedUrl = String(replaceState.mock.calls[0]?.[2]);
	expect(cleanedUrl).toBe("/app/share?keep=yes");
	expect(cleanedUrl).not.toContain(markerToken);
	expect(cleanedUrl).not.toContain("#");
	expect(cleanedUrl).not.toContain("token=");
});
