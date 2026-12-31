import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type PendingInviteSummary,
	type SharingPort,
	sharingContext,
	type UsernameInvite,
} from "../../application/ports/sharing.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type { StoredEvent } from "../../domain/event.js";
import "./share-dialog.js";
import type { PlanuShareDialog } from "./share-dialog.js";

const OWNER = {
	uid: "owner-uid",
	email: "owner@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
} satisfies SessionUser;

const EVENT = {
	id: "event-1",
	title: "Concert",
	userId: OWNER.uid,
	memberIds: [OWNER.uid],
	roles: {},
	allDay: true,
	tags: [],
} as unknown as StoredEvent;

const ONLINE: Connectivity = {
	online: () => true,
	subscribe: () => () => {},
};

const OFFLINE: Connectivity = {
	online: () => false,
	subscribe: () => () => {},
};

type WaInputElement = HTMLElement & {
	value: string;
	label?: string;
	updateComplete: Promise<unknown>;
};

type WaSelectElement = HTMLElement & {
	value: string;
	updateComplete: Promise<unknown>;
};

type WaButtonElement = HTMLElement & {
	disabled?: boolean;
	updateComplete?: Promise<unknown>;
};

type LitWidget = HTMLElement & {
	updateComplete?: Promise<unknown>;
};

function fakeSharing(
	overrides: {
		inviteByUsername?: ReturnType<typeof vi.fn>;
		listPendingInvites?: () => Promise<PendingInviteSummary[]>;
	} = {},
) {
	return {
		inviteByUsername:
			overrides.inviteByUsername ??
			vi.fn(async (): Promise<UsernameInvite> => ({ kind: "ok" })),
		findUserByEmail: vi.fn(async () => null),
		findProfiles: vi.fn(async () => new Map()),
		listPendingInvites: vi.fn(overrides.listPendingInvites ?? (async () => [])),
		listEmailOffers: vi.fn(async () => []),
		revokeEmailOffer: vi.fn(async () => undefined),
		revokeInvite: vi.fn(async () => undefined),
		inviteToEvent: vi.fn(async () => undefined),
		offerInviteByEmail: vi.fn(async () => undefined),
		updateEventMembership: vi.fn(async () => undefined),
		restoreAccessOffer: vi.fn(async () => undefined),
		getShareLinkStatus: vi.fn(async () => ({ active: false })),
		createShareLink: vi.fn(async () => ({
			value: "MARKER_LINK_HU1288",
			expiresAt: "2027-02-01T00:00:00Z",
		})),
		revokeShareLink: vi.fn(async () => ({ revoked: true })),
	};
}

function rootOf(el: Element): ParentNode {
	return el.shadowRoot ?? el;
}

function isDisabled(button: WaButtonElement): boolean {
	return button.hasAttribute("disabled") || Boolean(button.disabled);
}

async function openDialog(
	sharing: ReturnType<typeof fakeSharing>,
	options: {
		event?: StoredEvent;
		connectivity?: Connectivity;
	} = {},
) {
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: OWNER });
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: sharing as unknown as SharingPort,
	});
	document.body.append(host);

	const dialog = document.createElement(
		"planu-share-dialog",
	) as PlanuShareDialog;
	dialog.event = options.event ?? EVENT;
	dialog.connectivity = options.connectivity ?? ONLINE;
	dialog.open = true;
	host.append(dialog);

	await vi.waitFor(() => {
		if (sharing.listPendingInvites.mock.calls.length === 0) {
			throw new Error("Dialog has not loaded pending invites yet");
		}
		if (!dialog.shadowRoot?.querySelector("form")) {
			throw new Error("Email form not rendered yet");
		}
	});
	await dialog.updateComplete;
	return { host, dialog };
}

async function waitForWidget(dialog: PlanuShareDialog): Promise<LitWidget> {
	const widget = await vi.waitFor(() => {
		const found = dialog.shadowRoot?.querySelector<LitWidget>(
			"planu-username-invite",
		);
		if (!found) throw new Error("planu-username-invite not rendered yet");
		if (!rootOf(found).querySelector("form")) {
			throw new Error("planu-username-invite form not rendered yet");
		}
		return found;
	});
	await widget.updateComplete;
	return widget;
}

function getUsernameControls(widget: LitWidget) {
	const root = rootOf(widget);
	const form = root.querySelector<HTMLFormElement>("form");
	const input = root.querySelector<WaInputElement>("wa-input");
	const select = root.querySelector<WaSelectElement>("wa-select");
	const submit = root.querySelector<WaButtonElement>(
		'wa-button[type="submit"], button[type="submit"]',
	);
	if (!form || !input || !select || !submit) {
		throw new Error("Username invite form controls are incomplete");
	}
	return { form, input, select, submit };
}

async function submitUsername(
	widget: LitWidget,
	username: string,
	role?: "viewer" | "editor",
): Promise<void> {
	const { form, input, select } = getUsernameControls(widget);
	input.value = username;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await input.updateComplete;

	if (role) {
		select.value = role;
		select.dispatchEvent(
			new Event("change", { bubbles: true, composed: true }),
		);
		await select.updateComplete;
	}

	await widget.updateComplete;
	form.requestSubmit();
	await widget.updateComplete;
}

