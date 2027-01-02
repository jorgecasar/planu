import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import {
	eventsContext,
	eventsInterestContext,
	userContext,
} from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import "./events-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

type ViewProbe = HTMLElement & { updateComplete: Promise<unknown> };

const stored = (id: string, overrides: Record<string, unknown> = {}) => ({
	id,
	title: `Evento ${id}`,
	description: "",
	location: "",
	startDate: new Date("2026-12-31T10:00:00"),
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: false,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

async function mountView(): Promise<ViewProbe> {
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: {
			uid: "u1",
			email: "u1@example.com",
			displayName: "U1",
			photoURL: null,
			emailVerified: true,
			provider: "password",
		} as SessionUser,
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [stored("a")] },
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: () => undefined,
	});
	document.body.append(host);

	const view = document.createElement("planu-events-view") as ViewProbe;
	host.append(view);
	await view.updateComplete;
	return view;
}

const VIEWPORT = { width: window.innerWidth, height: window.innerHeight };
afterEach(async () => {
	document.body.innerHTML = "";
	vi.restoreAllMocks();
	await page.viewport(VIEWPORT.width, VIEWPORT.height);
});

test("por debajo de 1024px con el mes desplegado la lista general no se ve ni recibe foco ni la lee el lector de pantalla", async () => {
	await page.viewport(390, 844);
	const view = await mountView();
	const menu = view.shadowRoot?.querySelector("planu-month-menu");
	const listing = view.shadowRoot?.querySelector<HTMLElement>(".listing");
	const toggle = menu?.shadowRoot?.querySelector<HTMLButtonElement>(".toggle");

	expect(menu).not.toBeNull();
	expect(listing).not.toBeNull();
	expect(toggle).not.toBeNull();

	const probe = document.createElement("button");
	probe.textContent = "probe";
	listing?.append(probe);
	probe.focus();
	expect(view.shadowRoot?.activeElement).toBe(probe);
	probe.blur();

	toggle?.click();
	await (menu as HTMLElement & { updateComplete: Promise<unknown> })
		.updateComplete;
	await view.updateComplete;

	// Inert takes it out of focus order and the accessibility tree.
	expect(listing?.inert).toBe(true);
	probe.focus();
	expect(view.shadowRoot?.activeElement).not.toBe(probe);
	// Not seen: the panel covers the whole screen below its top edge.
	const panel = (menu as HTMLElement).getBoundingClientRect();
	expect(getComputedStyle(menu as Element).position).toBe("fixed");
	expect(panel.left).toBeLessThanOrEqual(0);
	expect(panel.right).toBeGreaterThanOrEqual(window.innerWidth);
	expect(panel.top).toBeGreaterThanOrEqual(0);
	expect(panel.bottom).toBeGreaterThanOrEqual(window.innerHeight - 80);
});
