import { expect, test, vi } from "vitest";
import type {
	AiModelPort,
	AiModelRequest,
} from "../../application/ports/ai-model.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import { busyGuard } from "../../domain/busy-guard.js";
import type {
	GeneratedDraft,
	PlanuAiEventGenerator,
} from "./ai-event-generator.js";
import type { ModelLike } from "./ai-model-session.js";
import { RESPONSE_JSON_SCHEMA } from "./generate-event.js";

interface FakeModelResponse {
	response: { text: () => string; inferenceSource: string };
}

const generateContent = vi.fn(
	async (): Promise<FakeModelResponse> => ({
		response: {
			text: () => '{"title":"Test Event","start":"2026-01-15T10:00:00"}',
			inferenceSource: "on_device",
		},
	}),
);

/** A fake `AiModelPort`: no SDK, no emulator. */
const aiModel = {
	build: vi.fn(
		async (_request: AiModelRequest): Promise<ModelLike> => ({
			initializeDeviceModel: async () => {},
			generateContent,
		}),
	),
} satisfies AiModelPort;

// Mock LanguageModel global so checkAvailability returns "available"
(
	globalThis as unknown as {
		LanguageModel?: { availability: () => Promise<ModelAvailability> };
	}
).LanguageModel = {
	availability: async () => "available" as ModelAvailability,
};

// Progress messages live in `domain/ai-progress.ts`, and failure messages in
// `ai-failure.ts`; each is tested there.

// --- Image store port integration ------------------------------------------

/**
 * A fake `ImageStorePort` that records what it receives and resolves
 * with a predictable URL.
 */
function fakeImageStore() {
	const calls: {
		file: File;
		prefix: string;
		onProgress: ((percent: number) => void) | undefined;
	}[] = [];
	return {
		calls,
		upload: async (
			file: File,
			prefix: string,
			onProgress?: (percent: number) => void,
		): Promise<string> => {
			calls.push({ file, prefix, onProgress });
			if (onProgress) {
				onProgress(50);
				onProgress(100);
			}
			return "https://example.com/uploaded-image.png";
		},
	};
}

/**
 * Sets a private state on the element by key.
 */
function setState(
	el: PlanuAiEventGenerator,
	key: string,
	value: unknown,
): void {
	(el as unknown as Record<string, unknown>)[key] = value;
}

test("usa el puerto ImageStorePort para subir la portada, no firebase/storage directamente", async () => {
	// This test verifies that ai-event-generator.ts consumes the imageStoreContext
	// (ImageStorePort) instead of importing firebase/storage directly.
	const store = fakeImageStore();
	const user: SessionUser = {
		uid: "test-user-123",
		email: "test@example.com",
		displayName: "Test User",
		photoURL: null,
		emailVerified: true,
		provider: "password",
	};
	// Import the component module to ensure it's registered
	await import("./ai-event-generator.js");

	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;

	// Inject the port and dependencies
	setState(el, "imageStore", store);
	setState(el, "user", user);
	setState(el, "aiModel", aiModel);

	// connectedCallback runs and calls #warmUp, which uses the fake port.
	document.body.append(el);
	await el.updateComplete;

	const file = new File(["test"], "cover.png", { type: "image/png" });

	// Trigger file selection through the public API
	const input = el.shadowRoot?.querySelector<HTMLInputElement>("#ai-image");
	if (input) {
		// Create a DataTransfer with our test file
		const dt = new DataTransfer();
		dt.items.add(file);
		input.files = dt.files;

		// Dispatch change event
		const event = new Event("change", { bubbles: true });
		Object.defineProperty(event, "target", { value: input });
		await input.dispatchEvent(event);
		await el.updateComplete;

		// Wait a bit for the async operations to complete
		await new Promise((resolve) => setTimeout(resolve, 500));
	}

	// Debug: check store calls after uploadCover
	console.log("Store calls after uploadCover:", store.calls);
	console.log("busy:", el["busy"]);
	console.log("error:", el["error"]);
	console.log("uploading:", el["uploading"]);

	// The component should use the injected imageStore port
	expect(store.calls).toHaveLength(1);
	expect(store.calls[0]?.prefix).toBe("events/test-user-123");

	el.remove();
});

