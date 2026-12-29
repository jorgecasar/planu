import { afterEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type { DirectoryEntry } from "../../application/ports/sharing.js";
import type { StoredEvent } from "../../domain/event.js";
import "./share-dialog.js";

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

/** Sentinel link values the assertions check for; never a real secret. */
const MARKER_LINK_HU988 = "MARKER_LINK_HU988";
const MARKER_LINK_NEW_HU988 = "MARKER_LINK_NEW_HU988";

function fakeSharing(
	found: () => Promise<DirectoryEntry | null> = async () => null,
) {
	return {
		findUserByEmail: vi.fn(found),
		findProfiles: vi.fn().mockResolvedValue(new Map()),
		listPendingInvites: vi.fn().mockResolvedValue([]),
		listEmailOffers: vi.fn().mockResolvedValue([]),
		revokeEmailOffer: vi.fn().mockResolvedValue(undefined),
		revokeInvite: vi.fn().mockResolvedValue(undefined),
		inviteToEvent: vi.fn().mockResolvedValue(undefined),
		offerInviteByEmail: vi.fn().mockResolvedValue(undefined),
		updateEventMembership: vi.fn().mockResolvedValue(undefined),
		restoreAccessOffer: vi.fn().mockResolvedValue(undefined),
		getShareLinkStatus: vi.fn().mockResolvedValue({ active: false }),
		createShareLink: vi.fn().mockResolvedValue({
			value: MARKER_LINK_HU988,
			expiresAt: "2027-02-01T00:00:00Z",
		}),
		revokeShareLink: vi.fn().mockResolvedValue({ revoked: true }),
	};
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

/** Mounts the open dialog and waits for the link status to be loaded. */
function mountLinkDialog(
	sharing: ReturnType<typeof fakeSharing>,
	event = EVENT,
) {
	const el = document.createElement("planu-share-dialog");
	Object.assign(el, { user: OWNER, sharing, event, open: true });
	document.body.append(el);
	return vi
		.waitFor(() =>
			expect(sharing.getShareLinkStatus).toHaveBeenCalledWith(event.id),
		)
		.then(() => el);
}

const button = (el: HTMLElement, action: string) =>
	vi.waitFor(() => {
		const found = el.shadowRoot?.querySelector<HTMLElement>(
			`[data-action=${action}]`,
		);
		if (!found) throw new Error(`No ${action} button yet`);
		return found;
	});

test("the link status is loaded when the dialog opens", async () => {
	const sharing = fakeSharing();
	await mountLinkDialog(sharing);

	expect(sharing.getShareLinkStatus).toHaveBeenCalledTimes(1);
	expect(sharing.getShareLinkStatus).toHaveBeenCalledWith("event-1");
});

test("an inactive link offers to activate it and shows no link value", async () => {
	const sharing = fakeSharing();
	const el = await mountLinkDialog(sharing);

	const activate = await button(el, "activate-link");
	expect(activate.textContent?.trim()).toBe("Activate link");
	expect(el.shadowRoot?.querySelector("[data-action=copy-link]")).toBeNull();
	expect(el.shadowRoot?.querySelector("[data-action=revoke-link]")).toBeNull();
	expect(el.shadowRoot?.textContent).not.toContain(MARKER_LINK_HU988);
});

test("activating creates the link, shows it and copies it", async () => {
	const writeText = vi
		.spyOn(navigator.clipboard, "writeText")
		.mockResolvedValue();
	const sharing = fakeSharing();
	const el = await mountLinkDialog(sharing);

	(await button(el, "activate-link")).click();

	await vi.waitFor(() =>
		expect(sharing.createShareLink).toHaveBeenCalledWith("event-1"),
	);
	await vi.waitFor(() =>
		expect(writeText).toHaveBeenCalledWith(MARKER_LINK_HU988),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.textContent).toContain("Link copied."),
	);
	expect(el.shadowRoot?.textContent).toContain(MARKER_LINK_HU988);
	expect(
		el.shadowRoot?.querySelector("[data-action=copy-link]"),
	).not.toBeNull();
	expect(
		el.shadowRoot?.querySelector("[data-action=regenerate-link]"),
	).not.toBeNull();
	expect(
		el.shadowRoot?.querySelector("[data-action=revoke-link]"),
	).not.toBeNull();
});

test("an active link shows copy, regenerate and revoke", async () => {
	const sharing = fakeSharing();
	const el = await mountLinkDialog(sharing);
	(await button(el, "activate-link")).click();

	await vi.waitFor(() => expect(sharing.createShareLink).toHaveBeenCalled());

	const copy = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-action=copy-link]",
	);
	const regenerate = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-action=regenerate-link]",
	);
	const revoke = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-action=revoke-link]",
	);
	expect(copy?.textContent?.trim()).toBe("Copy link");
	expect(regenerate?.textContent?.trim()).toBe("Regenerate link");
	expect(revoke?.textContent?.trim()).toBe("Revoke link");
});

