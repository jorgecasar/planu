import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

/** Unsaved changes on the event form (#839), against the real router. */
const EDITOR_URL = /\/app\/events\/new\?mode=manual$/;

/** A stopped Back never commits, so `goBack` would wait for it forever. */
const back = (page: import("@playwright/test").Page) =>
	page.evaluate(() => window.history.back());

test.beforeEach(async ({ page }) => {
	await signUpVerified(page);
	await openEditorByHand(page);
});

test("links, Back and the menu ask before unsaved changes are lost", async ({
	page,
}) => {
	const title = page.getByLabel("Title");
	const dialog = page.getByRole("dialog", { name: "Leave without saving?" });
	const stay = page.getByRole("button", { name: "Keep editing" });
	const leave = page.getByRole("button", { name: "Leave", exact: true });
	await title.fill("Unsaved plan");

	await page.getByRole("link", { name: "planu" }).click();
	await expect(dialog).toBeVisible();
	await expect(page).toHaveURL(EDITOR_URL);
	// Polled: mid fade-in, the dialog's text fails the contrast check.
	await expect
		.poll(async () => (await axeBuilder(page).analyze()).violations)
		.toEqual([]);
	await stay.click();
	await expect(dialog).toBeHidden();

	await back(page);
	await expect(dialog).toBeVisible();
	await expect(page).toHaveURL(EDITOR_URL);
	await stay.click();
	await expect(title).toHaveValue("Unsaved plan");

	await page.locator("header wa-dropdown wa-button").click();
	await page.getByRole("menuitem", { name: "My account" }).click();
	await expect(dialog).toBeVisible();
	await expect(page).toHaveURL(EDITOR_URL);
	await leave.click();
	await expect(page).toHaveURL(/\/app\/profile$/);
});

test("leaving by Back goes back", async ({ page }) => {
	await page.getByLabel("Title").fill("Unsaved plan");
	await back(page);
	await page.getByRole("button", { name: "Leave", exact: true }).click();
	await expect(page).toHaveURL(/\/app\/events\/new$/);
});

test("closing the tab gets the browser's warning, saving does not", async ({
	page,
}) => {
	await page.getByLabel("Title").fill("Saved plan");
	const unload = () =>
		page.evaluate(
			() =>
				!window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
		);
	expect(await unload()).toBe(true);

	await page.getByRole("button", { name: "Save event" }).click();
	await expectBackOnList(page);
	await expect(page.getByRole("dialog")).toHaveCount(0);
	expect(await unload()).toBe(false);
});
