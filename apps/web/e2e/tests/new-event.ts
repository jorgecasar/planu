import { expect, type Page } from "@playwright/test";
import { cardAction } from "./card-actions.js";

/** `/app/events/new`, with or without its `?mode=` query. */
const NEW_EVENT_URL = /\/app\/events\/new(\?mode=(image|text|link|manual))?$/;

/** The listing: where saving or cancelling the editor leaves the person. */
const HOME_URL = /\/app\/?$/;

/**
 * Since #761, «New plan» is a page of its own (one field for a link or a text,
 * a poster photo, write it myself), not a dialog over the list.
 */
export async function openNewEventPage(page: Page): Promise<void> {
	await page.getByRole("link", { name: "New plan" }).click();
	await expect(page).toHaveURL(NEW_EVENT_URL);
	await expect(page.getByRole("heading", { name: "New plan" })).toBeVisible();
}

/** Picks one of the page's options; the AI ones only exist when the AI does. */
export async function chooseNewEventMode(
	page: Page,
	option: "Upload a photo of a poster" | "I'll write it myself",
): Promise<void> {
	await page.getByRole("button", { name: option }).click();
}

/** Pastes into the single field and asks for it to be filled in. */
export async function fillItInFor(page: Page, value: string): Promise<void> {
	await page.getByLabel("Paste a link or a text").fill(value);
	await page.getByRole("button", { name: "Fill it in for me" }).click();
}

/** Opens the event editor the by-hand way: «New plan», «I'll write it myself». */
export async function openEditorByHand(page: Page): Promise<void> {
	await openNewEventPage(page);
	await chooseNewEventMode(page, "I'll write it myself");
	await expect(page).toHaveURL(/\/app\/events\/new\?mode=manual$/);
	await expect(page.getByLabel("Title")).toBeVisible();
}

/** Opens an event's editor through its card's «⋯» menu, on its own page. */
export async function openEditorOfEvent(
	page: Page,
	title?: string,
): Promise<void> {
	await cardAction(page, "Edit", title);
	await expect(page).toHaveURL(/\/app\/events\/[^/]+\/edit$/);
	await expect(page.getByLabel("Title")).toBeVisible();
}

/** Saving or cancelling a new event returns to the listing. */
export async function expectBackOnList(page: Page): Promise<void> {
	await expect(page).toHaveURL(HOME_URL);
}

/**
 * Saving or cancelling an edit lands on the event's own page (#835). Checks it
 * and goes on to the listing through the header's logo, without reloading.
 */
export async function backToListFromEvent(page: Page): Promise<void> {
	await expect(page).toHaveURL(/\/app\/events\/[^/]+$/);
	await page.getByRole("link", { name: "planu" }).click();
	await expectBackOnList(page);
}
