import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { cardAction, openEventPage } from "./tests/card-actions.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { createVerifiedAccount, newEmail, signIn } from "./verified-account.js";

const GUEST_NAME = "Bea Guest";

const attendance = (page: Page) => page.locator("planu-event-attendance");

async function nameGuest(page: Page): Promise<void> {
	await page.goto("/app/profile");
	await page.getByLabel("Display name").fill(GUEST_NAME);
	await page.getByRole("button", { name: "Save name" }).click();
	await expect(page.getByText("Name saved.")).toBeVisible();
}

async function inviteToNewPlan(page: Page, guest: string): Promise<string> {
	const title = `Plan ${Math.random().toString(36).slice(2, 7)}`;
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByRole("button", { name: "Save plan" }).click();
	await expect(page.getByRole("heading", { name: title })).toBeVisible();
	await expectBackOnList(page);
	await cardAction(page, "Share");
	const dialog = page.locator("planu-share-dialog");
	await dialog.getByLabel("Invite by email").fill(guest);
	await dialog.getByRole("button", { name: "Invite", exact: true }).click();
	// The link to send only shows once the invitation is stored.
	await expect(dialog.locator(".actions wa-button")).toHaveCount(1);
	return title;
}

async function acceptAndOpen(page: Page, title: string): Promise<void> {
	await page.goto("/app/inbox");
	await page.getByRole("button", { name: "Accept" }).click();
	await expect(
		page.getByRole("main").getByText("No pending invitations"),
	).toBeVisible();
	await page
		.getByRole("main")
		.getByRole("link", { name: "Plans", exact: true })
		.click();
	await openEventPage(page, title);
}

test("a guest says who is coming and the owner sees it", async ({
	page,
	browser,
}) => {
	const ownerEmail = newEmail();
	const guestEmail = newEmail();
	await createVerifiedAccount(page, ownerEmail);
	await createVerifiedAccount(page, guestEmail);

	const guestContext = await browser.newContext();
	const guest = await guestContext.newPage();
	await signIn(guest, guestEmail);
	await nameGuest(guest);

	await signIn(page, ownerEmail);
	const title = await inviteToNewPlan(page, guestEmail);
	await acceptAndOpen(guest, title);

	const going = attendance(guest).getByRole("button", {
		name: "I'm going",
		exact: true,
	});
	await going.click();
	await expect(going).toHaveAttribute("aria-pressed", "true");
	// Pressed shows before the write ends, and a change made meanwhile is dropped.
	await expect(attendance(guest).locator("wa-button[loading]")).toHaveCount(0);
	const companions = attendance(guest).getByLabel("Companions");
	await companions.fill("2");
	await companions.press("Tab");
	await expect(attendance(guest).getByText("Total people: 3")).toBeVisible();

	await page.goto("/app");
	await openEventPage(page, title);
	const answers = attendance(page);
	const goingGroup = answers.locator("div", {
		has: page.getByRole("heading", { name: "Going", exact: true }),
	});
	await expect(goingGroup.getByRole("listitem")).toContainText(GUEST_NAME);
	await expect(goingGroup.getByRole("listitem")).toContainText("2");
	await expect(answers.getByText("Total people: 3")).toBeVisible();

	const notGoing = attendance(guest).getByRole("button", {
		name: "I'm not going",
		exact: true,
	});
	await notGoing.click();
	await expect(notGoing).toHaveAttribute("aria-pressed", "true");

	const notGoingGroup = answers.locator("div", {
		has: page.getByRole("heading", { name: "Not going", exact: true }),
	});
	await expect(notGoingGroup.getByRole("listitem")).toContainText(GUEST_NAME);
	await expect(answers.getByText(/Total people/)).toHaveCount(0);

	const scan = await axeBuilder(page).analyze();
	expect(scan.violations).toEqual([]);
	expect(scan.passes.length).toBeGreaterThan(0);

	await guestContext.close();
});
