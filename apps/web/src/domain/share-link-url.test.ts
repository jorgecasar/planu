import { expect, test } from "vitest";

interface ShareLinkUrlModule {
	SHARE_PATH: string;
	buildShareUrl: (origin: string, eventId: string, token: string) => string;
}

const MODULE: string = "./share-link-url.js";

/** Sentinel values the assertions check for; never a real secret. */
const MARKER_EVENT_HU988 = "MARKER_EVENT_HU988";
const MARKER_LINK_HU988 = "MARKER_LINK_HU988";
const MARKER_SPECIAL_EVENT_HU988 = "MARKER_EV&1=2#3?4+5 6";
const MARKER_SPECIAL_LINK_HU988 = "MARKER_VAL+a&b=c?d#e%f";

test("exports SHARE_PATH as /app/share and buildShareUrl", async () => {
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"SHARE_PATH",
		"/app/share",
	);
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"buildShareUrl",
	);
});

test("builds origin + SHARE_PATH with event and token in the fragment and an empty query string", async () => {
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"buildShareUrl",
	);
	const { SHARE_PATH, buildShareUrl } = (await import(
		/* @vite-ignore */ MODULE
	)) as ShareLinkUrlModule;

	const url = buildShareUrl(
		"https://planu.app",
		MARKER_EVENT_HU988,
		MARKER_LINK_HU988,
	);
	const parsed = new URL(url);

	expect(url).toBe(
		`https://planu.app${SHARE_PATH}#event=${MARKER_EVENT_HU988}&token=${MARKER_LINK_HU988}`,
	);
	expect(parsed.origin).toBe("https://planu.app");
	expect(parsed.pathname).toBe("/app/share");
	expect(parsed.search).toBe("");
	expect(parsed.hash).toBe(
		`#event=${MARKER_EVENT_HU988}&token=${MARKER_LINK_HU988}`,
	);
});

test("keeps the origin scheme and port when building the share URL", async () => {
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"buildShareUrl",
	);
	const { SHARE_PATH, buildShareUrl } = (await import(
		/* @vite-ignore */ MODULE
	)) as ShareLinkUrlModule;

	const url = buildShareUrl(
		"http://localhost:3000",
		MARKER_EVENT_HU988,
		MARKER_LINK_HU988,
	);
	const parsed = new URL(url);
	const params = new URLSearchParams(parsed.hash.slice(1));

	expect(parsed.origin).toBe("http://localhost:3000");
	expect(parsed.pathname).toBe(SHARE_PATH);
	expect(parsed.search).toBe("");
	expect(params.get("event")).toBe(MARKER_EVENT_HU988);
	expect(params.get("token")).toBe(MARKER_LINK_HU988);
});

test("places eventId and token only in the fragment, never in the path or query", async () => {
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"buildShareUrl",
	);
	const { buildShareUrl } = (await import(
		/* @vite-ignore */ MODULE
	)) as ShareLinkUrlModule;

	const url = buildShareUrl(
		"https://planu.app",
		MARKER_EVENT_HU988,
		MARKER_LINK_HU988,
	);
	const [beforeHash, fragment] = url.split("#");

	expect(beforeHash).toBe("https://planu.app/app/share");
	expect(beforeHash).not.toContain("?");
	expect(beforeHash).not.toContain(MARKER_EVENT_HU988);
	expect(beforeHash).not.toContain(MARKER_LINK_HU988);
	expect(fragment).toBe(
		`event=${MARKER_EVENT_HU988}&token=${MARKER_LINK_HU988}`,
	);
});

test("encodes eventId and token in the fragment with URLSearchParams", async () => {
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"buildShareUrl",
	);
	const { buildShareUrl } = (await import(
		/* @vite-ignore */ MODULE
	)) as ShareLinkUrlModule;

	const url = buildShareUrl(
		"https://planu.app",
		MARKER_SPECIAL_EVENT_HU988,
		MARKER_SPECIAL_LINK_HU988,
	);
	const expectedFragment = new URLSearchParams({
		event: MARKER_SPECIAL_EVENT_HU988,
		token: MARKER_SPECIAL_LINK_HU988,
	}).toString();
	const parsed = new URL(url);
	const params = new URLSearchParams(parsed.hash.slice(1));

	expect(url).toBe(`https://planu.app/app/share#${expectedFragment}`);
	expect(parsed.search).toBe("");
	expect(params.get("event")).toBe(MARKER_SPECIAL_EVENT_HU988);
	expect(params.get("token")).toBe(MARKER_SPECIAL_LINK_HU988);
	expect([...params.keys()]).toEqual(["event", "token"]);
});
