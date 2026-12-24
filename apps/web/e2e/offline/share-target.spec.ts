import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures.js";
import { signUpVerified } from "../verified-account.js";

/**
 * Web Share Target: an image or a text shared to the installed app opens "New
 * event". The share sheet POSTs a multipart form to `/app/share-target`; the
 * service worker keeps it for the page, redirects to
 * `/app/events/new?mode=image|text&shared=1`, and the page reads it, deletes
 * it and cleans the address. Nothing is analysed until the person confirms.
 * Runs against the production build, where the worker exists.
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

/** A text share: the fields the manifest names, posted as a multipart form. */
async function shareText(
	page: Page,
	fields: Record<string, string>,
): Promise<void> {
	await page.evaluate((fields) => {
		const form = document.createElement("form");
		form.method = "POST";
		form.enctype = "multipart/form-data";
		form.action = "/app/share-target";
		for (const [name, value] of Object.entries(fields)) {
			const input = document.createElement("input");
			input.type = "hidden";
			input.name = name;
			input.value = value;
			form.append(input);
		}
		document.body.append(form);
		form.submit();
	}, fields);
}

const keptImages = (page: Page) =>
	page.evaluate(
		async (name) => (await caches.keys()).includes(name),
		SHARE_CACHE,
	);

test("compartir una imagen abre «Nuevo evento» desde imagen para confirmarla, limpia la dirección y la borra", async ({
	page,
}) => {
	await signUpVerified(page);
	await waitForWorker(page);

	await share(page, "image/png", PNG);

	await expect(page).toHaveURL(/\/app\/events\/new\?mode=image$/);
	await expect(
		page.locator("planu-ai-event-generator .drop img"),
	).toBeVisible();
	await expect(page.locator("planu-event-editor section")).toBeHidden();
	expect(await keptImages(page)).toBe(false);
});

test("compartir un texto o enlace abre «Nuevo evento» con el texto escrito, sin analizarlo", async ({
	page,
}) => {
	await signUpVerified(page);
	await waitForWorker(page);

	await shareText(page, {
		title: "Cena",
		text: "Viernes a las 21:00",
		url: "https://example.com/cena",
	});

	await expect(page).toHaveURL(/\/app\/events\/new\?mode=text$/);
	await expect(
		page.locator("planu-ai-event-generator wa-textarea"),
	).toHaveJSProperty(
		"value",
		"Cena\nViernes a las 21:00\nhttps://example.com/cena",
	);
	await expect(page.locator("planu-event-editor section")).toBeHidden();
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
	await expect(page.locator("planu-event-editor section")).toBeHidden();
	expect(await keptImages(page)).toBe(false);
});
