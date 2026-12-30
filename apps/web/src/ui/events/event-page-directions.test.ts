import { afterEach, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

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

let mounted: PlanuEventPage | undefined;
afterEach(() => {
	mounted?.remove();
	mounted = undefined;
});

/** The session comes from context; set by hand, as the page's tests do. */
async function mount(stored: StoredEvent): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page");
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	mounted = el;
	await el.updateComplete;
	return el;
}

test("con lugar, bajo él hay un enlace «Cómo llegar» a Google Maps en otra pestaña", async () => {
	const location = "Calle Mayor, 1 & 2, Málaga";
	const el = await mount(event({ location }));

	const link = [
		...(el.shadowRoot?.querySelectorAll<HTMLAnchorElement>("a") ?? []),
	].find((a) => a.textContent?.trim() === "Get directions");

	expect(link).not.toBeUndefined();
	expect(link?.getAttribute("href")).toBe(
		`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`,
	);
	expect(link?.getAttribute("target")).toBe("_blank");
	expect(link?.getAttribute("rel")).toBe("noopener noreferrer");

	const locationNode = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(".meta span") ?? []),
	].find((span) => span.textContent?.trim() === location);
	expect(locationNode).not.toBeUndefined();
	const position = locationNode?.compareDocumentPosition(link as Node) ?? 0;
	expect((position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
});

test("sin lugar no hay enlace «Cómo llegar»", async () => {
	const el = await mount(event({ location: "" }));

	const link = [
		...(el.shadowRoot?.querySelectorAll<HTMLAnchorElement>("a") ?? []),
	].find((a) => a.textContent?.trim() === "Get directions");

	expect(link).toBeUndefined();
});
