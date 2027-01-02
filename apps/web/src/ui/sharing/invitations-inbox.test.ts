import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type { ReceivedInvite } from "../../application/ports/sharing.js";
import "./invitations-inbox.js";
import type { PlanuInvitationsInbox } from "./invitations-inbox.js";

// The sharing port is the boundary: the inbox watches its pending
// invitations and decides them through it, so `mount` hands it SHARING.
const fakes = {
	invites: [] as ReceivedInvite[],
	acceptInvite: vi.fn(),
	declineInvite: vi.fn(),
};

const USER: SessionUser = {
	uid: "u2",
	email: "bea@example.com",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const SHARING = {
	watchReceivedInvites: vi.fn(),
	acceptInvite: fakes.acceptInvite,
	declineInvite: fakes.declineInvite,
	findProfiles: vi.fn().mockResolvedValue(new Map()),
};

function invite(id: string, eventTitle: string, role = "viewer") {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle,
		inviteeUid: "u2",
		invitedByName: "Ana",
		role,
	} as ReceivedInvite;
}

async function mount(): Promise<PlanuInvitationsInbox> {
	const el = document.createElement("planu-invitations-inbox");
	Object.assign(el, { sharing: SHARING, user: USER });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

/** The action button of the invitation whose text mentions `title`. */
function button(el: PlanuInvitationsInbox, title: string, label: string) {
	const item = [...(el.shadowRoot?.querySelectorAll("li") ?? [])].find((li) =>
		li.textContent?.includes(title),
	);
	const found = [
		...(item?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	].find((b) => b.textContent?.trim() === label);
	if (!found) throw new Error(`No ${label} button for ${title}`);
	return found;
}

function alertText(el: PlanuInvitationsInbox): string {
	return (
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent?.trim() ?? ""
	);
}

beforeEach(() => {
	fakes.invites = [invite("inv-1", "Cena"), invite("inv-2", "Viaje", "editor")];
	SHARING.watchReceivedInvites.mockReset().mockImplementation((_uid, next) => {
		next(fakes.invites);
		return () => {};
	});
	fakes.acceptInvite.mockReset().mockResolvedValue(undefined);
	fakes.declineInvite.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
	document.body.replaceChildren();
});

test("muestra cada invitación pendiente con el título destacado, quién invita y con qué rol, sin decidir ninguna: el consentimiento es explícito", async () => {
	const el = await mount();

	expect(SHARING.watchReceivedInvites.mock.calls[0]?.[0]).toBe("u2");
	expect(fakes.acceptInvite).not.toHaveBeenCalled();
	expect(fakes.declineInvite).not.toHaveBeenCalled();

	const items = [...(el.shadowRoot?.querySelectorAll("li") ?? [])];
	expect(
		items.map((li) => li.querySelector("h3")?.textContent?.trim()),
	).toEqual(["Cena", "Viaje"]);
	const [viewerText, editorText] = items.map(
		(li) => li.textContent?.replace(/\s+/g, " ").trim() ?? "",
	);
	expect(viewerText).toContain("Ana");
	expect(viewerText).toMatch(/\b(view|viewer|see|read)\b/i);
	expect(viewerText).not.toMatch(/\b(edit|editor)\b/i);
	expect(editorText).toContain("Ana");
	expect(editorText).toMatch(/\b(edit|editor)\b/i);
});

test("shows the inviter username next to the name when the profile has one (HU-1249)", async () => {
	fakes.invites = [
		{
			...invite("inv-1", "Cena"),
			invitedBy: "ana-uid",
			invitedByName: "Ana",
		} as ReceivedInvite & { invitedBy?: string },
	];
	SHARING.findProfiles.mockResolvedValue(
		new Map([
			["ana-uid", { displayName: "Ana", photoURL: "", username: "ana" }],
		]),
	);
	const el = await mount();
	await el.updateComplete;

	expect(SHARING.findProfiles).toHaveBeenCalledWith(["ana-uid"]);
	expect(itemText(el, "Cena")).toContain("Ana · @ana");
});

test("without an inviter username the invitation looks as before (HU-1249)", async () => {
	fakes.invites = [
		{
			...invite("inv-1", "Cena"),
			invitedBy: "ana-uid",
			invitedByName: "Ana",
		} as ReceivedInvite & { invitedBy?: string },
	];
	SHARING.findProfiles.mockResolvedValue(
		new Map([["ana-uid", { displayName: "Ana", photoURL: "" }]]),
	);
	const el = await mount();
	await el.updateComplete;

	const text = itemText(el, "Cena");
	expect(text).toContain("Ana");
	expect(text).not.toContain("@ana");
});

test("sin invitaciones pendientes no pinta nada", async () => {
	fakes.invites = [];
	const el = await mount();

	expect(el.shadowRoot?.querySelector("li")).toBeNull();
});

test("aceptar decide esa invitación y no otra, y no la rechaza", async () => {
	const el = await mount();

	button(el, "Viaje", "Accept").click();

	expect(fakes.acceptInvite).toHaveBeenCalledTimes(1);
	expect(fakes.acceptInvite).toHaveBeenCalledWith(
		expect.objectContaining({
			id: "inv-2",
			eventId: "event-inv-2",
			role: "editor",
		}),
		// So the email offer to the same address is spent too (GH-147).
		"bea@example.com",
	);
	expect(fakes.declineInvite).not.toHaveBeenCalled();
});

test("rechazar decide esa invitación y no otra, y no la acepta", async () => {
	const el = await mount();

	button(el, "Cena", "Decline").click();

	expect(fakes.declineInvite).toHaveBeenCalledTimes(1);
	expect(fakes.declineInvite).toHaveBeenCalledWith("inv-1");
	expect(fakes.acceptInvite).not.toHaveBeenCalled();
});

test("mientras se decide, los botones de esa invitación se desactivan y mientras tanto ninguna otra invitación se decide", async () => {
	let finish: () => void = () => {};
	fakes.acceptInvite.mockReturnValue(
		new Promise<void>((resolve) => {
			finish = resolve;
		}),
	);
	const el = await mount();

	button(el, "Cena", "Accept").click();
	await el.updateComplete;
	expect(button(el, "Cena", "Accept").hasAttribute("disabled")).toBe(true);
	expect(button(el, "Cena", "Decline").hasAttribute("disabled")).toBe(true);
	expect(button(el, "Viaje", "Accept").hasAttribute("disabled")).toBe(false);

	button(el, "Viaje", "Decline").click();
	finish();
	// Let the answer settle first: `updateComplete` alone can be the render
	// from before it, and this would check nothing.
	await new Promise((resolve) => setTimeout(resolve, 0));
	await el.updateComplete;
	// Decided but not yet removed by the watch: still locked, no second submit.
	expect(button(el, "Cena", "Accept").hasAttribute("disabled")).toBe(true);
	button(el, "Cena", "Accept").click();
	expect(fakes.acceptInvite).toHaveBeenCalledTimes(1);
	expect(fakes.declineInvite).not.toHaveBeenCalled();
});

test("tras decidir, los botones siguen bloqueados hasta que la lista deja de mostrar esa invitación", async () => {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	SHARING.watchReceivedInvites.mockImplementation((_uid, next) => {
		push = next;
		next(fakes.invites);
		return () => {};
	});
	const el = await mount();

	button(el, "Cena", "Accept").click();
	await vi.waitFor(() => expect(fakes.acceptInvite).toHaveBeenCalledTimes(1));
	await el.updateComplete;
	expect(button(el, "Cena", "Accept").hasAttribute("disabled")).toBe(true);

	push([invite("inv-2", "Viaje", "editor")]);
	await vi.waitFor(() =>
		expect(button(el, "Viaje", "Accept").hasAttribute("disabled")).toBe(false),
	);
	expect(el.shadowRoot?.textContent).not.toContain("Cena");
});

for (const [label, fake] of [
	["Accept", "acceptInvite"],
	["Decline", "declineInvite"],
] as const) {
	test(`si «${label}» falla, avisa y deja volver a intentarlo`, async () => {
		fakes[fake].mockRejectedValueOnce(new Error("permission-denied"));
		const el = await mount();

		button(el, "Cena", label).click();

		await vi.waitFor(() =>
			expect(alertText(el)).toBe("That did not work. Please try again."),
		);
		expect(button(el, "Cena", label).hasAttribute("disabled")).toBe(false);

		button(el, "Cena", label).click();
		await vi.waitFor(() => expect(alertText(el)).toBe(""));
		expect(fakes[fake]).toHaveBeenCalledTimes(2);
	});
}

test("escucha sólo mientras está en la página y suelta cada escucha una única vez", async () => {
	const stops: ReturnType<typeof vi.fn>[] = [];
	SHARING.watchReceivedInvites.mockImplementation((_uid, next) => {
		next(fakes.invites);
		const stop = vi.fn();
		stops.push(stop);
		return stop;
	});
	// `@consume` fields are plain properties: assigning them does not render.
	async function set(el: PlanuInvitationsInbox, user: SessionUser | null) {
		Object.assign(el, { user });
		el.requestUpdate();
		await el.updateComplete;
	}
	const el = await mount();
	expect(stops).toHaveLength(1);

	el.remove();
	expect(stops[0]).toHaveBeenCalledOnce();

	document.body.append(el);
	await el.updateComplete;
	expect(SHARING.watchReceivedInvites).toHaveBeenCalledTimes(2);
	expect(stops[1]).not.toHaveBeenCalled();

	await set(el, { ...USER, uid: "u3" });
	expect(SHARING.watchReceivedInvites).toHaveBeenLastCalledWith(
		"u3",
		expect.any(Function),
	);
	expect(stops[1]).toHaveBeenCalledOnce();

	await set(el, null);
	expect(stops[2]).toHaveBeenCalledOnce();
	expect(el.shadowRoot?.querySelector("li")).toBeNull();
	expect(SHARING.watchReceivedInvites).toHaveBeenCalledTimes(3);

	el.remove();
	for (const stop of stops) expect(stop).toHaveBeenCalledOnce();
});

// ── GH-791: who, when and where, before accepting ───────────────────────────

/** The text of the invitation whose headline mentions `title`, whitespace folded. */
function itemText(el: PlanuInvitationsInbox, title: string): string {
	const item = [...(el.shadowRoot?.querySelectorAll("li") ?? [])].find((li) =>
		li.textContent?.includes(title),
	);
	return item?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

test("muestra cuándo y dónde es el evento si la invitación lo trae", async () => {
	fakes.invites = [
		{
			...invite("inv-1", "Cabalgata de Reyes", "editor"),
			eventStartDate: new Date(2027, 0, 5, 18, 0),
			eventEndDate: new Date(2027, 0, 5, 21, 0),
			eventAllDay: false,
			eventLocation: "Plaza Mayor",
		},
	];
	const el = await mount();

	const item = [...(el.shadowRoot?.querySelectorAll("li") ?? [])].find((li) =>
		li.textContent?.includes("Cabalgata de Reyes"),
	);
	expect(item?.querySelector("h3")?.textContent?.trim()).toBe(
		"Cabalgata de Reyes",
	);
	const text = itemText(el, "Cabalgata de Reyes");
	expect(text).toContain("Ana");
	expect(text).toMatch(/\b(edit|editor)\b/i);
	expect(text).toContain("Jan 5, 2027");
	expect(text).toContain("6:00");
	expect(text).toContain("Plaza Mayor");
	expect(text.indexOf("Cabalgata de Reyes")).toBeLessThan(text.indexOf("Ana"));
	expect(text.indexOf("Ana")).toBeLessThan(text.indexOf("Jan 5, 2027"));
	expect(text.indexOf("Jan 5, 2027")).toBeLessThan(text.indexOf("Plaza Mayor"));
});

test("un evento de día entero muestra la fecha sin hora", async () => {
	fakes.invites = [
		{
			...invite("inv-1", "Feria"),
			eventStartDate: new Date(2027, 3, 10),
			eventEndDate: new Date(2027, 3, 12),
			eventAllDay: true,
		},
	];
	const el = await mount();

	const text = itemText(el, "Feria");
	expect(text).toContain("Apr 10, 2027 – Apr 12, 2027");
	expect(text).not.toContain("Where");
});

test("sin fecha lo dice con claridad; una invitación antigua, sin datos del evento, también", async () => {
	fakes.invites = [
		{ ...invite("inv-1", "Cena"), eventStartDate: null, eventEndDate: null },
		invite("inv-2", "Viaje"),
	];
	const el = await mount();

	for (const title of ["Cena", "Viaje"]) {
		const text = itemText(el, title);
		expect(text).toContain("No date yet");
		expect(text).not.toContain("Where");
	}
});

test("sin nombre del que invita dice «Someone», nunca un dato que el invitado no pueda leer", async () => {
	fakes.invites = [{ ...invite("inv-1", "Cena"), invitedByName: "" }];
	const el = await mount();

	const item = el.shadowRoot?.querySelector("li");
	expect(item?.querySelector("h3")?.textContent?.trim()).toBe("Cena");
	const text = itemText(el, "Cena");
	expect(text).toContain("Someone");
	expect(text.indexOf("Cena")).toBeLessThan(text.indexOf("Someone"));
});

test("avisa de cuántas invitaciones hay pendientes, para que la lista no diga «no tienes eventos» debajo", async () => {
	const counts: number[] = [];
	document.body.addEventListener("planu-invites-change", (e) =>
		counts.push((e as CustomEvent<{ count: number }>).detail.count),
	);
	let push: (invites: ReceivedInvite[]) => void = () => {};
	SHARING.watchReceivedInvites.mockImplementation((_uid, next) => {
		push = next;
		next(fakes.invites);
		return () => {};
	});
	const el = await mount();
	expect(counts.at(-1)).toBe(2);

	push([]);
	await el.updateComplete;
	expect(counts.at(-1)).toBe(0);
});

// ── GH-804: the inbox page builds on this list ──────────────────────────────

test("no informa de ninguna cuenta hasta que la escucha responde: «no hay nada» sería adivinar", async () => {
	const counts: number[] = [];
	document.body.addEventListener("planu-invites-change", (e) =>
		counts.push((e as CustomEvent<{ count: number }>).detail.count),
	);
	let push: (invites: ReceivedInvite[]) => void = () => {};
	SHARING.watchReceivedInvites.mockImplementation((_uid, next) => {
		push = next;
		return () => {};
	});
	const el = await mount();
	expect(counts).toEqual([]);

	push([]);
	await el.updateComplete;
	expect(counts).toEqual([0]);
});

/** The element focused inside `el`'s shadow root, if any. */
function focusedText(el: PlanuInvitationsInbox): string {
	const active = el.shadowRoot?.activeElement;
	const item = active?.closest("li");
	return `${item?.dataset["invite"] ?? ""}:${active?.textContent?.trim() ?? ""}`;
}

test("al decidir una invitación, el foco pasa a la que ocupa su sitio, o a la anterior", async () => {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	fakes.invites = [
		invite("inv-1", "Cena"),
		invite("inv-2", "Viaje"),
		invite("inv-3", "Feria"),
	];
	SHARING.watchReceivedInvites.mockImplementation((_uid, next) => {
		push = next;
		next(fakes.invites);
		return () => {};
	});
	const el = await mount();

	fakes.acceptInvite.mockImplementationOnce(async () => {
		push([invite("inv-1", "Cena"), invite("inv-3", "Feria")]);
	});
	button(el, "Viaje", "Accept").click();
	await vi.waitFor(() => expect(focusedText(el)).toBe("inv-3:Accept"));

	fakes.declineInvite.mockImplementationOnce(async () => {
		push([invite("inv-1", "Cena")]);
	});
	button(el, "Feria", "Decline").click();
	await vi.waitFor(() => expect(focusedText(el)).toBe("inv-1:Accept"));
});

test("al decidir la última, avisa de que el foco no tiene dónde quedarse para que la página lo recoja", async () => {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	fakes.invites = [invite("inv-1", "Cena")];
	SHARING.watchReceivedInvites.mockImplementation((_uid, next) => {
		push = next;
		next(fakes.invites);
		return () => {};
	});
	const focusOut = vi.fn();
	document.body.addEventListener("planu-invites-focus-out", focusOut);
	const el = await mount();

	fakes.declineInvite.mockImplementationOnce(async () => push([]));
	button(el, "Cena", "Decline").click();

	await vi.waitFor(() => expect(focusOut).toHaveBeenCalledOnce());
	document.body.removeEventListener("planu-invites-focus-out", focusOut);
});

test("si decidir falla, el foco vuelve al botón pulsado y nadie recibe el aviso", async () => {
	fakes.acceptInvite.mockRejectedValueOnce(new Error("permission-denied"));
	const focusOut = vi.fn();
	document.body.addEventListener("planu-invites-focus-out", focusOut);
	const el = await mount();

	button(el, "Cena", "Accept").focus();
	button(el, "Cena", "Accept").click();
	await vi.waitFor(() =>
		expect(alertText(el)).toBe("That did not work. Please try again."),
	);

	await vi.waitFor(() => expect(focusedText(el)).toBe("inv-1:Accept"));
	expect(focusOut).not.toHaveBeenCalled();
	document.body.removeEventListener("planu-invites-focus-out", focusOut);
});
