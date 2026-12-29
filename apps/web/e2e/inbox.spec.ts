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
	await page.getByRole("button", { name: "Save event" }).click();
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
	await page.getByRole("link", { name: "Back to my plans" }).click();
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

const menuButton = (page: Page) =>
	page.getByRole("banner").getByRole("button", { name: /^Menu/ });
const inboxItem = (page: Page) =>
	page.getByRole("menuitem", { name: /^Inbox/ });

/** Open and at rest: mid-fade, axe measures its text at 3.87:1. */
async function openMenu(page: Page): Promise<void> {
	const shown = page.locator("header wa-dropdown").evaluate(
		(menu) =>
			new Promise<void>((resolve) => {
				menu.addEventListener("wa-after-show", () => resolve(), {
					once: true,
				});
			}),
	);
	await menuButton(page).click();
	await shown;
}

test("with nothing waiting, the inbox says so clearly", async ({ page }) => {
	const someone = newEmail();
	await createVerifiedAccount(page, someone);
	await signIn(page, someone);

	// HU-864: no standalone inbox icon in the header; it lives in the menu.
	await expect(
		page.getByRole("banner").getByRole("link", { name: /^Inbox/ }),
	).toHaveCount(0);
	await expect(menuButton(page)).toHaveAccessibleName("Menu");
	const box = await menuButton(page).boundingBox();
	expect(box?.width).toBeGreaterThanOrEqual(44);
	expect(box?.height).toBeGreaterThanOrEqual(44);

	await openMenu(page);
	await expect(inboxItem(page)).toHaveAccessibleName("Inbox");
	const openMenuScan = await axeBuilder(page).analyze();
	expect(openMenuScan.violations).toEqual([]);
	await inboxItem(page).click();
	await expect(inboxItem(page)).toBeHidden();

	await expect(page).toHaveURL(/\/app\/inbox$/);
	await expect(page.getByRole("heading", { name: "Inbox" })).toBeFocused();
	await expect(
		page.getByRole("main").getByText("No pending invitations"),
	).toBeVisible();
	await expect(menuButton(page)).toHaveAccessibleName("Menu");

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

	await expect(menuButton(guestPage)).toHaveAccessibleName(
		/Pending invitations: 2/,
	);
	await expect(
		guestPage.getByRole("status").filter({ hasText: "Pending invitations: 2" }),
	).toHaveCount(1);
	await menuButton(guestPage).click();
	await expect(inboxItem(guestPage)).toHaveAccessibleName(
		/Pending invitations: 2/,
	);
	await expect(inboxItem(guestPage)).toContainText("2");
	await inboxItem(guestPage).click();
	await expect(guestPage).toHaveURL(/\/app\/inbox$/);

	// Who, when and where, before deciding.
	const firstItem = guestPage.getByRole("listitem").filter({ hasText: first });
	await expect(firstItem).toContainText("invited you to see");
	await expect(firstItem).toContainText("Madrid");

	await firstItem.getByRole("button", { name: "Accept" }).click();
	await expect(firstItem).toHaveCount(0);
	await expect(menuButton(guestPage)).toHaveAccessibleName(
		/Pending invitations: 1/,
	);
	// The focus moves to the invitation that took its place.
	const secondItem = guestPage
		.getByRole("listitem")
		.filter({ hasText: second });
	await expect(
		secondItem.getByRole("button", { name: "Accept" }),
	).toBeFocused();

	await secondItem.getByRole("button", { name: "Decline" }).click();
	// In the page: the header also says it, to screen readers only.
	await expect(
		guestPage.getByRole("main").getByText("No pending invitations"),
	).toBeVisible();
	await expect(menuButton(guestPage)).toHaveAccessibleName("Menu");
	await expect(guestPage.getByRole("heading", { name: "Inbox" })).toBeFocused();

	await menuButton(guestPage).click();
	await expect(inboxItem(guestPage)).toHaveAccessibleName("Inbox");
	await guestPage.keyboard.press("Escape");

	// Accepted: the event is now in the guest's plans; declined: it is not.
	await guestPage.getByRole("link", { name: "Back to my plans" }).click();
	await expect(
		guestPage.getByRole("heading", { name: first, exact: true }),
	).toBeVisible();
	await expect(
		guestPage.getByRole("heading", { name: second, exact: true }),
	).toHaveCount(0);

	await guestPage.context().close();
});

test("an unverified account sees its identity in the menu, but not the inbox", async ({
	page,
}) => {
	const unverified = newEmail();
	await createAccount(page, unverified);
	await submitLogin(page, unverified);
	await expect(page).toHaveURL(/\/app\/profile$/);

	await openMenu(page);
	// In the header: the profile below shows the email too.
	await expect(page.getByRole("banner").getByText(unverified)).toBeVisible();
	await expect(inboxItem(page)).toHaveCount(0);

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);
});