// --- Embedded lifecycle: no `open`, a fresh instance mounts each time ------

const DEFAULT_USER: SessionUser = {
	uid: "test-user-123",
	email: "test@example.com",
	displayName: "Test User",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

/** Mounts a fresh, fully wired instance, the same way `event-editor.ts` does. */
async function mountGenerator(
	store: ReturnType<typeof fakeImageStore> = fakeImageStore(),
): Promise<{
	el: PlanuAiEventGenerator;
	store: ReturnType<typeof fakeImageStore>;
}> {
	await import("./ai-event-generator.js");
	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;
	setState(el, "imageStore", store);
	setState(el, "user", DEFAULT_USER);
	setState(el, "aiModel", aiModel);
	// connectedCallback runs and calls #warmUp, which uses the fake port.
	document.body.append(el);
	await el.updateComplete;
	return { el, store };
}

function findButton(el: PlanuAiEventGenerator, text: string): HTMLElement {
	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes(text),
	);
	if (!boton) throw new Error(`No se encontró el botón "${text}"`);
	return boton as HTMLElement;
}

function selectFile(el: PlanuAiEventGenerator, file: File): void {
	const input = el.shadowRoot?.querySelector<HTMLInputElement>("#ai-image");
	if (!input) throw new Error("No se encontró el input de imagen");
	const dt = new DataTransfer();
	dt.items.add(file);
	input.files = dt.files;
	const event = new Event("change", { bubbles: true });
	Object.defineProperty(event, "target", { value: input });
	input.dispatchEvent(event);
}

