import { expect, type Page } from "@playwright/test";

const RAIL_QUERY = "(min-width: 1024px)";

async function isRailLayout(page: Page): Promise<boolean> {
	return page.evaluate((query) => window.matchMedia(query).matches, RAIL_QUERY);
}

/**
 * Ownership, dates and tags live in the «Filters» drawer below 1024 px (GH-188)
 * and in an inline left rail from 1024 px up (HU-978).
 */
export async function openFilters(page: Page): Promise<void> {
	if (await isRailLayout(page)) {
		await expect(
			page.getByRole("complementary", { name: "Filters" }),
		).toBeVisible();
		return;
	}
	// Its own «shown» event, not its fields: axe scanning it mid-slide
	// measured its labels at 1.24:1. `getAnimations()` returned too early.
	const shown = page.locator("planu-event-filters").evaluate(
		(host) =>
			new Promise<void>((resolve) => {
				host.shadowRoot
					?.querySelector("wa-drawer")
					?.addEventListener("wa-after-show", () => resolve(), {
						once: true,
					});
			}),
	);
	await page.getByRole("button", { name: /^Filters/ }).click();
	await shown;
}

export async function closeFilters(page: Page): Promise<void> {
	if (await isRailLayout(page)) {
		await expect(page.getByRole("radiogroup", { name: "Show" })).toBeVisible();
		return;
	}
	await page.keyboard.press("Escape");
	await expect(page.getByRole("radiogroup", { name: "Show" })).toBeHidden();
}
