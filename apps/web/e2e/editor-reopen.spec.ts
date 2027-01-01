import { expect, test } from "./fixtures.js";
import { expectNoViolations } from "./tests/axe.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { createVerifiedAccount, newEmail, signIn } from "./verified-account.js";

/**
 * T43: with the editor in a dialog, opening it a second time left its content
 * translucent and axe reported low contrast. Both openings are in-app
 * navigation: a reload would drop the state that could survive the first one.
 */
test("the event editor has no axe violation when opened a second time", async ({
	page,
}) => {
	const email = newEmail();
	await createVerifiedAccount(page, email);
	await signIn(page, email);

	await openEditorByHand(page);
	await expectNoViolations(page, "first opening");
	await page
		.getByRole("main")
		.getByRole("link", { name: "Plans", exact: true })
		.click();
	await expectBackOnList(page);
	await expect(page.getByLabel("Title")).toBeHidden();

	await openEditorByHand(page);
	await expectNoViolations(page, "second opening");
});
