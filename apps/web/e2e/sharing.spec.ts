import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import {
	cardAction,
	openEventPage,
	openMoreMenu,
} from "./tests/card-actions.js";
import { closeFilters, openFilters } from "./tests/filters.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { createVerifiedAccount, newEmail, signIn } from "./verified-account.js";

/**
 * Unique titles per run: the emulator keeps data between runs, and looking up a
 * fixed title ended up matching an event from an earlier run instead of the one
 * just created.
 */
const newTitle = (base: string) =>
	`${base} ${Math.random().toString(36).slice(2, 7)}`;

async function createEvent(page: Page, title: string): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByLabel("Description").fill(`About ${title}`);
	await page.getByLabel("Location").fill("Madrid");
	await page.getByRole("button", { name: "Save plan" }).click();
	await expect(page.getByRole("heading", { name: title })).toBeVisible();
	await expectBackOnList(page);
}

interface EmulatorDocument {
	name: string;
	fields: {
		title: { stringValue: string };
		userId: { stringValue: string };
		memberIds: { arrayValue: { values: { stringValue: string }[] } };
	};
}

const FIRESTORE_EMULATOR =
	"http://127.0.0.1:8981/v1/projects/demo-planu/databases/planu/documents";

/**
 * Promotes the guest of the given event to editor, bypassing the rules with the
 * emulator's admin token.
 */
async function promoteToEditor(page: Page, title: string): Promise<void> {
	const admin = { Authorization: "Bearer owner" };

	/**
	 * The event, once the invitation the interface just made is visible here.
	 *
	 * A filtered query rather than listing the collection: the emulator keeps
	 * every event from every run, and a plain GET paginates, so the one just
	 * created eventually stopped being on the first page.
	 */
	const findInvited = async (): Promise<EmulatorDocument | undefined> => {
		const response = await page.request.post(`${FIRESTORE_EMULATOR}:runQuery`, {
			headers: admin,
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
		});
		const rows = (await response.json()) as { document?: EmulatorDocument }[];

		return rows
			.map((row) => row.document)
			.find(
				(candidate): candidate is EmulatorDocument =>
					candidate !== undefined &&
					candidate.fields.memberIds.arrayValue.values.length > 1,
			);
	};

	// Polled rather than read once: the interface has already reported the
	// invitation saved, but this reads through a different path and the two do
	// not have to land in the same instant. Reading once made the test flaky
	// under parallel runs.
	await expect
		.poll(async () => Boolean(await findInvited()), {
			message: `event ${title} never showed an invited guest`,
		})
		.toBe(true);

	const event = await findInvited();
	if (!event) return;

	const owner = event.fields.userId.stringValue;
	const guest = event.fields.memberIds.arrayValue.values
		.map((value) => value.stringValue)
		.find((uid) => uid !== owner);
	expect(guest, `event ${title} has no guests`).toBeDefined();

	// The name the emulator returns is the resource's full path.
	const path = event.name.split("/documents/")[1];
	const patched = await page.request.patch(
		`${FIRESTORE_EMULATOR}/${path}?updateMask.fieldPaths=roles`,
		{
			headers: admin,
			data: {
				fields: {
					roles: {
						mapValue: {
							fields: { [guest as string]: { stringValue: "editor" } },
						},
					},
				},
			},
		},
	);
	expect(patched.ok()).toBe(true);
}

/**
 * Takes the offer. Membership is consensual now, so an invitation on its own
 * changes nothing for the recipient until they act on it.
 */
async function acceptInvitation(guestPage: Page): Promise<void> {
	await guestPage.goto("/app/inbox");
	await guestPage.getByRole("button", { name: "Accept" }).click();
	await backToPlans(guestPage);
}

