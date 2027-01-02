import { createHash } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect } from "../fixtures.js";

// The ports of firebase.e2e.json.
const LINKS =
	"http://127.0.0.1:8981/v1/projects/demo-planu/databases/planu/documents/eventShareLinks";

interface ShareLink {
	eventId: string;
	token: string;
	title: string;
	ownerName: string;
}

/** Writes the link as the server stores it, with the emulator's admin token. */
export async function seedShareLink(
	request: APIRequestContext,
	{ eventId, token, title, ownerName }: ShareLink,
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
				title: { stringValue: title },
				ownerName: { stringValue: ownerName },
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
export async function fakeAppCheckExchange(page: Page): Promise<void> {
	await page.route(
		/firebaseappcheck\.googleapis\.com\/.*:exchangeDebugToken/,
		(route) =>
			route.fulfill({ json: { token: fakeAppCheckToken(), ttl: "3600s" } }),
	);
}
