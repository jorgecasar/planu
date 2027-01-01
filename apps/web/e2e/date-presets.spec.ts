import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { closeFilters, openFilters } from "./tests/filters.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

/** HU-1442: «This weekend» and «This month» on a phone. */
test.use({ viewport: { width: 390, height: 844 } });

const addDays = (date: Date, days: number) =>
	new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

const inputDay = (date: Date) =>
	`${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, "0")}-${`${date.getDate()}`.padStart(2, "0")}`;

async function createDatedEvent(
	page: Page,
	title: string,
	day: Date,
): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByLabel("Day", { exact: true }).fill(inputDay(day));
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
}

async function pickWhen(page: Page, name: string): Promise<void> {
	await openFilters(page);
	await page
		.getByRole("group", { name: "When" })
		.getByRole("button", { name })
		.click();
	await closeFilters(page);
}

async function expectListed(
	page: Page,
	plans: { title: string; listed: boolean }[],
): Promise<void> {
	for (const { title, listed } of plans) {
		await expect(
			page.getByRole("heading", { name: title, exact: true }),
		).toHaveCount(listed ? 1 : 0);
	}
}

test("los atajos de fecha acotan el listado en móvil y se pueden limpiar", async ({
	page,
}) => {
	// The ranges depend on today, so what each one holds is worked out here.
	const today = new Date();
	const weekday = today.getDay();
	const isWeekend = weekday === 0 || weekday === 6;
	// On a Sunday the weekend began yesterday: today is the day still in it.
	const weekendDay = weekday === 0 ? today : addDays(today, 6 - weekday);
	const weekendInMonth = weekendDay.getMonth() === today.getMonth();

	await signUpVerified(page);
	await createDatedEvent(page, "Plan de hoy", today);
	await createDatedEvent(page, "Plan del finde", weekendDay);
	await createDatedEvent(page, "Plan lejano", addDays(today, 60));

	await pickWhen(page, "This weekend");
	await expectListed(page, [
		{ title: "Plan de hoy", listed: isWeekend },
		{ title: "Plan del finde", listed: true },
		{ title: "Plan lejano", listed: false },
	]);
	const counted = page.getByRole("button", { name: "Filters (1)" });
	await expect(counted).toBeVisible();

	await pickWhen(page, "This month");
	await expectListed(page, [
		{ title: "Plan de hoy", listed: true },
		{ title: "Plan del finde", listed: weekendInMonth },
		{ title: "Plan lejano", listed: false },
	]);
	await expect(counted).toBeVisible();

	const clear = page.getByRole("button", { name: "Clear filters" });
	const search = await page.getByRole("searchbox").boundingBox();
	const button = await clear.boundingBox();
	if (!search || !button) throw new Error("Search and clear must be visible");
	const overlap =
		button.x < search.x + search.width &&
		search.x < button.x + button.width &&
		button.y < search.y + search.height &&
		search.y < button.y + button.height;
	expect(overlap).toBe(false);

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);

	await clear.click();
	await expectListed(page, [
		{ title: "Plan de hoy", listed: true },
		{ title: "Plan del finde", listed: true },
		{ title: "Plan lejano", listed: true },
	]);
	await expect(
		page.getByRole("button", { name: "Filters", exact: true }),
	).toBeVisible();
});
