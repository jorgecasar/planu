import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import { afterAll, afterEach, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-960: in Spanish, the featured card marker renders the localized "Lo próximo"
// string (reusing msg("Next up") from the section heading), visible, brand-coloured
// and aria-hidden; compact cards render no marker.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto acústico al atardecer",
	description: "Entrada libre hasta completar aforo.",
	location: "Azotea del centro cultural",
	startDate: new Date(2026, 4, 14, 20, 30),
	endDate: new Date(2026, 4, 14, 22, 30),
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: false,
	isPublic: false,
	tags: ["música"],
	createdAt: null,
	...overrides,
});

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function isVisibleElement(el: Element | null | undefined): el is HTMLElement {
	if (!(el instanceof HTMLElement)) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
		return false;
	}
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

function findMarker(card: PlanuEventCard, label: string): HTMLElement | null {
	const root = card.shadowRoot;
	if (!root) return null;
	const matches = [...root.querySelectorAll<HTMLElement>("*")].filter((el) => {
		if (
			el.closest("wa-dialog, wa-dropdown, script, style, .wa-visually-hidden")
		) {
			return false;
		}
		return normalizedText(el) === label;
	});
	const deepest = matches.filter(
		(el) => !matches.some((other) => other !== el && el.contains(other)),
	);
	return deepest[0] ?? null;
}

function resolveColor(cssValue: string): string {
	const probe = document.createElement("div");
	probe.style.color = cssValue;
	document.body.append(probe);
	const resolved = getComputedStyle(probe).color;
	probe.remove();
	return resolved;
}

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("en español, la tarjeta destacada traduce la marca a «Lo próximo» y las compactas no la muestran", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const featured = document.createElement("planu-event-card") as PlanuEventCard;
	featured.compact = false;
	featured.event = makeEvent();
	(featured as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(featured);
	await featured.updateComplete;

	const compact = document.createElement("planu-event-card") as PlanuEventCard;
	compact.compact = true;
	compact.event = makeEvent({ id: "e2" });
	(compact as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(compact);
	await compact.updateComplete;

	const marker = findMarker(featured, "Lo próximo");
	const markerStyle = marker ? getComputedStyle(marker) : null;

	expect(isVisibleElement(marker)).toBe(true);
	expect(findMarker(featured, "Next up")).toBeNull();
	expect(marker?.closest('[aria-hidden="true"]')).not.toBeNull();
	expect(markerStyle?.backgroundColor).toBe(
		resolveColor("var(--wa-color-brand-fill-loud)"),
	);
	expect(markerStyle?.color).toBe(
		resolveColor("var(--wa-color-brand-on-loud)"),
	);
	expect(findMarker(compact, "Lo próximo")).toBeNull();
});
