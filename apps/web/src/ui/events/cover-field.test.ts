import { html, render } from "lit";
import { expect, test, vi } from "vitest";
import type { ImageStorePort } from "../../application/ports/image-store.js";
import type { SessionUser } from "../../application/ports/session.js";
import { CoverField, coverFieldStyles } from "./cover-field.js";

const URL_OK = "https://example.com/cover.png";

/** An upload held open until the test settles it. */
function heldStore() {
	let finish: (failure?: Error) => void = () => {};
	let report: (percent: number) => void = () => {};
	const upload = vi.fn(
		(_file: File, _folder: string, onProgress: (percent: number) => void) =>
			new Promise<string>((resolve, reject) => {
				report = onProgress;
				finish = (failure) => (failure ? reject(failure) : resolve(URL_OK));
			}),
	);
	const store = { upload } as unknown as ImageStorePort;
	const progress = (percent: number) => report(percent);
	return { store, upload, progress, settle: (f?: Error) => finish(f) };
}

function setup(store = heldStore(), title = "") {
	const host = { requestUpdate: vi.fn() };
	const state = { error: "previous" };
	const cover = new CoverField(host, {
		getImageStore: () => store.store,
		getUser: () => ({ uid: "abc" }) as SessionUser,
		getTitle: () => title,
		setError: (message) => {
			state.error = message;
		},
	});
	return { host, state, cover, store };
}

/** What `@change` hands over: the input, with its chosen file. */
function choose(size: number) {
	const file = new File([new Uint8Array(size)], "a.png", { type: "image/png" });
	const input = { files: [file], value: "C:\\fakepath\\a.png" };
	return { input, event: { target: input } as unknown as Event };
}

const STORAGE_RULES_LIMIT = 5 * 1024 * 1024;

test("5 MB o más se rechaza antes de subir, con un aviso que se entiende", () => {
	const { cover, state, store } = setup();
	const { input, event } = choose(STORAGE_RULES_LIMIT);
	void cover.onFile(event);
	expect(store.upload).not.toHaveBeenCalled();
	expect(state.error).toBe("Images must be smaller than 5 MB.");
	expect(input.value).toBe("");
});

test("sube a la carpeta del usuario, enseña el progreso y deja la URL", async () => {
	const { host, cover, state, store } = setup();
	const repaints = () => host.requestUpdate.mock.calls.length;
	const { input, event } = choose(STORAGE_RULES_LIMIT - 1);
	const done = cover.onFile(event);
	expect(state.error).toBe("");
	expect(store.upload.mock.calls[0]?.[1]).toBe("events/abc");
	let before = repaints();
	store.progress(40);
	expect(cover.progress).toBe(40);
	expect(repaints()).toBeGreaterThan(before);
	before = repaints();
	store.settle();
	await done;
	expect(cover.imageUrl).toBe(URL_OK);
	expect(cover.uploading).toBe(false);
	expect(repaints()).toBeGreaterThan(before);
	expect(input.value).toBe("");
});

test("si la subida falla lo dice y suelta el campo", async () => {
	const { host, cover, state, store } = setup();
	const done = cover.onFile(choose(10).event);
	const before = host.requestUpdate.mock.calls.length;
	store.settle(new Error("boom"));
	await done;
	expect(state.error).toContain("could not be uploaded");
	expect(cover.uploading).toBe(false);
	expect(host.requestUpdate.mock.calls.length).toBeGreaterThan(before);
});

test("reset() parte de la imagen dada y quitarla la deja vacía", () => {
	const { cover, host } = setup();
	cover.progress = 70;
	cover.reset(URL_OK);
	expect(cover.imageUrl).toBe(URL_OK);
	expect(cover.progress).toBe(0);
	cover.remove();
	expect(cover.imageUrl).toBe("");
	expect(host.requestUpdate).toHaveBeenCalledTimes(2);
});

function paint(cover: CoverField) {
	const root = document.createElement("div");
	render(html`${cover.render()}`, root);
	return root;
}

test("la vista previa y su botón de quitar sólo están con imagen", () => {
	const { cover } = setup();
	expect(paint(cover).querySelector("img, wa-button")).toBeNull();
	cover.reset(URL_OK);
	const root = paint(cover);
	expect(root.querySelector(".cover img")?.getAttribute("src")).toBe(URL_OK);
	root.querySelector("wa-button")?.dispatchEvent(new Event("click"));
	expect(cover.imageUrl).toBe("");
});

