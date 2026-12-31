import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { SessionUser } from "../../application/ports/session.js";
import type { DirectoryEntry } from "../../application/ports/sharing.js";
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

const LINK = `${location.origin}/app/login?invite=event-1`;

const NO_EMAIL_NOTICE =
	/planu\b.*\b(?:does not|doesn't|never|won't)\s+send\b.*\b(?:e-?mail|mail)/i;

function fakeSharing(found: () => Promise<DirectoryEntry | null>) {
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
	};
}

let originalShareDescriptor: PropertyDescriptor | undefined;
let shareStubbed = false;

function stubShare(share: unknown): void {
	if (!shareStubbed) {
		originalShareDescriptor = Object.getOwnPropertyDescriptor(
			navigator,
			"share",
		);
		shareStubbed = true;
	}
	Object.defineProperty(navigator, "share", {
		value: share,
		configurable: true,
	});
}

function restoreShare(): void {
	if (!shareStubbed) return;
	if (originalShareDescriptor) {
		Object.defineProperty(navigator, "share", originalShareDescriptor);
	} else {
		Reflect.deleteProperty(navigator, "share");
	}
	originalShareDescriptor = undefined;
	shareStubbed = false;
}

async function openDialog(sharing: ReturnType<typeof fakeSharing>) {
	const el = document.createElement("planu-share-dialog") as PlanuShareDialog;
	Object.assign(el, { user: OWNER, sharing, event: EVENT, open: true });
	document.body.append(el);
	await vi.waitFor(() => expect(sharing.listPendingInvites).toHaveBeenCalled());
	await el.updateComplete;
	return el;
}

async function submitInvite(el: PlanuShareDialog, email: string) {
	const input = el.shadowRoot?.querySelector<
		HTMLInputElement & { updateComplete: Promise<unknown> }
	>("[name=email]");
	if (!input) throw new Error("No email field");
	input.value = email;
	await input.updateComplete;
	el.shadowRoot?.querySelector("form")?.requestSubmit();
	await vi.waitFor(() => {
		if (!el.shadowRoot?.querySelector("wa-callout[variant=success]")) {
			throw new Error("No success outcome yet");
		}
	});
}

function dialogText(el: PlanuShareDialog): string {
	return el.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function findCopyLinkButton(el: PlanuShareDialog): HTMLElement | null {
	const byAction =
		el.shadowRoot?.querySelector<HTMLElement>("[data-action=copy]");
	if (byAction) return byAction;
	const buttons = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button, button") ??
			[]),
	];
	return (
		buttons.find((btn) => /copy\s+link/i.test(btn.textContent ?? "")) ?? null
	);
}

function findRoleHelpElement(el: PlanuShareDialog): HTMLElement | null {
	const root = el.shadowRoot;
	if (!root) return null;

	// If the role help still lives inside wa-select's shadow hint, return that.
	const select = root.querySelector("wa-select[name=role]");
	const selectHint =
		select?.shadowRoot?.querySelector<HTMLElement>("[part~=hint]");
	if (
		selectHint &&
		/can view/i.test(selectHint.textContent ?? "") &&
		/can edit/i.test(selectHint.textContent ?? "")
	) {
		return selectHint;
	}

	// Otherwise find the innermost element in the dialog shadow root that holds
	// the role explanation.
	const candidates = [
		...root.querySelectorAll<HTMLElement>("p, div, span, small"),
	].filter((node) => {
		const text = node.textContent ?? "";
		return (
			/can view/i.test(text) &&
			/can edit/i.test(text) &&
			!node.querySelector("wa-input, wa-select, form")
		);
	});
	return candidates.at(-1) ?? null;
}

const INITIAL_VIEWPORT = {
	width: window.innerWidth,
	height: window.innerHeight,
};

afterEach(async () => {
	restoreShare();
	vi.restoreAllMocks();
	document.body.replaceChildren();
	await page.viewport(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height);
});

test("after inviting an existing account, says planu does not send emails and offers to copy the link", async () => {
	stubShare(undefined);
	const writeText = vi
		.spyOn(navigator.clipboard, "writeText")
		.mockResolvedValue();
	const sharing = fakeSharing(async () => ({
		uid: "bea-uid",
		displayName: "Bea",
		photoURL: "",
	}));
	const el = await openDialog(sharing);

	expect(dialogText(el)).not.toMatch(NO_EMAIL_NOTICE);
	expect(findCopyLinkButton(el)).toBeNull();

	await submitInvite(el, "bea@example.com");

	expect(dialogText(el)).toMatch(NO_EMAIL_NOTICE);
	const copyButton = findCopyLinkButton(el);
	expect(copyButton).not.toBeNull();
	copyButton?.click();
	await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
});

test("after inviting an email without an account, also says planu does not send emails and offers to copy the link", async () => {
	stubShare(undefined);
	const writeText = vi
		.spyOn(navigator.clipboard, "writeText")
		.mockResolvedValue();
	const sharing = fakeSharing(async () => null);
	const el = await openDialog(sharing);

	await submitInvite(el, "new@example.com");

	expect(dialogText(el)).toMatch(NO_EMAIL_NOTICE);
	const copyButton = findCopyLinkButton(el);
	expect(copyButton).not.toBeNull();
	copyButton?.click();
	await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
});

test("the role help spans the full width of the invite form", async () => {
	await page.viewport(1280, 800);
	const sharing = fakeSharing(async () => null);
	const el = await openDialog(sharing);

	const form = el.shadowRoot?.querySelector<HTMLFormElement>("form");
	const select = el.shadowRoot?.querySelector<
		HTMLElement & { updateComplete: Promise<unknown> }
	>("wa-select[name=role]");
	expect(form).not.toBeNull();
	expect(select).not.toBeNull();
	await select?.updateComplete;

	// Wait for the dialog layout to settle with a non-zero desktop width.
	await vi.waitFor(() => {
		const width = form?.getBoundingClientRect().width ?? 0;
		expect(width).toBeGreaterThan(300);
	});

	const help = findRoleHelpElement(el);
	expect(help).not.toBeNull();
	expect(help?.textContent).toMatch(/can view/i);
	expect(help?.textContent).toMatch(/can edit/i);

	const formRect = form?.getBoundingClientRect();
	const helpRect = help?.getBoundingClientRect();
	expect(helpRect?.height ?? 0).toBeGreaterThan(0);
	expect(helpRect?.width ?? 0).toBeGreaterThanOrEqual(
		(formRect?.width ?? 0) - 4,
	);
});
