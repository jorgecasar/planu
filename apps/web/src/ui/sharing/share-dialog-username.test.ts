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
	type?: string;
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
			throw new Error("Invite form not rendered yet");
		}
	});
	await dialog.updateComplete;
	return { host, dialog };
}

function getInviteControls(dialog: PlanuShareDialog) {
	const root = dialog.shadowRoot;
	if (!root) throw new Error("Dialog has no shadow root");
	const form = root.querySelector<HTMLFormElement>("form");
	const input = form?.querySelector<WaInputElement>("wa-input");
	const select = form?.querySelector<WaSelectElement>("wa-select");
	const submit = form?.querySelector<WaButtonElement>(
		'wa-button[type="submit"], button[type="submit"]',
	);
	if (!form || !input || !select || !submit) {
		throw new Error("Unified invite form controls are incomplete");
	}
	return { form, input, select, submit };
}

async function submitInvitee(
	dialog: PlanuShareDialog,
	value: string,
	role?: "viewer" | "editor",
): Promise<void> {
	const { form, input, select } = getInviteControls(dialog);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await input.updateComplete;

	if (role) {
		select.value = role;
		select.dispatchEvent(
			new Event("change", { bubbles: true, composed: true }),
		);
		await select.updateComplete;
	}

	await dialog.updateComplete;
	form.requestSubmit();
	await dialog.updateComplete;
}

function findStatusText(dialog: PlanuShareDialog): string {
	return [
		...(dialog.shadowRoot?.querySelectorAll<HTMLElement>('[role="status"]') ??
			[]),
	]
		.map((node) => node.textContent?.trim() ?? "")
		.filter(Boolean)
		.join(" ");
}

function findFormAlertText(dialog: PlanuShareDialog): string {
	const form = dialog.shadowRoot?.querySelector("form");
	const formAlert = form
		?.querySelector<HTMLElement>('[role="alert"]')
		?.textContent?.trim();
	if (formAlert) return formAlert;
	return (
		dialog.shadowRoot
			?.querySelector<HTMLElement>('wa-callout[variant="danger"][role="alert"]')
			?.textContent?.trim() ?? ""
	);
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("uses a single unified invite form instead of a separate username widget", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);

	expect(dialog.shadowRoot?.querySelector("planu-username-invite")).toBeNull();
	expect(dialog.shadowRoot?.querySelectorAll("form")).toHaveLength(1);

	const { form, input, select, submit } = getInviteControls(dialog);
	await input.updateComplete;
	await select.updateComplete;

	expect(form.querySelectorAll("wa-input")).toHaveLength(1);
	expect(form.querySelectorAll("wa-select")).toHaveLength(1);
	expect(
		form.querySelectorAll('wa-button[type="submit"], button[type="submit"]'),
	).toHaveLength(1);
	expect(input.getAttribute("type")).not.toBe("email");

	const options = [...select.querySelectorAll("wa-option")].map((option) => ({
		value: option.getAttribute("value"),
		text: option.textContent?.trim(),
	}));
	expect(options).toEqual([
		{ value: "viewer", text: "Can view" },
		{ value: "editor", text: "Can edit" },
	]);
	expect(select.value).toBe("viewer");
	expect(submit.textContent?.trim()).toBe("Invite");
});

test('invites by username with the chosen role, trimming whitespace and dropping a leading "@", without calling email APIs', async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);

	await submitInvitee(dialog, "  @ana.perez  ", "editor");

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

	await submitInvitee(dialog, "bea");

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

test('does not send anything when the input is empty, whitespace, or only "@"', async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);

	await submitInvitee(dialog, "");
	await submitInvitee(dialog, "   ");
	await submitInvitee(dialog, " @ ");

	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
	expect(sharing.findUserByEmail).not.toHaveBeenCalled();
	expect(sharing.inviteToEvent).not.toHaveBeenCalled();
	expect(sharing.offerInviteByEmail).not.toHaveBeenCalled();
});

test("keeps email invitations working in the same unified form", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);

	await submitInvitee(dialog, "bea@example.com");

	await vi.waitFor(() => {
		if (sharing.offerInviteByEmail.mock.calls.length === 0) {
			throw new Error("offerInviteByEmail not called yet");
		}
	});
	expect(sharing.findUserByEmail).toHaveBeenCalledWith("bea@example.com");
	expect(sharing.offerInviteByEmail).toHaveBeenCalledTimes(1);
	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
});

