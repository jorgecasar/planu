/**
 * Fails the build when a built JS chunk exceeds its gzip budget.
 *
 *   node scripts/check-chunk-budget.js [dist/assets dir]
 *
 * Runs at the end of `npm run build` in apps/web. The budgets live in
 * apps/web/build-budget.ts and the comparison in apps/web/chunk-budget.ts
 * (both TypeScript, loaded by Node's type stripping). No dependencies.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { BUDGET } from "../apps/web/build-budget.ts";
import { checkChunkBudgets } from "../apps/web/chunk-budget.ts";

const ASSETS = resolve(process.argv[2] ?? "apps/web/dist/assets");

const chunks = readdirSync(ASSETS)
	.filter((file) => file.endsWith(".js"))
	.map((file) => ({
		file,
		gzipBytes: gzipSync(readFileSync(resolve(ASSETS, file))).length,
	}));

if (chunks.length === 0) {
	console.error(`No hay chunks .js en ${ASSETS}: ¿se ha construido la app?`);
	process.exit(1);
}

const failures = checkChunkBudgets(chunks, BUDGET);
if (failures.length > 0) {
	console.error(`✗ ${failures.length} chunk(s) por encima de su tope:`);
	for (const failure of failures) console.error(`  - ${failure}`);
	console.error(
		"Adelgaza el chunk o carga menos de forma diferida; subir el tope en " +
			"apps/web/build-budget.ts es la última opción (ver .agents/skills/planu-rendimiento).",
	);
	process.exit(1);
}
console.log(`✓ ${chunks.length} chunks dentro de su tope de gzip`);
