import { expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

/**
 * The card reads the session from a context; with no provider in the test,
 * the field is set by hand, the same trick `event-editor.test.ts` uses for
 * its repository.
 */
async function mount(
	stored: StoredEvent,
	uid: string | null = "u1",
	el = document.createElement("planu-event-card") as PlanuEventCard,
): Promise<PlanuEventCard> {
	el.event = stored;
	(el as unknown as { user: unknown }).user = uid ? { uid } : null;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const dateBlock = (el: PlanuEventCard): string =>
	el.shadowRoot
		?.querySelector(".date-block")
		?.textContent?.replace(/\s+/g, " ")
		.trim() ?? "";

// ── Date block (GH-188) ──────────────────────────────────────────────────────

test("la tarjeta empieza por el día y el mes", async () => {
	const el = await mount(event({ startDate: new Date(2026, 5, 12) }));

	expect(dateBlock(el)).toBe("12 Jun");
	// Before the title in the DOM, not just painted on its left.
	const block = el.shadowRoot?.querySelector(".date-block");
	expect(block?.nextElementSibling?.querySelector("h3")).toBeTruthy();
	el.remove();
});

test("sin fecha, el bloque lo dice en vez de quedarse vacío", async () => {
	const el = await mount(event());
	expect(dateBlock(el)).toBe("No date");
	el.remove();
});

test("la descripción se corta a dos líneas", async () => {
	// Measured against a one-line description in the same card, not against
	// `line-height`: the test page loads no theme, so the token behind it
	// resolves to `normal`, which has no number to compare with.
	const height = async (description: string) => {
		const el = await mount(event({ description }));
		el.style.inlineSize = "20rem";
		await el.updateComplete;
		const box = el.shadowRoot
			?.querySelector(".description")
			?.getBoundingClientRect();
		el.remove();
		return box?.height ?? 0;
	};

	const line = await height("Corta.");
	const long = await height("Una descripción larga. ".repeat(40));
	expect(line).toBeGreaterThan(0);
	expect(long).toBeGreaterThan(line);
	expect(long).toBeLessThanOrEqual(2 * line + 1);
});

// ── Clickable card (GH-188) ──────────────────────────────────────────────────

/** What a pointer at the centre of `target` would hit inside the card. */
function hitAt(el: PlanuEventCard, target: Element | null | undefined) {
	const box = target?.getBoundingClientRect();
	if (!box) return null;
	return (
		el.shadowRoot?.elementFromPoint(
			box.left + box.width / 2,
			box.top + box.height / 2,
		) ?? null
	);
}

test("pulsar en cualquier parte de la tarjeta abre la página del evento", async () => {
	const el = await mount(event({ description: "Al aire libre." }));
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) =>
		navigations.push((e as CustomEvent).detail),
	);

	// The description is not a control: what lies under it is the title's
	// stretched layer, so the click lands on the one link.
	const hit = hitAt(el, el.shadowRoot?.querySelector(".description"));
	expect(hit?.matches("a.open")).toBe(true);
	(hit as HTMLElement).click();

	expect(navigations).toEqual([{ path: "/app/events/e1" }]);
	el.remove();
});

test("el título es un enlace a la página: con Ctrl se abre en otra pestaña", async () => {
	const el = await mount(event());
	const link = el.shadowRoot?.querySelector<HTMLAnchorElement>("a.open");
	expect(link?.getAttribute("href")).toBe("/app/events/e1");
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) => navigations.push(e));
	const click = new MouseEvent("click", {
		ctrlKey: true,
		bubbles: true,
		cancelable: true,
	});
	link?.addEventListener("click", (e) => e.preventDefault(), { once: true });
	link?.dispatchEvent(click);
	expect(navigations).toEqual([]);
	el.remove();
});

test("al volver de su página, el foco vuelve al enlace de esa tarjeta", async () => {
	const first = await mount(event());
	first.shadowRoot?.querySelector<HTMLElement>("a.open")?.click();
	first.remove();

	const back = await mount(event());
	await new Promise((resolve) => requestAnimationFrame(resolve));
	expect(back.shadowRoot?.activeElement?.matches("a.open")).toBe(true);
	back.remove();
});

test("el enlace de más información sigue recibiendo su clic y no hay menú de acciones", async () => {
	const el = await mount(event({ infoUrl: "https://feria.example/info" }));
	const info = el.shadowRoot?.querySelector("[data-info-url]");
	expect(info).not.toBeNull();
	expect(hitAt(el, info)?.closest("wa-button")).toBe(info);
	expect(el.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
	expect(el.shadowRoot?.querySelector(".actions")).toBeNull();
	el.remove();
});

test("quien sólo puede leer también abre la página del evento", async () => {
	const el = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(el.shadowRoot?.querySelector("a.open")?.textContent?.trim()).toBe(
		"Concierto de verano",
	);
	el.remove();
});

// ── Cover thumbnail (HU-640) ─────────────────────────────────────────────────

test("una portada que no carga se cambia por un hueco neutro, sin icono de imagen rota", async () => {
	const url =
		"https://firebasestorage.googleapis.com.invalid/v0/b/b/o/events%2Fu1%2Fa.jpg";
	const el = await mount(event({ imageUrl: url }));
	const img = el.shadowRoot?.querySelector("img") as HTMLImageElement;
	img.dispatchEvent(new globalThis.Event("error"));
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("img")).toBeNull();
	const placeholder = el.shadowRoot?.querySelector(
		".cover-placeholder",
	) as HTMLElement;
	expect(placeholder.getAttribute("slot")).toBe("media");
	expect(placeholder.getAttribute("aria-hidden")).toBe("true");
	expect(getComputedStyle(placeholder).aspectRatio).toBe("16 / 9");
	el.remove();
});

