import { expect, type Page } from "@playwright/test";

const EVENT_PAGE_PATH = /^\/app\/events\/(?!new$)[^/]+$/;

/**
 * Since HU-1141, the card has no buttons: every action is on the event's page.
 * Stays there if already open. Without a title, the first card: most specs have
 * a single event on screen.
 */
export async function openEventPage(page: Page, title?: string): Promise<void> {
	if (!EVENT_PAGE_PATH.test(new URL(page.url()).pathname)) {
		const cards = page.locator("planu-event-card");
		const link = title
			? cards.getByRole("link", { name: title, exact: true })
			: cards.locator("h3 a").first();
		await link.click();
	}
	await expect(page.locator("planu-event-page")).toBeVisible();
}

/** Delete, Leave and the .ics download live behind «⋯» (HU-1227). */
export async function openMoreMenu(page: Page): Promise<void> {
	await page
		.locator("planu-event-page")
		.getByRole("button", { name: "More actions" })
		.click();
}

export async function cardAction(
	page: Page,
	action: "Edit" | "Share" | "Delete" | "Leave",
	title?: string,
): Promise<void> {
	await openEventPage(page, title);
	const inMenu = action === "Delete" || action === "Leave";
	if (inMenu) await openMoreMenu(page);
	await page
		.locator("planu-event-page")
		.getByRole(inMenu ? "menuitem" : "button", { name: action, exact: true })
		.click();
}
