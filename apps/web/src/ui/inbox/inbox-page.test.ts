import { afterEach, expect, test } from "vitest";
import "./inbox-page.js";
import type { PlanuInboxPage } from "./inbox-page.js";

// The list inside is `<planu-invitations-inbox>`, tested on its own: here it
// stays an unknown element, and the page is driven by the events it sends.

async function mount(): Promise<PlanuInboxPage> {
	const el = document.createElement("planu-inbox-page");
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function report(el: PlanuInboxPage, count: number) {
	el.querySelector("planu-invitations-inbox")?.dispatchEvent(
		new CustomEvent("planu-invites-change", {
			detail: { count },
			bubbles: true,
			composed: true,
		}),
	);
	return el.updateComplete;
}

const text = (el: PlanuInboxPage) =>
	el.textContent?.replace(/\s+/g, " ").trim() ?? "";

afterEach(() => document.body.replaceChildren());

test("es una sección con su título, y el foco empieza en él", async () => {
	const el = await mount();

	const heading = el.querySelector("h2");
	expect(heading?.textContent?.trim()).toBe("Inbox");
	const section = el.querySelector("section");
	expect(section?.getAttribute("aria-labelledby")).toBe(heading?.id);
	expect(document.activeElement).toBe(heading);
	expect(el.querySelector("planu-invitations-inbox")).not.toBeNull();
});

test("mientras la lista no responde, está ocupada y no dice todavía que no hay nada", async () => {
	const el = await mount();

	expect(el.querySelector("section")?.getAttribute("aria-busy")).toBe("true");
	expect(text(el)).not.toContain("No pending invitations");
});

test("sin invitaciones pendientes, un estado vacío claro", async () => {
	const el = await mount();
	await report(el, 0);

	expect(el.querySelector("section")?.getAttribute("aria-busy")).toBe("false");
	expect(text(el)).toContain("No pending invitations");
	expect(text(el)).toContain(
		"When someone invites you to a plan, you can accept or decline it here.",
	);
});

test("con invitaciones, sólo la lista: ni carga ni estado vacío", async () => {
	const el = await mount();
	await report(el, 2);

	expect(el.querySelector("section")?.getAttribute("aria-busy")).toBe("false");
	expect(text(el)).not.toContain("No pending invitations");
});

test("si la lista se queda sin sitio para el foco, vuelve al título", async () => {
	const el = await mount();
	await report(el, 1);
	(document.activeElement as HTMLElement | null)?.blur();

	el.querySelector("planu-invitations-inbox")?.dispatchEvent(
		new Event("planu-invites-focus-out", { bubbles: true, composed: true }),
	);

	expect(document.activeElement).toBe(el.querySelector("h2"));
});