test("la vista previa de la imagen elegida tiene un texto alternativo descriptivo", async () => {
	const { el } = await mountGenerator();

	setState(
		el,
		"preview",
		"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	);
	await el.updateComplete;

	const img = el.shadowRoot?.querySelector(".drop img");
	expect(img?.getAttribute("alt")).toBe("Cover image preview");

	el.remove();
});

test("generar desde imagen emite el borrador con título, fuente y portada", async () => {
	const { el, store } = await mountGenerator();

	const detail = await new Promise<GeneratedDraft>((resolve) => {
		el.addEventListener(
			"planu-event-generated",
			(domEvent) => resolve((domEvent as CustomEvent<GeneratedDraft>).detail),
			{ once: true },
		);
		selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	});

	expect(detail.event.title).toBe("Test Event");
	expect(detail.source).toBe("on_device");
	expect(detail.event.imageUrl).toBe("https://example.com/uploaded-image.png");
	expect(store.calls).toHaveLength(1);

	el.remove();
});

test("si la subida de la portada falla, el borrador se emite igualmente y avisa del fallo", async () => {
	const store = fakeImageStore();
	store.upload = async () => {
		throw new Error("storage/unauthorized");
	};
	const { el } = await mountGenerator(store);

	const detail = await new Promise<GeneratedDraft>((resolve) => {
		el.addEventListener(
			"planu-event-generated",
			(domEvent) => resolve((domEvent as CustomEvent<GeneratedDraft>).detail),
			{ once: true },
		);
		selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	});

	expect(detail.event.title).toBe("Test Event");
	expect(detail.event.imageUrl).toBeUndefined();
	expect(detail.coverUploadFailed).toBe(true);

	el.remove();
});

test("si la subida de la portada falla, se informa al reportero con una etiqueta fija", async () => {
	const store = fakeImageStore();
	store.upload = async () => {
		throw new Error("storage/unauthorized");
	};
	const { el } = await mountGenerator(store);
	const report = vi.fn();
	setState(el, "errorReporter", { report });

	await new Promise<void>((resolve) => {
		el.addEventListener("planu-event-generated", () => resolve(), {
			once: true,
		});
		selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	});

	expect(report).toHaveBeenCalledWith(expect.any(Error), "ai-cover-upload");

	el.remove();
});

test("una subida correcta no marca el fallo de portada", async () => {
	const { el } = await mountGenerator();

	const detail = await new Promise<GeneratedDraft>((resolve) => {
		el.addEventListener(
			"planu-event-generated",
			(domEvent) => resolve((domEvent as CustomEvent<GeneratedDraft>).detail),
			{ once: true },
		);
		selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	});

	expect(detail.coverUploadFailed).toBeUndefined();

	el.remove();
});

test("generar desde texto emite el borrador sin subir portada", async () => {
	const { el, store } = await mountGenerator();

	setState(el, "text", "Cena de equipo el próximo viernes en la oficina");
	await el.updateComplete;

	const detail = await new Promise<GeneratedDraft>((resolve) => {
		el.addEventListener(
			"planu-event-generated",
			(domEvent) => resolve((domEvent as CustomEvent<GeneratedDraft>).detail),
			{ once: true },
		);
		findButton(el, "Analyze").click();
	});

	expect(detail.event.title).toBe("Test Event");
	expect(detail.event.imageUrl).toBeUndefined();
	expect(store.calls).toHaveLength(0);

	el.remove();
});

test('"Write it by hand" emite planu-generator-dismiss sin detalle', async () => {
	const { el } = await mountGenerator();

	const domEvent = await new Promise<CustomEvent>((resolve) => {
		el.addEventListener(
			"planu-generator-dismiss",
			(event) => resolve(event as CustomEvent),
			{ once: true },
		);
		findButton(el, "Write it by hand").click();
	});

	expect(domEvent.detail).toBeNull();

	el.remove();
});

test('"Analyze" y "Write it by hand" llevan type="button"', async () => {
	// Both live inside event-editor.ts's own <form>: without an explicit
	// type="button", clicking either would submit the still near-empty
	// event form instead of doing what it's meant to do.
	const { el } = await mountGenerator();

	expect(findButton(el, "Analyze").getAttribute("type")).toBe("button");
	expect(findButton(el, "Write it by hand").getAttribute("type")).toBe(
		"button",
	);

	el.remove();
});

test("desconectar durante la generación no emite el borrador ni sube la portada", async () => {
	// Replaces the old `#generation` token test: since a fresh instance
	// mounts every time this is shown, the only cancellation case left is
	// "removed from the DOM while a response is still in flight".
	let resuelveGeneracion: ((value: FakeModelResponse) => void) | undefined;
	generateContent.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				resuelveGeneracion = resolve;
			}),
	);

	const { el, store } = await mountGenerator();
	const generated = vi.fn();
	el.addEventListener("planu-event-generated", generated);

	selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	// Waits for warm-up and for the generation to reach the pending response.
	await new Promise((resolve) => setTimeout(resolve, 20));

	el.remove();
	resuelveGeneracion?.({
		response: {
			text: () => '{"title":"Too late"}',
			inferenceSource: "on_device",
		},
	});
	await new Promise((resolve) => setTimeout(resolve, 20));

	expect(generated).not.toHaveBeenCalled();
	expect(store.calls).toHaveLength(0);
});

// --- AI model port ----------------------------------------------------------

test("pide al puerto un modelo de texto e imagen, con el esquema y el modo de ai-policy", async () => {
	aiModel.build.mockClear();
	const { el } = await mountGenerator();
	await vi.waitFor(() => expect(aiModel.build).toHaveBeenCalled());

	expect(aiModel.build).toHaveBeenCalledWith({
		// Cloud is closed by default: ai-policy resolves on-device.
		mode: "only_on_device",
		inputs: ["text", "image"],
		responseConstraint: RESPONSE_JSON_SCHEMA,
	});

	el.remove();
});

test("sin puerto de IA no prepara ni genera nada", async () => {
	await import("./ai-event-generator.js");
	const el = document.createElement("planu-ai-event-generator");
	const generated = vi.fn();
	el.addEventListener("planu-event-generated", generated);
	document.body.append(el);
	await el.updateComplete;

	setState(el, "text", "Cena de equipo el viernes");
	await el.updateComplete;
	findButton(el, "Analyze").click();
	await new Promise((resolve) => setTimeout(resolve, 20));

	// Without the guard it would try and fail, showing an error.
	expect((el as unknown as Record<string, unknown>)["error"]).toBe("");
	expect(generated).not.toHaveBeenCalled();

	el.remove();
});