/** Client-side, so the answer just written is not cut off by a page load. */
async function backToPlans(page: Page): Promise<void> {
	// Scoped to `main`: the header announces the same words.
	await expect(
		page.getByRole("main").getByText("No pending invitations"),
	).toBeVisible();
	await page
		.getByRole("main")
		.getByRole("link", { name: "Plans", exact: true })
		.click();
	// "New plan" stays in the shared header on /app/inbox, so wait for a
	// control that only the home listing renders.
	await expect(page.locator("planu-events-view")).toBeVisible();
}

/**
 * Heading of an event card in the listing, excluding pending invitations whose
 * own card also shows the event title as an `<h3>` (HU-959).
 */
const eventCardHeading = (page: Page, title: string) =>
	page
		.locator("planu-event-card")
		.getByRole("heading", { name: title, exact: true });

/**
 * Picks «Can edit» in the open access menu and waits for the menu to close: the
 * item fades out, and the next click on the trigger must not land mid-animation.
 */
async function chooseEditor(page: Page): Promise<void> {
	const editor = page.getByRole("menuitemcheckbox", { name: "Can edit" });
	await editor.click();
	await expect(editor).toBeHidden();
}

/** A second person, in their own context: separate session and storage. */
async function openSecondSession(
	browser: Browser,
	email: string,
): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await signIn(page, email);
	return page;
}

test("a viewer guest sees the event but cannot touch it", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);

	// The guest signs in first: doing so publishes them to the directory, which
	// is what makes them findable by email.
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, title_);

	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();

	// Nothing reaches the guest until they accept: that is the whole point of
	// the consent gate.
	await guestPage.reload();
	const toInbox = guestPage.getByRole("link", { name: "Go to your inbox" });
	await expect(toInbox).toBeVisible();
	await expect(eventCardHeading(guestPage, title_)).toHaveCount(0);
	await toInbox.click();
	await guestPage.getByRole("button", { name: "Accept" }).click();
	await backToPlans(guestPage);

	// The guest sees it, knows it is not theirs, and is not offered a way to
	// destroy it.
	await expect(eventCardHeading(guestPage, title_)).toBeVisible();
	await expect(guestPage.getByText("Shared: view only")).toBeVisible();
	await expect(guestPage.getByRole("button", { name: "Edit" })).toHaveCount(0);
	const listing = await axeBuilder(guestPage).analyze();
	expect(listing.violations).toEqual([]);
	// Every action lives on the event's page: a missing one must be missing there.
	await openEventPage(guestPage, title_);
	await expect(guestPage.getByRole("button", { name: "Edit" })).toHaveCount(0);
	await openMoreMenu(guestPage);
	await expect(
		guestPage.getByRole("menuitem", { name: "Leave", exact: true }),
	).toBeVisible();
	await expect(guestPage.getByRole("menuitem", { name: "Delete" })).toHaveCount(
		0,
	);
	await expect(guestPage.getByRole("button", { name: "Delete" })).toHaveCount(
		0,
	);
	await expect(guestPage.getByRole("button", { name: "Share" })).toHaveCount(0);
	await guestPage.keyboard.press("Escape");
	// The menu fades out: scanning mid-animation reports its half-faded colours.
	await expect(
		guestPage.getByRole("menuitem", { name: "Leave", exact: true }),
	).toBeHidden();

	const results = await axeBuilder(guestPage).analyze();
	expect(results.violations).toEqual([]);

	await guestPage.context().close();
});

// GH-280: an invitation sent to an address with no account yet waits as an
// offer, and turns into an invitation the first time that address signs in.
test("someone invited before they had an account finds the invitation on arrival", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await signIn(page, owner);
	await createEvent(page, title_);

	// The guest has no account: the offer is addressed to the email alone.
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();

	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await guestPage.getByRole("link", { name: "Go to your inbox" }).click();
	await guestPage.getByRole("button", { name: "Accept" }).click();
	await backToPlans(guestPage);
	await expect(eventCardHeading(guestPage, title_)).toBeVisible();

	await guestPage.context().close();
});

