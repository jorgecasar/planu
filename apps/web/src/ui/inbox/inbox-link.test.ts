import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import "./inbox-link.js";
import type { InboxChange } from "./inbox-link.js";

const USER = {
	uid: "u2",
	email: "bea@example.com",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
} as SessionUser;

const invite = (id: string) =>
	({
		id,
		eventId: `event-${id}`,
		eventTitle: id,
		inviteeUid: "u2",
		invitedByName: "Ana",
		role: "viewer",
	}) as ReceivedInvite;

function fakeSharing() {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			push = next;
			return () => {};
		},
	);
	return {
		port: { watchReceivedInvites } as unknown as SharingPort,
		watchReceivedInvites,
		push: (invites: ReceivedInvite[]) => push(invites),
	};
}

const hosts: HTMLElement[] = [];
afterEach(() => {
	for (const host of hosts.splice(0)) host.remove();
});

async function mount(sharing: SharingPort, user: SessionUser | null = USER) {
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: user });
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);
	hosts.push(host);
	const el = document.createElement("planu-inbox-link");
	host.append(el);
	await el.updateComplete;
	return el;
}

/** Text a screen reader reads inside `root`, skipping `<style>` and `aria-hidden="true"`. */
function accessibleText(root: Node): string {
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.trim();
			if (text) parts.push(text);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		if (el.tagName === "STYLE" || el.getAttribute("aria-hidden") === "true") {
			return;
		}
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

test("sin invitaciones pendientes no pinta enlace, icono ni contador (vive dentro del menú)", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	sharing.push([]);
	await el.updateComplete;

	// Reused inside a <wa-dropdown-item>: an <a> inside a menuitem would be a
	// nested interactive control, and the header icon is gone (HU-864).
	expect(el.querySelector("a")).toBeNull();
	expect(el.querySelector("svg")).toBeNull();
	expect(el.querySelector(".count")).toBeNull();
	expect(accessibleText(el)).not.toContain("Pending invitations");
	// Live-region announcements live outside the closed dropdown popup so screen
	// readers hear them and axe passes inside role="menu".
	expect(el.querySelector("[role='status']")).toBeNull();
});

test("muestra cuántas invitaciones esperan y lo expone para lectores de pantalla", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	expect(sharing.watchReceivedInvites).toHaveBeenCalledWith(
		"u2",
		expect.any(Function),
	);

	sharing.push([invite("a"), invite("b")]);
	await el.updateComplete;

	expect(el.querySelector(".count")?.textContent?.trim()).toBe("2");
	expect(el.querySelector(".count")?.getAttribute("aria-hidden")).toBe("true");
	expect(accessibleText(el)).toContain("Pending invitations: 2");
	expect(el.querySelector("[role='status']")).toBeNull();
});

test("cuando se decide la última, el contador desaparece", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	sharing.push([invite("a")]);
	await el.updateComplete;

	sharing.push([]);
	await el.updateComplete;

	expect(el.querySelector(".count")).toBeNull();
	expect(accessibleText(el)).not.toContain("Pending invitations");
});

/** What the header hears from the link, in order. */
function heard(el: HTMLElement): InboxChange[] {
	const changes: InboxChange[] = [];
	el.addEventListener("planu-inbox-change", (event) => {
		changes.push((event as CustomEvent<InboxChange>).detail);
	});
	return changes;
}

test("avisa a la cabecera de cada cambio, y quedarse a cero sólo es noticia si antes había alguna", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	const changes = heard(el);

	for (const invites of [[], [invite("a"), invite("b")], []]) {
		sharing.push(invites);
		await el.updateComplete;
	}

	const two = "Pending invitations: 2";
	expect(changes).toEqual([
		{ pending: "", status: "" },
		{ pending: two, status: two },
		{ pending: "", status: "No pending invitations" },
	]);
});

test("al cerrarse la sesión retira el aviso: la siguiente cuenta no hereda la marca", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	const changes = heard(el);
	sharing.push([invite("a")]);
	await el.updateComplete;

	// The shell drops its header, and this with it, when the session ends.
	el.remove();
	await el.updateComplete;

	expect(changes.at(-1)).toEqual({ pending: "", status: "" });
});

test("una cuenta sin verificar no pinta nada ni escucha: las reglas no le dejarían leer", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port, { ...USER, emailVerified: false });

	expect(accessibleText(el)).toBe("");
	expect(el.querySelector(".count")).toBeNull();
	expect(el.querySelector("a")).toBeNull();
	expect(sharing.watchReceivedInvites).not.toHaveBeenCalled();
});

test("sin sesión no pinta nada", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port, null);

	expect(accessibleText(el)).toBe("");
	expect(el.querySelector(".count")).toBeNull();
	expect(el.querySelector("a")).toBeNull();
	expect(sharing.watchReceivedInvites).not.toHaveBeenCalled();
});
