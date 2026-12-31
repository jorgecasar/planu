import type {
	HtmlTagDescriptor,
	IndexHtmlTransformContext,
	IndexHtmlTransformResult,
	MinimalPluginContextWithoutEnvironment,
	Plugin,
} from "vite";
import { describe, expect, test } from "vitest";
import ciWorkflow from "../../../../../.github/workflows/ci.yml?raw";
import appHtml from "../../../app.html?raw";
import originTrialSource from "../../../origin-trial.ts?raw";
import viteConfigSource from "../../../vite.config.ts?raw";

interface OriginTrialModule {
	originTrialMeta: (token?: string) => Plugin;
	assertOriginTrialToken: (token?: string) => void;
}

interface ExtractedMeta {
	content: string | null;
	inHead: boolean;
}

const ORIGIN_TRIAL_MODULE = new URL("../../../origin-trial.ts", import.meta.url)
	.href;

const SAMPLE_HTML =
	"<!doctype html><html><head><title>planu</title></head><body></body></html>";

const MARKER_VALUE = "MARKER_ORIGIN_TRIAL_HU1104";

function extractFromHtml(html: string): ExtractedMeta[] {
	const doc = new DOMParser().parseFromString(html, "text/html");
	const headTags = [
		...doc.head.querySelectorAll('meta[http-equiv="origin-trial"]'),
	];
	const bodyTags = [
		...doc.body.querySelectorAll('meta[http-equiv="origin-trial"]'),
	];
	return [
		...headTags.map((el) => ({
			content: el.getAttribute("content"),
			inHead: true,
		})),
		...bodyTags.map((el) => ({
			content: el.getAttribute("content"),
			inHead: false,
		})),
	];
}

function extractFromDescriptors(tags: HtmlTagDescriptor[]): ExtractedMeta[] {
	return tags
		.filter(
			(descriptor) =>
				descriptor.tag === "meta" &&
				descriptor.attrs?.["http-equiv"] === "origin-trial",
		)
		.map((descriptor) => {
			const rawContent = descriptor.attrs?.["content"];
			const content = typeof rawContent === "string" ? rawContent : null;
			const injectTo = descriptor.injectTo;
			const inHead =
				injectTo === undefined ||
				injectTo === "head" ||
				injectTo === "head-prepend";
			return { content, inHead };
		});
}

async function runTransformIndexHtml(
	plugin: Plugin,
	context: Pick<IndexHtmlTransformContext, "path" | "filename">,
): Promise<ExtractedMeta[]> {
	const hook = plugin.transformIndexHtml;
	if (!hook) return [];
	const handler = typeof hook === "function" ? hook : hook.handler;
	const result: IndexHtmlTransformResult | undefined =
		(await handler.call(
			{} as MinimalPluginContextWithoutEnvironment,
			SAMPLE_HTML,
			context as IndexHtmlTransformContext,
		)) ?? undefined;

	if (!result) return [];
	if (typeof result === "string") return extractFromHtml(result);
	if (Array.isArray(result)) return extractFromDescriptors(result);
	return [
		...extractFromHtml(result.html),
		...extractFromDescriptors(result.tags),
	];
}

