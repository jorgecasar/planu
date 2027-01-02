import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

/** The single «‹ Plans» way back to the list (#1437), against the real router. */
const EVENT_URL = /\/app\/events\/[^/]+$/;
const EDIT_URL = /\/app\/events\/[^/]+\/edit$/;
const TITLE = "Cena con amigos";

/** The page's own «‹ Plans» link; the header's section link lives outside `main`. */
const plansLink = (page: Page) =>
	page.getByRole("main").getByRole("link", { name: "Plans", exact: true });

/** Saves a plan and opens its own page from the list. */
async function openPlanPage(page: Page): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(TITLE);
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
	// The month panel offers the same idea: click the one in the list.
	await page.locator("#listing").getByRole("link", { name: TITLE }).click();
	await expect(page).toHaveURL(EVENT_URL);
}

/** From the plan page, «Edit» opens its editor. */
async function openPlanEditor(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Edit", exact: true }).click();
	await expect(page).toHaveURL(EDIT_URL);
	await expect(page.getByLabel("Title")).toHaveValue(TITLE);
}

test.beforeEach(async ({ page }) => {
	await signUpVerified(page);
	await openPlanPage(page);
});

test("the plan page goes back to the list with its single Plans link", async ({
	page,
}) => {
	await expect(plansLink(page)).toHaveCount(1);
	await plansLink(page).click();
	await expectBackOnList(page);
	await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
});

test("the editor goes back to the list with its single Plans link", async ({
	page,
}) => {
	await openPlanEditor(page);
	await expect(plansLink(page)).toHaveCount(1);
	await plansLink(page).click();
	await expectBackOnList(page);
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(page.getByLabel("Title")).toBeHidden();
	await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
});

test("the Plans link asks before unsaved changes in the editor are lost", async ({
	page,
}) => {
	const dialog = page.getByRole("dialog", { name: "Leave without saving?" });
	const title = page.getByLabel("Title");
	await openPlanEditor(page);
	await title.fill("Cena cambiada");

	await plansLink(page).click();
	await expect(dialog).toBeVisible();
	await expect(page).toHaveURL(EDIT_URL);
	await page.getByRole("button", { name: "Keep editing" }).click();
	await expect(dialog).toBeHidden();
	await expect(title).toHaveValue("Cena cambiada");

	await plansLink(page).click();
	await expect(dialog).toBeVisible();
	await page.getByRole("button", { name: "Leave", exact: true }).click();
	await expectBackOnList(page);
	await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Cena cambiada" }),
	).toHaveCount(0);
});
