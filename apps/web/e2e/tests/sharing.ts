import { expect, type Page } from "@playwright/test";
import { cardAction, openEventPage } from "./card-actions.js";
import { expectBackOnList, openEditorByHand } from "./new-event.js";

/** Creates a plan and invites `guest` to it; returns its title. */
export async function inviteToNewPlan(
	page: Page,
	guest: string,
): Promise<string> {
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

/** Accepts the only pending invitation and opens the plan's page. */
export async function acceptAndOpen(page: Page, title: string): Promise<void> {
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