test("promoted to editor, can edit but still cannot delete", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, title_);
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();

	await acceptInvitation(guestPage);

	// The promotion goes through the emulator API rather than the interface's
	// dropdown. What this test checks is **what an editor may do**; that the
	// dropdown works is already covered by the dialog test above, and fighting
	// the listbox here would only add flakiness to a check about something
	// else.
	await promoteToEditor(page, title_);

	await guestPage.reload();
	await expect(guestPage.getByText("Shared: you can edit")).toBeVisible();
	await expect(guestPage.getByRole("button", { name: "Edit" })).toHaveCount(0);
	await openEventPage(guestPage, title_);
	await expect(
		guestPage.getByRole("button", { name: "Edit", exact: true }),
	).toBeVisible();
	await openMoreMenu(guestPage);
	await expect(
		guestPage.getByRole("menuitem", { name: "Leave", exact: true }),
	).toBeVisible();
	await expect(guestPage.getByRole("menuitem", { name: "Delete" })).toHaveCount(
		0,
	);
	await expect(guestPage.getByRole("button", { name: "Delete" })).toHaveCount(
		0,
	);

	await guestPage.context().close();
});

test("a guest can leave the event", async ({ page, browser }) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, title_);
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();

	await acceptInvitation(guestPage);
	await expect(eventCardHeading(guestPage, title_)).toBeVisible();

	// Leaving now asks for confirmation, like deleting does. The dialog is
	// located by its body text: both it and the card's menu offer "Leave".
	await cardAction(guestPage, "Leave", title_);
	await expect(guestPage.getByText("You will stop seeing")).toBeVisible();
	await guestPage
		.getByRole("button", { name: "Leave", exact: true })
		.last()
		.click();
	await expect(
		guestPage.getByRole("heading", { name: title_, exact: true }),
	).toHaveCount(0);

	// And it still exists for its owner: leaving deletes nothing.
	await expect(
		page.getByRole("heading", { name: title_, exact: true }),
	).toBeVisible();

	await guestPage.context().close();
});

test("inviting an email with no account reads as success, twice, and keeps one offer", async ({
	page,
}) => {
	const owner = newEmail();
	const nobody = newEmail();
	await createVerifiedAccount(page, owner);
	await signIn(page, owner);
	await createEvent(page, newTitle("Evento"));

	await cardAction(page, "Share");
	// The second one replaces the first offer instead of failing.
	for (let i = 0; i < 2; i++) {
		await page.getByLabel("Invite by email").fill(nobody);
		await page.getByRole("button", { name: "Invite", exact: true }).click();
		await expect(
			page.getByText("Invitation sent. They join once they accept it."),
		).toBeVisible();
	}
	await expect(page.getByText("could not be saved")).toHaveCount(0);

	const offers = async () => {
		const response = await page.request.post(`${FIRESTORE_EMULATOR}:runQuery`, {
			headers: { Authorization: "Bearer owner" },
			data: {
				structuredQuery: {
					from: [{ collectionId: "eventInvitesByEmail" }],
					where: {
						fieldFilter: {
							field: { fieldPath: "inviteeEmail" },
							op: "EQUAL",
							value: { stringValue: nobody.toLowerCase() },
						},
					},
				},
			},
		});
		const rows = (await response.json()) as { document?: unknown }[];
		return rows.filter((row) => row.document).length;
	};
	await expect.poll(offers).toBe(1);
});

test("the share dialog has no accessibility violations", async ({ page }) => {
	const owner = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await signIn(page, owner);
	await createEvent(page, title_);

	await cardAction(page, "Share");
	await expect(page.getByLabel("Invite by email")).toBeVisible();

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);
});

