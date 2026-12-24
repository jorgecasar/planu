import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { cardAction } from "./tests/card-actions.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { expectNoHorizontalScroll, REFLOW_VIEWPORT } from "./tests/reflow.js";
import { signUpVerified } from "./verified-account.js";

// WCAG 2.1 SC 1.4.10: no horizontal scrolling at 320 CSS px wide.

test("login does not scroll sideways at 320 px", async ({ page }) => {
	await page.goto("/app/login");
	await expect(page.getByRole("heading", { name: "planu" })).toBeVisible();
	await expectNoHorizontalScroll(page, "login");
});

test("events list, empty and with an event, does not scroll sideways at 320 px", async ({
	page,
}) => {
	await signUpVerified(page);
	await expect(page.getByRole("button", { name: "New event" })).toBeVisible();
	await expectNoHorizontalScroll(page, "empty list");

	await openEditorByHand(page);
	await page.getByLabel("Title").fill("Summer concert");
	await page.getByRole("button", { name: "Save event" }).click();
	await expect(
		page.getByRole("heading", { name: "Summer concert" }),
	).toBeVisible();
	await expectBackOnList(page);
	await expectNoHorizontalScroll(page, "list with an event");

	await cardAction(page, "Share");
	await expect(page.getByLabel("Invite by email")).toBeVisible();
	await expectNoHorizontalScroll(page, "share dialog");
});

test("Save stays at the bottom of the event form at 320 px", async ({
	page,
	context,
}) => {
	await signUpVerified(page);
	await page.setViewportSize(REFLOW_VIEWPORT);
	await openEditorByHand(page);

	const save = page.getByRole("button", { name: "Save event" });
	await page.evaluate(() => window.scrollTo(0, 0));
	await expect(save).toBeInViewport({ ratio: 1 });
	await expectNoHorizontalScroll(page, "event form");

	const top = async () => (await save.boundingBox())?.y ?? 0;
	const bottom = async (target: Locator) => {
		const box = await target.boundingBox();
		return box ? box.y + box.height : Number.POSITIVE_INFINITY;
	};

	// A field left right under the bar is scrolled clear of it on focus.
	const field = page.getByLabel("Location");
	await field.evaluate((element) => {
		const { bottom } = element.getBoundingClientRect();
		window.scrollBy(0, bottom - window.innerHeight);
	});
	await field.focus();
	expect(await bottom(field)).toBeLessThanOrEqual(await top());

	// Neither does a toast cover it.
	await context.setOffline(true);
	const toast = page.locator("planu-connectivity-toast [role=status] span");
	await expect(toast).toBeVisible();
	expect(await bottom(toast)).toBeLessThanOrEqual(await top());
	await context.setOffline(false);
});

test("profile does not scroll sideways at 320 px", async ({ page }) => {
	await signUpVerified(page);
	await page.goto("/app/profile");
	await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
	await expectNoHorizontalScroll(page, "profile");
});
