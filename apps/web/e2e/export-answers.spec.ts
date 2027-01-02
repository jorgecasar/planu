import { expect, test } from "./fixtures.js";
import { acceptAndOpen, inviteToNewPlan } from "./tests/sharing.js";
import { createVerifiedAccount, newEmail, signIn } from "./verified-account.js";

interface ExportFile {
	format: string;
	account: { uid: string };
	invitations: { received: { eventId: string }[] };
	eventAttendance: { id: string; data: Record<string, unknown> }[];
}

test("the account export carries the guest's answer and companions (HU-1446)", async ({
	page,
	browser,
}) => {
	const ownerEmail = newEmail();
	const guestEmail = newEmail();
	await createVerifiedAccount(page, ownerEmail);
	await createVerifiedAccount(page, guestEmail);

	await signIn(page, ownerEmail);
	const title = await inviteToNewPlan(page, guestEmail);

	const guestContext = await browser.newContext();
	const guest = await guestContext.newPage();
	await signIn(guest, guestEmail);
	await acceptAndOpen(guest, title);

	const attendance = guest.locator("planu-event-attendance");
	const going = attendance.getByRole("button", {
		name: "I'm going",
		exact: true,
	});
	await going.click();
	await expect(going).toHaveAttribute("aria-pressed", "true");
	// Pressed shows before the write ends, and a change made meanwhile is dropped.
	await expect(attendance.locator("wa-button[loading]")).toHaveCount(0);
	const companions = attendance.getByLabel("Companions");
	await companions.fill("2");
	await companions.press("Tab");
	await expect(attendance.getByText("Total people: 3")).toBeVisible();
	await expect(attendance.locator("wa-button[loading]")).toHaveCount(0);

	await guest.goto("/app/profile");
	const download = guest.waitForEvent("download");
	await guest.getByRole("button", { name: "Download my data" }).click();
	const file = await download;
	let text = "";
	for await (const chunk of await file.createReadStream()) text += chunk;
	const data = JSON.parse(text) as ExportFile;

	expect(data.format).toBe("planu-account-export");
	const [invitation] = data.invitations.received;
	expect(invitation).toBeDefined();
	const eventId = invitation?.eventId ?? "";
	const uid = data.account.uid;
	expect(data.eventAttendance).toContainEqual({
		id: `${eventId}_${uid}`,
		data: expect.objectContaining({
			eventId,
			userId: uid,
			answer: "yes",
			guests: 2,
		}),
	});

	await guestContext.close();
});
