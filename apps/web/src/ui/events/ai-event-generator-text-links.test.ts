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

type FailedPageRead = {
	url: string;
	reason: PageReadErrorReason;
};

type DraftWithFailures = GeneratedDraft & {
	failedUrls?: string[];
	failedPageReads?: FailedPageRead[];
};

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

	expect(harness.pageReader.read).toHaveBeenCalledTimes(3);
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

test("en modo texto un timeout que se recupera al reintentar usa la página y no informa fallo", async () => {
	setAvailability("available");
	const url = "https://flaky.example/MARKER_TEXT_RETRY_OK";
	let calls = 0;
	const harness = createHarness(
		async (target) => {
			calls += 1;
			if (calls === 1) {
				throw new PageReadError("timeout", {
					cause: new Error("MARKER_FIRST_ATTEMPT"),
				});
			}
			return {
				url: target,
				title: "Recovered",
				text: "MARKER_RECOVERED_BODY: Acoustic night.",
			};
		},
		{
			title: "MARKER_RECOVERED_TITLE",
			description: "Noche acústica",
			location: "Sala Sur",
			startDate: "2027-10-01",
			endDate: "2027-10-01",
			infoUrl: url,
		},
	);
	const { el, drafts } = await mountTextGenerator(
		harness,
		`Detalles en ${url}`,
	);

	analyzeButtonOf(el)?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(harness.pageReader.read).toHaveBeenCalledTimes(2);
	expect(JSON.stringify(harness.generateContent.mock.calls[0])).toContain(
		"MARKER_RECOVERED_BODY",
	);
	expect(drafts[0]?.failedUrls ?? []).toEqual([]);
	expect(drafts[0]?.failedPageReads ?? []).toEqual([]);
});

test("en modo texto reporta el motivo de cada enlace fallido y sólo reintenta los timeout", async () => {
	setAvailability("available");
	const slowUrl = "https://slow.example/MARKER_TEXT_TIMEOUT";
	const blockedUrl = "https://blocked.example/MARKER_TEXT_BLOCKED";
	const largeUrl = "https://large.example/MARKER_TEXT_LARGE";
	const counts = new Map<string, number>();

	const harness = createHarness(
		async (url) => {
			counts.set(url, (counts.get(url) ?? 0) + 1);
			if (url === slowUrl) {
				throw new PageReadError("timeout", {
					cause: new Error("MARKER_SLOW_CAUSE"),
				});
			}
			if (url === blockedUrl) {
				throw new PageReadError("blocked-address", {
					cause: new Error("MARKER_BLOCKED_CAUSE"),
				});
			}
			throw new PageReadError("too-large", {
				cause: new Error("MARKER_LARGE_CAUSE"),
			});
		},
		{
			title: "MARKER_REASONS_TITLE",
			description: "Evento con varios enlaces",
			location: "",
			startDate: "2027-11-02",
			endDate: "2027-11-02",
		},
	);
	const { el, drafts } = await mountTextGenerator(
		harness,
		`Info: ${slowUrl} ${blockedUrl} ${largeUrl}`,
	);

	analyzeButtonOf(el)?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(counts.get(slowUrl)).toBe(2);
	expect(counts.get(blockedUrl)).toBe(1);
	expect(counts.get(largeUrl)).toBe(1);
	expect(drafts[0]?.failedUrls).toEqual([slowUrl, blockedUrl, largeUrl]);
	expect(drafts[0]?.failedPageReads).toEqual([
		{ url: slowUrl, reason: "timeout" },
		{ url: blockedUrl, reason: "blocked-address" },
		{ url: largeUrl, reason: "too-large" },
	]);
	const serialized = JSON.stringify(drafts[0]?.failedPageReads);
	expect(serialized).not.toContain("MARKER_SLOW_CAUSE");
	expect(serialized).not.toContain("MARKER_BLOCKED_CAUSE");
	expect(serialized).not.toContain("MARKER_LARGE_CAUSE");
});

test("en modo texto el borrador incluye shifts y closedDays válidos y descarta los inválidos", async () => {
	setAvailability("available");
	const harness = createHarness(
		async () => {
			throw new Error("should not read pages for plain text");
		},
		{
			title: "MARKER_HOURS_TEXT_TITLE",
			description: "Exposición temporal",
			location: "Museo",
			startDate: "2027-08-01",
			endDate: "2027-08-31",
			kind: "window",
			shifts: [
				{
					startDate: "2027-08-01",
					endDate: "2027-08-31",
					weekdays: [1, 2, 3, 4, 5],
					opens: "10:00",
					closes: "14:00",
				},
				{
					startDate: "2027-08-01",
					endDate: "2027-08-31",
					weekdays: [9],
					opens: "16:00",
					closes: "20:00",
				},
			],
			closedDays: ["2027-08-15", "2027-02-30"],
		},
	);
	const { el, drafts } = await mountTextGenerator(
		harness,
		"Exposición todo agosto, de lunes a viernes de 10:00 a 14:00. Cerrado el 15 de agosto.",
	);

	analyzeButtonOf(el)?.click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));

	expect(drafts[0]?.event.shifts).toEqual([
		{
			startDate: new Date(2027, 7, 1),
			endDate: new Date(2027, 7, 31),
			weekdays: [1, 2, 3, 4, 5],
			opens: "10:00",
			closes: "14:00",
		},
	]);
	expect(drafts[0]?.event.closedDays).toEqual([new Date(2027, 7, 15)]);
});
