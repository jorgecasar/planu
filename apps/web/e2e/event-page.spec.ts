import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { openMoreMenu } from "./tests/card-actions.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

/** An event's own page (#805): `/app/events/:id`. */
const EVENT_URL = /\/app\/events\/[^/]+$/;

/** A planned event (a day and a time), so the calendar actions show too. */
async function createPlannedEvent(
	page: import("@playwright/test").Page,
	title: string,
): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page
		.getByLabel("Description")
		.fill("Tickets at https://example.com/tickets");
	await page.getByLabel("Location").fill("Madrid");
	await page.locator("summary", { hasText: "Tags" }).click();
	await page.getByRole("textbox", { name: "Tags" }).fill("música");
	await page.getByRole("textbox", { name: "Tags" }).press("Enter");
	await page.getByLabel("Day", { exact: true }).fill("2030-06-12");
	await page.getByLabel("Starts", { exact: true }).fill("20:00");
	await page.getByLabel("Ends", { exact: true }).fill("22:00");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
	await expect(page.getByRole("heading", { name: title })).toBeVisible();
}

test("pulsar la tarjeta abre la página del evento con todas sus acciones", async ({
	page,
}) => {
	await signUpVerified(page);
	await createPlannedEvent(page, "Concierto en el parque");

	await page.getByRole("link", { name: "Concierto en el parque" }).click();
	await expect(page).toHaveURL(EVENT_URL);

	const heading = page.getByRole("heading", {
		level: 2,
		name: "Concierto en el parque",
	});
	await expect(heading).toBeFocused();
	await expect(page.getByText("Madrid")).toBeVisible();
	await expect(
		page.getByRole("link", { name: "https://example.com/tickets" }),
	).toBeVisible();
	for (const name of ["Edit", "Share", "To calendar"]) {
		await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
	}
	await openMoreMenu(page);
	for (const name of ["Download .ics", "Delete"]) {
		await expect(
			page.getByRole("menuitem", { name, exact: true }),
		).toBeVisible();
	}
	await page.keyboard.press("Escape");
	// The menu fades out: axe would measure the contrast of half-gone items.
	await expect(
		page.getByRole("menuitem", { name: "Delete", exact: true }),
	).toBeHidden();
	await expect(
		page.getByRole("list", { name: "Tags" }).getByText("música"),
	).toBeVisible();
	expect((await axeBuilder(page).analyze()).violations).toEqual([]);

	// Back to the list, the keyboard lands on the card it left from.
	await page
		.locator("planu-event-page")
		.getByRole("link", { name: "Plans" })
		.click();
	await expectBackOnList(page);
	await expect(
		page.getByRole("link", { name: "Concierto en el parque" }),
	).toBeFocused();
});

test("la página funciona con un enlace directo y editar se queda en ella", async ({
	page,
}) => {
	await signUpVerified(page);
	await createPlannedEvent(page, "Teatro");
	await page.getByRole("link", { name: "Teatro" }).click();
	await expect(page).toHaveURL(EVENT_URL);
	const url = page.url();

	await page.goto(url);
	await expect(
		page.getByRole("heading", { level: 2, name: "Teatro" }),
	).toBeVisible();

	await page.getByRole("button", { name: "Edit", exact: true }).click();
	await page.getByLabel("Title").fill("Teatro del barrio");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expect(page).toHaveURL(url);
	await expect(
		page.getByRole("heading", { level: 2, name: "Teatro del barrio" }),
	).toBeVisible();
});

test("borrar desde la página vuelve a la lista sin el evento", async ({
	page,
}) => {
	await signUpVerified(page);
	await createPlannedEvent(page, "Para borrar");
	await page.getByRole("link", { name: "Para borrar" }).click();

	await openMoreMenu(page);
	await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
	await expectBackOnList(page);
	await expect(page.getByText("Plan deleted")).toBeVisible();
	await expect(page.getByRole("heading", { name: "Para borrar" })).toHaveCount(
		0,
	);
});

test("un enlace a un evento que no existe lo dice claramente", async ({
	page,
}) => {
	await signUpVerified(page);
	await page.goto("/app/events/does-not-exist");
	await expect(
		page.getByRole("heading", { name: "Plan not found" }),
	).toBeVisible();
});
