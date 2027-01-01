import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

// A phone, short enough for the list behind the panel to have somewhere to scroll.
test.use({ viewport: { width: 390, height: 500 } });

const TITLE = "Concierto de verano";

function today(): string {
	const date = new Date();
	const pad = (value: number) => `${value}`.padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function createPlanToday(page: Page, title: string): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByLabel("Day", { exact: true }).fill(today());
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** A wheel turn is handled after the call returns. */
async function wheel(page: Page): Promise<void> {
	await page.mouse.move(195, 250);
	await page.mouse.wheel(0, 400);
	await page.waitForTimeout(250);
}

test("on a phone the month panel shows a day's plans and gives the page back", async ({
	page,
}) => {
	await signUpVerified(page);
	await createPlanToday(page, TITLE);
	await createPlanToday(page, "Feria del libro");

	const menu = page.locator("planu-month-menu");
	const toggle = menu.locator("button[aria-expanded]");

	// Closed, the page does scroll: otherwise the lock below would prove nothing.
	await wheel(page);
	await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
	await page.evaluate(() => window.scrollTo(0, 0));

	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-expanded", "true");

	// Away from today first, so that choosing the day is what shows the plan.
	const plan = menu.getByRole("link", { name: TITLE });
	await menu
		.locator('[role="gridcell"][aria-current="false"]:not(.outside)')
		.first()
		.click();
	await expect(plan).toHaveCount(0);
	await menu.locator('[role="gridcell"][aria-current="date"]').click();
	await expect(plan).toBeVisible();

	await wheel(page);
	expect(await scrollY(page)).toBe(0);

	const scan = await axeBuilder(page).analyze();
	expect(scan.violations).toEqual([]);
	expect(scan.passes.length).toBeGreaterThan(0);

	// From inside the panel, so that focus has to travel back.
	await expect(
		menu.locator('[role="gridcell"][aria-current="date"]'),
	).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(toggle).toHaveAttribute("aria-expanded", "false");
	await expect(toggle).toBeFocused();
	await wheel(page);
	await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
});
