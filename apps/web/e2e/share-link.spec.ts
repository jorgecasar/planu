import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { fakeAppCheckExchange, seedShareLink } from "./tests/share-link.js";
import { createVerifiedAccount, newEmail, signIn } from "./verified-account.js";

const FIRESTORE_EMULATOR =
	"http://127.0.0.1:8981/v1/projects/demo-planu/databases/planu/documents";
const ADMIN = { Authorization: "Bearer owner" };
const REDEEM_FUNCTION = "/europe-west1/redeemShareLink";

const newTitle = (base: string) =>
	`${base} ${Math.random().toString(36).slice(2, 7)}`;

async function createEvent(page: Page, title: string): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByRole("button", { name: "Save plan" }).click();
	await expect(page.getByRole("heading", { name: title })).toBeVisible();
	await expectBackOnList(page);
}

/** The event's document path under `documents/`, found by its unique title. */
async function findEventPath(page: Page, title: string): Promise<string> {
	let path: string | undefined;
	await expect
		.poll(async () => {
			const response = await page.request.post(
				`${FIRESTORE_EMULATOR}:runQuery`,
				{
					headers: ADMIN,
					data: {
						structuredQuery: {
							from: [{ collectionId: "events" }],
							where: {
								fieldFilter: {
									field: { fieldPath: "title" },
									op: "EQUAL",
									value: { stringValue: title },
								},
							},
						},
					},
				},
			);
			const rows = (await response.json()) as { document?: { name: string } }[];
			path = rows
				.find((row) => row.document)
				?.document?.name.split("/documents/")[1];
			return path;
		})
		.toBeDefined();
	return path as string;
}

test("a share link opened signed out ends on the plan after signing in", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title = newTitle("Enlace");
	const token = randomUUID();
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	await signIn(page, owner);
	await createEvent(page, title);
	const eventPath = await findEventPath(page, title);
	const eventId = eventPath.split("/").at(-1) as string;
	await seedShareLink(page.request, {
		eventId,
		token,
		title,
		ownerName: "Owner",
	});

	// The guest, in a browser of their own with no session.
	const context = await browser.newContext();
	const guestPage = await context.newPage();
	await fakeAppCheckExchange(guestPage);
	let redeemed = 0;
	guestPage.on("response", (response) => {
		if (
			response.request().method() === "POST" &&
			response.url().endsWith(REDEEM_FUNCTION)
		) {
			redeemed++;
		}
	});
	const opened: string[] = [];
	guestPage.on("framenavigated", (frame) => {
		if (frame === guestPage.mainFrame()) opened.push(frame.url());
	});

	await guestPage.goto(
		`/app/share#${new URLSearchParams({ event: eventId, token })}`,
	);
	await expect(guestPage.getByRole("heading", { name: title })).toBeVisible();
	await expect(
		guestPage.getByRole("link", { name: "Save it to my plans" }),
	).toBeVisible();
	const preview = await axeBuilder(guestPage).analyze();
	expect(preview.violations).toEqual([]);

	// Signing in from the preview, without ever going back to the link.
	await guestPage
		.getByRole("link", { name: "I already have an account: sign in" })
		.click();
	const panel = guestPage
		.getByRole("tabpanel")
		.filter({ hasText: "Password" })
		.first();
	await panel.getByLabel("Email").fill(guest);
	await panel.getByLabel("Password", { exact: true }).fill("secret123");
	await panel.getByRole("button", { name: "Sign in" }).click();

	await expect(guestPage).toHaveURL(new RegExp(`/app/events/${eventId}$`));
	await expect(
		guestPage.getByRole("heading", { name: title, exact: true }),
	).toBeVisible();
	expect(redeemed).toBe(1);
	// Only the first visit carried the link: the rest of the way got there alone.
	expect(opened.filter((url) => url.includes(token))).toHaveLength(1);

	await context.close();
});
