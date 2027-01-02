import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { cardAction } from "./tests/card-actions.js";
import {
	expectBackOnList,
	openEditorByHand,
	openEditorOfEvent,
} from "./tests/new-event.js";
import { createVerifiedAccount, newEmail, signIn } from "./verified-account.js";

/**
 * Keyboard contract of the app dialogs (WCAG 2.1.2, 2.4.3): focus moves in,
 * Tab never leaves, Escape closes, and focus goes back to the opener.
 */

/** Tag chain, from the focused element up through every shadow root. */
async function focusPath(page: Page): Promise<string[]> {
	return page.evaluate(() => {
		let el: Element | null = document.activeElement;
		while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
		const path: string[] = [];
		let node: Node | null = el;
		while (node) {
			if (node instanceof Element) path.push(node.localName);
			node =
				node.parentNode instanceof ShadowRoot
					? node.parentNode.host
					: node.parentNode;
		}
		return path;
	});
}

/**
 * Tab through more stops than the dialog has. Web Awesome opens a native
 * modal `<dialog>`, which makes the page behind inert: leaving the last
 * control hands focus to the browser chrome (`body` in headless Chromium)
 * and then back into the dialog, never to the page. So each stop is either
 * inside the dialog or on the bare document, and never on page content.
 */
async function expectTabStaysIn(page: Page, host: string): Promise<void> {
	for (let i = 0; i < 28; i++) {
		await page.keyboard.press(i < 14 ? "Tab" : "Shift+Tab");
		const path = await focusPath(page);
		const onBareDocument = path.join() === "body,html";
		expect(onBareDocument || path.includes(host), path.join(">")).toBe(true);
	}
}

test("the share dialog traps Tab, closes on Escape and returns focus to the event's page", async ({
	page,
}) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);
	await openEditorByHand(page);
	await page.getByLabel("Title").fill("Focus probe");
	await page.getByLabel("Description").fill("About focus");
	await page.getByLabel("Location").fill("Madrid");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
	await cardAction(page, "Share");
	await expect(page.getByLabel("Invite by email")).toBeVisible();
	await expect.poll(() => focusPath(page)).toContain("planu-share-dialog");
	await expectTabStaysIn(page, "planu-share-dialog");
	await page.keyboard.press("Escape");
	await expect(page.getByLabel("Invite by email")).toBeHidden();
	await expect.poll(() => focusPath(page)).toContain("planu-event-page");
});

test("the event editor page focuses the title and ‹ Planes hands the keyboard back to the list", async ({
	page,
}) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);
	await openEditorByHand(page);
	await expect(page.getByLabel("Title")).toBeFocused();
	await page
		.getByRole("main")
		.getByRole("link", { name: "Plans", exact: true })
		.click();
	await expectBackOnList(page);
	await expect(page.getByLabel("Title")).toBeHidden();
	// Tab needs something to land on: the list is painted after the URL changes.
	await expect(page.getByText("You have no plans yet.")).toBeVisible();
	await page.keyboard.press("Tab");
	const path = await focusPath(page);
	expect(path.join(">")).not.toContain("planu-event-editor");
	expect(path.join()).not.toBe("body,html");
});

test("editing an event opens its own page and Cancel returns to the event's page with the keyboard usable", async ({
	page,
}) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);
	await createEvent(page, "Edit probe");
	await openEditorOfEvent(page, "Edit probe");
	await expect(page.getByLabel("Title")).toBeFocused();
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(page).toHaveURL(/\/app\/events\/[^/]+$/);
	await expect(page.getByRole("heading", { name: "Edit probe" })).toBeVisible();
	await page.keyboard.press("Tab");
	const path = await focusPath(page);
	expect(path.join(">")).not.toContain("planu-event-editor");
	expect(path.join()).not.toBe("body,html");
});

test("deleting an event opens no dialog and Undo brings it back", async ({
	page,
}) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);
	await openEditorByHand(page);
	await page.getByLabel("Title").fill("Delete probe");
	await page.getByLabel("Description").fill("About focus");
	await page.getByLabel("Location").fill("Madrid");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
	await cardAction(page, "Delete");
	await expect(page.locator("wa-dialog[open]")).toHaveCount(0);
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(
		page.locator("#listing").getByRole("link", { name: "Delete probe" }),
	).toBeVisible();
});

test("the delete-account dialog traps Tab, closes on Escape and returns focus to its button", async ({
	page,
}) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);
	await page.goto("/app/profile");
	const opener = page.getByRole("button", { name: "Delete account" });
	await opener.click();
	const confirm = page.getByLabel("Email");
	await expect(confirm).toBeVisible();
	await expect.poll(() => focusPath(page)).toContain("wa-dialog");
	await expectTabStaysIn(page, "wa-dialog");
	await page.keyboard.press("Escape");
	await expect(confirm).toBeHidden();
	await expect(opener).toBeFocused();
});

test("Escape does not interrupt a deletion in progress", async ({ page }) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);
	await page.goto("/app/profile");
	await page.getByRole("button", { name: "Delete account" }).click();
	await page.getByLabel("Email").fill(email);
	// Hold every Firestore call so the deletion stays in its first step.
	let release = (): void => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(/:8981\//, async (route) => {
		await gate;
		await route.continue();
	});
	const dialog = page.locator("wa-dialog");
	await dialog.getByRole("button", { name: "Delete account" }).click();
	await expect(dialog.getByRole("button", { name: "Deleting…" })).toBeVisible();
	await page.keyboard.press("Escape");
	// `open` reflects to the attribute, and the close animation is short: wait
	// past it before asserting the dialog is still there.
	await page.waitForTimeout(500);
	await expect(dialog).toHaveAttribute("open", "");
	await expect(dialog.getByRole("button", { name: "Deleting…" })).toBeVisible();
	release();
	await expect(page).toHaveURL(/\/app\/login$/, { timeout: 15_000 });
});

/** Saves a minimal event through the editor. */
async function createEvent(
	page: Page,
	title: string,
	description = "About focus",
): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByLabel("Description").fill(description);
	await page.getByLabel("Location").fill("Madrid");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
}

async function deletePlan(page: Page, title: string): Promise<void> {
	await cardAction(page, "Delete", title);
	await expectBackOnList(page);
}

test("deleting an event moves the focus to a neighbouring card, then to the search field, then to the empty state's main button", async ({
	page,
}) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);
	await createEvent(page, "Focus one");
	await createEvent(page, "Focus two");
	// HU-1256: a plan the search hides keeps the filters once the other two go.
	await createEvent(page, "Hidden plan", "Elsewhere");
	const search = page.getByRole("searchbox", { name: "Search" });
	await search.fill("focus");
	await expect(page.locator("planu-event-card")).toHaveCount(2);

	await deletePlan(page, "Focus one");

	await expect(page.locator("planu-event-card")).toHaveCount(1);
	await expect(
		page
			.locator("#listing")
			.getByRole("link", { name: "Focus two", exact: true }),
	).toBeFocused();

	await deletePlan(page, "Focus two");

	await expect(page.locator("planu-event-card")).toHaveCount(0);
	await expect(search).toBeFocused();

	await search.fill("");
	await expect(page.locator("planu-event-card")).toHaveCount(1);
	await deletePlan(page, "Hidden plan");

	await expect(page.locator("planu-event-card")).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Create your first plan" }),
	).toBeFocused();
});
