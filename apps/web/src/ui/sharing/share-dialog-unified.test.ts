import { ContextProvider } from "@lit/context";
import { configureLocalization } from "@lit/localize";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type DirectoryEntry,
	type EmailOfferSummary,
	type PendingInviteSummary,
	type SharingPort,
	sharingContext,
	type UsernameInvite,
} from "../../application/ports/sharing.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	sourceLocale,
	targetLocales,
} from "../../generated/locales/locale-codes.js";
import "./share-dialog.js";
import type { PlanuShareDialog } from "./share-dialog.js";

const { setLocale } = configureLocalization({
	sourceLocale,
	targetLocales,
	loadLocale: (locale) => import(`../../generated/locales/${locale}.js`),
});

const OWNER: SessionUser = {
	uid: "MARKER_HU1347_OWNER_UID",
	email: "marker-hu1347-owner@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const EVENT = {
	id: "MARKER_HU1347_EVENT_1",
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

type WaInputElement = HTMLElement & {
	value: string;
	updateComplete: Promise<unknown>;
};

type WaSelectElement = HTMLElement & {
	value: string;
	hint?: string;
	updateComplete: Promise<unknown>;
};

function fakeSharing(
	overrides: {
		findUserByEmail?: () => Promise<DirectoryEntry | null>;
		inviteByUsername?: () => Promise<UsernameInvite>;
		listPendingInvites?: () => Promise<PendingInviteSummary[]>;
		listEmailOffers?: () => Promise<EmailOfferSummary[]>;
		findProfiles?: () => Promise<
			Map<string, { displayName: string; photoURL: string }>
		>;
	} = {},
) {
	return {
		findUserByEmail: vi.fn(overrides.findUserByEmail ?? (async () => null)),
		inviteByUsername: vi.fn(
			overrides.inviteByUsername ??
				(async (): Promise<UsernameInvite> => ({ kind: "ok" })),
		),
		findProfiles: vi.fn(overrides.findProfiles ?? (async () => new Map())),
		listPendingInvites: vi.fn(overrides.listPendingInvites ?? (async () => [])),
		listEmailOffers: vi.fn(overrides.listEmailOffers ?? (async () => [])),
		revokeEmailOffer: vi.fn(async () => undefined),
		revokeInvite: vi.fn(async () => undefined),
		inviteToEvent: vi.fn(async () => undefined),
		offerInviteByEmail: vi.fn(async () => undefined),
		updateEventMembership: vi.fn(async () => undefined),
		restoreAccessOffer: vi.fn(async () => undefined),
		getShareLinkStatus: vi.fn(async () => ({ active: false })),
		createShareLink: vi.fn(async () => ({
			value: "MARKER_LINK_HU1347",
			expiresAt: "2027-02-01T00:00:00Z",
		})),
		revokeShareLink: vi.fn(async () => ({ revoked: true })),
	};
}

async function openDialog(
	sharing: ReturnType<typeof fakeSharing>,
	event: StoredEvent = EVENT,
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
	dialog.event = event;
	dialog.connectivity = ONLINE;
	dialog.open = true;
	host.append(dialog);

	await vi.waitFor(() => {
		if (sharing.listPendingInvites.mock.calls.length === 0) {
			throw new Error("Pending invites not loaded yet");
		}
		if (sharing.getShareLinkStatus.mock.calls.length === 0) {
			throw new Error("Share link status not loaded yet");
		}
		if (!dialog.shadowRoot?.querySelector(".share-link")) {
			throw new Error("Share link section not rendered yet");
		}
	});
	await dialog.updateComplete;
	return dialog;
}

function getHeadings(dialog: PlanuShareDialog): HTMLElement[] {
	return [
		...(dialog.shadowRoot?.querySelectorAll<HTMLElement>("h2, h3") ?? []),
	];
}

function getFormControls(dialog: PlanuShareDialog) {
	const root = dialog.shadowRoot;
	if (!root) throw new Error("Dialog has no shadow root");
	const form = root.querySelector<HTMLFormElement>("form");
	const input = form?.querySelector<WaInputElement>("wa-input");
	const select = form?.querySelector<WaSelectElement>("wa-select");
	const submit = form?.querySelector<HTMLElement>(
		'wa-button[type="submit"], button[type="submit"]',
	);
	if (!form || !input || !select || !submit) {
		throw new Error("Unified invite form controls not found");
	}
	return { form, input, select, submit };
}

async function submitValue(
	dialog: PlanuShareDialog,
	value: string,
	role?: "viewer" | "editor",
): Promise<void> {
	const { form, input, select } = getFormControls(dialog);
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

function inlineFieldError(dialog: PlanuShareDialog): string {
	const form = dialog.shadowRoot?.querySelector("form");
	const alert = form?.querySelector<HTMLElement>('[role="alert"]');
	return alert?.textContent?.trim() ?? "";
}

afterEach(async () => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
	await setLocale("en");
});

test("shows sections in order: link first, then inviting a person, then who has access (English)", async () => {
	const sharing = fakeSharing();
	const dialog = await openDialog(sharing);

	const headings = getHeadings(dialog);
	const texts = headings.map((heading) => heading.textContent?.trim() ?? "");

	const linkIndex = texts.findIndex((text) => /with a link/i.test(text));
	const personIndex = texts.findIndex((text) => /^or\b.*\bperson/i.test(text));
	const accessIndex = texts.findIndex((text) =>
		/people with access|who has access/i.test(text),
	);

	expect(linkIndex).toBeGreaterThanOrEqual(0);
	expect(personIndex).toBeGreaterThan(linkIndex);
	expect(accessIndex).toBeGreaterThan(personIndex);

	const linkSection = dialog.shadowRoot?.querySelector(".share-link");
	const form = dialog.shadowRoot?.querySelector("form");
	const accessList = dialog.shadowRoot?.querySelector("ul");
	expect(linkSection).not.toBeNull();
	expect(form).not.toBeNull();
	expect(accessList).not.toBeNull();
	expect(
		(linkSection?.compareDocumentPosition(form as Node) ?? 0) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
	expect(
		(form?.compareDocumentPosition(accessList as Node) ?? 0) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

test("shows sections in order in Spanish: «Con un enlace», «O a una persona» and «Quién tiene acceso»", async () => {
	await setLocale("es");
	const sharing = fakeSharing();
	const dialog = await openDialog(sharing);

	const texts = getHeadings(dialog).map(
		(heading) => heading.textContent?.trim() ?? "",
	);

	const linkIndex = texts.indexOf("Con un enlace");
	const personIndex = texts.indexOf("O a una persona");
	const accessIndex = texts.indexOf("Quién tiene acceso");

	expect(linkIndex).toBeGreaterThanOrEqual(0);
	expect(personIndex).toBeGreaterThan(linkIndex);
	expect(accessIndex).toBeGreaterThan(personIndex);
});

test("has a single field for email or username, one role selector and one «Invite» / «Invitar» button", async () => {
	const sharing = fakeSharing();
	const dialog = await openDialog(sharing);

	expect(dialog.shadowRoot?.querySelector("planu-username-invite")).toBeNull();
	expect(dialog.shadowRoot?.querySelectorAll("form")).toHaveLength(1);
	const { form, input, submit } = getFormControls(dialog);
	expect(form.querySelectorAll("wa-input")).toHaveLength(1);
	expect(form.querySelectorAll("wa-select")).toHaveLength(1);
	expect(
		form.querySelectorAll('wa-button[type="submit"], button[type="submit"]'),
	).toHaveLength(1);
	expect(input.getAttribute("type")).not.toBe("email");
	expect(submit.textContent?.trim()).toBe("Invite");

	document.body.replaceChildren();
	await setLocale("es");
	const esDialog = await openDialog(fakeSharing());
	const esControls = getFormControls(esDialog);
	expect(esControls.submit.textContent?.trim()).toBe("Invitar");
});

test("routes an email to email invitation and a username (with or without @) to username invitation", async () => {
	const emailSharing = fakeSharing({
		findUserByEmail: async () => ({
			uid: "MARKER_HU1347_BEA_UID",
			displayName: "Bea",
			photoURL: "",
		}),
	});
	const emailDialog = await openDialog(emailSharing);
	await submitValue(emailDialog, "bea@example.com", "editor");
	await vi.waitFor(() => {
		if (emailSharing.inviteToEvent.mock.calls.length === 0) {
			throw new Error("inviteToEvent not called yet");
		}
	});
	expect(emailSharing.findUserByEmail).toHaveBeenCalledWith("bea@example.com");
	expect(emailSharing.inviteToEvent).toHaveBeenCalledWith(
		expect.objectContaining({
			inviteeUid: "MARKER_HU1347_BEA_UID",
			role: "editor",
		}),
	);
	expect(emailSharing.inviteByUsername).not.toHaveBeenCalled();

	document.body.replaceChildren();
	const userSharing = fakeSharing();
	const userDialog = await openDialog(userSharing);
	await submitValue(userDialog, "@carlos.99", "editor");
	await vi.waitFor(() => {
		if (userSharing.inviteByUsername.mock.calls.length === 0) {
			throw new Error("inviteByUsername not called yet");
		}
	});
	expect(userSharing.inviteByUsername).toHaveBeenCalledWith(
		EVENT.id,
		"carlos.99",
		"editor",
	);
	expect(userSharing.findUserByEmail).not.toHaveBeenCalled();
	expect(userSharing.inviteToEvent).not.toHaveBeenCalled();
	expect(userSharing.offerInviteByEmail).not.toHaveBeenCalled();
});

test.each([
	["too short for username", "ab"],
	["spaces and punctuation", "bad user!"],
	["consecutive dots with leading @", "@a..b"],
	["email missing domain dot", "foo@bar"],
	["trailing at-sign", "not-an-email@"],
	["only at-sign", "@"],
])(
	"rejects invalid input (%s) with an error next to the field and sends nothing",
	async (_label, badInput) => {
		const sharing = fakeSharing();
		const dialog = await openDialog(sharing);

		await submitValue(dialog, badInput);

		const errorText = await vi.waitFor(() => {
			const text = inlineFieldError(dialog);
			if (!text) throw new Error(`No inline error shown for "${badInput}"`);
			return text;
		});

		const { input } = getFormControls(dialog);
		expect(errorText.length).toBeGreaterThan(0);
		expect(errorText).not.toMatch(/\bevent\b/i);
		expect(input.value).toBe(badInput);
		expect(sharing.findUserByEmail).not.toHaveBeenCalled();
		expect(sharing.inviteToEvent).not.toHaveBeenCalled();
		expect(sharing.offerInviteByEmail).not.toHaveBeenCalled();
		expect(sharing.inviteByUsername).not.toHaveBeenCalled();
	},
);

test("uses «Can view» and «Can edit» in both the role selector and the access list (English)", async () => {
	const sharing = fakeSharing({
		findProfiles: async () =>
			new Map([
				["viewer-uid", { displayName: "Bea", photoURL: "" }],
				["editor-uid", { displayName: "Carlos", photoURL: "" }],
			]),
		listEmailOffers: async () => [
			{
				id: "offer-1",
				eventId: EVENT.id,
				inviteeEmail: "offer@example.com",
				role: "editor",
			},
		],
	});
	const sharedEvent = {
		...EVENT,
		memberIds: [OWNER.uid, "viewer-uid", "editor-uid"],
		roles: { "viewer-uid": "viewer", "editor-uid": "editor" },
	} as unknown as StoredEvent;

	const dialog = await openDialog(sharing, sharedEvent);
	await vi.waitFor(() => {
		if ((dialog.shadowRoot?.querySelectorAll("wa-dropdown").length ?? 0) < 2) {
			throw new Error("Guest rows not rendered yet");
		}
	});

	const { select } = getFormControls(dialog);
	const selectLabels = [...select.querySelectorAll("wa-option")].map((opt) =>
		opt.textContent?.trim(),
	);
	expect(selectLabels).toEqual(["Can view", "Can edit"]);

	const dropdowns = [
		...(dialog.shadowRoot?.querySelectorAll("wa-dropdown") ?? []),
	];
	const triggers = dropdowns.map((dropdown) =>
		dropdown
			.querySelector("[slot=trigger]")
			?.textContent?.replace(/\s+/g, " ")
			.trim(),
	);
	expect(triggers.some((text) => text?.includes("Can view"))).toBe(true);
	expect(triggers.some((text) => text?.includes("Can edit"))).toBe(true);

	const menuItemTexts = [
		...(dropdowns[0]?.querySelectorAll(
			'wa-dropdown-item[value="viewer"], wa-dropdown-item[value="editor"]',
		) ?? []),
	].map((item) => item.textContent?.trim());
	expect(menuItemTexts).toEqual(["Can view", "Can edit"]);

	const allText = dialog.shadowRoot?.textContent ?? "";
	expect(allText).toContain("offer@example.com");
	expect(allText).not.toMatch(/\bViewer\b/);
	expect(allText).not.toMatch(/\bEditor\b/);
});

test("uses «Puede ver» and «Puede editar» in Spanish in both selector and access list, and says «plan»", async () => {
	await setLocale("es");
	const sharing = fakeSharing({
		findProfiles: async () =>
			new Map([
				["viewer-uid", { displayName: "Bea", photoURL: "" }],
				["editor-uid", { displayName: "Carlos", photoURL: "" }],
			]),
		listEmailOffers: async () => [
			{
				id: "offer-1",
				eventId: EVENT.id,
				inviteeEmail: "offer@example.com",
				role: "viewer",
			},
		],
	});
	const sharedEvent = {
		...EVENT,
		memberIds: [OWNER.uid, "viewer-uid", "editor-uid"],
		roles: { "viewer-uid": "viewer", "editor-uid": "editor" },
	} as unknown as StoredEvent;

	const dialog = await openDialog(sharing, sharedEvent);
	await vi.waitFor(() => {
		if ((dialog.shadowRoot?.querySelectorAll("wa-dropdown").length ?? 0) < 2) {
			throw new Error("Guest rows not rendered yet");
		}
	});

	const { select } = getFormControls(dialog);
	await select.updateComplete;
	const selectLabels = [...select.querySelectorAll("wa-option")].map((opt) =>
		opt.textContent?.trim(),
	);
	expect(selectLabels).toEqual(["Puede ver", "Puede editar"]);

	const dropdowns = [
		...(dialog.shadowRoot?.querySelectorAll("wa-dropdown") ?? []),
	];
	const triggers = dropdowns.map((dropdown) =>
		dropdown
			.querySelector("[slot=trigger]")
			?.textContent?.replace(/\s+/g, " ")
			.trim(),
	);
	expect(triggers.some((text) => text?.includes("Puede ver"))).toBe(true);
	expect(triggers.some((text) => text?.includes("Puede editar"))).toBe(true);

	const menuItemTexts = [
		...(dropdowns[0]?.querySelectorAll(
			'wa-dropdown-item[value="viewer"], wa-dropdown-item[value="editor"]',
		) ?? []),
	].map((item) => item.textContent?.trim());
	expect(menuItemTexts).toEqual(["Puede ver", "Puede editar"]);

	const dialogText = dialog.shadowRoot?.textContent ?? "";
	expect(select.hint ?? dialogText).toMatch(/\bplan\b/i);
	expect(dialogText).not.toMatch(/\bevento\b/i);
	expect(dialogText).not.toMatch(/\bLector\b/);
	expect(dialogText).not.toMatch(/\bEditor\b/);
});

test("translates the invalid-input error in Spanish via msg() and never says «evento»", async () => {
	const enDialog = await openDialog(fakeSharing());
	await submitValue(enDialog, "bad user!");
	const enError = await vi.waitFor(() => {
		const text = inlineFieldError(enDialog);
		if (!text) throw new Error("No English inline error shown");
		return text;
	});

	document.body.replaceChildren();
	await setLocale("es");
	const esDialog = await openDialog(fakeSharing());
	await submitValue(esDialog, "bad user!");
	const esError = await vi.waitFor(() => {
		const text = inlineFieldError(esDialog);
		if (!text) throw new Error("No Spanish inline error shown");
		return text;
	});

	expect(esError.length).toBeGreaterThan(0);
	expect(esError).not.toBe(enError);
	expect(esError).not.toMatch(/\bevento\b/i);
});