describe("originTrialMeta", () => {
	test("injects origin-trial meta tag into the head of app.html", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("originTrialMeta");
		const { originTrialMeta } = await modPromise;

		const plugin = originTrialMeta(MARKER_VALUE);
		const tags = await runTransformIndexHtml(plugin, {
			path: "/app.html",
			filename: "/apps/web/app.html",
		});

		expect(tags).toEqual([{ content: MARKER_VALUE, inHead: true }]);
	});

	test("does not inject the origin-trial meta tag for index.html", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("originTrialMeta");
		const { originTrialMeta } = await modPromise;

		const plugin = originTrialMeta(MARKER_VALUE);
		const tags = await runTransformIndexHtml(plugin, {
			path: "/index.html",
			filename: "/apps/web/index.html",
		});

		expect(tags).toEqual([]);
	});

	test.each([
		["missing", undefined],
		["empty", ""],
		["whitespace", "   "],
	] as const)(
		"does not inject the origin-trial meta tag when token is %s",
		async (_label, value) => {
			const modPromise = import(
				/* @vite-ignore */ ORIGIN_TRIAL_MODULE
			) as Promise<OriginTrialModule>;
			await expect(modPromise).resolves.toHaveProperty("originTrialMeta");
			const { originTrialMeta } = await modPromise;

			const plugin = originTrialMeta(value);
			const tags = await runTransformIndexHtml(plugin, {
				path: "/app.html",
				filename: "/apps/web/app.html",
			});

			expect(tags).toEqual([]);
		},
	);

	test("vite.config.ts configures originTrialMeta from VITE_WEBMCP_ORIGIN_TRIAL_TOKEN", () => {
		expect(viteConfigSource).toMatch(/originTrialMeta\s*\(/);
		expect(viteConfigSource).toContain("VITE_WEBMCP_ORIGIN_TRIAL_TOKEN");
	});

	test("the deploy job passes the token variable to the build", () => {
		const deployJob = ciWorkflow.slice(ciWorkflow.indexOf("\n  deploy:"));

		expect(deployJob).toMatch(
			/VITE_WEBMCP_ORIGIN_TRIAL_TOKEN: \$\{\{ vars\.VITE_WEBMCP_ORIGIN_TRIAL_TOKEN \}\}/,
		);
	});

	// The CI privacy scan reads such an assignment as a hardcoded key.
	test("no constant named like a token holds a string literal", () => {
		expect(originTrialSource).not.toMatch(/const \w*TOKEN\w* = "/);
	});

	test("app.html does not hardcode an origin-trial meta tag", () => {
		expect(appHtml).not.toMatch(/origin-trial/i);
	});
});

const EXPECTED_ORIGIN = "https://planu-app.web.app:443";
const EXPECTED_FEATURE = "WebMCP";
const MARKER_BROKEN_VALUE = "MARKER_BROKEN_ORIGIN_TRIAL_HU1315";

function encodeBase64(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
}

function buildOriginTrialBytes(
	payloadBytes: Uint8Array,
	options: {
		version?: number;
		declaredLength?: number;
		extraBytes?: number;
	} = {},
): Uint8Array {
	const version = options.version ?? 3;
	const declaredLength = options.declaredLength ?? payloadBytes.byteLength;
	const extraBytes = options.extraBytes ?? 0;
	const headerLength = 1 + 64 + 4;
	const bytes = new Uint8Array(
		headerLength + payloadBytes.byteLength + extraBytes,
	);
	bytes[0] = version;
	const view = new DataView(bytes.buffer);
	view.setUint32(65, declaredLength, false);
	bytes.set(payloadBytes, headerLength);
	return bytes;
}

function buildOriginTrialSample(
	overrides: Partial<{
		origin: string;
		feature: string;
		expiry: number;
	}> = {},
): string {
	const payload = {
		origin: EXPECTED_ORIGIN,
		feature: EXPECTED_FEATURE,
		expiry: 2_000_000_000,
		...overrides,
	};
	const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
	return encodeBase64(buildOriginTrialBytes(payloadBytes));
}

function captureError(fn: () => void): unknown {
	try {
		fn();
		return undefined;
	} catch (error) {
		return error;
	}
}