test("el shadow root aplica la hoja de estilos de su propio módulo", async () => {
	// The sheet lives in `ai-event-generator-styles.ts`: this fails if the
	// component stops adopting its sheet.
	await import("./ai-event-generator.js");
	const { aiEventGeneratorStyles } = await import(
		"./ai-event-generator-styles.js"
	);
	const el = document.createElement("planu-ai-event-generator");
	document.body.append(el);
	await el.updateComplete;

	expect(el.shadowRoot?.adoptedStyleSheets ?? []).toContain(
		aiEventGeneratorStyles.styleSheet,
	);

	el.remove();
});

async function mountOffline(
	availability: ModelAvailability,
): Promise<PlanuAiEventGenerator> {
	await import("./ai-event-generator.js");
	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;
	setState(el, "imageStore", fakeImageStore());
	setState(el, "user", DEFAULT_USER);
	setState(el, "aiModel", aiModel);
	setState(el, "connectivity", {
		online: () => false,
		subscribe: () => () => {},
	});
	// The availability check runs when it connects: this is what it finds.
	(
		globalThis as unknown as {
			LanguageModel: { availability: () => Promise<ModelAvailability> };
		}
	).LanguageModel.availability = async () => availability;
	document.body.append(el);
	await el.updateComplete;
	await vi.waitFor(() => {
		if (
			(el as unknown as { availability?: string }).availability !== availability
		)
			throw new Error("availability not read yet");
	});
	setState(el, "text", "Cena el viernes a las 21:00");
	await el.updateComplete;
	return el;
}

test("sin red y con el modelo por descargar, desactiva generar y lo explica", async () => {
	const el = await mountOffline("downloadable");

	expect(findButton(el, "Analyze").hasAttribute("disabled")).toBe(true);
	expect(el.shadowRoot?.querySelector("[data-offline]")?.textContent).toMatch(
		/connection/i,
	);
	el.remove();
});

test("sin red pero con el modelo ya en el dispositivo, sigue disponible", async () => {
	const el = await mountOffline("available");

	expect(findButton(el, "Analyze").hasAttribute("disabled")).toBe(false);
	expect(el.shadowRoot?.querySelector("[data-offline]")).toBeNull();
	el.remove();
});

// --- An image that arrives from the share sheet (Web Share Target) ---------

async function mountWithSharedImage(
	file: File,
	over: { online?: boolean; availability?: ModelAvailability } = {},
) {
	await import("./ai-event-generator.js");
	const store = fakeImageStore();
	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;
	setState(el, "imageStore", store);
	setState(el, "user", DEFAULT_USER);
	setState(el, "aiModel", aiModel);
	setState(el, "connectivity", {
		online: () => over.online ?? true,
		subscribe: () => () => {},
	});
	(
		globalThis as unknown as {
			LanguageModel: { availability: () => Promise<ModelAvailability> };
		}
	).LanguageModel.availability = async () => over.availability ?? "available";
	const drafts: GeneratedDraft[] = [];
	el.addEventListener("planu-event-generated", (e) =>
		drafts.push((e as CustomEvent<GeneratedDraft>).detail),
	);
	(el as unknown as { initialImage: File }).initialImage = file;
	document.body.append(el);
	await el.updateComplete;
	return { el, store, drafts };
}

test("una imagen compartida se procesa sola, como la del botón, y es la portada", async () => {
	generateContent.mockClear();
	const file = new File(["poster"], "shared-image.png", { type: "image/png" });
	const { el, store, drafts } = await mountWithSharedImage(file);

	await vi.waitFor(() => expect(drafts).toHaveLength(1));
	expect(generateContent).toHaveBeenCalledOnce();
	expect(store.calls).toHaveLength(1);
	expect(store.calls[0]?.file).toBe(file);
	expect(drafts[0]?.event.imageUrl).toBe(
		"https://example.com/uploaded-image.png",
	);
	el.remove();
});

