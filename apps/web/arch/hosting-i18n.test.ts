import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

/**
 * Watches that what `firebase.json` promises for the landing language
 * (`hosting.i18n`, ADR 0023) is what `npm run build:landing` produces.
 *
 * Hosting i18n picks `<root>/<locale>/<path>` by Accept-Language BEFORE the
 * rewrites and falls back to `dist/<path>`. Neither the config nor the build
 * fails by itself if one drifts from the other: the landing would just stop
 * following the visitor's language. The `dist/` checks are skipped when the
 * landing has not been built (CI builds it before the arch tests when it can).
 */

const RAIZ = fileURLToPath(new URL("../../..", import.meta.url));
const DIST = join(RAIZ, "dist");
const built = existsSync(join(DIST, "index.html"));

type Hosting = {
	i18n?: { root: string };
	rewrites: { source: string; destination: string }[];
};
const hosting = (
	JSON.parse(readFileSync(join(RAIZ, "firebase.json"), "utf8")) as {
		hosting: Hosting;
	}
).hosting;

const root = (hosting.i18n?.root ?? "").replace(/^\/+|\/+$/g, "");
const PAGES = [
	"index.html",
	"privacy.html",
	"terms.html",
	"accessibility.html",
];

describe("hosting.i18n", () => {
	test("declares a root directory", () => {
		expect(root).not.toBe("");
	});

	test("the root cannot shadow a public path", () => {
		for (const reserved of ["app", "assets", "es", "en", "fonts", "__"]) {
			expect(root).not.toBe(reserved);
		}
	});

	test("the /app rewrites are untouched: i18n must not capture the app", () => {
		const apps = hosting.rewrites.filter((r) => r.source.startsWith("/app"));
		expect(apps.map((r) => r.destination)).toEqual(["/app.html", "/app.html"]);
	});
});

describe.skipIf(!built)("dist/ layout", () => {
	test("the default (fallback) content is the English landing at the root", () => {
		expect(readFileSync(join(DIST, "index.html"), "utf8")).toContain(
			'<html lang="en"',
		);
	});

	test("es is served from the i18n root and from its own /es/ URL, identically", () => {
		for (const page of PAGES) {
			const localized = join(DIST, root, "es", page);
			expect(existsSync(localized), localized).toBe(true);
			expect(readFileSync(localized, "utf8")).toBe(
				readFileSync(join(DIST, "es", page), "utf8"),
			);
		}
	});

	test("the i18n copy is canonical to /es/, not to /", () => {
		const html = readFileSync(join(DIST, root, "es", "index.html"), "utf8");
		expect(html).toContain(
			'rel="canonical" href="https://planu-app.web.app/es/"',
		);
		expect(html).toContain('<html lang="es"');
	});

	test("there is no i18n copy for English: the fallback already is English", () => {
		expect(existsSync(join(DIST, root, "en"))).toBe(false);
	});

	test("nothing in the i18n root can shadow the app, assets or /es/ /en/", () => {
		for (const name of ["app", "app.html", "assets", "es", "en", "404.html"]) {
			expect(existsSync(join(DIST, root, "es", name)), name).toBe(false);
		}
	});

	test("/en/ and /es/ keep existing as canonical per-language pages", () => {
		for (const l of ["en", "es"]) {
			expect(existsSync(join(DIST, l, "index.html"))).toBe(true);
		}
	});
});
