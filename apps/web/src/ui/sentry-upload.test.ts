import { describe, expect, test, vi } from "vitest";
import firebaseJsonSource from "../../../../firebase.json?raw";
import viteConfigSource from "../../vite.config.ts?raw";

interface ReportSentryUploadErrorOptions {
	token?: string;
	log?: (line: string) => void;
}

interface SentryUploadModule {
	reportSentryUploadError: (
		error: unknown,
		options?: ReportSentryUploadErrorOptions,
	) => void;
}

const SENTRY_UPLOAD_MODULE = new URL("../../sentry-upload.ts", import.meta.url)
	.href;

const WARNING_PREFIX = "::warning title=Sentry upload failed::";
const MARKER_AUTH = "MARKER_AUTH_HU1496";
const MARKER_SPECIAL = "MARKER_A.B+C*D?(E)[F]$^HU1496";

describe("reportSentryUploadError", () => {
	test("logs a single GitHub warning line with the error message", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		const lines: string[] = [];
		reportSentryUploadError(new Error("release creation failed: 404"), {
			log: (line) => lines.push(line),
		});

		expect(lines).toEqual([`${WARNING_PREFIX}release creation failed: 404`]);
	});

	test("flattens newlines to spaces so the warning stays on a single line", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		const lines: string[] = [];
		reportSentryUploadError(
			new Error("line one\nline two\r\nline three\rline four"),
			{ log: (line) => lines.push(line) },
		);

		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(/^::warning title=Sentry upload failed::/);
		expect(lines[0]).not.toMatch(/[\r\n]/);
		expect(lines[0]).toContain("line one");
		expect(lines[0]).toContain("line two");
		expect(lines[0]).toContain("line three");
		expect(lines[0]).toContain("line four");
	});

	test("redacts every occurrence of the auth token with ***", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		const lines: string[] = [];
		reportSentryUploadError(
			new Error(`auth failed for ${MARKER_AUTH} and retry ${MARKER_AUTH}`),
			{ token: MARKER_AUTH, log: (line) => lines.push(line) },
		);

		expect(lines).toEqual([
			`${WARNING_PREFIX}auth failed for *** and retry ***`,
		]);
		expect(lines[0]).not.toContain(MARKER_AUTH);
	});

	test("redacts tokens containing regex metacharacters literally", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		const lines: string[] = [];
		reportSentryUploadError(new Error(`failed with ${MARKER_SPECIAL}`), {
			token: MARKER_SPECIAL,
			log: (line) => lines.push(line),
		});

		expect(lines).toEqual([`${WARNING_PREFIX}failed with ***`]);
		expect(lines[0]).not.toContain(MARKER_SPECIAL);
	});

	test("does not corrupt the message when token is omitted", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		const lines: string[] = [];
		reportSentryUploadError(new Error("upload timed out"), {
			log: (line) => lines.push(line),
		});

		expect(lines).toEqual([`${WARNING_PREFIX}upload timed out`]);
	});

	test("does not corrupt the message when token is empty", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		const lines: string[] = [];
		reportSentryUploadError(new Error("upload timed out"), {
			token: "",
			log: (line) => lines.push(line),
		});

		expect(lines).toEqual([`${WARNING_PREFIX}upload timed out`]);
	});

	test.each([
		["string", "network unreachable"],
		["null", null],
		["undefined", undefined],
		["null-prototype object", Object.create(null) as unknown],
	] as const)(
		"handles non-Error %s values without throwing",
		async (_label, value) => {
			const modPromise = import(
				/* @vite-ignore */ SENTRY_UPLOAD_MODULE
			) as Promise<SentryUploadModule>;
			await expect(modPromise).resolves.toHaveProperty(
				"reportSentryUploadError",
			);
			const { reportSentryUploadError } = await modPromise;

			const lines: string[] = [];
			expect(() =>
				reportSentryUploadError(value, { log: (line) => lines.push(line) }),
			).not.toThrow();

			expect(lines).toHaveLength(1);
			expect(lines[0]?.startsWith(WARNING_PREFIX)).toBe(true);
			expect(lines[0]).not.toMatch(/[\r\n]/);
		},
	);

	test("defaults to console.log when options are omitted", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		const spy = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			reportSentryUploadError(new Error("default logger check"));
			expect(spy).toHaveBeenCalledTimes(1);
			expect(spy).toHaveBeenCalledWith(`${WARNING_PREFIX}default logger check`);
		} finally {
			spy.mockRestore();
		}
	});

	test("never throws even if the log sink throws", async () => {
		const modPromise = import(
			/* @vite-ignore */ SENTRY_UPLOAD_MODULE
		) as Promise<SentryUploadModule>;
		await expect(modPromise).resolves.toHaveProperty("reportSentryUploadError");
		const { reportSentryUploadError } = await modPromise;

		expect(() =>
			reportSentryUploadError(new Error("upload failed"), {
				log: () => {
					throw new Error("log sink failed");
				},
			}),
		).not.toThrow();
	});
});

describe("Sentry upload build configuration", () => {
	test("vite.config.ts wires reportSentryUploadError as sentryVitePlugin errorHandler with authToken", () => {
		expect(viteConfigSource).toMatch(
			/import\s*\{[^}]*\breportSentryUploadError\b[^}]*\}\s*from\s*["']\.\/sentry-upload(?:\.js|\.ts)?["']/,
		);
		expect(viteConfigSource).toMatch(/errorHandler\s*[:(]/);
		expect(viteConfigSource).toMatch(
			/reportSentryUploadError\s*\([^)]*authToken/,
		);
	});

	test("vite.config.ts keeps fail-fast validation for required Sentry upload variables", () => {
		expect(viteConfigSource).toContain("VITE_RELEASE");
		expect(viteConfigSource).toContain("SENTRY_AUTH_TOKEN");
		expect(viteConfigSource).toContain("SENTRY_ORG");
		expect(viteConfigSource).toContain("SENTRY_PROJECT");
		expect(viteConfigSource).toMatch(/if\s*\([^)]*!release[^)]*!authToken/);
	});

	test("source maps are deleted after upload and ignored by Firebase Hosting", () => {
		expect(viteConfigSource).toContain("filesToDeleteAfterUpload");
		expect(viteConfigSource).toMatch(/filesToDeleteAfterUpload[^;]*\.map/);

		const firebaseConfig = JSON.parse(firebaseJsonSource) as {
			hosting?: { ignore?: string[] };
		};
		expect(firebaseConfig.hosting?.ignore).toContain("**/*.map");
	});
});