test("una imagen compartida sin red y con IA que necesita red no se envía y avisa", async () => {
	generateContent.mockClear();
	const file = new File(["poster"], "shared-image.png", { type: "image/png" });
	const { el, store, drafts } = await mountWithSharedImage(file, {
		online: false,
		availability: "downloadable",
	});
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("[data-offline]")).not.toBeNull(),
	);
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(generateContent).not.toHaveBeenCalled();
	expect(store.calls).toHaveLength(0);
	expect(drafts).toHaveLength(0);
	// The person still sees which picture arrived.
	expect(el.shadowRoot?.querySelector("img")).not.toBeNull();
	el.remove();
});

test("con una imagen esperando o texto escrito la app no se actualiza sola", async () => {
	const releases: Array<ReturnType<typeof vi.fn>> = [];
	const hold = vi.spyOn(busyGuard, "hold").mockImplementation(() => {
		const release = vi.fn();
		releases.push(release);
		return release;
	});
	const { el } = await mountGenerator();
	releases.length = 0;

	setState(el, "text", "Concierto el sábado");
	await el.updateComplete;
	expect(releases).toHaveLength(1);
	expect(releases[0]).not.toHaveBeenCalled();

	setState(el, "text", "");
	await el.updateComplete;
	expect(releases[0]).toHaveBeenCalledOnce();

	setState(el, "preview", "blob:preview");
	await el.updateComplete;
	expect(releases).toHaveLength(2);
	el.remove();
	expect(releases[1]).toHaveBeenCalledOnce();
	hold.mockRestore();
});

// --- Modes, for the "New event" page (#761) --------------------------------

async function mountInMode(mode: "image" | "text") {
	await import("./ai-event-generator.js");
	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;
	setState(el, "imageStore", fakeImageStore());
	setState(el, "user", DEFAULT_USER);
	setState(el, "aiModel", aiModel);
	el.mode = mode;
	const drafts: GeneratedDraft[] = [];
	el.addEventListener("planu-event-generated", (e) =>
		drafts.push((e as CustomEvent<GeneratedDraft>).detail),
	);
	document.body.append(el);
	await el.updateComplete;
	return { el, drafts };
}

test("en modo imagen, elegir una foto sólo la previsualiza: no se analiza hasta pulsar Analyze", async () => {
	generateContent.mockClear();
	const { el, drafts } = await mountInMode("image");

	selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	await el.updateComplete;
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(el.shadowRoot?.querySelector(".drop img")).not.toBeNull();
	expect(generateContent).not.toHaveBeenCalled();
	expect(drafts).toHaveLength(0);
	findButton(el, "Choose another");

	findButton(el, "Analyze").click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));
	expect(generateContent).toHaveBeenCalledOnce();
	el.remove();
});

test("en modo imagen, Choose another abre de nuevo el selector de archivo", async () => {
	const { el } = await mountInMode("image");
	selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	await el.updateComplete;

	const input = el.shadowRoot?.querySelector<HTMLInputElement>("#ai-image");
	const click = vi.spyOn(input as HTMLInputElement, "click");
	findButton(el, "Choose another").click();
	expect(click).toHaveBeenCalledOnce();
	el.remove();
});

/** What a mode says, legend to buttons, as one string. */
function copyOf(el: PlanuAiEventGenerator): string {
	const fieldset = el.shadowRoot?.querySelector("fieldset");
	const labels = [...(fieldset?.querySelectorAll("[label]") ?? [])].map(
		(field) => field.getAttribute("label"),
	);
	return `${fieldset?.textContent ?? ""} ${labels.join(" ")}`.replace(
		/\s+/g,
		" ",
	);
}

