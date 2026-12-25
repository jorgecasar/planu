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
import type {
	GeneratedDraft,
	PlanuAiEventGenerator,
} from "./ai-event-generator.js";
import type { ModelLike } from "./ai-model-session.js";

type DraftWithFailures = GeneratedDraft & { failedUrls?: string[] };

const DEFAULT_USER: SessionUser = {
	uid: "test-user-text-links",
	email: "text-links@example.com",
	displayName: "Text Links User",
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

function createHarness(
	readImpl: PageReaderPort["read"],
	answer: Record<string, unknown>,
) {
	const generateContent = vi.fn(async () => ({
		response: {
			text: () => JSON.stringify(answer),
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

async function mountTextGenerator(
	harness: ReturnType<typeof createHarness>,
	initialText: string,
) {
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
	el.mode = "text";
	el.connectivity = connectivity;
	el.initialText = initialText;

	const drafts: DraftWithFailures[] = [];
	el.addEventListener("planu-event-generated", (event) =>
		drafts.push((event as CustomEvent<DraftWithFailures>).detail),
	);

	host.append(el);
	document.body.append(host);
	await el.updateComplete;
	return { el, drafts };
}

const analyzeButtonOf = (el: PlanuAiEventGenerator) =>
	[...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? [])].find(
		(btn) => btn.textContent?.includes("Analyze"),
	) ?? null;

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("en modo texto sin enlaces no llama al lector de páginas y no marca failedUrls", async () => {
	setAvailability("available");
	const harness = createHarness(
		async () => {
			throw new Error("should not be called");
		},
		{
			title: "MARKER_PLAIN_TEXT_TITLE",
			description: "Reunión de equipo",
			location: "Oficina",
			startDate: "2027-05-10",
			endDate: "2027-05-10",
		},
	);
	const { el, drafts } = await mountTextGenerator(
		harness,
		"Reunión de equipo el 10 de mayo en la oficina",
	);

	analyzeButtonOf(el)?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(harness.pageReader.read).not.toHaveBeenCalled();
	expect(harness.generateContent).toHaveBeenCalledOnce();
	expect(drafts[0]?.event.title).toBe("MARKER_PLAIN_TEXT_TITLE");
	expect(drafts[0]?.failedUrls ?? []).toEqual([]);
});

test("en modo texto con enlaces lee las páginas, pasa su contenido a la IA y conserva los enlaces", async () => {
	setAvailability("available");
	const infoUrl = "https://info.example/MARKER_INFO";
	const ticketsUrl = "https://tickets.example/MARKER_TICKETS";
	const harness = createHarness(
		async (url) => ({
			url,
			title: `Page for ${url}`,
			text:
				url === infoUrl
					? "MARKER_INFO_BODY: Jazz concert."
					: "MARKER_TICKETS_BODY: Buy tickets online.",
		}),
		{
			title: "MARKER_MIXED_LINKS_TITLE",
			description: "Concierto de jazz en el auditorio",
			location: "Auditorio",
			startDate: "2027-06-15",
			endDate: "2027-06-15",
			infoUrl,
		},
	);
	const { el, drafts } = await mountTextGenerator(
		harness,
		`Vamos al concierto: info en ${infoUrl} y entradas en ${ticketsUrl}`,
	);

	analyzeButtonOf(el)?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(harness.pageReader.read).toHaveBeenCalledTimes(2);
	expect(harness.pageReader.read).toHaveBeenNthCalledWith(1, infoUrl);
	expect(harness.pageReader.read).toHaveBeenNthCalledWith(2, ticketsUrl);
	expect(harness.generateContent).toHaveBeenCalledOnce();
	const promptPayload = JSON.stringify(harness.generateContent.mock.calls[0]);
	expect(promptPayload).toContain("MARKER_INFO_BODY");
	expect(promptPayload).toContain("MARKER_TICKETS_BODY");
	expect(drafts[0]?.event.title).toBe("MARKER_MIXED_LINKS_TITLE");
	expect(drafts[0]?.event.infoUrl).toBe(infoUrl);
	expect(drafts[0]?.event.description).toContain(ticketsUrl);
	expect(drafts[0]?.failedUrls ?? []).toEqual([]);
});

test("en modo texto si una página falla, genera el borrador con el resto y avisa en failedUrls", async () => {
	setAvailability("available");
	const okUrl = "https://ok.example/MARKER_OK";
	const badUrl = "https://bad.example/MARKER_BAD";
	const sourceText = `MARKER_USER_NOTE: detalles en ${okUrl} y también ${badUrl}`;
	const harness = createHarness(
		async (url) => {
			if (url === badUrl) {
				throw new PageReadError("timeout", {
					cause: new Error("MARKER_INTERNAL_ERROR"),
				});
			}
			return {
				url,
				title: "OK page",
				text: "MARKER_OK_BODY: Saturday evening.",
			};
		},
		{
			title: "MARKER_PARTIAL_TITLE",
			description: "Resumen breve",
			location: "Sala Norte",
			startDate: "2027-07-20",
			endDate: "2027-07-20",
			infoUrl: okUrl,
		},
	);
	const { el, drafts } = await mountTextGenerator(harness, sourceText);

	analyzeButtonOf(el)?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(harness.pageReader.read).toHaveBeenCalledTimes(2);
	expect(harness.generateContent).toHaveBeenCalledOnce();
	const promptPayload = JSON.stringify(harness.generateContent.mock.calls[0]);
	expect(promptPayload).toContain("MARKER_OK_BODY");
	expect(promptPayload).toContain("MARKER_USER_NOTE");
	expect(drafts[0]?.event.title).toBe("MARKER_PARTIAL_TITLE");
	expect(drafts[0]?.event.infoUrl).toBe(okUrl);
	expect(drafts[0]?.event.description).toContain(sourceText);
	expect(drafts[0]?.event.description).toContain(badUrl);
	expect(drafts[0]?.failedUrls).toEqual([badUrl]);
	expect(
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent ?? "",
	).not.toContain("MARKER_INTERNAL_ERROR");
});

test("en modo texto si todas las páginas fallan, genera igualmente y lista todas en failedUrls", async () => {
	setAvailability("available");
	const firstBad = "https://first-bad.example/MARKER_FIRST_BAD";
	const secondBad = "https://second-bad.example/MARKER_SECOND_BAD";
	const sourceText = `MARKER_ONLY_TEXT: charla el 5 de septiembre ${firstBad} ${secondBad}`;
	const harness = createHarness(
		async () => {
			throw new PageReadError("blocked-address");
		},
		{
			title: "MARKER_ALL_FAILED_TITLE",
			description: "Charla",
			location: "",
			startDate: "2027-09-05",
			endDate: "2027-09-05",
		},
	);
	const { el, drafts } = await mountTextGenerator(harness, sourceText);

	analyzeButtonOf(el)?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(harness.pageReader.read).toHaveBeenCalledTimes(2);
	expect(harness.generateContent).toHaveBeenCalledOnce();
	expect(drafts[0]?.event.title).toBe("MARKER_ALL_FAILED_TITLE");
	expect(drafts[0]?.event.description).toContain("MARKER_ONLY_TEXT");
	expect(drafts[0]?.failedUrls).toEqual([firstBad, secondBad]);
});
