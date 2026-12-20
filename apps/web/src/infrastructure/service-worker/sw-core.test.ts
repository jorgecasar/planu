import { expect, test } from "vitest";
import {
	isCoverUrl,
	isSharedImage,
	isShellCache,
	MAX_SHARED_BYTES,
	MAX_SHARED_TEXT_LENGTH,
	type RouteInput,
	routeFor,
	SHARE_PATH,
	SHELL_CACHE_PREFIX,
	SHELL_URL,
	sharedText,
} from "./sw-core.js";

const precached: ReadonlySet<string> = new Set([
	SHELL_URL,
	"/assets/app-abc12345.js",
	"/fonts/nunito-latin.woff2",
]);

const input = (over: Partial<RouteInput> = {}): RouteInput => ({
	method: "GET",
	url: "https://planu.test/assets/app-abc12345.js",
	mode: "no-cors",
	destination: "",
	origin: "https://planu.test",
	precached,
	...over,
});

test("a precached file is served from the cache first", () => {
	expect(routeFor(input())).toBe("cache-first");
	expect(
		routeFor(input({ url: "https://planu.test/fonts/nunito-latin.woff2" })),
	).toBe("cache-first");
});

test("a navigation inside /app answers with the shell", () => {
	for (const path of [
		"/app",
		"/app/",
		"/app/profile",
		"/app/login?mode=signup",
		"/app/events/new",
		"/app/events/new/",
		"/app/events/new?mode=image",
		"/app/events/abc/edit",
		"/app/events/abc/edit/",
	]) {
		expect(
			routeFor(input({ url: `https://planu.test${path}`, mode: "navigate" })),
		).toBe("app-shell");
	}
});

test("a navigation outside /app is left alone: the landing is not the app", () => {
	for (const path of ["/", "/es/", "/privacy.html", "/application"]) {
		expect(
			routeFor(input({ url: `https://planu.test${path}`, mode: "navigate" })),
		).toBe("ignore");
	}
});

test("only GET requests are touched", () => {
	expect(routeFor(input({ method: "POST" }))).toBe("ignore");
	expect(
		routeFor(
			input({ method: "PUT", mode: "navigate", url: "https://planu.test/app" }),
		),
	).toBe("ignore");
});

test("another origin is never touched: Firebase, Functions, Sentry, Google", () => {
	for (const url of [
		"https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel",
		"https://identitytoolkit.googleapis.com/v1/accounts:lookup",
		"https://europe-west1-planu-app.cloudfunctions.net/generateWithCloudAi",
		"https://o1.ingest.sentry.io/api/1/envelope/",
		"https://www.google.com/recaptcha/enterprise.js",
	]) {
		expect(routeFor(input({ url }))).toBe("ignore");
	}
});

test("the Firebase Auth handler under /__/ is never touched, even same origin", () => {
	for (const path of [
		"/__/auth/handler",
		"/__/auth/iframe",
		"/__/firebase/init.json",
	]) {
		expect(routeFor(input({ url: `https://planu.test${path}` }))).toBe(
			"ignore",
		);
		expect(
			routeFor(input({ url: `https://planu.test${path}`, mode: "navigate" })),
		).toBe("ignore");
	}
});

test("a file that is not precached goes to the network", () => {
	expect(
		routeFor(input({ url: "https://planu.test/assets/landing/hero-en.webp" })),
	).toBe("ignore");
	expect(
		routeFor(input({ url: "https://planu.test/assets/old-chunk-deadbeef.js" })),
	).toBe("ignore");
});

test("only the shell caches are the service worker's to delete", () => {
	expect(isShellCache(`${SHELL_CACHE_PREFIX}abc`)).toBe(true);
	expect(isShellCache("firebase-heartbeat-store")).toBe(false);
	expect(isShellCache("workbox-precache")).toBe(false);
});