test("al cambiar la portada se vuelve a intentar cargarla", async () => {
	const el = await mount(event({ imageUrl: "https://x.invalid/a.jpg" }));
	el.shadowRoot
		?.querySelector("img")
		?.dispatchEvent(new globalThis.Event("error"));
	await el.updateComplete;
	el.event = event({ imageUrl: "https://x.invalid/b.jpg" });
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("img")?.getAttribute("src")).toBe(
		"https://x.invalid/b.jpg",
	);
	el.remove();
});

test("la portada de la tarjeta es una miniatura recortada de caja fija", async () => {
	const el = await mount(
		event({ imageUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }),
	);
	const img = el.shadowRoot?.querySelector("img") as HTMLImageElement;
	const style = getComputedStyle(img);
	expect(style.objectFit).toBe("cover");
	expect(style.aspectRatio).toBe("16 / 9");
	expect(img.loading).toBe("lazy");
	expect(img.decoding).toBe("async");
	// Decorative: the title sits right next to it.
	expect(img.getAttribute("alt")).toBe("");
	el.remove();
});

// ── Compact card (#777) ──────────────────────────────────────────────────────

test("la tarjeta compacta muestra la portada y las etiquetas y deja la descripción para el detalle", async () => {
	const coverUrl = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
	const container = document.createElement("div");
	container.style.inlineSize = "1280px";
	document.body.append(container);
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = true;
	el.event = event({
		description: "Al aire libre",
		imageUrl: coverUrl,
		tags: ["música"],
		startDate: new Date(2026, 5, 12),
	});
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	container.append(el);
	await el.updateComplete;
	try {
		const root = el.shadowRoot;

		expect(el.hasAttribute("compact")).toBe(true);
		const img = root?.querySelector("img");
		expect(img).not.toBeNull();
		expect(img?.getAttribute("src")).toBe(coverUrl);
		expect(img && getComputedStyle(img).display).not.toBe("none");
		expect(root?.querySelector(".description")).toBeNull();
		const tags = [...(root?.querySelectorAll(".tags li") ?? [])].map((li) =>
			li.textContent?.trim(),
		);
		expect(tags).toEqual(["música"]);
		expect(root?.querySelector("h3")?.textContent?.trim()).toBe(
			"Concierto de verano",
		);
		// No actions menu or action buttons on the listing card (HU-1141).
		expect(root?.querySelector("wa-dropdown")).toBeNull();
		expect(root?.querySelectorAll("wa-button, button").length ?? 0).toBe(0);
		// No empty padded extras band left under the card.
		const card = root?.querySelector("wa-card") as HTMLElement & {
			updateComplete: Promise<unknown>;
		};
		await card.updateComplete;
		const extras = root?.querySelector(".extras");
		expect(extras && getComputedStyle(extras).display).toBe("none");
	} finally {
		container.remove();
	}
});

test("la nota de la tarjeta se lee junto a sus fechas", async () => {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.note = "3 days left";
	const card = await mount(event(), "u1", el);

	expect(card.shadowRoot?.querySelector(".meta .note")?.textContent).toBe(
		"3 days left",
	);
	card.remove();
});

test("la tarjeta compacta no ofrece «Más información»: la fila sigue en una línea", async () => {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = true;
	const compact = await mount(
		event({ infoUrl: "https://feria.example/info" }),
		"u1",
		el,
	);
	expect(compact.shadowRoot?.querySelector("[data-info-url]")).toBeNull();
	compact.remove();
});

// ── «More information» and links in the description (GH-785) ────────────────

test("con enlace de más información, la tarjeta lo ofrece en otra pestaña", async () => {
	const el = await mount(event({ infoUrl: "https://feria.example/info" }));

	const link = el.shadowRoot?.querySelector<HTMLElement>("[data-info-url]");
	expect(link?.getAttribute("href")).toBe("https://feria.example/info");
	expect(link?.getAttribute("target")).toBe("_blank");
	expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
	expect(link?.textContent).toContain("More information");
	el.remove();
});

test("sin enlace de más información no hay botón", async () => {
	const el = await mount(event());
	expect(el.shadowRoot?.querySelector("[data-info-url]")).toBeNull();
	el.remove();
});

test("las URL de la descripción son enlaces; el resto, texto", async () => {
	const el = await mount(
		event({
			description:
				"Entradas en https://tickets.example/a. <b>No</b> javascript:alert(1)",
		}),
	);

	const description = el.shadowRoot?.querySelector(".description");
	const links = [...(description?.querySelectorAll("a") ?? [])];
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"https://tickets.example/a",
	]);
	expect(links[0]?.getAttribute("target")).toBe("_blank");
	expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
	// The markup stays text: nothing in the description is parsed as HTML.
	expect(description?.querySelector("b")).toBeNull();
	expect(description?.textContent).toBe(
		"Entradas en https://tickets.example/a. <b>No</b> javascript:alert(1)",
	);
	el.remove();
});
