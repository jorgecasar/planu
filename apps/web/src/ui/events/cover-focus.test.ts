import { expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { CoverField } from "./cover-field.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

const URL_OK =
	"https://firebasestorage.googleapis.com/v0/b/planu.appspot.com/o/events%2Fu1%2Fcover.png";

type CoverFocus = { x: number; y: number };

function coverField() {
	return new CoverField(
		{ requestUpdate: vi.fn() },
		{
			getImageStore: () => undefined,
			getUser: () => null,
			setError: () => {},
		},
	);
}

function mountCard(stored: StoredEvent, uid = "u1"): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.event = stored;
	(el as unknown as { user: unknown }).user = uid ? { uid } : null;
	document.body.append(el);
	return el.updateComplete.then(() => el);
}

const baseEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: URL_OK,
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

async function mountPage(stored: StoredEvent): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page") as PlanuEventPage;
	el.event = stored;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

// ── Editor: el encuadre se guarda con el evento ──────────────────────────

test("el campo de portada guarda el encuadre, centrado por defecto", () => {
	const cover = coverField();
	expect((cover as { coverFocus?: CoverFocus }).coverFocus).toEqual({
		x: 0.5,
		y: 0.5,
	});
});

// ── Listado: recorta según el encuadre elegido ───────────────────────────

test("sin encuadre, el listado centra la portada", async () => {
	const el = await mountCard(baseEvent());
	const img = el.shadowRoot?.querySelector("img") as HTMLImageElement;
	expect(getComputedStyle(img).objectPosition).toBe("50% 50%");
	el.remove();
});

test("el listado recorta la portada según el encuadre elegido", async () => {
	const stored = baseEvent();
	(stored as { coverFocus?: CoverFocus }).coverFocus = { x: 0.2, y: 0.8 };
	const el = await mountCard(stored);
	const img = el.shadowRoot?.querySelector("img") as HTMLImageElement;
	expect(getComputedStyle(img).objectPosition).toBe("20% 80%");
	el.remove();
});

// ── Página del evento: la foto entera, sin recortar ──────────────────────

test("la página del evento muestra la foto entera, sin recortar", async () => {
	const el = await mountPage(baseEvent());
	const img = el.shadowRoot?.querySelector("img") as HTMLImageElement;
	expect(getComputedStyle(img).objectFit).toBe("contain");
	el.remove();
});
