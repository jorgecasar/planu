import { expect, test } from "vitest";
import { cacheNameFor, precachePaths } from "../sw-manifest.js";

const built = [
	"app.html",
	"assets/app-abc12345.js",
	"assets/app-abc12345.js.map",
	"assets/web-awesome-def67890.css",
	"assets/landing/hero-en.webp",
	"assets/landing/og.png",
	"fonts/nunito-latin.woff2",
	"fonts/OFL.txt",
	"icons/icon-192.png",
	"favicon.svg",
	"logo.svg",
	"manifest.webmanifest",
	"robots.txt",
	"sitemap.xml",
	"sw.js",
];

test("it lists the shell: page, scripts, styles, fonts, icons and the manifest", () => {
	expect(precachePaths(built)).toEqual([
		"/app.html",
		"/assets/app-abc12345.js",
		"/assets/web-awesome-def67890.css",
		"/favicon.svg",
		"/fonts/nunito-latin.woff2",
		"/icons/icon-192.png",
		"/logo.svg",
		"/manifest.webmanifest",
	]);
});

test("source maps, landing images, crawler files and the worker itself stay out", () => {
	const paths = precachePaths(built);
	for (const excluded of [
		"/assets/app-abc12345.js.map",
		"/assets/landing/hero-en.webp",
		"/robots.txt",
		"/sitemap.xml",
		"/sw.js",
		"/fonts/OFL.txt",
	]) {
		expect(paths).not.toContain(excluded);
	}
});

test("the order does not depend on how the files were listed", () => {
	expect(precachePaths([...built].reverse())).toEqual(precachePaths(built));
});

test("the cache name follows the content: same files, same name; a change, a new one", () => {
	const a = cacheNameFor("digest-1");
	expect(cacheNameFor("digest-1")).toBe(a);
	expect(cacheNameFor("digest-2")).not.toBe(a);
	expect(a).toMatch(/^planu-shell-[0-9a-f]{12}$/);
});