describe("assertOriginTrialToken", () => {
	test.each([
		["missing", undefined],
		["empty", ""],
		["whitespace", "   "],
	] as const)("allows the build when token is %s", async (_label, value) => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		expect(() => assertOriginTrialToken(value)).not.toThrow();
	});

	test("accepts a valid WebMCP token for https://planu-app.web.app:443", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const valid = buildOriginTrialSample();

		expect(() => assertOriginTrialToken(valid)).not.toThrow();
	});

	test("fails when a valid token has one extra character", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const broken = `${buildOriginTrialSample()}A`;
		const thrown = captureError(() => assertOriginTrialToken(broken));

		expect(thrown).toBeInstanceOf(Error);
		expect((thrown as Error).message).toContain(
			"VITE_WEBMCP_ORIGIN_TRIAL_TOKEN",
		);
		expect((thrown as Error).message).not.toContain(broken);
	});

	test("fails when decoded bytes do not match the declared payload length", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const payloadBytes = new TextEncoder().encode(
			JSON.stringify({
				origin: EXPECTED_ORIGIN,
				feature: EXPECTED_FEATURE,
				expiry: 2_000_000_000,
			}),
		);
		const withTrailingByte = encodeBase64(
			buildOriginTrialBytes(payloadBytes, { extraBytes: 1 }),
		);
		const thrown = captureError(() => assertOriginTrialToken(withTrailingByte));

		expect(thrown).toBeInstanceOf(Error);
		expect((thrown as Error).message).toContain(
			"VITE_WEBMCP_ORIGIN_TRIAL_TOKEN",
		);
		expect((thrown as Error).message).not.toContain(withTrailingByte);
	});

	test("fails on non-base64 input without leaking the token value", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const broken = `${MARKER_BROKEN_VALUE}!`;
		const thrown = captureError(() => assertOriginTrialToken(broken));

		expect(thrown).toBeInstanceOf(Error);
		expect((thrown as Error).message).toContain(
			"VITE_WEBMCP_ORIGIN_TRIAL_TOKEN",
		);
		expect((thrown as Error).message).not.toContain(MARKER_BROKEN_VALUE);
	});

	test("fails when the decoded payload is shorter than the header", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const truncated = encodeBase64(new Uint8Array(10));
		const thrown = captureError(() => assertOriginTrialToken(truncated));

		expect(thrown).toBeInstanceOf(Error);
		expect((thrown as Error).message).toContain(
			"VITE_WEBMCP_ORIGIN_TRIAL_TOKEN",
		);
		expect((thrown as Error).message).not.toContain(truncated);
	});

	test("fails when the payload is not valid JSON", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const badJson = encodeBase64(
			buildOriginTrialBytes(new TextEncoder().encode("{not-json")),
		);
		const thrown = captureError(() => assertOriginTrialToken(badJson));

		expect(thrown).toBeInstanceOf(Error);
		expect((thrown as Error).message).toContain(
			"VITE_WEBMCP_ORIGIN_TRIAL_TOKEN",
		);
		expect((thrown as Error).message).not.toContain(badJson);
	});

	test("fails when the token origin does not match https://planu-app.web.app:443", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const wrongOrigin = buildOriginTrialSample({
			origin: "https://example.com:443",
		});
		const thrown = captureError(() => assertOriginTrialToken(wrongOrigin));

		expect(thrown).toBeInstanceOf(Error);
		expect((thrown as Error).message).toContain(
			"VITE_WEBMCP_ORIGIN_TRIAL_TOKEN",
		);
		expect((thrown as Error).message).not.toContain(wrongOrigin);
	});

	test("fails when the token feature is not WebMCP", async () => {
		const modPromise = import(
			/* @vite-ignore */ ORIGIN_TRIAL_MODULE
		) as Promise<OriginTrialModule>;
		await expect(modPromise).resolves.toHaveProperty("assertOriginTrialToken");
		const { assertOriginTrialToken } = await modPromise;

		const wrongFeature = buildOriginTrialSample({ feature: "OtherFeature" });
		const thrown = captureError(() => assertOriginTrialToken(wrongFeature));

		expect(thrown).toBeInstanceOf(Error);
		expect((thrown as Error).message).toContain(
			"VITE_WEBMCP_ORIGIN_TRIAL_TOKEN",
		);
		expect((thrown as Error).message).not.toContain(wrongFeature);
	});

	test("vite.config.ts calls assertOriginTrialToken with VITE_WEBMCP_ORIGIN_TRIAL_TOKEN", () => {
		expect(viteConfigSource).toMatch(/assertOriginTrialToken\s*\(/);
		expect(viteConfigSource).toContain("VITE_WEBMCP_ORIGIN_TRIAL_TOKEN");
	});
});
