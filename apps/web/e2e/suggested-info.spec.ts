import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { expectNoViolations } from "./tests/axe.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { expectNoHorizontalScroll } from "./tests/reflow.js";
import {
	AUTH_EMULATOR,
	createVerifiedAccount,
	newEmail,
	signIn,
} from "./verified-account.js";

const FIRESTORE_DOCUMENTS =
	"http://127.0.0.1:8981/v1/projects/demo-planu/databases/planu/documents";
/** The emulators take this token as an administrator: it skips the rules. */
const OWNER = { Authorization: "Bearer owner" };
/** Already in normalized form, so its hash is the cache key. */
const INFO_URL = "https://example.com/concert";
const BUTTON = "Generate suggested information";

async function grantPremium(page: Page, email: string): Promise<void> {
	const accounts = `${AUTH_EMULATOR}/projects/demo-planu/accounts`;
	const found = await page.request.post(`${accounts}:lookup`, {
		headers: OWNER,
		data: { email: [email] },
	});
	const { users } = (await found.json()) as { users: { localId: string }[] };
	const granted = await page.request.post(`${accounts}:update`, {
		headers: OWNER,
		data: {
			localId: users[0]?.localId,
			customAttributes: JSON.stringify({ premium: true }),
		},
	});
	expect(granted.ok()).toBe(true);
}

/** Writes the shared cache entry that only the server can write. */
async function seedSuggestion(page: Page): Promise<void> {
	const key = createHash("sha256").update(INFO_URL).digest("hex");
	const text = (stringValue: string) => ({ stringValue });
	const entry = (name: string, label: string, url: string) => ({
		mapValue: { fields: { [name]: text(label), url: text(url) } },
	});
	const inAMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
	const written = await page.request.patch(
		`${FIRESTORE_DOCUMENTS}/suggestedInfo/${key}`,
		{
			headers: OWNER,
			data: {
				fields: {
					infoUrlKey: text(key),
					infoUrl: text(INFO_URL),
					links: {
						arrayValue: {
							values: [
								entry("label", "Tickets", "https://example.com/tickets"),
							],
						},
					},
					sources: {
						arrayValue: {
							values: [
								entry("title", "Venue programme", "https://example.com/venue"),
							],
						},
					},
					updatedAt: { timestampValue: new Date().toISOString() },
					expiresAt: { timestampValue: inAMonth.toISOString() },
				},
			},
		},
	);
	expect(written.ok()).toBe(true);
}

/** Saves a plan with a link through the editor and opens its page. */
async function openPlanPage(page: Page, isPublic: boolean): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill("Concert night");
	await page.getByLabel("Description").fill("Live music");
	await page.getByLabel("Location").fill("Madrid");
	await page.getByText("Image, link and open to anyone").click();
	await page.getByLabel("More information (link)").fill(INFO_URL);
	if (isPublic) await page.getByLabel("It is a public plan").check();
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
	await page
		.locator("#listing")
		.getByRole("link", { name: "Concert night", exact: true })
		.click();
	await expect(
		page.getByRole("link", { name: "More information" }),
	).toBeVisible();
}

async function signedInAccount(page: Page, premium: boolean): Promise<void> {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	// Before signing in, so the first ID token already carries the claim.
	if (premium) await grantPremium(page, email);
	await signIn(page, email);
	await seedSuggestion(page);
}

async function expectSuggestion(page: Page): Promise<void> {
	await expect(
		page.getByRole("heading", { name: "Suggested information" }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Tickets" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();
	await expect(
		page.getByRole("link", { name: "Venue programme" }),
	).toBeVisible();
}

test("a premium account sees the sources and the button on a public event, accessible down to 320 px", async ({
	page,
}) => {
	// Two axe scans on top of the editor, often the first test on a cold server.
	test.slow();
	await signedInAccount(page, true);
	await openPlanPage(page, true);

	await expectSuggestion(page);
	await expect(page.getByRole("button", { name: BUTTON })).toBeVisible();
	await expectNoViolations(page, "public event, premium");
	await expectNoHorizontalScroll(page);
	await expectNoViolations(page, "public event, premium, 320 px");
});

test("an account without premium sees the sources of a public event and no button", async ({
	page,
}) => {
	await signedInAccount(page, false);
	await openPlanPage(page, true);

	await expectSuggestion(page);
	await expect(page.getByRole("button", { name: BUTTON })).toHaveCount(0);
	await expectNoViolations(page, "public event, not premium");
});

test("a private plan shows no suggested information, even to premium with a cached entry", async ({
	page,
}) => {
	await signedInAccount(page, true);
	await openPlanPage(page, false);

	await expect(page.locator("planu-suggested-info")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Tickets" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: BUTTON })).toHaveCount(0);
});
