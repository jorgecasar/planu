import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import {
	type AiModelPort,
	aiModelContext,
} from "../../application/ports/ai-model.js";
import {
	type PageReaderPort,
	pageReaderContext,
} from "../../application/ports/page-reader.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type {
	GeneratedDraft,
	PlanuAiEventGenerator,
} from "./ai-event-generator.js";
import type { ModelLike } from "./ai-model-session.js";

const DEFAULT_USER: SessionUser = {
	uid: "test-user-link-url",
	email: "link-url@example.com",
	displayName: "Link URL User",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

function setAvailability(availability: ModelAvailability): void {
	(
		globalThis as unknown as {
			LanguageModel?: { availability: () => Promise<ModelAvailability> };
		}
	).LanguageModel = { availability: async () => availability };
}

function createHarness() {
	const generateContent = vi.fn(async () => ({
		response: {
			text: () =>
				JSON.stringify({
					title: "MARKER_COMPLETED_LINK_EVENT",
					description: "Music festival",
					location: "Central Park",
					startDate: "2027-07-10",
					endDate: "2027-07-10",
				}),
			inferenceSource: "on_device",
		},
	}));
	const aiModel: AiModelPort = {
		build: vi.fn(
			async (): Promise<ModelLike> => ({
				initializeDeviceModel: async () => {},
				generateContent,
			}),
		),
	};
	const pageReader: PageReaderPort = {
		read: vi.fn(async (url: string) => ({
			url,
			title: "Festival Page",
			text: "MARKER_PAGE_CONTENT: Music festival on July 10.",
		})),
	};
	return { aiModel, pageReader, generateContent };
}

async function mountLinkGenerator(harness: ReturnType<typeof createHarness>) {
	await import("./ai-event-generator.js");
	const connectivity: Connectivity = {
		online: () => true,
		subscribe: () => () => {},
	};

	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: DEFAULT_USER,
	});
	new ContextProvider(host, {
		context: aiModelContext,
		initialValue: harness.aiModel,
	});
	new ContextProvider(host, {
		context: pageReaderContext,
		initialValue: harness.pageReader,
	});

	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;
	el.mode = "link";
	el.connectivity = connectivity;

	const drafts: GeneratedDraft[] = [];
	el.addEventListener("planu-event-generated", (event) =>
		drafts.push((event as CustomEvent<GeneratedDraft>).detail),
	);

	host.append(el);
	document.body.append(host);
	await el.updateComplete;
	return { el, drafts };
}

type UrlField = HTMLElement & { value: string; hint?: string };

const urlFieldOf = (el: PlanuAiEventGenerator): UrlField | null =>
	el.shadowRoot?.querySelector<UrlField>(
		'wa-input[type="url"], input[type="url"]',
	) ?? null;

const buttonOf = (el: PlanuAiEventGenerator, label: string) =>
	[...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? [])].find(
		(btn) => btn.textContent?.includes(label),
	) ?? null;

function enterUrl(el: PlanuAiEventGenerator, value: string): void {
	const field = urlFieldOf(el);
	if (!field) throw new Error("URL field not found");
	field.value = value;
	field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** Collects any explanation shown for the URL input (field hint, inline message or alert). */
function urlExplanationOf(el: PlanuAiEventGenerator): string {
	const field = urlFieldOf(el);
	const hint = (field?.hint ?? field?.getAttribute("hint") ?? "").trim();
	const inline = [
		...(el.shadowRoot?.querySelectorAll(
			'.paste p, .paste small, .paste wa-callout, [role="alert"], [data-url-error], [data-invalid-url]',
		) ?? []),
	]
		.map((node) => node.textContent?.trim() ?? "")
		.filter(Boolean)
		.join(" ");
	return [hint, inline].filter(Boolean).join(" ").trim();
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("un enlace sin https se completa con https al analizar o explica por qué no vale", async () => {
	setAvailability("available");
	const harness = createHarness();
	const { el, drafts } = await mountLinkGenerator(harness);

	enterUrl(el, "example.com/MARKER_BARE_LINK");
	await el.updateComplete;

	const analyze = buttonOf(el, "Analyze");
	expect(analyze).not.toBeNull();

	if (analyze && !analyze.hasAttribute("disabled")) {
		analyze.click();
		await vi.waitFor(() => expect(drafts).toHaveLength(1));
		expect(harness.pageReader.read).toHaveBeenCalledExactlyOnceWith(
			"https://example.com/MARKER_BARE_LINK",
		);
		expect(drafts[0]?.event.infoUrl).toBe(
			"https://example.com/MARKER_BARE_LINK",
		);
	} else {
		const explanation = urlExplanationOf(el);
		expect(explanation).toMatch(/https?|link|url|web|address/i);
	}
});

test("un enlace con protocolo no admitido no se analiza y explica por qué no vale", async () => {
	setAvailability("available");
	const harness = createHarness();
	const { el } = await mountLinkGenerator(harness);

	expect(urlExplanationOf(el)).toBe("");

	enterUrl(el, "ftp://example.com/MARKER_FTP_LINK");
	await el.updateComplete;

	expect(buttonOf(el, "Analyze")?.hasAttribute("disabled")).toBe(true);
	expect(urlExplanationOf(el)).toMatch(/https?|link|url|web|address/i);
	expect(harness.pageReader.read).not.toHaveBeenCalled();
});

test("un texto que no es un enlace válido mantiene Analyze desactivado y explica por qué no vale", async () => {
	setAvailability("available");
	const harness = createHarness();
	const { el } = await mountLinkGenerator(harness);

	enterUrl(el, "not a valid link MARKER_BAD_TEXT");
	await el.updateComplete;

	expect(buttonOf(el, "Analyze")?.hasAttribute("disabled")).toBe(true);
	expect(urlExplanationOf(el)).toMatch(/https?|link|url|web|address/i);
	expect(harness.pageReader.read).not.toHaveBeenCalled();
});