test("announces a successful username invitation, clears the field and reloads the access list", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing);

	await submitInvitee(dialog, "@ana");

	const statusText = await vi.waitFor(() => {
		const text = findStatusText(dialog);
		if (!text) throw new Error("No success announcement yet");
		return text;
	});
	await vi.waitFor(() => {
		if (sharing.listPendingInvites.mock.calls.length < 2) {
			throw new Error("Access list not reloaded yet");
		}
	});

	const { input } = getInviteControls(dialog);
	expect(input.value).toBe("");
	expect(statusText).not.toMatch(/\bevent\b/i);
	expect(findFormAlertText(dialog)).toBe("");
	expect(sharing.listPendingInvites.mock.calls.length).toBeGreaterThanOrEqual(
		2,
	);
});

test("explains each username refusal with a distinct message and keeps what was typed", async () => {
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

		await submitInvitee(dialog, "@somebody");

		const alertText = await vi.waitFor(() => {
			const text = findFormAlertText(dialog);
			if (!text) throw new Error(`No alert shown for ${kind}`);
			return text;
		});

		const { input } = getInviteControls(dialog);
		expect(alertText.length).toBeGreaterThan(0);
		expect(alertText).not.toMatch(/\bevent\b/i);
		expect(input.value).toBe("@somebody");
		expect(sharing.listPendingInvites).toHaveBeenCalledTimes(1);
		messages.push(alertText);
	}

	expect(new Set(messages).size).toBe(refusals.length);
});

test("shows a failure when inviteByUsername rejects and keeps what was typed", async () => {
	const sharing = fakeSharing({
		inviteByUsername: vi.fn(async () => {
			throw new Error("network");
		}),
	});
	const { dialog } = await openDialog(sharing);

	await submitInvitee(dialog, "@ana");

	const alertText = await vi.waitFor(() => {
		const text = findFormAlertText(dialog);
		if (!text) throw new Error("No failure alert shown yet");
		return text;
	});

	const { input, submit } = getInviteControls(dialog);
	expect(alertText.length).toBeGreaterThan(0);
	expect(alertText).not.toMatch(/\bevent\b/i);
	expect(input.value).toBe("@ana");
	expect(isDisabled(submit)).toBe(false);
});

test("cannot send while offline", async () => {
	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing, { connectivity: OFFLINE });

	const { submit } = getInviteControls(dialog);
	expect(isDisabled(submit)).toBe(true);

	await submitInvitee(dialog, "ana");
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

	await submitInvitee(dialog, "ana");
	await vi.waitFor(() => {
		const { submit } = getInviteControls(dialog);
		const loading =
			submit.hasAttribute("loading") ||
			Boolean((submit as { loading?: boolean }).loading);
		if (!loading) throw new Error("Submit button not loading yet");
	});

	const { submit } = getInviteControls(dialog);
	const loadingWhilePending =
		submit.hasAttribute("loading") ||
		Boolean((submit as { loading?: boolean }).loading);
	expect(loadingWhilePending).toBe(true);

	await submitInvitee(dialog, "ana");
	expect(sharing.inviteByUsername).toHaveBeenCalledTimes(1);

	resolveInvite({ kind: "ok" });
	await vi.waitFor(() => {
		const controls = getInviteControls(dialog);
		const loading =
			controls.submit.hasAttribute("loading") ||
			Boolean((controls.submit as { loading?: boolean }).loading);
		if (loading) {
			throw new Error("Submit button still loading");
		}
	});
	const loadingAfter =
		getInviteControls(dialog).submit.hasAttribute("loading") ||
		Boolean(
			(getInviteControls(dialog).submit as { loading?: boolean }).loading,
		);
	expect(loadingAfter).toBe(false);
});

test("cannot send by username when the plan has reached the guest limit", async () => {
	const guests = Array.from({ length: 20 }, (_, index) => `guest-${index}`);
	const fullEvent = {
		...EVENT,
		memberIds: [OWNER.uid, ...guests],
	} as unknown as StoredEvent;

	const sharing = fakeSharing();
	const { dialog } = await openDialog(sharing, { event: fullEvent });

	await submitInvitee(dialog, "ana");

	const { submit } = getInviteControls(dialog);
	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
	expect(isDisabled(submit) || findFormAlertText(dialog).length > 0).toBe(true);
});

test("cannot send by username when members plus pending invitations reach the guest limit", async () => {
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

	await vi.waitFor(() => {
		if (!dialog.shadowRoot?.querySelector("wa-dropdown")) {
			throw new Error("Pending invite row not rendered yet");
		}
	});

	await submitInvitee(dialog, "ana");

	const { submit } = getInviteControls(dialog);
	expect(sharing.inviteByUsername).not.toHaveBeenCalled();
	expect(isDisabled(submit) || findFormAlertText(dialog).length > 0).toBe(true);
});