test("copying an active link writes it to the clipboard", async () => {
	const writeText = vi
		.spyOn(navigator.clipboard, "writeText")
		.mockResolvedValue();
	const sharing = fakeSharing();
	const el = await mountLinkDialog(sharing);
	(await button(el, "activate-link")).click();
	await vi.waitFor(() => expect(sharing.createShareLink).toHaveBeenCalled());

	const copy = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-action=copy-link]",
	);
	expect(copy).not.toBeNull();
	copy?.click();

	await vi.waitFor(() =>
		expect(writeText).toHaveBeenCalledWith(MARKER_LINK_HU988),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.textContent).toContain("Link copied."),
	);
});

test("regenerating creates a new link and copies it", async () => {
	const writeText = vi
		.spyOn(navigator.clipboard, "writeText")
		.mockResolvedValue();
	const sharing = fakeSharing();
	sharing.createShareLink
		.mockResolvedValueOnce({
			value: MARKER_LINK_HU988,
			expiresAt: "2027-02-01T00:00:00Z",
		})
		.mockResolvedValueOnce({
			value: MARKER_LINK_NEW_HU988,
			expiresAt: "2027-03-01T00:00:00Z",
		});
	const el = await mountLinkDialog(sharing);
	(await button(el, "activate-link")).click();
	await vi.waitFor(() =>
		expect(writeText).toHaveBeenCalledWith(MARKER_LINK_HU988),
	);

	const regenerate = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-action=regenerate-link]",
	);
	expect(regenerate).not.toBeNull();
	regenerate?.click();

	await vi.waitFor(() =>
		expect(sharing.createShareLink).toHaveBeenCalledTimes(2),
	);
	await vi.waitFor(() =>
		expect(writeText).toHaveBeenCalledWith(MARKER_LINK_NEW_HU988),
	);
	expect(el.shadowRoot?.textContent).toContain(MARKER_LINK_NEW_HU988);
	expect(el.shadowRoot?.textContent).toContain("Link copied.");
});

test("revoking shows the warning and deactivates the link", async () => {
	const sharing = fakeSharing();
	const el = await mountLinkDialog(sharing);
	(await button(el, "activate-link")).click();
	await vi.waitFor(() => expect(sharing.createShareLink).toHaveBeenCalled());

	(await button(el, "revoke-link")).click();

	await vi.waitFor(() =>
		expect(sharing.revokeShareLink).toHaveBeenCalledWith("event-1"),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.textContent).toContain(
			"Revoking the link won't remove people who already joined.",
		),
	);
	await vi.waitFor(() =>
		expect(
			el.shadowRoot?.querySelector("[data-action=activate-link]"),
		).not.toBeNull(),
	);
	expect(el.shadowRoot?.querySelector("[data-action=revoke-link]")).toBeNull();
	expect(el.shadowRoot?.textContent).not.toContain(MARKER_LINK_HU988);
});

test("the warning says revoking does not remove people who already joined", async () => {
	const sharing = fakeSharing();
	const el = await mountLinkDialog(sharing);
	(await button(el, "activate-link")).click();
	await vi.waitFor(() => expect(sharing.createShareLink).toHaveBeenCalled());

	(await button(el, "revoke-link")).click();

	await vi.waitFor(() => expect(sharing.revokeShareLink).toHaveBeenCalled());
	expect(
		el.shadowRoot?.textContent?.match(
			/revoking the link won't remove people who already joined/i,
		),
	).not.toBeNull();
});

test("activating a link that fails shows the error and keeps it inactive", async () => {
	const sharing = fakeSharing();
	sharing.createShareLink.mockRejectedValue(new Error("denied"));
	const el = await mountLinkDialog(sharing);

	(await button(el, "activate-link")).click();

	await vi.waitFor(() =>
		expect(sharing.createShareLink).toHaveBeenCalledWith("event-1"),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.textContent).toContain(
			"The link could not be activated.",
		),
	);
	expect(
		el.shadowRoot?.querySelector("[data-action=activate-link]"),
	).not.toBeNull();
});

test("revoking a link that fails shows the error and keeps it active", async () => {
	const sharing = fakeSharing();
	sharing.revokeShareLink.mockRejectedValue(new Error("denied"));
	const el = await mountLinkDialog(sharing);
	(await button(el, "activate-link")).click();
	await vi.waitFor(() => expect(sharing.createShareLink).toHaveBeenCalled());

	(await button(el, "revoke-link")).click();

	await vi.waitFor(() =>
		expect(sharing.revokeShareLink).toHaveBeenCalledWith("event-1"),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.textContent).toContain(
			"The link could not be revoked.",
		),
	);
	expect(
		el.shadowRoot?.querySelector("[data-action=revoke-link]"),
	).not.toBeNull();
});

test("the link section is not offered to someone who cannot manage members", async () => {
	const sharing = fakeSharing();
	const guest = { ...OWNER, uid: "guest-uid" };
	const el = document.createElement("planu-share-dialog");
	Object.assign(el, { user: guest, sharing, event: EVENT, open: true });
	document.body.append(el);

	await vi.waitFor(() =>
		expect(sharing.getShareLinkStatus).not.toHaveBeenCalled(),
	);
	expect(
		el.shadowRoot?.querySelector("[data-action=activate-link]"),
	).toBeNull();
	expect(el.shadowRoot?.querySelector("[data-action=revoke-link]")).toBeNull();
});
