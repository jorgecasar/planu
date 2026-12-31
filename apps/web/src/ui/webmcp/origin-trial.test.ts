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
import viteConfigSource from "../../../vite.config.ts?raw";

interface OriginTrialModule {
	originTrialMeta: (token?: string) => Plugin;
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

	test("app.html does not hardcode an origin-trial meta tag", () => {
		expect(appHtml).not.toMatch(/origin-trial/i);
	});
});