function findStatusText(dialog: PlanuShareDialog, widget: LitWidget): string {
	const widgetStatuses = [
		...rootOf(widget).querySelectorAll<HTMLElement>('[role="status"]'),
	];
	const dialogStatuses = [
		...(dialog.shadowRoot?.querySelectorAll<HTMLElement>('[role="status"]') ??
			[]),
	];
	return [...widgetStatuses, ...dialogStatuses]
		.map((node) => node.textContent?.trim() ?? "")
		.filter(Boolean)
		.join(" ");
}

function findWidgetAlertText(widget: LitWidget): string {
	return (
		rootOf(widget)
			.querySelector<HTMLElement>('[role="alert"]')
			?.textContent?.trim() ?? ""
	);
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("renders the username invite component below the email form", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);

	const widget = dialog.shadowRoot?.querySelector<LitWidget>(
		"planu-username-invite",
	);
	expect(widget).not.toBeNull();
	expect(customElements.get("planu-username-invite")).toBeDefined();

	const ready = await waitForWidget(dialog);
	const emailForm = dialog.shadowRoot?.querySelector("form");
	expect(emailForm).not.toBeNull();
	expect(
		(emailForm?.compareDocumentPosition(ready) ?? 0) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();

	const { input, select, submit } = getUsernameControls(ready);
	await input.updateComplete;
	await select.updateComplete;
	expect(input.label ?? input.getAttribute("label")).toBe("Invite by username");

	const options = [...select.querySelectorAll("wa-option")].map((option) =>
		option.getAttribute("value"),
	);
	expect(options).toEqual(["viewer", "editor"]);
	expect(select.value).toBe("viewer");
	expect(submit.textContent?.trim()).toBeTruthy();
	expect(rootOf(ready).textContent ?? "").not.toMatch(/\bevent\b/i);
});

test('invites by username with the chosen role, trimming whitespace and dropping a leading "@", without calling email APIs', async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);
	const widget = await waitForWidget(dialog);

	await submitUsername(widget, "  @ana.perez  ", "editor");

	await vi.waitFor(() => {
		if (sharing.inviteByUsername.mock.calls.length === 0) {
			throw new Error("inviteByUsername not called yet");
		}
	});
	expect(sharing.inviteByUsername).toHaveBeenCalledTimes(1);
	expect(sharing.inviteByUsername).toHaveBeenCalledWith(
		"event-1",
		"ana.perez",
		"editor",
	);
	expect(sharing.findUserByEmail).not.toHaveBeenCalled();
	expect(sharing.inviteToEvent).not.toHaveBeenCalled();
	expect(sharing.offerInviteByEmail).not.toHaveBeenCalled();
});

test("defaults to the viewer role when inviting by username", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);
	const widget = await waitForWidget(dialog);

	await submitUsername(widget, "bea");

	await vi.waitFor(() => {
		if (sharing.inviteByUsername.mock.calls.length === 0) {
			throw new Error("inviteByUsername not called yet");
		}
	});
	expect(sharing.inviteByUsername).toHaveBeenCalledWith(
		"event-1",
		"bea",
		"viewer",
	);
});

test('does not send anything when the username input is empty, whitespace, or only "@"', async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);
	const widget = await waitForWidget(dialog);

	await submitUsername(widget, "");
	await submitUsername(widget, "   ");
	await submitUsername(widget, " @ ");

	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
});

test("keeps email invitations working alongside username invitations", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);

	const emailInput =
		dialog.shadowRoot?.querySelector<WaInputElement>("[name=email]");
	expect(emailInput).not.toBeNull();
	if (emailInput) {
		emailInput.value = "bea@example.com";
		await emailInput.updateComplete;
	}
	dialog.shadowRoot?.querySelector("form")?.requestSubmit();

	await vi.waitFor(() => {
		if (sharing.offerInviteByEmail.mock.calls.length === 0) {
			throw new Error("offerInviteByEmail not called yet");
		}
	});
	expect(sharing.findUserByEmail).toHaveBeenCalledWith("bea@example.com");
	expect(sharing.offerInviteByEmail).toHaveBeenCalledTimes(1);
	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
});

test("announces a successful invitation, clears the username field and reloads the access list", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);
	const widget = await waitForWidget(dialog);

	await submitUsername(widget, "@ana");

	const statusText = await vi.waitFor(() => {
		const text = findStatusText(dialog, widget);
		if (!text) throw new Error("No success announcement yet");
		return text;
	});
	await vi.waitFor(() => {
		if (sharing.listPendingInvites.mock.calls.length < 2) {
			throw new Error("Access list not reloaded yet");
		}
	});

	const { input } = getUsernameControls(widget);
	expect(input.value).toBe("");
	expect(statusText).not.toMatch(/\bevent\b/i);
	expect(findWidgetAlertText(widget)).toBe("");
	expect(sharing.listPendingInvites.mock.calls.length).toBeGreaterThanOrEqual(
		2,
	);
});

