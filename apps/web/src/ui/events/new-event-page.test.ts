import { afterEach, expect, test, vi } from "vitest";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import { busyGuard } from "../../domain/busy-guard.js";
import type { Connectivity } from "../../domain/connectivity.js";
import { expectSharedImage } from "../shared-image-inbox.js";
import type { GeneratedDraft } from "./ai-event-generator.js";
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

test("sin modo, ofrece tres opciones separadas: imagen, texto y a mano", async () => {
	setAvailability("available");
	const el = await mount();

	await vi.waitFor(() =>
		expect(option(el, "image")?.hasAttribute("disabled")).toBe(false),
	);
	expect(option(el, "text")).not.toBeNull();
	expect(option(el, "manual")).not.toBeNull();
	expect(el.shadowRoot?.querySelector("planu-ai-event-generator")).toBeNull();
});

test("cada opción se nombra por lo que la persona aporta: cartel o folleto, texto, a mano", async () => {
	setAvailability("available");
	const el = await mount();

	expect(el.shadowRoot?.querySelector("p")?.textContent?.trim()).toBe(
		"How do you want to create it?",
	);
	expect(option(el, "image")?.textContent?.trim()).toBe(
		"From a poster or flyer",
	);
	expect(option(el, "text")?.textContent?.trim()).toBe("From a text");
	expect(option(el, "manual")?.textContent?.trim()).toBe("Write it by hand");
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
	expect(option(el, "text")?.hasAttribute("disabled")).toBe(true);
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
	expect(option(el, "text")).toBeNull();

	el.shadowRoot?.querySelector<HTMLElement>("[data-change-option]")?.click();
	await el.updateComplete;

	expect(window.location.search).toBe("");
	expect(option(el, "text")).not.toBeNull();
	option(el, "text")?.click();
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
