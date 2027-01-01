import { createHash, randomUUID } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";

// The ports of firebase.e2e.json.
const LINKS =
	"http://127.0.0.1:8981/v1/projects/demo-planu/databases/planu/documents/eventShareLinks";
const PREVIEW_FUNCTION =
	"http://localhost:5911/demo-planu/europe-west1/previewShareLink";

/** Writes the link as the server stores it, with the emulator's admin token. */
async function seedShareLink(
	request: APIRequestContext,
	eventId: string,
	token: string,
): Promise<void> {
	const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
	const response = await request.patch(`${LINKS}/${eventId}`, {
		headers: { Authorization: "Bearer owner" },
		data: {
			fields: {
				eventId: { stringValue: eventId },
				tokenHash: {
					stringValue: createHash("sha256").update(token).digest("hex"),
				},
				title: { stringValue: "Picnic in the park" },
				ownerName: { stringValue: "Ada" },
				createdAt: { timestampValue: new Date().toISOString() },
				expiresAt: { timestampValue: expiresAt },
			},
		},
	});
	expect(response.ok()).toBe(true);
}

/** Unsigned: the Functions emulator decodes App Check tokens without verifying. */
function fakeAppCheckToken(): string {
	const encode = (part: object) =>
		Buffer.from(JSON.stringify(part)).toString("base64url");
	const appId = "1:000000000000:web:0000000000000000000000";
	const exp = Math.floor(Date.now() / 1000) + 3600;
	return `${encode({ alg: "none", typ: "JWT" })}.${encode({ sub: appId, exp })}.fake`;
}

/** The only thing faked: there is no App Check emulator to attest the app. */
async function fakeAppCheckExchange(page: Page): Promise<void> {
	await page.route(
		/firebaseappcheck\.googleapis\.com\/.*:exchangeDebugToken/,
		(route) =>
			route.fulfill({ json: { token: fakeAppCheckToken(), ttl: "3600s" } }),
	);
}

test("a signed-out visitor previews a share link through the Functions emulator", async ({
	page,
	request,
}) => {
	const eventId = randomUUID();
	const token = randomUUID();
	await seedShareLink(request, eventId, token);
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
