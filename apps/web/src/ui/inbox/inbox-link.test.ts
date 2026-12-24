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
import type { PlanuInboxLink } from "./inbox-link.js";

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

const link = (el: PlanuInboxLink) => el.querySelector("a");
const status = (el: PlanuInboxLink) =>
	el.querySelector("[role='status']")?.textContent?.trim() ?? "";
const name = (el: PlanuInboxLink) =>
	link(el)?.textContent?.replace(/\s+/g, " ").trim() ?? "";

test("lleva a la bandeja, sin número mientras no hay nada pendiente", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	sharing.push([]);
	await el.updateComplete;

	expect(link(el)?.getAttribute("href")).toBe("/app/inbox");
	expect(name(el)).toBe("Inbox");
	expect(el.querySelector(".count")).toBeNull();
	// An empty inbox is not news on every page load.
	expect(status(el)).toBe("");
});

test("is an icon with no visible text and a target of at least 44px", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	sharing.push([invite("a")]);
	await el.updateComplete;

	const icon = link(el)?.querySelector("svg");
	expect(icon?.getAttribute("aria-hidden")).toBe("true");
	const visible = [...(link(el)?.childNodes ?? [])].filter(
		(node) =>
			// Lit's comment markers carry text too.
			node.nodeType !== Node.COMMENT_NODE &&
			node.textContent?.trim() &&
			!(node as Element).matches?.(".wa-visually-hidden, [aria-hidden]"),
	);
	expect(visible).toEqual([]);
	const box = link(el)?.getBoundingClientRect();
	expect(box?.width).toBeGreaterThanOrEqual(44);
	expect(box?.height).toBeGreaterThanOrEqual(44);
});

test("muestra cuántas invitaciones esperan, y el lector de pantalla lo oye", async () => {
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
	expect(name(el)).toContain("Inbox");
	expect(name(el)).toContain("Pending invitations: 2");
	expect(status(el)).toBe("Pending invitations: 2");
});

test("cuando se decide la última, lo anuncia y el número desaparece", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port);
	sharing.push([invite("a")]);
	await el.updateComplete;

	sharing.push([]);
	await el.updateComplete;

	expect(el.querySelector(".count")).toBeNull();
	expect(status(el)).toBe("No pending invitations");
});

test("una cuenta sin verificar no ve el enlace ni escucha: las reglas no le dejarían leer", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port, { ...USER, emailVerified: false });

	expect(link(el)).toBeNull();
	expect(sharing.watchReceivedInvites).not.toHaveBeenCalled();
});

test("sin sesión no pinta nada", async () => {
	const sharing = fakeSharing();
	const el = await mount(sharing.port, null);

	expect(link(el)).toBeNull();
	expect(sharing.watchReceivedInvites).not.toHaveBeenCalled();
});