const COVER =
	"https://firebasestorage.googleapis.com/v0/b/planu-app.firebasestorage.app/o/events%2Fuid1%2Fa.jpg?alt=media&token=t0k3n";

test("an event cover requested by an image is a cover", () => {
	expect(routeFor(input({ url: COVER, destination: "image" }))).toBe("cover");
});

test("the Storage host is not touched unless an <img> asks for an event cover", () => {
	expect(routeFor(input({ url: COVER }))).toBe("ignore");
	expect(routeFor(input({ url: COVER, destination: "script" }))).toBe("ignore");
	expect(
		routeFor(input({ url: COVER, destination: "image", method: "POST" })),
	).toBe("ignore");
	const other = COVER.replace("events%2Fuid1%2Fa.jpg", "private%2Fa.jpg");
	expect(routeFor(input({ url: other, destination: "image" }))).toBe("ignore");
});

test("images from other hosts are never covers", () => {
	for (const url of [
		"https://evil.test/v0/b/b/o/events%2Fa.jpg",
		"https://lh3.googleusercontent.com/a.jpg",
		"https://firebasestorage.googleapis.com.evil.test/v0/b/b/o/events%2Fa.jpg",
		"http://firebasestorage.googleapis.com/v0/b/b/o/events%2Fa.jpg",
	]) {
		expect(routeFor(input({ url, destination: "image" }))).toBe("ignore");
		expect(isCoverUrl(new URL(url))).toBe(false);
	}
});

test("a POST to the share target is the worker's, whatever the mode", () => {
	expect(
		routeFor(input({ method: "POST", url: `https://planu.test${SHARE_PATH}` })),
	).toBe("share-target");
});

test("a POST to the share target of another origin, or another path, is left alone", () => {
	expect(
		routeFor(input({ method: "POST", url: `https://evil.test${SHARE_PATH}` })),
	).toBe("ignore");
	expect(
		routeFor(input({ method: "POST", url: "https://planu.test/app/other" })),
	).toBe("ignore");
	expect(
		routeFor(input({ method: "GET", url: `https://planu.test${SHARE_PATH}` })),
	).not.toBe("share-target");
});

test("the share target lives inside the scope of the app", () => {
	expect(SHARE_PATH.startsWith("/app/")).toBe(true);
});

test("only a non-empty image up to the limit is a shared image", () => {
	const file = (type: string, size: number) =>
		new File([new Uint8Array(size)], "x", { type });
	expect(isSharedImage(file("image/png", 10))).toBe(true);
	expect(isSharedImage(file("image/jpeg", MAX_SHARED_BYTES))).toBe(true);
	expect(isSharedImage(file("image/jpeg", MAX_SHARED_BYTES + 1))).toBe(false);
	expect(isSharedImage(file("image/png", 0))).toBe(false);
	expect(isSharedImage(file("application/pdf", 10))).toBe(false);
	expect(isSharedImage(file("", 10))).toBe(false);
	expect(isSharedImage("text")).toBe(false);
	expect(isSharedImage(null)).toBe(false);
});

test("the shared text joins title, text and link, trimmed, skipping empty ones", () => {
	expect(sharedText(["  Concierto ", "Sábado 20:00", "https://x.test/e"])).toBe(
		"Concierto\nSábado 20:00\nhttps://x.test/e",
	);
	expect(sharedText([null, "  ", "Solo esto"])).toBe("Solo esto");
	expect(sharedText([undefined, new File(["x"], "a.txt"), ""])).toBe("");
});

test("the shared text does not repeat a link the text already carries", () => {
	expect(
		sharedText(["", "Mira esto https://x.test/e", "https://x.test/e"]),
	).toBe("Mira esto https://x.test/e");
});

test("the shared text is capped, never kept unbounded", () => {
	const long = "a".repeat(MAX_SHARED_TEXT_LENGTH + 50);
	expect(sharedText([long])).toHaveLength(MAX_SHARED_TEXT_LENGTH);
});