test("the inbox filter separates your own from the shared ones", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const sharedTitle = newTitle("Compartido");
	const ownTitle = newTitle("Propio");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, sharedTitle);
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();
	await page.keyboard.press("Escape");

	// The guest has one of their own and one they accepted.
	await acceptInvitation(guestPage);
	await createEvent(guestPage, ownTitle);
	await expect(
		guestPage.getByRole("heading", { name: sharedTitle, exact: true }),
	).toBeVisible();

	await openFilters(guestPage);
	await guestPage.getByRole("radio", { name: "Mine" }).click();
	await closeFilters(guestPage);
	await expect(
		guestPage.getByRole("heading", { name: ownTitle, exact: true }),
	).toBeVisible();
	await expect(
		guestPage.getByRole("heading", { name: sharedTitle, exact: true }),
	).toHaveCount(0);

	await openFilters(guestPage);
	await guestPage.getByRole("radio", { name: "Shared with me" }).click();
	await closeFilters(guestPage);
	await expect(
		guestPage.getByRole("heading", { name: sharedTitle, exact: true }),
	).toBeVisible();
	await expect(
		guestPage.getByRole("heading", { name: ownTitle, exact: true }),
	).toHaveCount(0);

	const results = await axeBuilder(guestPage).analyze();
	expect(results.violations).toEqual([]);

	await guestPage.context().close();
});

test("an invitation changes nothing until it is accepted or declined", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, title_);
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();

	// The offer is visible; the event is not. This is the defect the consent
	// model exists to fix: before it, anyone knowing your email could put
	// arbitrary content in your listing, and you could not even delete it.
	await guestPage.reload();
	const toInbox = guestPage.getByRole("link", { name: "Go to your inbox" });
	await expect(toInbox).toBeVisible();
	await expect(eventCardHeading(guestPage, title_)).toHaveCount(0);
	await toInbox.click();
	await expect(guestPage.getByText("invited you to see")).toBeVisible();

	// Declining gives no access: the offer only moves to the history (HU-1331),
	// and the event stays with its owner.
	await guestPage.getByRole("button", { name: "Decline" }).click();
	await expect(guestPage.getByText("invited you to see")).toHaveCount(0);
	await expect(
		guestPage
			.locator("planu-invite-history")
			.getByRole("listitem")
			.filter({ hasText: title_ }),
	).toContainText("Declined");
	await backToPlans(guestPage);
	await expect(
		guestPage.getByRole("heading", { name: title_, exact: true }),
	).toHaveCount(0);
	await expect(
		page.getByRole("heading", { name: title_, exact: true }),
	).toBeVisible();

	const results = await axeBuilder(guestPage).analyze();
	expect(results.violations).toEqual([]);

	await guestPage.context().close();
});

test("the share dialog lists who has access and who is still pending", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, title_);
	await cardAction(page, "Share");

	// You are in the list, as owner, before anyone else is. Exact, because the
	// leave dialog's copy also contains the word.
	await expect(page.getByText("Owner", { exact: true })).toBeVisible();

	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();

	// The offer shows up in the list straight away. This went unnoticed for a
	// while: reset() was called on a form Lit had already replaced, it threw,
	// and the reload right after it never ran — so the list stayed empty and
	// the owner had no way to tell the invitation had been made.
	await expect(page.getByText("Pending", { exact: true })).toBeVisible();
	await expect(page.getByLabel("Invite by email")).toHaveValue("");

	// Once accepted, the same row stops being pending.
	await acceptInvitation(guestPage);
	await page.reload();
	await cardAction(page, "Share");
	await expect(page.getByText("Pending", { exact: true })).toHaveCount(0);

	await guestPage.context().close();
});

test("the role of a pending invitation can still be changed", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);

	await signIn(page, owner);
	await createEvent(page, title_);
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Pending", { exact: true })).toBeVisible();

	// Nobody has decided anything yet, so the offer is still the owner's to
	// adjust — it used to be frozen the moment it was sent.
	await page.getByRole("button", { name: /Access for/ }).click();
	await chooseEditor(page);

	// What the guest accepts is the role as it stands now, not as it was sent.
	await acceptInvitation(guestPage);
	await expect(guestPage.getByText("Shared: you can edit")).toBeVisible();

	await guestPage.context().close();
});