test("explains each refusal next to the username field with a distinct message and keeps what was typed", async () => {
	const refusals = [
		"not-found",
		"has-access",
		"daily-limit",
		"invalid",
	] as const;
	const messages: string[] = [];

	for (const kind of refusals) {
		document.body.replaceChildren();
		const sharing = fakeSharing({
			inviteByUsername: vi.fn(async () => ({ kind })),
		});
		const { dialog } = await openDialog(sharing);
		const widget = await waitForWidget(dialog);

		await submitUsername(widget, "@somebody");

		const alertText = await vi.waitFor(() => {
			const text = findWidgetAlertText(widget);
			if (!text) throw new Error(`No alert shown for ${kind}`);
			return text;
		});

		const { input } = getUsernameControls(widget);
		expect(alertText.length).toBeGreaterThan(0);
		expect(alertText).not.toMatch(/\bevent\b/i);
		expect(input.value).toBe("@somebody");
		expect(sharing.listPendingInvites).toHaveBeenCalledTimes(1);
		messages.push(alertText);
	}

	expect(new Set(messages).size).toBe(refusals.length);
});

test("shows a failure next to the username field when inviteByUsername rejects and keeps what was typed", async () => {
	const sharing = fakeSharing({
		inviteByUsername: vi.fn(async () => {
			throw new Error("network");
		}),
	});
	const { dialog } = await openDialog(sharing);
	const widget = await waitForWidget(dialog);

	await submitUsername(widget, "@ana");

	const alertText = await vi.waitFor(() => {
		const text = findWidgetAlertText(widget);
		if (!text) throw new Error("No failure alert shown yet");
		return text;
	});

	const { input, submit } = getUsernameControls(widget);
	expect(alertText.length).toBeGreaterThan(0);
	expect(alertText).not.toMatch(/\bevent\b/i);
	expect(input.value).toBe("@ana");
	expect(isDisabled(submit)).toBe(false);
});

test("cannot send while offline", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing, { connectivity: OFFLINE });
	const widget = await waitForWidget(dialog);

	const { submit } = getUsernameControls(widget);
	expect(isDisabled(submit)).toBe(true);

	await submitUsername(widget, "ana");
	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
});

test("cannot send again while a username invitation is in flight", async () => {
	let resolveInvite!: (value: UsernameInvite) => void;
	const pending = new Promise<UsernameInvite>((resolve) => {
		resolveInvite = resolve;
	});
	const sharing = fakeSharing({
		inviteByUsername: vi.fn(() => pending),
	});
	const { dialog } = await openDialog(sharing);
	const widget = await waitForWidget(dialog);

	await submitUsername(widget, "ana");
	await vi.waitFor(() => {
		const { submit } = getUsernameControls(widget);
		if (!isDisabled(submit)) throw new Error("Submit button not disabled yet");
	});

	const { submit } = getUsernameControls(widget);
	expect(isDisabled(submit)).toBe(true);

	await submitUsername(widget, "ana");
	expect(sharing.inviteByUsername).toHaveBeenCalledTimes(1);

	resolveInvite({ kind: "ok" });
	await vi.waitFor(() => {
		const controls = getUsernameControls(widget);
		if (isDisabled(controls.submit)) {
			throw new Error("Submit button not re-enabled yet");
		}
	});
	expect(isDisabled(getUsernameControls(widget).submit)).toBe(false);
});

test("cannot send when the plan has reached the guest limit", async () => {
	const guests = Array.from({ length: 20 }, (_, index) => `guest-${index}`);
	const fullEvent = {
		...EVENT,
		memberIds: [OWNER.uid, ...guests],
	} as unknown as StoredEvent;

	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing, { event: fullEvent });
	const widget = await waitForWidget(dialog);

	const { submit } = getUsernameControls(widget);
	expect(isDisabled(submit)).toBe(true);

	await submitUsername(widget, "ana");
	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
});

test("cannot send when members plus pending invitations reach the guest limit", async () => {
	const guests = Array.from({ length: 19 }, (_, index) => `guest-${index}`);
	const nearlyFullEvent = {
		...EVENT,
		memberIds: [OWNER.uid, ...guests],
	} as unknown as StoredEvent;

	const sharing = fakeSharing({
		listPendingInvites: async () => [
			{
				id: "invite-1",
				eventId: EVENT.id,
				inviteeUid: "pending-uid",
				inviteeEmail: "pending@example.com",
				role: "viewer",
			},
		],
	});
	const { dialog } = await openDialog(sharing, { event: nearlyFullEvent });
	const widget = await waitForWidget(dialog);

	await vi.waitFor(() => {
		const { submit } = getUsernameControls(widget);
		if (!isDisabled(submit)) {
			throw new Error("Submit button not disabled at combined capacity yet");
		}
	});
	expect(isDisabled(getUsernameControls(widget).submit)).toBe(true);

	await submitUsername(widget, "ana");
	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
});
