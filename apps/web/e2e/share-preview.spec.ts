import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures.js";
import { fakeAppCheckExchange, seedShareLink } from "./tests/share-link.js";

const PREVIEW_FUNCTION =
	"http://localhost:5911/demo-planu/europe-west1/previewShareLink";

test("a signed-out visitor previews a share link through the Functions emulator", async ({
	page,
	request,
}) => {
	const eventId = randomUUID();
	const token = randomUUID();
	await seedShareLink(request, {
		eventId,
		token,
		title: "Picnic in the park",
		ownerName: "Ada",
	});
	await fakeAppCheckExchange(page);
	const answer = page.waitForResponse(
		(response) =>
			response.url() === PREVIEW_FUNCTION &&
			response.request().method() === "POST",
	);

	await page.goto(`/app/share#event=${eventId}&token=${token}`);

	expect((await answer).status()).toBe(200);
	await expect(
		page.getByRole("heading", { name: "Picnic in the park" }),
	).toBeVisible();
	await expect(page.getByText("Shared by Ada")).toBeVisible();
});
