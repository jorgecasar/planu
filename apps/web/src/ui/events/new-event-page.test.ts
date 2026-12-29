import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	type AiModelPort,
	aiModelContext,
} from "../../application/ports/ai-model.js";
import {
	PageReadError,
	type PageReaderPort,
	pageReaderContext,
} from "../../application/ports/page-reader.js";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import { busyGuard } from "../../domain/busy-guard.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type { PageReadErrorReason } from "../../domain/page-read-error.js";
import { claimShared, expectSharedImage } from "../shared-image-inbox.js";
import type { GeneratedDraft } from "./ai-event-generator.js";
import type { ModelLike } from "./ai-model-session.js";
import "./new-event-page.js";
import type { PlanuNewEventPage } from "./new-event-page.js";

const online: Connectivity = {
	online: () => true,
	subscribe: () => () => {},
};

function setAvailability(availability: ModelAvailability): void {
	(
		globalThis as unknown as {
			LanguageModel?: { availability: () => Promise<ModelAvailability> };
		}
	).LanguageModel = { availability: async () => availability };
}

let mounted: PlanuNewEventPage | undefined;

afterEach(() => {
	mounted?.remove();
	mounted = undefined;
});

async function mount(
	search = "",
	connectivity: Connectivity = online,
): Promise<PlanuNewEventPage> {
	window.history.replaceState(null, "", `/app/events/new${search}`);
	const el = document.createElement(
		"planu-new-event-page",
	) as PlanuNewEventPage;
	el.connectivity = connectivity;
	document.body.append(el);
	mounted = el;
	await el.updateComplete;
	if (/mode=(image|text)/.test(search)) await generatorShown(el);
	return el;
}

/** The generator loads with `import()`: it appears a moment after its mode. */
const generatorShown = (el: PlanuNewEventPage) =>
	vi.waitFor(() =>
		expect(
			el.shadowRoot?.querySelector("planu-ai-event-generator"),
		).not.toBeNull(),
	);

const option = (el: PlanuNewEventPage, mode: string) =>
	el.shadowRoot?.querySelector<HTMLElement>(`[data-mode="${mode}"]`) ?? null;

const pasteField = (el: PlanuNewEventPage) =>
	el.shadowRoot?.querySelector<HTMLElement & { value: string }>(
		"wa-textarea",
	) ?? null;

const fillButton = (el: PlanuNewEventPage) =>
	el.shadowRoot?.querySelector<HTMLElement>("[data-fill]") ?? null;

test("sin modo, ofrece la foto de un cartel, un campo para pegar y a mano", async () => {
	setAvailability("available");
	const el = await mount();

	await vi.waitFor(() =>
		expect(option(el, "image")?.hasAttribute("disabled")).toBe(false),
	);
	expect(pasteField(el)).not.toBeNull();
	expect(option(el, "manual")).not.toBeNull();
	expect(el.shadowRoot?.querySelector("planu-ai-event-generator")).toBeNull();
});

test("cada vía se nombra por lo que la persona hace: cartel, enlace o texto, escribirlo", async () => {
	setAvailability("available");
	const el = await mount();
	await vi.waitFor(() => expect(pasteField(el)).not.toBeNull());

	expect(pasteField(el)?.getAttribute("label")).toBe("Paste a link or a text");
	expect(fillButton(el)?.textContent?.trim()).toBe("Fill it in for me");
	expect(option(el, "image")?.textContent?.trim()).toBe(
		"Upload a photo of a poster",
	);
	expect(option(el, "manual")?.textContent?.trim()).toBe(
		"I'll write it myself",
	);
});

test("sin conexión y sin modelo local, sólo se ofrece escribirlo a mano", async () => {
	setAvailability("downloadable");
	const el = await mount("", {
		online: () => false,
		subscribe: () => () => {},
	});
	await new Promise((resolve) => setTimeout(resolve, 50));
	await el.updateComplete;

	expect(option(el, "manual")).not.toBeNull();
	expect(option(el, "image")?.hasAttribute("disabled")).toBe(true);
	expect(pasteField(el)?.hasAttribute("disabled")).toBe(true);
	expect(fillButton(el)?.hasAttribute("disabled")).toBe(true);
	expect(el.shadowRoot?.querySelector("[data-ai-unavailable]")).not.toBeNull();
});