test("en modo imagen sólo se habla del cartel o folleto, con su propia leyenda", async () => {
	const { el } = await mountInMode("image");
	const copy = copyOf(el);

	expect(el.shadowRoot?.querySelector("legend")?.textContent?.trim()).toBe(
		"From a poster or flyer",
	);
	expect(
		el.shadowRoot?.querySelector('label[for="ai-image"]')?.textContent?.trim(),
	).toBe("Choose a photo or screenshot of the poster or flyer");
	expect(copy).toContain("Nothing is saved until you review it.");
	expect(copy).not.toMatch(/Fill in with AI|text|paste/i);

	selectFile(el, new File(["test"], "cover.png", { type: "image/png" }));
	await el.updateComplete;
	findButton(el, "Analyze");
	findButton(el, "Choose another");
	el.remove();
});

test("en modo texto sólo se habla del texto, y el botón es el mismo «Analyze»", async () => {
	const { el } = await mountInMode("text");
	const copy = copyOf(el);

	expect(el.shadowRoot?.querySelector("legend")?.textContent?.trim()).toBe(
		"From a text",
	);
	expect(
		el.shadowRoot?.querySelector("wa-textarea")?.getAttribute("label"),
	).toBe("Paste the text of an invitation, email, message or announcement");
	expect(copy).toContain("Nothing is saved until you review it.");
	expect(copy).not.toMatch(
		/Fill in with AI|poster|flyer|image|photo|Generate/i,
	);
	findButton(el, "Analyze");
	el.remove();
});

test("en modo imagen no se ofrece pegar texto, y en modo texto no se ofrece imagen", async () => {
	const image = await mountInMode("image");
	expect(image.el.shadowRoot?.querySelector("#ai-image")).not.toBeNull();
	expect(image.el.shadowRoot?.querySelector("wa-textarea")).toBeNull();
	image.el.remove();

	const text = await mountInMode("text");
	expect(text.el.shadowRoot?.querySelector("#ai-image")).toBeNull();
	expect(text.el.shadowRoot?.querySelector("wa-textarea")).not.toBeNull();
	text.el.remove();
});

// --- Text shared to the app (#764) ------------------------------------------

async function mountWithSharedText(text: string, online = true) {
	await import("./ai-event-generator.js");
	const el = document.createElement(
		"planu-ai-event-generator",
	) as PlanuAiEventGenerator;
	setState(el, "imageStore", fakeImageStore());
	setState(el, "user", DEFAULT_USER);
	setState(el, "aiModel", aiModel);
	setState(el, "connectivity", {
		online: () => online,
		subscribe: () => () => {},
	});
	(
		globalThis as unknown as {
			LanguageModel: { availability: () => Promise<ModelAvailability> };
		}
	).LanguageModel.availability = async () =>
		online ? "available" : "downloadable";
	el.mode = "text";
	el.initialText = text;
	const drafts: GeneratedDraft[] = [];
	el.addEventListener("planu-event-generated", (e) =>
		drafts.push((e as CustomEvent<GeneratedDraft>).detail),
	);
	document.body.append(el);
	await el.updateComplete;
	return { el, drafts };
}

test("un texto compartido rellena el área de texto y NO se analiza solo", async () => {
	generateContent.mockClear();
	const { el, drafts } = await mountWithSharedText("Cena el viernes 21:00");
	await new Promise((resolve) => setTimeout(resolve, 50));

	const area = el.shadowRoot?.querySelector<HTMLElement & { value: string }>(
		"wa-textarea",
	);
	expect(area?.value).toBe("Cena el viernes 21:00");
	expect(generateContent).not.toHaveBeenCalled();
	expect(drafts).toHaveLength(0);

	findButton(el, "Analyze").click();
	await vi.waitFor(() => expect(drafts).toHaveLength(1));
	el.remove();
});

test("un texto compartido sin red y sin modelo local se muestra con el aviso", async () => {
	generateContent.mockClear();
	const { el } = await mountWithSharedText("Cena el viernes", false);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("[data-offline]")).not.toBeNull(),
	);

	const area = el.shadowRoot?.querySelector<HTMLElement & { value: string }>(
		"wa-textarea",
	);
	expect(area?.value).toBe("Cena el viernes");
	expect(generateContent).not.toHaveBeenCalled();
	el.remove();
});
