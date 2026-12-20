import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures.js";
import { signUpVerified } from "../verified-account.js";

/**
 * Web Share Target: an image shared to the installed app opens "New event".
 * The share sheet POSTs a multipart form to `/app/share-target`; the service
 * worker keeps the image for the page, redirects to `/app?shared=1`, and
 * the page reads it, deletes it and cleans the address. Runs against the
 * production build, where the worker exists.
 */

const SHARE_CACHE = "planu-share-v1";

/** A 1x1 PNG. */
const PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function waitForWorker(page: Page): Promise<void> {
	await expect
		.poll(
			() =>
				page.evaluate(
					async () =>
						Boolean(navigator.serviceWorker.controller) &&
						(await caches.keys()).some((name) =>
							name.startsWith("planu-shell-"),
						),
				),
			{ timeout: 30_000 },
		)
		.toBe(true);
}

/** What the share sheet does: a navigation with a POST of a multipart form. */
async function share(page: Page, type: string, base64: string): Promise<void> {
	await page.evaluate(
		({ type, base64 }) => {
			const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const data = new DataTransfer();
			data.items.add(new File([bytes], "poster", { type }));
			const form = document.createElement("form");
			form.method = "POST";
			form.enctype = "multipart/form-data";
			form.action = "/app/share-target";
			const input = document.createElement("input");
			input.type = "file";
			input.name = "image";
			input.files = data.files;
			form.append(input);
			document.body.append(form);
			form.submit();
		},
		{ type, base64 },
	);
}

const keptImages = (page: Page) =>
	page.evaluate(
		async (name) => (await caches.keys()).includes(name),
		SHARE_CACHE,
	);

test("compartir una imagen abre «Nuevo evento», limpia la dirección y borra la imagen", async ({
	page,
}) => {
	await signUpVerified(page);
	await waitForWorker(page);

	await share(page, "image/png", PNG);

	await expect(page.locator("planu-event-editor dialog")).toBeVisible();
	await expect(page).toHaveURL(/\/app$/);
	expect(await keptImages(page)).toBe(false);
});

test("compartir algo que no es una imagen abre la app sin editor y no guarda nada", async ({
	page,
}) => {
	await signUpVerified(page);
	await waitForWorker(page);

	await share(page, "application/pdf", btoa("%PDF-1.4"));

	await expect(page).toHaveURL(/\/app$/);
	await expect(page.getByRole("button", { name: "New event" })).toBeVisible();
	await expect(page.locator("planu-event-editor dialog")).toBeHidden();
	expect(await keptImages(page)).toBe(false);
});
