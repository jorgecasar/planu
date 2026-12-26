import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { cardAction } from "./tests/card-actions.js";
import { openEditorByHand } from "./tests/new-event.js";
import { createVerifiedAccount, newEmail, signIn } from "./verified-account.js";

type SharedGlobal = typeof globalThis & { __shared?: ShareData[] };

async function inviteGuest(page: Page) {
	const owner = newEmail();
	const guest = newEmail();
	const title = `Evento ${Math.random().toString(36).slice(2, 7)}`;
	await createVerifiedAccount(page, owner);
	await signIn(page, owner);
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByRole("button", { name: "Save event" }).click();
	await page.getByRole("heading", { name: title }).waitFor();

	await cardAction(page, "Share");
	const dialog = page.locator("planu-share-dialog");
	await dialog.getByLabel("Invite by email").fill(guest);
	await dialog.getByRole("button", { name: "Invite", exact: true }).click();
	return { dialog, guest, title };
}

test("after inviting with Web Share, a single Share button shares a link that carries no email", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const shared: ShareData[] = [];
		(globalThis as SharedGlobal).__shared = shared;
		Object.defineProperty(navigator, "share", {
			value: async (data: ShareData) => {
				shared.push(data);
			},
			configurable: true,
		});
	});
	const { dialog, guest, title } = await inviteGuest(page);

	const shareButton = dialog.getByRole("button", {
		name: "Share",
		exact: true,
	});
	await expect(shareButton).toBeVisible();
	await expect(dialog.locator(".actions wa-button")).toHaveCount(1);
	await expect(
		dialog.getByRole("button", { name: "Copy link", exact: true }),
	).toHaveCount(0);
	await expect(dialog.getByRole("link", { name: "Send by email" })).toHaveCount(
		0,
	);
	await expect(dialog.locator('[href^="mailto:"]')).toHaveCount(0);

	await shareButton.click();
	await expect
		.poll(() =>
			page.evaluate(() => (globalThis as SharedGlobal).__shared?.length ?? 0),
		)
		.toBe(1);

	const [shared] = await page.evaluate(
		() => (globalThis as SharedGlobal).__shared ?? [],
	);
	const url = shared?.url ?? "";
	expect(shared?.title).toContain(title);
	expect(new URL(url).pathname).toBe("/app/login");
	expect(url).not.toContain(guest);
	expect(url).not.toContain(title);
	expect(JSON.stringify(shared)).not.toContain(guest);
});

test("after inviting without Web Share, a single Copy link button copies a link that carries no email", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "share", {
			value: undefined,
			configurable: true,
		});
	});
	const { dialog, guest, title } = await inviteGuest(page);

	const copyButton = dialog.getByRole("button", {
		name: "Copy link",
		exact: true,
	});
	await expect(copyButton).toBeVisible();
	await expect(dialog.locator(".actions wa-button")).toHaveCount(1);
	await expect(
		dialog.getByRole("button", { name: "Share", exact: true }),
	).toHaveCount(0);
	await expect(dialog.getByRole("link", { name: "Send by email" })).toHaveCount(
		0,
	);
	await expect(dialog.locator('[href^="mailto:"]')).toHaveCount(0);

	await copyButton.click();
	await expect(dialog.getByText("Link copied.")).toBeVisible();

	const copied = await page.evaluate(() => navigator.clipboard.readText());
	expect(new URL(copied).pathname).toBe("/app/login");
	expect(copied).not.toContain(guest);
	expect(copied).not.toContain(title);
});