test("elegida una opción de IA, se puede volver a las opciones y elegir otra", async () => {
	setAvailability("available");
	const el = await mount();
	await vi.waitFor(() =>
		expect(option(el, "image")?.hasAttribute("disabled")).toBe(false),
	);
	option(el, "image")?.click();
	await el.updateComplete;
	expect(pasteField(el)).toBeNull();

	el.shadowRoot?.querySelector<HTMLElement>("[data-change-option]")?.click();
	await el.updateComplete;

	expect(window.location.search).toBe("");
	const field = pasteField(el);
	expect(field).not.toBeNull();
	if (!field) return;
	field.value = "Cena el viernes";
	field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
	fillButton(el)?.click();
	await el.updateComplete;
	expect(window.location.search).toBe("?mode=text");
});

test("«Change option» con un borrador pregunta antes de descartarlo, como Atrás", async () => {
	setAvailability("available");
	const el = await mount("?mode=text");
	generatorOf(el)?.dispatchEvent(
		new CustomEvent<GeneratedDraft>("planu-event-generated", {
			detail: { event: { title: "Concierto" }, source: "on_device" },
		}),
	);
	await el.updateComplete;
	const editor = el.shadowRoot?.querySelector("planu-event-editor");
	(editor as unknown as { user: unknown }).user = { uid: "abc" };

	el.shadowRoot?.querySelector<HTMLElement>("[data-change-option]")?.click();
	await el.updateComplete;
	expect(window.location.search).toBe("?mode=text");
	expect(editor?.draft).toEqual({ title: "Concierto" });

	editor?.shadowRoot
		?.querySelector<HTMLElement>("wa-button[data-leave]")
		?.click();
	await el.updateComplete;
	expect(window.location.search).toBe("");
	expect(editor?.draft).toBeUndefined();
});

test("elegir una opción pone el modo en la URL y lo muestra", async () => {
	setAvailability("available");
	const el = await mount();
	await vi.waitFor(() =>
		expect(option(el, "image")?.hasAttribute("disabled")).toBe(false),
	);

	option(el, "image")?.click();
	await el.updateComplete;

	expect(window.location.search).toBe("?mode=image");
	await generatorShown(el);
	const generator = el.shadowRoot?.querySelector("planu-ai-event-generator");
	expect(generator?.mode).toBe("image");
});

test("atrás desde un modo vuelve a las tres opciones", async () => {
	setAvailability("available");
	const el = await mount("?mode=text");
	expect(el.shadowRoot?.querySelector("planu-ai-event-generator")?.mode).toBe(
		"text",
	);

	window.history.replaceState(null, "", "/app/events/new");
	window.dispatchEvent(new PopStateEvent("popstate"));
	await el.updateComplete;

	await vi.waitFor(() => expect(option(el, "manual")).not.toBeNull());
	expect(el.shadowRoot?.querySelector("planu-ai-event-generator")).toBeNull();
});

test("mode=manual abre el editor", async () => {
	setAvailability("available");
	const el = await mount("?mode=manual");

	const editor = el.shadowRoot?.querySelector("planu-event-editor");
	expect(editor?.open).toBe(true);
});

test("un modo desconocido se trata como sin modo", async () => {
	setAvailability("available");
	const el = await mount("?mode=whatever");
	await vi.waitFor(() => expect(option(el, "manual")).not.toBeNull());
});

