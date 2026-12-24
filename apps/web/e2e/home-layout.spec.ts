import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { closeFilters, openFilters } from "./tests/filters.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

const PHONE = { width: 390, height: 844 };

async function createEvent(
	page: Page,
	title: string,
	extra: { start?: string; description?: string; tags?: string[] } = {},
): Promise<void> {
	await openEditorByHand(page);
	await expect(page.getByLabel("Title")).toBeVisible();
	await page.getByLabel("Title").fill(title);
	if (extra.description) {
		await page.locator("summary", { hasText: "Description" }).click();
		await page.getByLabel("Description").fill(extra.description);
	}
	if (extra.start) await page.getByLabel("Start date").fill(extra.start);
	if (extra.tags) await page.locator("summary", { hasText: "Tags" }).click();
	for (const tag of extra.tags ?? []) {
		await page.getByRole("textbox", { name: "Tags" }).fill(tag);
		await page.getByRole("textbox", { name: "Tags" }).press("Enter");
	}
	await page.getByRole("button", { name: "Save event" }).click();
	await expectBackOnList(page);
	await expect(page.getByRole("heading", { name: title })).toBeVisible();
}

/** Whether the whole box of `locator` lies inside the viewport. */
async function inViewport(page: Page, locator: Locator): Promise<boolean> {
	const box = await locator.boundingBox();
	const viewport = page.viewportSize();
	if (!box || !viewport) return false;
	return (
		box.y >= 0 &&
		box.x >= 0 &&
		box.y + box.height <= viewport.height &&
		box.x + box.width <= viewport.width
	);
}

/** A day relative to today, as `<input type="date">` wants it. */
function dayFromToday(offset: number): string {
	const date = new Date();
	date.setDate(date.getDate() + offset);
	const pad = (value: number) => `${value}`.padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

test("en el móvil, lo próximo, varias tarjetas y «Nuevo evento» se ven sin hacer scroll", async ({
	page,
}) => {
	await page.setViewportSize(PHONE);
	await signUpVerified(page);
	await createEvent(page, "Concierto de verano", {
		start: dayFromToday(3),
		description: "Al aire libre, en el parque. ".repeat(6),
		tags: ["música", "verano", "aire libre"],
	});
	await createEvent(page, "Cena de empresa", { start: dayFromToday(10) });
	await createEvent(page, "Ideas para el viaje");
	await page.reload();

	// #777: the next plan first, under its own heading; the rest compact.
	await expect(page.getByRole("heading", { name: "Next up" })).toBeVisible();
	// #801: each group says what it holds, visibly and to screen readers.
	await expect(
		page.getByRole("heading", { name: "Next up" }),
	).toHaveAccessibleDescription("The soonest plan from today on.");
	await expect(page.getByText("The soonest plan from today on.")).toBeVisible();
	const first = page.locator("planu-event-card").first();
	await expect(first.getByRole("heading")).toHaveText("Concierto de verano");
	expect(await inViewport(page, first.getByRole("heading"))).toBe(true);
	const firstActions = first.getByRole("button", { name: /^More actions/ });
	expect(await inViewport(page, firstActions)).toBe(true);
	expect(
		await inViewport(
			page,
			page.getByRole("heading", { name: "Cena de empresa" }),
		),
	).toBe(true);
	await expect(
		page.getByRole("heading", { name: "Not planned yet (1)" }),
	).toBeVisible();

	// Search and «Filters» share one row: view, order and export wait in it.
	const search = await page
		.getByRole("searchbox", { name: "Search" })
		.boundingBox();
	const filters = await page
		.getByRole("button", { name: /^Filters/ })
		.boundingBox();
	expect(
		Math.abs(
			(search?.y ?? 0) +
				(search?.height ?? 0) -
				((filters?.y ?? 0) + (filters?.height ?? 0)),
		),
	).toBeLessThan(8);
	await expect(page.getByRole("radiogroup", { name: "View" })).toBeHidden();

	// Inline, never fixed over the list or the privacy banner.
	const newEvent = page.getByRole("button", { name: "New event" });
	expect(await inViewport(page, newEvent)).toBe(true);
	expect(
		await page
			.locator("planu-events-view wa-button.new")
			.evaluate((el) => getComputedStyle(el).position),
	).not.toBe("fixed");
	const consent = page.getByRole("region", { name: "Your privacy choices" });
	if ((await consent.count()) > 0) {
		await consent
			.getByRole("button", { name: "Allow", exact: true })
			.click({ trial: true });
	}

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);
});

test("en escritorio, «Nuevo evento» va en la misma fila que la búsqueda", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await signUpVerified(page);

	const newEvent = page.locator("planu-events-view wa-button.new");
	await expect(newEvent).toBeVisible();
	expect(
		await newEvent.evaluate((el) => getComputedStyle(el).position),
	).not.toBe("fixed");
	const search = await page
		.getByRole("searchbox", { name: "Search" })
		.boundingBox();
	const button = await newEvent.boundingBox();
	expect(
		Math.abs(
			(search?.y ?? 0) +
				(search?.height ?? 0) -
				((button?.y ?? 0) + (button?.height ?? 0)),
		),
	).toBeLessThan(8);
});

test("vista, orden y exportar se abren en el cajón de «Filters»", async ({
	page,
}) => {
	await page.setViewportSize(PHONE);
	await signUpVerified(page);

	await openFilters(page);
	await expect(page.getByRole("radiogroup", { name: "View" })).toBeVisible();
	await expect(page.getByRole("combobox", { name: "Sort by" })).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Export calendar" }),
	).toBeVisible();
	await closeFilters(page);
});
