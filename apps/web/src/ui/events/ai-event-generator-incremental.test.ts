import { expect, test, vi } from "vitest";
import type {
	AiModelRequest,
	ModelLike,
} from "../../application/ports/ai-model.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type {
	GeneratedDraft,
	PlanuAiEventGenerator,
} from "./ai-event-generator.js";

interface FakeModelResponse {
	response: { text: () => string; inferenceSource?: string };
}

const DEFAULT_USER: SessionUser = {
	uid: "test-user-hu761",
	email: "hu761@example.com",
	displayName: "HU 761 User",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

function setState(
	el: PlanuAiEventGenerator,
	key: string,
	value: unknown,
): void {
	(el as unknown as Record<string, unknown>)[key] = value;
}

function setAvailability(availability: ModelAvailability): void {
	(
		globalThis as unknown as {
			LanguageModel?: { availability: () => Promise<ModelAvailability> };
		}
	).LanguageModel = { availability: async () => availability };
}

/** Mounts a text-mode generator wired to a fake `AiModelPort`. */
async function mountTextMode(
	generateContent: ModelLike["generateContent"],
): Promise<{
	el: PlanuAiEventGenerator;
	fields: Array<{ field: string; value: unknown }>;
	drafts: GeneratedDraft[];
	cancels: CustomEvent[];
}> {
	await import("./ai-event-generator.js");
	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;
	setState(el, "imageStore", {
		upload: vi.fn(async (): Promise<string> => "https://example.com/cover.png"),
	});
	setState(el, "user", DEFAULT_USER);
	setState(el, "aiModel", {
		build: vi.fn(
			async (_request: AiModelRequest): Promise<ModelLike> => ({
				initializeDeviceModel: async () => {},
				generateContent,
			}),
		),
	});
	el.mode = "text";
	const fields: Array<{ field: string; value: unknown }> = [];
	const drafts: GeneratedDraft[] = [];
	const cancels: CustomEvent[] = [];
	el.addEventListener("planu-event-field", (domEvent) =>
		fields.push(
			(domEvent as CustomEvent).detail as {
				field: string;
				value: unknown;
			},
		),
	);
	el.addEventListener("planu-event-generated", (domEvent) =>
		drafts.push((domEvent as CustomEvent<GeneratedDraft>).detail),
	);
	el.addEventListener("planu-generator-cancel", (domEvent) =>
		cancels.push(domEvent as CustomEvent),
	);
	document.body.append(el);
	await el.updateComplete;
	return { el, fields, drafts, cancels };
}

/** Clicks «Analyze» after typing text and waits until generation is in flight. */
async function startGeneration(
	el: PlanuAiEventGenerator,
	text: string,
): Promise<void> {
	setState(el, "text", text);
	await el.updateComplete;
	[...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])]
		.find((b) => b.textContent?.includes("Analyze"))
		?.click();
	await el.updateComplete;
}

test("rellena los campos del formulario a medida que llegan, antes del borrador completo", async () => {
	setAvailability("available");
	const generateContent = vi.fn(
		async (): Promise<FakeModelResponse> => ({
			response: {
				text: () =>
					JSON.stringify({
						title: "MARKER_HU761_TITLE",
						description: "MARKER_HU761_DESCRIPTION",
						location: "MARKER_HU761_LOCATION",
						startDate: "2027-03-10T19:00",
						endDate: "2027-03-10T22:00",
						tags: ["cena", "amigos"],
					}),
				inferenceSource: "on_device",
			},
		}),
	);
	const { el, fields } = await mountTextMode(generateContent);

	const gotDraft = new Promise<GeneratedDraft>((resolve) => {
		el.addEventListener(
			"planu-event-generated",
			(domEvent) => resolve((domEvent as CustomEvent<GeneratedDraft>).detail),
			{ once: true },
		);
	});
	await startGeneration(el, "Cena el viernes 21:00 en la oficina");
	const draft = await gotDraft;

	// Cada campo llega como su propio evento, y todos antes del borrador final.
	expect(fields.length).toBeGreaterThanOrEqual(2);
	expect(
		fields.some((f) => f.field === "title" && f.value === "MARKER_HU761_TITLE"),
	).toBe(true);
	expect(
		fields.some(
			(f) =>
				f.field === "description" && f.value === "MARKER_HU761_DESCRIPTION",
		),
	).toBe(true);
	expect(
		fields.some(
			(f) => f.field === "location" && f.value === "MARKER_HU761_LOCATION",
		),
	).toBe(true);
	expect(draft.event.title).toBe("MARKER_HU761_TITLE");
	expect(draft.source).toBe("on_device");

	el.remove();
});

test("muestra el botón «Cancelar» mientras se genera", async () => {
	let release: ((text: string) => void) | undefined;
	const generateContent = vi.fn(
		async (): Promise<FakeModelResponse> =>
			new Promise<FakeModelResponse>((resolve) => {
				release = (text) => resolve(JSON.parse(text) as FakeModelResponse);
			}),
	);
	setAvailability("available");
	const { el } = await mountTextMode(generateContent);

	await startGeneration(el, "Cena el viernes");
	await vi.waitFor(() =>
		expect((el as unknown as { busy: boolean }).busy).toBe(true),
	);

	const cancel = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.trim() === "Cancel",
	);
	expect(cancel).not.toBeNull();
	expect(cancel?.getAttribute("type")).toBe("button");

	release?.(JSON.stringify({ title: "MARKER_HU761_TITLE", description: "x" }));
	await vi.waitFor(() =>
		expect((el as unknown as { busy: boolean }).busy).toBe(false),
	);

	el.remove();
});

test("pulsar «Cancelar» aborta la generación y no emite el borrador", async () => {
	let release: ((text: string) => void) | undefined;
	const generateContent = vi.fn(
		async (): Promise<FakeModelResponse> =>
			new Promise<FakeModelResponse>((resolve) => {
				release = (text) => resolve(JSON.parse(text) as FakeModelResponse);
			}),
	);
	setAvailability("available");
	const { el, drafts, cancels } = await mountTextMode(generateContent);

	await startGeneration(el, "Cena el viernes");
	await vi.waitFor(() =>
		expect((el as unknown as { busy: boolean }).busy).toBe(true),
	);
	const cancel = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.trim() === "Cancel",
	);
	expect(cancel).not.toBeNull();
	cancel?.click();

	await vi.waitFor(() => expect(cancels).toHaveLength(1));
	await vi.waitFor(() =>
		expect((el as unknown as { busy: boolean }).busy).toBe(false),
	);

	// Aunque el modelo responda después, nada llega al editor.
	release?.(JSON.stringify({ title: "MARKER_HU761_SHOULD_NOT_APPEAR" }));
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(drafts).toHaveLength(0);
	expect(cancels).toHaveLength(1);

	el.remove();
});
