import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type { ReceivedInvite } from "../../application/ports/sharing.js";
import type { NavigateRequest } from "../navigation.js";
import "./invitations-inbox.js";
import type { PlanuInvitationsInbox } from "./invitations-inbox.js";

const USER: SessionUser = {
	uid: "u2",
	email: "bea@example.com",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const fakes = {
	invites: [] as ReceivedInvite[],
	push: (_invites: ReceivedInvite[]) => {},
	acceptInvite: vi.fn(),
	declineInvite: vi.fn(),
	undoDeclineInvite: vi.fn(),
};

const SHARING = {
	watchReceivedInvites: vi.fn(),
	acceptInvite: fakes.acceptInvite,
	declineInvite: fakes.declineInvite,
	undoDeclineInvite: fakes.undoDeclineInvite,
};

function invite(
	id: string,
	eventTitle: string,
	role: "viewer" | "editor" = "viewer",
): ReceivedInvite {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle,
		inviteeUid: "u2",
		invitedByName: "Ana",
		role,
	};
}

async function mount(): Promise<PlanuInvitationsInbox> {
	const el = document.createElement(
		"planu-invitations-inbox",
	) as PlanuInvitationsInbox;
	Object.assign(el, { sharing: SHARING, user: USER });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function inviteButton(
	el: PlanuInvitationsInbox,
	title: string,
	label: string,
): HTMLElement {
	const item = [...(el.shadowRoot?.querySelectorAll("li") ?? [])].find((li) =>
		li.textContent?.includes(title),
	);
	const found = [
		...(item?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	].find((btn) => btn.textContent?.trim() === label);
	if (!found) throw new Error(`No ${label} button for ${title}`);
	return found;
}

function findOpenEventControl(
	el: PlanuInvitationsInbox,
	eventId: string,
): HTMLElement | null {
	const root = el.shadowRoot;
	if (!root) return null;

	const controls = [
		...root.querySelectorAll<HTMLElement>("wa-button, button, a"),
	];
	return (
		controls.find((ctrl) => {
			if (ctrl.closest("li[data-invite]")) return false;
			const href = ctrl.getAttribute("href") ?? "";
			const text = ctrl.textContent?.trim() ?? "";
			return (
				href.endsWith(`/app/events/${eventId}`) || /\b(open|view)\b/i.test(text)
			);
		}) ?? null
	);
}

function findUndoButton(el: PlanuInvitationsInbox): HTMLElement | null {
	const root = el.shadowRoot;
	if (!root) return null;

	const controls = [...root.querySelectorAll<HTMLElement>("wa-button, button")];
	return (
		controls.find((ctrl) => {
			if (ctrl.closest("li[data-invite]")) return false;
			return /\bundo\b/i.test(ctrl.textContent?.trim() ?? "");
		}) ?? null
	);
}

beforeEach(() => {
	fakes.invites = [invite("inv-1", "Cena"), invite("inv-2", "Viaje", "editor")];
	SHARING.watchReceivedInvites.mockReset().mockImplementation((_uid, next) => {
		fakes.push = next;
		next(fakes.invites);
		return () => {};
	});
	fakes.acceptInvite.mockReset().mockResolvedValue(undefined);
	fakes.declineInvite.mockReset().mockResolvedValue(undefined);
	fakes.undoDeclineInvite.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
	document.body.replaceChildren();
});

test("accepting the last invitation offers to open the event and navigates to it", async () => {
	fakes.invites = [invite("inv-1", "Cena")];
	fakes.acceptInvite.mockImplementationOnce(async () => {
		fakes.push([]);
	});
	const navigations: NavigateRequest[] = [];
	const onNavigate = (e: Event) => {
		navigations.push((e as CustomEvent<NavigateRequest>).detail);
	};
	document.body.addEventListener("planu-navigate", onNavigate);

	const el = await mount();
	inviteButton(el, "Cena", "Accept").click();

	const openControl = await vi.waitFor(() => {
		const found = findOpenEventControl(el, "event-inv-1");
		if (!found) throw new Error("No open-event control yet");
		return found;
	});
	expect(openControl).not.toBeNull();

	openControl.click();
	expect(navigations).toEqual([{ path: "/app/events/event-inv-1" }]);
	document.body.removeEventListener("planu-navigate", onNavigate);
});

test("accepting one of several invitations offers to open that specific event", async () => {
	fakes.acceptInvite.mockImplementationOnce(async () => {
		fakes.push([invite("inv-1", "Cena")]);
	});
	const navigations: NavigateRequest[] = [];
	const onNavigate = (e: Event) => {
		navigations.push((e as CustomEvent<NavigateRequest>).detail);
	};
	document.body.addEventListener("planu-navigate", onNavigate);

	const el = await mount();
	inviteButton(el, "Viaje", "Accept").click();

	const openControl = await vi.waitFor(() => {
		const found = findOpenEventControl(el, "event-inv-2");
		if (!found) throw new Error("No open-event control yet");
		return found;
	});
	expect(openControl).not.toBeNull();

	openControl.click();
	expect(navigations).toEqual([{ path: "/app/events/event-inv-2" }]);
	document.body.removeEventListener("planu-navigate", onNavigate);
});

test("declining an invitation offers to undo it, restoring the invitation via undoDeclineInvite", async () => {
	const cena = invite("inv-1", "Cena");
	fakes.invites = [cena];
	fakes.declineInvite.mockImplementationOnce(async () => {
		fakes.push([]);
	});
	fakes.undoDeclineInvite.mockImplementationOnce(async () => {
		fakes.push([cena]);
	});

	const el = await mount();
	inviteButton(el, "Cena", "Decline").click();

	const undo = await vi.waitFor(() => {
		const found = findUndoButton(el);
		if (!found) throw new Error("No undo button yet");
		return found;
	});
	expect(undo).not.toBeNull();

	undo.click();
	await vi.waitFor(() =>
		expect(fakes.undoDeclineInvite).toHaveBeenCalledWith("inv-1"),
	);
	await vi.waitFor(() => expect(findUndoButton(el)).toBeNull());
	expect(el.shadowRoot?.textContent).toContain("Cena");
});

test("if undoing a decline fails, an alert is shown and Undo stays available to retry", async () => {
	const cena = invite("inv-1", "Cena");
	fakes.invites = [cena];
	fakes.declineInvite.mockImplementationOnce(async () => {
		fakes.push([]);
	});
	fakes.undoDeclineInvite
		.mockRejectedValueOnce(new Error("permission-denied"))
		.mockImplementationOnce(async () => {
			fakes.push([cena]);
		});

	const el = await mount();
	inviteButton(el, "Cena", "Decline").click();

	const undo = await vi.waitFor(() => {
		const found = findUndoButton(el);
		if (!found) throw new Error("No undo button yet");
		return found;
	});
	undo.click();

	await vi.waitFor(() => {
		const alert = el.shadowRoot?.querySelector('[role="alert"]');
		expect(alert?.textContent?.trim()).toBeTruthy();
	});
	const retryUndo = findUndoButton(el);
	expect(retryUndo).not.toBeNull();
	expect(retryUndo?.hasAttribute("disabled")).toBe(false);

	retryUndo?.click();
	await vi.waitFor(() =>
		expect(fakes.undoDeclineInvite).toHaveBeenCalledTimes(2),
	);
	await vi.waitFor(() => expect(findUndoButton(el)).toBeNull());
});

test("declining after accepting replaces the open-event offer with Undo for the declined invitation", async () => {
	fakes.acceptInvite.mockImplementationOnce(async () => {
		fakes.push([invite("inv-2", "Viaje", "editor")]);
	});
	fakes.declineInvite.mockImplementationOnce(async () => {
		fakes.push([]);
	});

	const el = await mount();
	inviteButton(el, "Cena", "Accept").click();
	await vi.waitFor(() =>
		expect(findOpenEventControl(el, "event-inv-1")).not.toBeNull(),
	);

	inviteButton(el, "Viaje", "Decline").click();
	const undo = await vi.waitFor(() => {
		const found = findUndoButton(el);
		if (!found) throw new Error("No undo button yet");
		return found;
	});
	expect(findOpenEventControl(el, "event-inv-1")).toBeNull();

	undo.click();
	await vi.waitFor(() =>
		expect(fakes.undoDeclineInvite).toHaveBeenCalledWith("inv-2"),
	);
});