/** Axe on a page, failing with the violations listed rather than a count. */
async function expectNoViolations(page: Page): Promise<void> {
	expect((await axeBuilder(page).analyze()).violations).toEqual([]);
}

test("removing a guest and inviting them again gives the same role back once they accept (GH-321)", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);
	await signIn(page, owner);
	await createEvent(page, title_);
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Invitation sent.")).toBeVisible();
	await acceptInvitation(guestPage);
	await promoteToEditor(page, title_);
	await guestPage.reload();
	await expect(guestPage.getByText("Shared: you can edit")).toBeVisible();

	// The owner removes them, after confirming.
	await page.reload();
	await cardAction(page, "Share");
	await page.getByRole("button", { name: /Access for/ }).click();
	const remove = page.getByRole("menuitem", { name: "Remove access" });
	await remove.click();
	// The menu fades out, and axe measures colours on whatever is painted.
	await expect(remove).toBeHidden();
	await expect(page.getByText(/Remove .* from this plan\?/)).toBeVisible();
	await expectNoViolations(page);
	await page.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(page.getByText(/Access removed for/)).toBeVisible();
	await expectNoViolations(page);

	// Nothing of the event reaches the guest any more.
	await guestPage.reload();
	await expect(
		guestPage.getByRole("heading", { name: title_, exact: true }),
	).toHaveCount(0);

	// Inviting again is an offer, not a restored membership: it waits for them.
	await page.getByRole("button", { name: "Invite again" }).click();
	await expect(page.getByText("Invitation sent again.")).toBeVisible();
	await expectNoViolations(page);
	await expect(eventCardHeading(guestPage, title_)).toHaveCount(0);
	await acceptInvitation(guestPage);
	await expect(eventCardHeading(guestPage, title_)).toBeVisible();
	await expect(guestPage.getByText("Shared: you can edit")).toBeVisible();

	await guestPage.context().close();
});

test("cancelling an invitation can be undone, and the guest still has to accept (GH-321)", async ({
	page,
	browser,
}) => {
	const owner = newEmail();
	const guest = newEmail();
	const title_ = newTitle("Evento");
	await createVerifiedAccount(page, owner);
	await createVerifiedAccount(page, guest);
	const guestPage = await openSecondSession(browser, guest);
	await signIn(page, owner);
	await createEvent(page, title_);
	await cardAction(page, "Share");
	await page.getByLabel("Invite by email").fill(guest);
	await page.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(page.getByText("Pending", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: /Access for/ }).click();
	await chooseEditor(page);

	// No confirmation: choosing it writes, and the notice names who. Reopened
	// only once the dialog shows the role as saved: cancelling while the change
	// is still in flight is ignored, and Undo would restore the stale role.
	await page.getByRole("button", { name: /Access for/ }).click();
	await expect(
		page.getByRole("menuitemcheckbox", { name: "Can edit" }),
	).toBeChecked();
	await page.getByRole("menuitem", { name: "Cancel invitation" }).click();
	await expect(
		page.getByText(/The invitation to .* was cancelled\./),
	).toBeVisible();
	await expect(page.getByText("Pending", { exact: true })).toHaveCount(0);
	await expectNoViolations(page);
	await guestPage.goto("/app/inbox");
	// Absence only means something once the list has answered.
	await expect(
		guestPage.getByRole("main").getByText("No pending invitations"),
	).toBeVisible();
	await expect(guestPage.getByRole("button", { name: "Accept" })).toHaveCount(
		0,
	);

	// Undo brings the invitation back with the role it had, still unanswered.
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(page.getByText("Invitation restored.")).toBeVisible();
	await expect(page.getByText("Pending", { exact: true })).toBeVisible();
	await expectNoViolations(page);
	await acceptInvitation(guestPage);
	await expect(guestPage.getByText("Shared: you can edit")).toBeVisible();

	await guestPage.context().close();
});
