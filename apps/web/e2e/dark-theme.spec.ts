import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { expectNoViolations } from "./tests/axe.js";
import { cardAction, openEventPage } from "./tests/card-actions.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

// HU-1450: the app follows the system color theme.
test.use({ colorScheme: "dark" });

const VIEWPORTS = {
	mobile: { width: 320, height: 720 },
	desktop: { width: 1280, height: 800 },
} as const;

/** Axe at both widths, with a screenshot of each for the pull request. */
async function scanDark(page: Page, screen: string): Promise<void> {
	for (const [name, size] of Object.entries(VIEWPORTS)) {
		await page.setViewportSize(size);
		await expectNoViolations(page, `dark ${screen} ${name}`);
		await page.screenshot({
			path: test.info().outputPath(`${screen}-${name}.png`),
			fullPage: true,
		});
	}
}

test("the theme follows the system without a reload", async ({ page }) => {
	const html = page.locator("html");
	await page.goto("/app/login");
	await expect(html).toHaveClass(/\bwa-dark\b/);
	await expect(html).not.toHaveClass(/\bwa-light\b/);

	await page.emulateMedia({ colorScheme: "light" });
	await expect(html).toHaveClass(/\bwa-light\b/);
	await expect(html).not.toHaveClass(/\bwa-dark\b/);
});

test("the main screens pass axe in dark", async ({ page }) => {
	await page.goto("/app/login");
	await expect(page.getByRole("heading", { name: "planu" })).toBeVisible();
	await scanDark(page, "login");

	await signUpVerified(page);
	await openEditorByHand(page);
	await page.getByLabel("Title").fill("Summer concert");
	await page.getByLabel("Location").fill("Madrid");
	await scanDark(page, "editor");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expect(
		page.getByRole("heading", { name: "Summer concert" }),
	).toBeVisible();
	await expectBackOnList(page);
	await scanDark(page, "list");

	await openEventPage(page, "Summer concert");
	await scanDark(page, "event");
	await cardAction(page, "Share", "Summer concert");
	await expect(page.getByLabel("Invite by email")).toBeVisible();
	await scanDark(page, "share");

	await page.goto("/app/inbox");
	await expect(page.locator("planu-inbox-page")).toBeVisible();
	await scanDark(page, "inbox");

	await page.goto("/app/profile");
	await expect(page.getByRole("heading", { name: "My account" })).toBeVisible();
	await scanDark(page, "account");
});
