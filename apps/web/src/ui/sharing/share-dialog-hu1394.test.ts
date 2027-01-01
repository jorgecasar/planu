import { ContextProvider } from "@lit/context";
import { configureLocalization } from "@lit/localize";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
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
	uid: "MARKER_HU1394_OWNER_UID",
	email: "marker-hu1394-owner@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const EVENT = {
	id: "MARKER_HU1394_EVENT_1",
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

const PENDING_EDITOR: PendingInviteSummary = {
	id: "MARKER_HU1394_INVITE_1",
	eventId: "MARKER_HU1394_EVENT",
	inviteeUid: "MARKER_HU1394_INVITEE",
	inviteeEmail: "marker-hu1394-pending@example.com",
	role: "editor",
};

type WaInputElement = HTMLElement & {
	value: string;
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
			value: "MARKER_HU1394_LINK",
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
		if (!dialog.shadowRoot?.querySelector("form")) {
			throw new Error("Dialog form not rendered yet");
		}
	});
	await dialog.updateComplete;
	return dialog;
}

function getFormControls(dialog: PlanuShareDialog) {
	const root = dialog.shadowRoot;
	if (!root) throw new Error("Dialog has no shadow root");
	const form = root.querySelector<HTMLFormElement>("form");
	const input = form?.querySelector<WaInputElement>("wa-input[name=email]");
	const submit = form?.querySelector<HTMLElement>(
		'wa-button[type="submit"], button[type="submit"]',
	);
	if (!form || !input || !submit) {
		throw new Error("Invite form controls not found");
	}
	return { form, input, submit };
}

async function submitValue(
	dialog: PlanuShareDialog,
	value: string,
): Promise<void> {
	const { form, input } = getFormControls(dialog);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await input.updateComplete;
	await dialog.updateComplete;
	form.requestSubmit();
	await dialog.updateComplete;
}

const { innerWidth, innerHeight } = window;

afterEach(async () => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
	await page.viewport(innerWidth, innerHeight);
	await setLocale("en");
});

test("at 320 px wide an access row with the Pending and Can edit labels does not overflow horizontally", async () => {
	await page.viewport(320, 640);

	const sharing = fakeSharing({
		listPendingInvites: async () => [PENDING_EDITOR],
	});
	const dialog = await openDialog(sharing);

	const row = await vi.waitFor(() => {
		const rows = [
			...(dialog.shadowRoot?.querySelectorAll<HTMLElement>(
				"ul.wa-list-plain li",
			) ?? []),
		];
		const found = rows.find((item) => item.querySelector("wa-badge"));
		if (!found) throw new Error("Pending access row not rendered yet");
		return found;
	});

	const rowText = row.textContent ?? "";
	expect(rowText).toContain("Pending");
	expect(rowText).toContain("Can edit");

	// The row must not overflow horizontally at 320 px.
	const rowRect = row.getBoundingClientRect();
	expect(rowRect.right).toBeLessThanOrEqual(window.innerWidth + 1);
	expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
});

test("a field error is announced once and the invite field has aria-invalid while the error is shown", async () => {
	const sharing = fakeSharing();
	const dialog = await openDialog(sharing);

	await submitValue(dialog, "not-valid");

	const error = await vi.waitFor(() => {
		const form = dialog.shadowRoot?.querySelector("form");
		const alerts = form?.querySelectorAll<HTMLElement>('[role="alert"]') ?? [];
		if (alerts.length === 0) throw new Error("Field error not shown yet");
		return alerts;
	});

	expect(error).toHaveLength(1);
	expect(error[0]?.textContent?.trim().length).toBeGreaterThan(0);

	const input = dialog.shadowRoot?.querySelector<HTMLElement>(
		"wa-input[name=email]",
	);
	// The invalid field must be programmatically marked invalid while the error is shown.
	expect(input?.getAttribute("aria-invalid")).toBe("true");
	// The error message must be associated with the field.
	const describedBy = input?.getAttribute("aria-describedby") ?? "";
	const errorId = error[0]?.id ?? "";
	expect(errorId.length).toBeGreaterThan(0);
	expect(describedBy.split(/\s+/)).toContain(errorId);
});

test("focus stays on the invite button or returns to the field after sending, never falls to the document body", async () => {
	const sharing = fakeSharing({
		findUserByEmail: async () => ({
			uid: "MARKER_HU1394_BEA_UID",
			displayName: "Bea",
			photoURL: "",
		}),
	});
	const dialog = await openDialog(sharing);

	const { submit } = getFormControls(dialog);
	(submit as HTMLElement).focus();
	await submitValue(dialog, "bea@example.com");

	await vi.waitFor(() => {
		if (sharing.inviteToEvent.mock.calls.length === 0) {
			throw new Error("Invite not sent yet");
		}
	});
	await dialog.updateComplete;

	const activeInDialog = dialog.shadowRoot?.activeElement as HTMLElement | null;
	const focusOnButton = activeInDialog === submit;
	const focusOnField =
		activeInDialog?.tagName?.toLowerCase() === "wa-input" &&
		activeInDialog?.getAttribute("name") === "email";

	expect(focusOnButton || focusOnField).toBe(true);
	expect(dialog.shadowRoot?.activeElement).not.toBeNull();
	expect(document.activeElement).not.toBe(document.body);
});

test("any new visible text goes through msg() and is translated", async () => {
	await setLocale("es");
	const sharing = fakeSharing();
	const dialog = await openDialog(sharing);

	await submitValue(dialog, "not-valid");

	const error = await vi.waitFor(() => {
		const form = dialog.shadowRoot?.querySelector("form");
		const alerts = form?.querySelectorAll<HTMLElement>('[role="alert"]') ?? [];
		if (alerts.length === 0) throw new Error("Field error not shown yet");
		return alerts[0] as HTMLElement;
	});

	// The visible error text is the msg() Spanish translation.
	expect(error.textContent?.trim()).toBe(
		"Escribe un correo o un nombre de usuario.",
	);

	// The invalid field exposes that translated error as its accessible description.
	const input = dialog.shadowRoot?.querySelector<HTMLElement>(
		"wa-input[name=email]",
	);
	expect(input?.getAttribute("aria-invalid")).toBe("true");
	const describedBy = input?.getAttribute("aria-describedby") ?? "";
	expect(describedBy.split(/\s+/)).toContain(error.id ?? "");
});