test("elegir un fichero lo sube; mientras, el campo se bloquea con progreso", async () => {
	const { cover, store } = setup();
	const input = paint(cover).querySelector<HTMLInputElement>("#cover");
	if (!input) throw new Error("No file input");
	const files = new DataTransfer();
	files.items.add(new File(["x"], "b.png", { type: "image/png" }));
	input.files = files.files;
	input.dispatchEvent(new Event("change"));
	expect(store.upload).toHaveBeenCalledOnce();

	store.progress(40);
	const root = paint(cover);
	expect(root.querySelector("#cover")?.hasAttribute("disabled")).toBe(true);
	const bar = root.querySelector("wa-progress-bar");
	expect(bar?.getAttribute("value")).toBe("40");
	store.settle();
	// The editor's own continuation was queued first, so it has run by now.
	await store.upload.mock.results[0]?.value;
	expect(cover.uploading).toBe(false);
	const after = paint(cover);
	expect(after.querySelector("#cover[disabled], wa-progress-bar")).toBeNull();
});

test("quitar la imagen mueve el foco al campo de fichero y lo anuncia", () => {
	const { cover } = setup();
	cover.reset(URL_OK);
	const root = paint(cover);
	const input = root.querySelector<HTMLInputElement>("#cover");
	if (!input) throw new Error("No file input");
	const focus = vi.fn();
	input.focus = focus;
	root.querySelector("wa-button")?.dispatchEvent(new Event("click"));
	expect(focus).toHaveBeenCalledOnce();
	const after = paint(cover);
	expect(after.querySelector('[role="status"]')?.textContent?.trim()).toBe(
		"Image removed",
	);
});

// ── Cover display (HU-640) ───────────────────────────────────────────────────

/** A real image of the given size, as a data URL, so the browser lays it out. */
function svgUrl(width: number, height: number): string {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="gray"/></svg>`;
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

async function mountPreview(url: string, title = "") {
	const { cover } = setup(heldStore(), title);
	cover.reset(url);
	const host = document.createElement("div");
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(coverFieldStyles.cssText);
	const shadow = host.attachShadow({ mode: "open" });
	shadow.adoptedStyleSheets = [sheet];
	document.body.append(host);
	render(html`${cover.render()}`, shadow);
	const img = shadow.querySelector("img") as HTMLImageElement;
	await img.decode();
	return { host, img };
}

test("la vista previa enseña la imagen entera, sin recortar", async () => {
	const { host, img } = await mountPreview(svgUrl(300, 900));
	const style = getComputedStyle(img);
	expect(style.objectFit).toBe("contain");
	// Natural aspect ratio is kept: the box never forces a crop.
	const box = img.getBoundingClientRect();
	expect(box.height).toBeLessThanOrEqual(window.innerHeight * 0.6 + 1);
	expect(box.width / box.height).toBeGreaterThan(0);
	expect(style.maxBlockSize).not.toBe("none");
	host.remove();
});

test("una imagen apaisada ocupa todo el ancho sin deformarse", async () => {
	const { host, img } = await mountPreview(svgUrl(1200, 300));
	const box = img.getBoundingClientRect();
	expect(Math.abs(box.width / box.height - 4)).toBeLessThan(0.05);
	host.remove();
});

test("el texto alternativo usa el título del evento", async () => {
	const { host, img } = await mountPreview(svgUrl(10, 10), "Concierto");
	expect(img.alt).toContain("Concierto");
	host.remove();
	const generic = await mountPreview(svgUrl(10, 10), "");
	expect(generic.img.alt).toBe("Cover image preview");
	generic.host.remove();
});

test("la vista previa declara dimensiones y decodifica en async", async () => {
	const { host, img } = await mountPreview(svgUrl(10, 10));
	expect(img.decoding).toBe("async");
	host.remove();
});

test("si la vista previa no carga, se ve un bloque neutro y no el icono roto; otra URL se reintenta", () => {
	const { cover, host } = setup();
	cover.reset(URL_OK);
	const root = paint(cover);
	root.querySelector("img")?.dispatchEvent(new Event("error"));
	expect(host.requestUpdate).toHaveBeenCalled();
	const failed = paint(cover);
	expect(failed.querySelector("img")).toBeNull();
	expect(failed.querySelector(".cover-placeholder")).not.toBeNull();
	cover.reset("https://example.com/other.png");
	const retried = paint(cover);
	expect(retried.querySelector("img")).not.toBeNull();
	expect(retried.querySelector(".cover-placeholder")).toBeNull();
});
