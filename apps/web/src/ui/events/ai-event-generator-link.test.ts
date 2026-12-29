import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import {
	type AiModelPort,
	aiModelContext,
} from "../../application/ports/ai-model.js";
import {
	PageReadError,
	type PageReaderPort,
	pageReaderContext,
} from "../../application/ports/page-reader.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type { PageReadErrorReason } from "../../domain/page-read-error.js";
import type {
	GeneratedDraft,
	PlanuAiEventGenerator,
} from "./ai-event-generator.js";
import type { ModelLike } from "./ai-model-session.js";
import type { GeneratorMode } from "./ai-modes.js";

const DEFAULT_USER: SessionUser = {
	uid: "test-user-link",
	email: "link@example.com",
	displayName: "Link User",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const LINK_MODE = "link" as unknown as GeneratorMode;

function setAvailability(availability: ModelAvailability): void {
	(
		globalThis as unknown as {
			LanguageModel?: { availability: () => Promise<ModelAvailability> };
		}
	).LanguageModel = { availability: async () => availability };
}

function createHarness(
	readImpl: PageReaderPort["read"] = async (url) => ({
		url,
		title: "Festival Page",
		text: "MARKER_PAGE_BODY: Music festival on July 10.",
	}),
	answerOverrides: Record<string, unknown> = {},
) {
	const generateContent = vi.fn(async () => ({
		response: {
			text: () =>
				JSON.stringify({
					title: "MARKER_LINK_TITLE",
					description: "Music festival",
					location: "Central Park",
					startDate: "2027-07-10",
					endDate: "2027-07-10",
					...answerOverrides,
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
	const pageReader: PageReaderPort = { read: vi.fn(readImpl) };
	return { aiModel, pageReader, generateContent };
}

async function mountLinkGenerator(
	harness: ReturnType<typeof createHarness>,
	options: { initialText?: string; online?: boolean } = {},
) {
	await import("./ai-event-generator.js");
	const online = options.online ?? true;
	const connectivity: Connectivity = {
		online: () => online,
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
	el.mode = LINK_MODE;
	el.connectivity = connectivity;
	if (options.initialText !== undefined) el.initialText = options.initialText;

	const drafts: GeneratedDraft[] = [];
	const dismissals: number[] = [];
	el.addEventListener("planu-event-generated", (event) =>
		drafts.push((event as CustomEvent<GeneratedDraft>).detail),
	);
	el.addEventListener("planu-generator-dismiss", () => dismissals.push(1));

	host.append(el);
	document.body.append(host);
	await el.updateComplete;
	return { el, drafts, dismissals };
}

const urlFieldOf = (el: PlanuAiEventGenerator) =>
	el.shadowRoot?.querySelector<HTMLElement & { value: string }>(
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

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("en modo enlace sólo ofrece el campo de URL, no analiza al montar y usa el texto inicial", async () => {
	setAvailability("available");
	const harness = createHarness();
	const url = "https://example.com/MARKER_INITIAL_LINK";
	const { el, drafts } = await mountLinkGenerator(harness, {
		initialText: url,
	});
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(el.shadowRoot?.querySelector("legend")?.textContent?.trim()).toBe(
		"From a link",
	);
	expect(urlFieldOf(el)?.value.trim()).toBe(url);
	expect(el.shadowRoot?.querySelector("#ai-image")).toBeNull();
	expect(el.shadowRoot?.querySelector("wa-textarea")).toBeNull();
	expect(buttonOf(el, "Analyze")?.getAttribute("type")).toBe("button");
	expect(buttonOf(el, "Write it by hand")?.getAttribute("type")).toBe("button");
	expect(harness.pageReader.read).not.toHaveBeenCalled();
	expect(harness.generateContent).not.toHaveBeenCalled();
	expect(drafts).toHaveLength(0);
});

test("pulsar Analyze lee la página con el puerto, pasa su contenido a la IA y conserva infoUrl", async () => {
	setAvailability("available");
	const harness = createHarness();
	const url = "https://example.com/MARKER_ANALYZE_LINK";
	const { el, drafts } = await mountLinkGenerator(harness);

	enterUrl(el, url);
	await el.updateComplete;
	buttonOf(el, "Analyze")?.click();

	await vi.waitFor(() => expect(drafts).toHaveLength(1));
	expect(harness.pageReader.read).toHaveBeenCalledExactlyOnceWith(url);
	expect(harness.generateContent).toHaveBeenCalledOnce();
	expect(JSON.stringify(harness.generateContent.mock.calls[0])).toContain(
		"MARKER_PAGE_BODY",
	);
	expect(drafts[0]?.event.title).toBe("MARKER_LINK_TITLE");
	expect(drafts[0]?.event.infoUrl).toBe(url);
});

test("no permite analizar una URL vacía o que no sea http/https", async () => {
	setAvailability("available");
	const harness = createHarness();
	const { el } = await mountLinkGenerator(harness);

	expect(buttonOf(el, "Analyze")?.hasAttribute("disabled")).toBe(true);

	enterUrl(el, "javascript:alert(1)");
	await el.updateComplete;
	buttonOf(el, "Analyze")?.click();
	await new Promise((resolve) => setTimeout(resolve, 30));

	expect(urlFieldOf(el)).not.toBeNull();
	expect(buttonOf(el, "Analyze")?.hasAttribute("disabled")).toBe(true);
	expect(harness.pageReader.read).not.toHaveBeenCalled();
	expect(harness.generateContent).not.toHaveBeenCalled();
});

test("sin red y sin modelo local, desactiva Analyze y muestra el aviso de conexión", async () => {
	setAvailability("downloadable");
	const harness = createHarness();
	const { el } = await mountLinkGenerator(harness, {
		initialText: "https://example.com/MARKER_OFFLINE_LINK",
		online: false,
	});
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("[data-offline]")).not.toBeNull(),
	);

	expect(urlFieldOf(el)).not.toBeNull();
	expect(buttonOf(el, "Analyze")?.hasAttribute("disabled")).toBe(true);
	expect(harness.pageReader.read).not.toHaveBeenCalled();
});

test("si falla la lectura de la página, muestra alerta sin llamar a la IA y permite escribir a mano", async () => {
	setAvailability("available");
	const harness = createHarness(async () => {
		throw new PageReadError("blocked-address", {
			cause: new Error("MARKER_PRIVATE_STACK"),
		});
	});
	const { el, drafts, dismissals } = await mountLinkGenerator(harness, {
		initialText: "https://example.com/MARKER_BLOCKED",
	});

	buttonOf(el, "Analyze")?.click();

	await vi.waitFor(() =>
		expect(
			el.shadowRoot?.querySelector('[role="alert"]')?.textContent?.trim(),
		).toBeTruthy(),
	);
	expect(
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent,
	).not.toContain("MARKER_PRIVATE_STACK");
	expect(harness.generateContent).not.toHaveBeenCalled();
	expect(drafts).toHaveLength(0);

	const manual = buttonOf(el, "Write it by hand");
	expect(manual?.hasAttribute("disabled")).toBe(false);
	manual?.click();
	expect(dismissals).toHaveLength(1);
});

test("en modo enlace un timeout se reintenta una vez y si responde genera el borrador sin alerta", async () => {
	setAvailability("available");
	const url = "https://example.com/MARKER_LINK_RETRY_OK";
	let calls = 0;
	const harness = createHarness(async (target) => {
		calls += 1;
		if (calls === 1) {
			throw new PageReadError("timeout", {
				cause: new Error("MARKER_FIRST_TIMEOUT"),
			});
		}
		return {
			url: target,
			title: "Recovered page",
			text: "MARKER_LINK_RETRY_BODY: Recovered festival.",
		};
	});
	const { el, drafts } = await mountLinkGenerator(harness, {
		initialText: url,
	});

	buttonOf(el, "Analyze")?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(harness.pageReader.read).toHaveBeenCalledTimes(2);
	expect(harness.generateContent).toHaveBeenCalledOnce();
	expect(JSON.stringify(harness.generateContent.mock.calls[0])).toContain(
		"MARKER_LINK_RETRY_BODY",
	);
	expect(drafts[0]?.event.infoUrl).toBe(url);
	expect(el.shadowRoot?.querySelector('[role="alert"]')).toBeNull();
});

test("en modo enlace un timeout persistente se reintenta una sola vez, no llama a la IA y explica que tardó demasiado", async () => {
	setAvailability("available");
	const url = "https://example.com/MARKER_LINK_RETRY_FAIL";
	const harness = createHarness(async () => {
		throw new PageReadError("timeout", {
			cause: new Error("MARKER_TIMEOUT_INTERNAL"),
		});
	});
	const { el, drafts } = await mountLinkGenerator(harness, {
		initialText: url,
	});

	buttonOf(el, "Analyze")?.click();
	await vi.waitFor(() =>
		expect(
			el.shadowRoot?.querySelector('[role="alert"]')?.textContent?.trim(),
		).toBeTruthy(),
	);

	expect(harness.pageReader.read).toHaveBeenCalledTimes(2);
	expect(harness.generateContent).not.toHaveBeenCalled();
	expect(drafts).toHaveLength(0);
	const alertText =
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent ?? "";
	expect(alertText).toMatch(/took too long|timed out/i);
	expect(alertText).not.toContain("MARKER_TIMEOUT_INTERNAL");
});

test.each<Exclude<PageReadErrorReason, "timeout">>([
	"invalid-url",
	"blocked-address",
	"too-large",
	"unreadable",
	"signed-out",
	"rate-limited",
	"app-check",
	"offline",
	"service",
	"unknown",
])("en modo enlace con motivo %s no se reintenta", async (reason) => {
	setAvailability("available");
	const harness = createHarness(async () => {
		throw new PageReadError(reason, {
			cause: new Error("MARKER_INTERNAL_CAUSE"),
		});
	});
	const { el, drafts } = await mountLinkGenerator(harness, {
		initialText: `https://example.com/MARKER_NO_RETRY_${reason}`,
	});

	buttonOf(el, "Analyze")?.click();
	await vi.waitFor(() =>
		expect(
			el.shadowRoot?.querySelector('[role="alert"]')?.textContent?.trim(),
		).toBeTruthy(),
	);

	expect(harness.pageReader.read).toHaveBeenCalledTimes(1);
	expect(harness.generateContent).not.toHaveBeenCalled();
	expect(drafts).toHaveLength(0);
	expect(
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent,
	).not.toContain("MARKER_INTERNAL_CAUSE");
});

test("en modo enlace un error genérico no se reintenta ni filtra detalles internos", async () => {
	setAvailability("available");
	const harness = createHarness(async () => {
		throw new Error("MARKER_PLAIN_ERROR");
	});
	const { el, drafts } = await mountLinkGenerator(harness, {
		initialText: "https://example.com/MARKER_PLAIN",
	});

	buttonOf(el, "Analyze")?.click();
	await vi.waitFor(() =>
		expect(
			el.shadowRoot?.querySelector('[role="alert"]')?.textContent?.trim(),
		).toBeTruthy(),
	);

	expect(harness.pageReader.read).toHaveBeenCalledTimes(1);
	expect(harness.generateContent).not.toHaveBeenCalled();
	expect(drafts).toHaveLength(0);
	expect(
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent,
	).not.toContain("MARKER_PLAIN_ERROR");
});

test("en modo enlace el borrador incluye shifts y closedDays válidos y descarta los inválidos", async () => {
	setAvailability("available");
	const url = "https://example.com/MARKER_HOURS_LINK";
	const harness = createHarness(
		async (target) => ({
			url: target,
			title: "Exhibition",
			text: "MARKER_HOURS_PAGE: Open Tue-Sun 10:00-14:00, closed July 12.",
		}),
		{
			title: "MARKER_HOURS_LINK_TITLE",
			startDate: "2027-07-10",
			endDate: "2027-07-20",
			kind: "window",
			shifts: [
				{
					startDate: "2027-07-10",
					endDate: "2027-07-20",
					weekdays: [2, 3, 4, 5, 6, 0],
					opens: "10:00",
					closes: "14:00",
				},
				{
					startDate: "2027-07-10",
					endDate: "2027-07-20",
					weekdays: [1],
					opens: "18:00",
					closes: "10:00",
				},
			],
			closedDays: ["2027-07-12", "not-a-date"],
		},
	);
	const { el, drafts } = await mountLinkGenerator(harness, {
		initialText: url,
	});

	buttonOf(el, "Analyze")?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(drafts[0]?.event.shifts).toEqual([
		{
			startDate: new Date(2027, 6, 10),
			endDate: new Date(2027, 6, 20),
			weekdays: [2, 3, 4, 5, 6, 0],
			opens: "10:00",
			closes: "14:00",
		},
	]);
	expect(drafts[0]?.event.closedDays).toEqual([new Date(2027, 6, 12)]);
});
