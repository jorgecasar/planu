import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { cardAction } from "./tests/card-actions.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import {
	createAccount,
	createVerifiedAccount,
	newEmail,
	signIn,
	submitLogin,
} from "./verified-account.js";

/**
 * GH-804: the inbox page, with the pending count in the header.
 *
 * Unique titles per run: the emulator keeps data between runs.
 */
const newTitle = (base: string) =>
	`${base} ${Math.random().toString(36).slice(2, 7)}`;

async function createEvent(page: Page, title: string): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByLabel("Location").fill("Madrid");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expect(page.getByRole("heading", { name: title })).toBeVisible();
	await expectBackOnList(page);
}

async function invite(page: Page, title: string, guest: string): Promise<void> {
	// By title: with two events the first card is not necessarily the one just made.
	await cardAction(page, "Share", title);
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();
	await page.keyboard.press("Escape");
	// Sharing happens on the event's page: the next step starts from the list.
	await page
		.locator("planu-event-page")
		.getByRole("link", { name: "Plans" })
		.click();
	await expectBackOnList(page);
}

/** A second person, in their own context: separate session and storage. */
async function openSecondSession(
	browser: Browser,
	email: string,
): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await signIn(page, email);
	return page;
}

const sections = (page: Page) => page.getByRole("navigation", { name: "Main" });
const inboxLink = (page: Page) =>
	sections(page).getByRole("link", { name: /^Inbox/ });

test("with nothing waiting, the inbox says so clearly", async ({ page }) => {
	const someone = newEmail();
	await createVerifiedAccount(page, someone);
	await signIn(page, someone);

	// HU-1179: a text link in the navigation.
	await expect(inboxLink(page)).toHaveAccessibleName("Inbox");
	const box = await inboxLink(page).boundingBox();
	expect(box?.width).toBeGreaterThanOrEqual(44);
	expect(box?.height).toBeGreaterThanOrEqual(44);
	await inboxLink(page).click();

	await expect(page).toHaveURL(/\/app\/inbox$/);
	await expect(inboxLink(page)).toHaveAttribute("aria-current", "page");
	await expect(page.getByRole("heading", { name: "Inbox" })).toBeFocused();
	await expect(
		page.getByRole("main").getByText("No pending invitations"),
	).toBeVisible();
	await expect(inboxLink(page)).toHaveAccessibleName("Inbox");

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);
});

test("the header counts pending invitations, and the inbox answers them", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const first = newTitle("Cena");
	const second = newTitle("Viaje");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	// Signing in publishes the guest to the directory: findable by email.
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, first);
	await invite(page, first, guest);
	await createEvent(page, second);
	await invite(page, second, guest);

	await expect(inboxLink(guestPage)).toHaveAccessibleName(
		/Pending invitations: 2/,
	);
	await expect(
		guestPage.getByRole("status").filter({ hasText: "Pending invitations: 2" }),
	).toHaveCount(1);
	await expect(inboxLink(guestPage)).toContainText("2");
	await inboxLink(guestPage).click();
	await expect(guestPage).toHaveURL(/\/app\/inbox$/);

	// Who, when and where, before deciding. Answered ones stay on the page, in
	// the history (HU-1331): pending items are looked for in the list above it.
	const pending = guestPage
		.locator("planu-invitations-inbox")
		.getByRole("listitem");
	const history = guestPage
		.locator("planu-invite-history")
		.getByRole("listitem");
	const firstItem = pending.filter({ hasText: first });
	await expect(firstItem).toContainText("invited you to see");
	await expect(firstItem).toContainText("Madrid");

	await firstItem.getByRole("button", { name: "Accept" }).click();
	await expect(firstItem).toHaveCount(0);
	await expect(history.filter({ hasText: first })).toContainText("Accepted");
	await expect(inboxLink(guestPage)).toHaveAccessibleName(
		/Pending invitations: 1/,
	);
	// The focus moves to the invitation that took its place.
	const secondItem = pending.filter({ hasText: second });
	await expect(
		secondItem.getByRole("button", { name: "Accept" }),
	).toBeFocused();

	await secondItem.getByRole("button", { name: "Decline" }).click();
	// In the page: the header also says it, to screen readers only.
	await expect(
		guestPage.getByRole("main").getByText("No pending invitations"),
	).toBeVisible();
	await expect(inboxLink(guestPage)).toHaveAccessibleName("Inbox");
	await expect(guestPage.getByRole("heading", { name: "Inbox" })).toBeFocused();
	await expect(secondItem).toHaveCount(0);
	await expect(history.filter({ hasText: second })).toContainText("Declined");

	// Accepted: the event is now in the guest's plans; declined: it is not.
	await guestPage
		.getByRole("main")
		.getByRole("link", { name: "Plans", exact: true })
		.click();
	await expect(
		guestPage.getByRole("heading", { name: first, exact: true }),
	).toBeVisible();
	await expect(
		guestPage.getByRole("heading", { name: second, exact: true }),
	).toHaveCount(0);

	await guestPage.context().close();
});

test("a declined invitation can be moved back to pending and accepted", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title = newTitle("Concierto");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, title);
	await invite(page, title, guest);

	await inboxLink(guestPage).click();
	const pending = guestPage
		.locator("planu-invitations-inbox")
		.getByRole("listitem")
		.filter({ hasText: title });
	const answered = guestPage
		.locator("planu-invite-history")
		.getByRole("listitem")
		.filter({ hasText: title });

	await pending.getByRole("button", { name: "Decline" }).click();
	await expect(pending).toHaveCount(0);
	await expect(answered).toContainText("Declined");

	const results = await axeBuilder(guestPage).analyze();
	expect(results.violations).toEqual([]);

	await answered.getByRole("button", { name: "Move back to pending" }).click();
	await expect(answered).toHaveCount(0);
	await pending.getByRole("button", { name: "Accept" }).click();
	await expect(pending).toHaveCount(0);
	await expect(answered).toContainText("Accepted");

	await guestPage
		.getByRole("main")
		.getByRole("link", { name: "Plans", exact: true })
		.click();
	await expect(
		guestPage.getByRole("heading", { name: title, exact: true }),
	).toBeVisible();

	await guestPage.context().close();
});

test("an unverified account sees its identity on My account, but not the inbox", async ({
	page,
}) => {
	const unverified = newEmail();
	await createAccount(page, unverified);
	await submitLogin(page, unverified);
	await expect(page).toHaveURL(/\/app\/profile$/);

	await expect(
		page.getByRole("main").getByRole("definition").filter({
			hasText: unverified,
		}),
	).toBeVisible();
	await expect(inboxLink(page)).toHaveCount(0);

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);
});