test("lo generado abre el editor con el borrador, la fuente y el aviso de portada", async () => {
	setAvailability("available");
	const el = await mount("?mode=image");
	const generator = el.shadowRoot?.querySelector("planu-ai-event-generator");

	generator?.dispatchEvent(
		new CustomEvent<GeneratedDraft>("planu-event-generated", {
			detail: {
				event: { title: "Concierto" },
				source: "on_device",
				coverUploadFailed: true,
			},
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;

	const editor = el.shadowRoot?.querySelector("planu-event-editor");
	expect(editor?.open).toBe(true);
	expect(editor?.draft).toEqual({ title: "Concierto" });
	expect(editor?.draftSource).toBe("on_device");
	expect(editor?.coverUploadFailed).toBe(true);
});

test("«Write it by hand» en el generador pasa al modo a mano", async () => {
	setAvailability("available");
	const el = await mount("?mode=text");
	el.shadowRoot?.querySelector("planu-ai-event-generator")?.dispatchEvent(
		new CustomEvent("planu-generator-dismiss", {
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;

	expect(window.location.search).toBe("?mode=manual");
	expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true);
});

test("las páginas no leídas del generador llegan al editor y se limpian al cambiar de borrador o modo", async () => {
	setAvailability("available");
	const failed = [
		"https://bad-one.example/MARKER_FAIL_1",
		"https://bad-two.example/MARKER_FAIL_2",
	];
	const el = await mount("?mode=text");
	const generator = el.shadowRoot?.querySelector("planu-ai-event-generator");

	type DraftWithFailures = GeneratedDraft & { failedUrls?: string[] };
	type EditorWithFailures = HTMLElement & {
		open: boolean;
		failedUrls?: readonly string[];
	};

	generator?.dispatchEvent(
		new CustomEvent<DraftWithFailures>("planu-event-generated", {
			detail: {
				event: { title: "MARKER_CONCERT" },
				source: "on_device",
				failedUrls: failed,
			},
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;

	const editor = el.shadowRoot?.querySelector(
		"planu-event-editor",
	) as EditorWithFailures | null;
	expect(editor?.open).toBe(true);
	expect(editor?.failedUrls).toEqual(failed);

	generator?.dispatchEvent(
		new CustomEvent<DraftWithFailures>("planu-event-generated", {
			detail: {
				event: { title: "MARKER_CONCERT_CLEAN" },
				source: "on_device",
			},
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;
	expect(editor?.failedUrls ?? []).toEqual([]);

	generator?.dispatchEvent(
		new CustomEvent<DraftWithFailures>("planu-event-generated", {
			detail: {
				event: { title: "MARKER_CONCERT_AGAIN" },
				source: "on_device",
				failedUrls: failed,
			},
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;
	expect(editor?.failedUrls).toEqual(failed);

	window.history.pushState(null, "", "/app/events/new?mode=manual");
	window.dispatchEvent(new PopStateEvent("popstate"));
	await el.updateComplete;
	expect(editor?.failedUrls ?? []).toEqual([]);
});

test("cerrar el editor pide volver a la lista sin apilar historial", async () => {
	setAvailability("available");
	const el = await mount("?mode=manual");
	const asked: unknown[] = [];
	el.addEventListener("planu-navigate", (e) =>
		asked.push((e as CustomEvent).detail),
	);

	el.shadowRoot
		?.querySelector("planu-event-editor")
		?.dispatchEvent(new CustomEvent("planu-editor-close"));

	expect(asked).toEqual([{ path: "/app", replace: true }]);
});

test("con texto escrito o el formulario a mano abierto, la app no se actualiza sola", async () => {
	setAvailability("available");
	const releases: Array<ReturnType<typeof vi.fn>> = [];
	const hold = vi.spyOn(busyGuard, "hold").mockImplementation(() => {
		const release = vi.fn();
		releases.push(release);
		return release;
	});
	const el = await mount("?mode=text");
	const generator = el.shadowRoot?.querySelector("planu-ai-event-generator");
	releases.length = 0;

	(generator as unknown as { text: string }).text = "Concierto el sábado";
	await generator?.updateComplete;
	expect(releases).toHaveLength(1);
	expect(releases[0]).not.toHaveBeenCalled();

	el.shadowRoot?.querySelector("planu-ai-event-generator")?.dispatchEvent(
		new CustomEvent("planu-generator-dismiss", {
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;
	const editor = el.shadowRoot?.querySelector("planu-event-editor");
	await editor?.updateComplete;
	expect(releases[0]).toHaveBeenCalledOnce();
	expect(releases).toHaveLength(2);
	expect(releases[1]).not.toHaveBeenCalled();

	el.remove();
	mounted = undefined;
	expect(releases[1]).toHaveBeenCalledOnce();
	hold.mockRestore();
});

// --- Shared to the app (Web Share Target, #764) -----------------------------

const generatorOf = (el: PlanuNewEventPage) =>
	el.shadowRoot?.querySelector("planu-ai-event-generator") ?? null;

test("un texto compartido llega al generador en modo texto, sin analizarse", async () => {
	setAvailability("available");
	expectSharedImage(Promise.resolve("Cena el viernes"));
	const el = await mount("?mode=text");

	await vi.waitFor(() =>
		expect(generatorOf(el)?.initialText).toBe("Cena el viernes"),
	);
	expect(generatorOf(el)?.mode).toBe("text");
	expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(false);
});

test("una imagen compartida llega al generador en modo imagen, para confirmarla", async () => {
	setAvailability("available");
	const file = new File(["x"], "shared-image.png", { type: "image/png" });
	expectSharedImage(Promise.resolve(file));
	const el = await mount("?mode=image");

	await vi.waitFor(() => expect(generatorOf(el)?.initialImage).toBe(file));
	expect(generatorOf(el)?.mode).toBe("image");
});

test("lo compartido manda sobre el modo de la dirección", async () => {
	setAvailability("available");
	expectSharedImage(Promise.resolve("Cena"));
	const el = await mount("?mode=image");

	await vi.waitFor(() => expect(generatorOf(el)?.mode).toBe("text"));
	expect(generatorOf(el)?.initialText).toBe("Cena");
	expect(window.location.search).toBe("?mode=text");
});

test("sin nada compartido el generador aparece sin texto ni imagen", async () => {
	setAvailability("available");
	const el = await mount("?mode=text");

	expect(generatorOf(el)).not.toBeNull();
	expect(generatorOf(el)?.initialText).toBeUndefined();
	expect(generatorOf(el)?.initialImage).toBeUndefined();
});

test("«mode=sample» abre el editor con el evento de ejemplo, sin guardarlo", async () => {
	const el = await mount("?mode=sample");
	const editor = el.shadowRoot?.querySelector("planu-event-editor");
	expect(editor?.open).toBe(true);
	expect(editor?.isSample).toBe(true);
	expect(editor?.draft?.title).toBeTruthy();
});

// --- Link mode ("From a link", HU-933) -------------------------------------

let mountedHost: HTMLElement | undefined;

afterEach(() => {
	mountedHost?.remove();
	mountedHost = undefined;
	claimShared();
});

function createFakePorts(
	readImpl: PageReaderPort["read"] = async (url) => ({
		url,
		title: "Example Page",
		text: "Concert on Friday at 21:00 in Teatro Central.",
	}),
) {
	const generateContent = vi.fn(async () => ({
		response: {
			text: () =>
				JSON.stringify({
					title: "MARKER_LINK_EVENT",
					description: "Concert details",
					location: "Teatro Central",
					startDate: "2027-05-14T21:00",
					endDate: "2027-05-14T22:00",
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

async function mountWithPorts(
	search: string,
	ports: ReturnType<typeof createFakePorts>,
	connectivity: Connectivity = online,
): Promise<PlanuNewEventPage> {
	window.history.replaceState(null, "", `/app/events/new${search}`);
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: aiModelContext,
		initialValue: ports.aiModel,
	});
	new ContextProvider(host, {
		context: pageReaderContext,
		initialValue: ports.pageReader,
	});
	const el = document.createElement(
		"planu-new-event-page",
	) as PlanuNewEventPage;
	el.connectivity = connectivity;
	host.append(el);
	document.body.append(host);
	mountedHost = host;
	await el.updateComplete;
	return el;
}

const urlInputOf = (el: PlanuNewEventPage) =>
	generatorOf(el)?.shadowRoot?.querySelector<HTMLElement & { value: string }>(
		'wa-input[type="url"], input[type="url"]',
	) ?? null;

const buttonWithText = (root: ParentNode | null | undefined, label: string) =>
	[...(root?.querySelectorAll<HTMLElement>("wa-button") ?? [])].find((btn) =>
		btn.textContent?.includes(label),
	) ?? null;

test("el enlace no es una opción aparte: el campo único se desactiva sin red ni modelo local", async () => {
	setAvailability("available");
	const el = await mount();
	await vi.waitFor(() =>
		expect(pasteField(el)?.hasAttribute("disabled")).toBe(false),
	);
	expect(option(el, "link")).toBeNull();

	const modes = (await import("./ai-modes.js")) as {
		AI_MODES: readonly string[];
		modeTitle: (mode: string) => string;
	};
	expect(modes.AI_MODES).toContain("link");
	expect(modes.modeTitle("link")).toBe("From a link");

	el.remove();
	mounted = undefined;

	setAvailability("downloadable");
	const offlineEl = await mount("", {
		online: () => false,
		subscribe: () => () => {},
	});
	await new Promise((resolve) => setTimeout(resolve, 50));
	await offlineEl.updateComplete;
	expect(pasteField(offlineEl)?.hasAttribute("disabled")).toBe(true);
});

test("?mode=link abre el generador en modo enlace", async () => {
	setAvailability("available");
	const ports = createFakePorts();
	const el = await mountWithPorts("?mode=link", ports);

	await vi.waitFor(() =>
		expect((generatorOf(el) as { mode?: string } | null)?.mode).toBe("link"),
	);
	expect(urlInputOf(el)).not.toBeNull();
	expect(ports.pageReader.read).not.toHaveBeenCalled();
	expect(ports.generateContent).not.toHaveBeenCalled();
});

test("compartir sólo una URL abre el modo enlace con la URL puesta y no analiza hasta pulsar el botón", async () => {
	setAvailability("available");
	const ports = createFakePorts();
	const sharedUrl = "https://example.com/MARKER_SHARED_URL";
	expectSharedImage(Promise.resolve(`  ${sharedUrl}  `));

	const el = await mountWithPorts("?mode=text", ports);

	await vi.waitFor(() =>
		expect((generatorOf(el) as { mode?: string } | null)?.mode).toBe("link"),
	);
	expect(window.location.search).toBe("?mode=link");
	expect(urlInputOf(el)?.value.trim()).toBe(sharedUrl);

	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(ports.pageReader.read).not.toHaveBeenCalled();
	expect(ports.generateContent).not.toHaveBeenCalled();
	expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(false);

	const analyze = buttonWithText(generatorOf(el)?.shadowRoot, "Analyze");
	expect(analyze).not.toBeNull();
	analyze?.click();
	await vi.waitFor(() =>
		expect(ports.pageReader.read).toHaveBeenCalledExactlyOnceWith(sharedUrl),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true),
	);
	expect(
		el.shadowRoot?.querySelector("planu-event-editor")?.draft?.infoUrl,
	).toBe(sharedUrl);
});

test("compartir texto con una URL sigue abriendo el modo texto", async () => {
	setAvailability("available");
	const ports = createFakePorts();
	const shared = "Cena el viernes https://example.com/MARKER_MIXED";
	expectSharedImage(Promise.resolve(shared));

	const el = await mountWithPorts("?mode=image", ports);

	await vi.waitFor(() => expect(generatorOf(el)?.initialText).toBe(shared));
	expect(generatorOf(el)?.mode).toBe("text");
	expect(window.location.search).toBe("?mode=text");
});

test("pegar sólo una URL en modo texto abre el modo enlace con la URL puesta y no analiza sola", async () => {
	setAvailability("available");
	const ports = createFakePorts();
	const pastedUrl = "https://example.com/MARKER_PASTED_URL";
	const el = await mountWithPorts("?mode=text", ports);
	await generatorShown(el);

	const area = generatorOf(el)?.shadowRoot?.querySelector<
		HTMLElement & { value: string }
	>("wa-textarea");
	expect(area).not.toBeNull();
	if (!area) return;

	area.value = pastedUrl;
	area.dispatchEvent(new Event("input", { bubbles: true, composed: true }));

	await vi.waitFor(() =>
		expect((generatorOf(el) as { mode?: string } | null)?.mode).toBe("link"),
	);
	expect(window.location.search).toBe("?mode=link");
	expect(urlInputOf(el)?.value.trim()).toBe(pastedUrl);

	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(ports.pageReader.read).not.toHaveBeenCalled();
	expect(ports.generateContent).not.toHaveBeenCalled();
	expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(false);
});

test("pegar texto junto con una URL permanece en modo texto", async () => {
	setAvailability("available");
	const ports = createFakePorts();
	const mixed = "Concierto el sábado https://example.com/MARKER_NOT_ONLY";
	const el = await mountWithPorts("?mode=text", ports);
	await generatorShown(el);

	const area = generatorOf(el)?.shadowRoot?.querySelector<
		HTMLElement & { value: string }
	>("wa-textarea");
	expect(area).not.toBeNull();
	if (!area) return;

	area.value = mixed;
	area.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(generatorOf(el)?.mode).toBe("text");
	expect(window.location.search).toBe("?mode=text");
});

test("tras un fallo de lectura en modo enlace, se explica y permite pasar a escribir a mano", async () => {
	setAvailability("available");
	const ports = createFakePorts(async () => {
		throw new PageReadError("timeout", {
			cause: new Error("MARKER_TIMEOUT_DETAIL"),
		});
	});
	const el = await mountWithPorts("?mode=link", ports);
	await vi.waitFor(() => expect(urlInputOf(el)).not.toBeNull());

	const input = urlInputOf(el);
	if (!input) return;
	input.value = "https://example.com/MARKER_SLOW_PAGE";
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await generatorOf(el)?.updateComplete;

	buttonWithText(generatorOf(el)?.shadowRoot, "Analyze")?.click();
	await vi.waitFor(() =>
		expect(
			generatorOf(el)
				?.shadowRoot?.querySelector('[role="alert"]')
				?.textContent?.trim(),
		).toBeTruthy(),
	);
	expect(
		generatorOf(el)?.shadowRoot?.querySelector('[role="alert"]')?.textContent,
	).not.toContain("MARKER_TIMEOUT_DETAIL");
	expect(ports.generateContent).not.toHaveBeenCalled();

	buttonWithText(generatorOf(el)?.shadowRoot, "Write it by hand")?.click();
	await el.updateComplete;

	expect(window.location.search).toBe("?mode=manual");
	expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true);
});

test("reenvía failedPageReads del borrador al editor y los limpia en el siguiente borrador o al cambiar a manual", async () => {
	setAvailability("available");
	type FailedPageRead = { url: string; reason: PageReadErrorReason };
	type DraftWithReasons = GeneratedDraft & {
		failedUrls?: string[];
		failedPageReads?: FailedPageRead[];
	};
	type EditorWithReasons = HTMLElement & {
		open: boolean;
		failedUrls?: readonly string[];
		failedPageReads?: readonly FailedPageRead[];
	};

	const reasons: FailedPageRead[] = [
		{ url: "https://slow.example/MARKER_1", reason: "timeout" },
		{ url: "https://big.example/MARKER_2", reason: "too-large" },
	];
	const el = await mount("?mode=text");
	const generator = el.shadowRoot?.querySelector("planu-ai-event-generator");

	generator?.dispatchEvent(
		new CustomEvent<DraftWithReasons>("planu-event-generated", {
			detail: {
				event: { title: "MARKER_WITH_REASONS" },
				source: "on_device",
				failedUrls: reasons.map((item) => item.url),
				failedPageReads: reasons,
			},
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;

	const editor = el.shadowRoot?.querySelector(
		"planu-event-editor",
	) as EditorWithReasons | null;
	expect(editor?.open).toBe(true);
	expect(editor?.failedPageReads).toEqual(reasons);

	generator?.dispatchEvent(
		new CustomEvent<DraftWithReasons>("planu-event-generated", {
			detail: {
				event: { title: "MARKER_CLEAN" },
				source: "on_device",
			},
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;
	expect(editor?.failedPageReads ?? []).toEqual([]);

	generator?.dispatchEvent(
		new CustomEvent<DraftWithReasons>("planu-event-generated", {
			detail: {
				event: { title: "MARKER_WITH_REASONS_AGAIN" },
				source: "on_device",
				failedUrls: reasons.map((item) => item.url),
				failedPageReads: reasons,
			},
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;
	expect(editor?.failedPageReads).toEqual(reasons);

	window.history.pushState(null, "", "/app/events/new?mode=manual");
	window.dispatchEvent(new PopStateEvent("popstate"));
	await el.updateComplete;
	expect(editor?.failedPageReads ?? []).toEqual([]);
});
