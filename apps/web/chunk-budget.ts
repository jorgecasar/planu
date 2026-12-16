/**
 * Pure comparison behind `scripts/check-chunk-budget.js`: the built JS chunks
 * against the gzip budget in `build-budget.ts`. No I/O, so it can be tested.
 */

export type BudgetConfig = {
	/** Gzip budget, in bytes, for a chunk with no entry in `chunks`. */
	defaultBytes: number;
	/** Gzip budget, in bytes, by chunk name (file name without hash/extension). */
	chunks: Record<string, number>;
};

export type BuiltChunk = { file: string; gzipBytes: number };

/** `events-view-DT5hf0p_.js` -> `events-view`. */
export function chunkName(file: string): string {
	return file.replace(/-[\w-]{8}\.js$/, "");
}

/** One message per chunk over its budget; empty when everything fits. */
export function checkChunkBudgets(
	chunks: readonly BuiltChunk[],
	config: BudgetConfig,
): string[] {
	const failures: string[] = [];
	for (const { file, gzipBytes } of chunks) {
		const budget = config.chunks[chunkName(file)] ?? config.defaultBytes;
		if (gzipBytes > budget) {
			failures.push(
				`${file} pesa ${gzipBytes} B gzip y su tope es ${budget} B ` +
					`(+${gzipBytes - budget} B)`,
			);
		}
	}
	return failures;
}
