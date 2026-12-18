import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { build } from "vite";
import { cacheNameFor, precachePaths } from "./sw-manifest.js";

/** Every file under `dir`, as paths relative to it with `/`. */
function listFiles(dir: string): string[] {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) =>
			relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"),
		);
}

/**
 * Writes `dist/sw.js` after the app is built (ADR 0030): the service worker with
 * the list of files it has to keep and a cache name made from their content, so
 * a new deploy is a new cache and nothing from the previous one is reused.
 * `build` only: in development there is no worker.
 */
export function serviceWorker(): Plugin {
	let outDir = "";
	return {
		name: "planu-service-worker",
		apply: "build",
		configResolved(config) {
			outDir = resolve(config.root, config.build.outDir);
		},
		async closeBundle() {
			const paths = precachePaths(listFiles(outDir));
			const digest = createHash("sha256");
			for (const path of paths) {
				digest.update(path).update(readFileSync(join(outDir, path)));
			}
			await build({
				configFile: false,
				envFile: false,
				logLevel: "warn",
				define: {
					__PRECACHE__: JSON.stringify(paths),
					__CACHE_NAME__: JSON.stringify(cacheNameFor(digest.digest("hex"))),
				},
				build: {
					outDir,
					emptyOutDir: false,
					copyPublicDir: false,
					target: "es2022",
					sourcemap: false,
					lib: {
						entry: fileURLToPath(
							new URL(
								"./src/infrastructure/service-worker/sw-entry.ts",
								import.meta.url,
							),
						),
						formats: ["iife"],
						name: "planuServiceWorker",
						fileName: () => "sw.js",
					},
				},
			});
		},
	};
}
