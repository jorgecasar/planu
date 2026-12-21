import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { MANIFEST_VERSION } from "../src/domain/install-state.js";
import {
	SHARE_PATH,
	SHARED_IMAGE_REDIRECT_PATH,
	SHARED_PARAM,
	SHARED_TEXT_REDIRECT_PATH,
} from "../src/infrastructure/service-worker/sw-core.js";
import {
	ADMIN_PATH,
	HOME_PATH,
	LOGIN_PATH,
	NEW_EVENT_PATH,
	PROFILE_PATH,
} from "../src/ui/auth/guard.js";
import { SHARED_PARAM as UI_SHARED_PARAM } from "../src/ui/shared-image-inbox.js";

/**
 * ADR 0030: the app can be installed. The manifest, its icons and the links in
 * `app.html` are static files, so a test reads them as they ship.
 */
const web = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, web), "utf8");

interface Icon {
	src: string;
	sizes: string;
	type: string;
	purpose?: string;
}
interface Manifest {
	name: string;
	short_name: string;
	start_url: string;
	scope: string;
	display: string;
	theme_color: string;
	background_color: string;
	icons: Icon[];
	planu_manifest_version: number;
	share_target?: {
		action: string;
		method: string;
		enctype: string;
		params: {
			title?: string;
			text?: string;
			url?: string;
			files: { name: string; accept: string[] }[];
		};
	};
}

const manifest = JSON.parse(read("public/manifest.webmanifest")) as Manifest;

describe("manifest.webmanifest", () => {
	test("names the app and opens it standalone inside /app", () => {
		expect(manifest.name).toBe("planu");
		expect(manifest.short_name).toBe("planu");
		expect(manifest.display).toBe("standalone");
		expect(manifest.scope).toBe("/app");
		expect(manifest.start_url.startsWith(manifest.scope)).toBe(true);
		// The router's routes are exact: the icon must open one of them, not `/app/`.
		expect(manifest.start_url).toBe(HOME_PATH);
	});

	// Android shows the browser bar over an installed app whenever the page is
	// outside its scope. The app's own home is `/app`, without a trailing slash,
	// so a scope of `/app/` left it outside right after signing in.
	test("keeps every route of the app inside its scope", () => {
		for (const path of [HOME_PATH, LOGIN_PATH, PROFILE_PATH, ADMIN_PATH]) {
			expect(path.startsWith(manifest.scope), path).toBe(true);
		}
	});

	// Web Share Target: sharing an image, a text or a link to the app opens "New event". The worker
	// catches the POST, so the action must be one it routes and inside the scope.
	test("receives shared images and texts with a POST to a path of the worker inside the scope", () => {
		const target = manifest.share_target;
		expect(target?.action).toBe(SHARE_PATH);
		expect(target?.action.startsWith(`${manifest.scope}/`)).toBe(true);
		expect(target?.method).toBe("POST");
		expect(target?.enctype).toBe("multipart/form-data");
		expect(target?.params.files).toEqual([
			{ name: "image", accept: ["image/*"] },
		]);
		// The worker reads these exact field names (`service-worker.ts`).
		expect(target?.params.title).toBe("title");
		expect(target?.params.text).toBe("text");
		expect(target?.params.url).toBe("url");
	});

	test("the redirect after a share opens «New event» in its mode, with the flag the page reads", () => {
		expect(UI_SHARED_PARAM).toBe(SHARED_PARAM);
		expect(SHARED_IMAGE_REDIRECT_PATH).toBe(
			`${NEW_EVENT_PATH}?mode=image&${SHARED_PARAM}=1`,
		);
		expect(SHARED_TEXT_REDIRECT_PATH).toBe(
			`${NEW_EVENT_PATH}?mode=text&${SHARED_PARAM}=1`,
		);
		expect(NEW_EVENT_PATH.startsWith(`${manifest.scope}/`)).toBe(true);
	});

	// #781: an installed app compares the version it first saw with this one
	// (browsers ignore unknown members). Raise both when a change needs a reinstall.
	test("carries planu's own version, the same the code serves", () => {
		expect(manifest.planu_manifest_version).toBe(MANIFEST_VERSION);
	});

	test("has the brand colours of the theme", () => {
		expect(manifest.theme_color).toBe("#c8402b");
		expect(manifest.background_color).toBe("#fff9f2");
	});

	test("offers 192 and 512 icons plus a maskable one, all present", () => {
		const has = (sizes: string, purpose: string) =>
			manifest.icons.some(
				(icon) =>
					icon.sizes === sizes &&
					(icon.purpose ?? "any") === purpose &&
					icon.type === "image/png",
			);
		expect(has("192x192", "any")).toBe(true);
		expect(has("512x512", "any")).toBe(true);
		expect(has("512x512", "maskable")).toBe(true);
		for (const icon of manifest.icons) {
			expect(existsSync(new URL(`public${icon.src}`, web)), icon.src).toBe(
				true,
			);
		}
	});
});

describe("app.html", () => {
	const html = read("app.html");

	test("links the manifest and declares the theme colour", () => {
		expect(html).toMatch(
			/<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"/,
		);
		expect(html).toMatch(/<meta\s+name="theme-color"\s+content="#c8402b"/);
	});

	test("has an apple touch icon for iOS", () => {
		expect(html).toMatch(/rel="apple-touch-icon"\s+href="\/icons\//);
	});
});

describe("hosting", () => {
	test("serves the manifest with its own media type", () => {
		const config = JSON.parse(
			readFileSync(new URL("../../firebase.json", web), "utf8"),
		) as {
			hosting: {
				headers: {
					source: string;
					headers: { key: string; value: string }[];
				}[];
			};
		};
		const rule = config.hosting.headers.find(
			(entry) => entry.source === "/manifest.webmanifest",
		);
		expect(rule?.headers).toContainEqual({
			key: "Content-Type",
			value: "application/manifest+json",
		});
	});
});

describe("service worker", () => {
	const config = JSON.parse(
		readFileSync(new URL("../../firebase.json", web), "utf8"),
	) as {
		hosting: {
			headers: { source: string; headers: { key: string; value: string }[] }[];
		};
	};
	const rule = config.hosting.headers.find(
		(entry) => entry.source === "/sw.js",
	);

	test("is never served from the HTTP cache, so a new version is found on the next visit", () => {
		expect(rule?.headers).toContainEqual({
			key: "Cache-Control",
			value: "no-cache",
		});
	});

	test("may control /app although the file lives at the root", () => {
		expect(rule?.headers).toContainEqual({
			key: "Service-Worker-Allowed",
			value: "/app",
		});
	});

	test("is built by the vite plugin, not typed by hand", () => {
		expect(read("vite.config.ts")).toMatch(/serviceWorker\(\)/);
		expect(existsSync(new URL("sw-plugin.ts", web))).toBe(true);
	});
});

describe("local backends in a production build", () => {
	// `VITE_USE_EMULATORS` points a production build at the emulators for the
	// offline e2e. In anything deployed it would send people to localhost.
	test("only the e2e config and the code that reads it mention it", () => {
		const root = new URL("../../../", import.meta.url);
		const workflows = readdirSync(new URL(".github/workflows/", root));
		for (const file of workflows) {
			const text = readFileSync(
				new URL(`.github/workflows/${file}`, root),
				"utf8",
			);
			expect(text, file).not.toContain("VITE_USE_EMULATORS");
		}
		expect(readFileSync(new URL("firebase.json", root), "utf8")).not.toContain(
			"VITE_USE_EMULATORS",
		);
		expect(read("playwright.config.ts")).toContain("VITE_USE_EMULATORS");
	});
});
