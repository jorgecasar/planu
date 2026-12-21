import type { RunMode } from "./runner.js";

export interface CliArgs {
	readonly mode: RunMode;
	readonly limit?: number;
}

const USAGE =
	"usage: node lib/migrations/cli.js --dry-run|--apply|--rollback [--limit=N]";

const MODES: Record<string, RunMode> = {
	"--dry-run": "dry-run",
	"--apply": "apply",
	"--rollback": "rollback",
};

function parseLimit(raw: string | undefined): number {
	const limit = Number(raw);
	if (raw === undefined || !Number.isInteger(limit) || limit < 1) {
		throw new Error(`--limit needs a positive integer\n${USAGE}`);
	}
	return limit;
}

/** Exactly one mode flag, and an optional `--limit`. */
export function parseCliArgs(argv: readonly string[]): CliArgs {
	const modes: RunMode[] = [];
	let limit: number | undefined;
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i] as string;
		const mode = MODES[arg];
		if (mode) {
			modes.push(mode);
		} else if (arg.startsWith("--limit=")) {
			limit = parseLimit(arg.slice("--limit=".length));
		} else if (arg === "--limit") {
			i += 1;
			limit = parseLimit(argv[i]);
		} else {
			throw new Error(`unknown argument ${arg}\n${USAGE}`);
		}
	}
	const [mode] = modes;
	if (!mode || modes.length > 1) {
		throw new Error(USAGE);
	}
	return limit === undefined ? { mode } : { mode, limit };
}
