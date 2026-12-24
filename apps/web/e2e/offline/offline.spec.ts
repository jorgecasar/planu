import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures.js";
import {
	backToListFromEvent,
	expectBackOnList,
	openEditorByHand,
	openEditorOfEvent,
} from "../tests/new-event.js";
import { signUpVerified } from "../verified-account.js";

/**
 * ADR 0030: the app opens and works without a network once it has been
 * visited. Runs against a production build, because the service worker does
 * not exist in the dev server. Offline here is the browser's own switch
 * (`context.setOffline`), which cuts the service worker's requests too.
 */

const FIRESTORE_EVENTS =
	"http://127.0.0.1:8181/v1/projects/planu-app/databases/planu/documents/events";

async function createEvent(page: Page, title: string): Promise<void> {
	await openEditorByHand(page);
	await page.getByLabel("Title").fill(title);
	await page.getByRole("button", { name: "Save event" }).click();
	await expect(page.getByRole("heading", { name: title })).toBeVisible();
	await expectBackOnList(page);
}

/**
 * The worker has installed and taken the page: from here it can serve it.
 * Polls from the test: `waitForFunction` with an async predicate is always
 * truthy, because a promise is, and would not wait at all.
 */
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

async function savedTitles(page: Page): Promise<string[]> {
	const response = await page.request.get(FIRESTORE_EVENTS, {
		headers: { Authorization: "Bearer owner" },
	});
	const { documents = [] } = (await response.json()) as {
		documents?: { fields: { title?: { stringValue?: string } } }[];
	};
	return documents.map((doc) => doc.fields.title?.stringValue ?? "");
}

test("sin red la app abre, enseña los eventos y deja editarlos; al volver se envían", async ({
	page,
	context,
}) => {
	await signUpVerified(page);
	await createEvent(page, "Cena de equipo");
	await waitForWorker(page);

	await context.setOffline(true);
	await page.reload();

	// Served from the worker's cache and the local copy of the data.
	await expect(
		page.getByRole("heading", { name: "Cena de equipo" }),
	).toBeVisible();
	// The fixed notice shows the state; it is not a live region (the toast
	// announces changes, and there is none when the page opens offline).
	await expect(page.getByText(/You are offline\./)).toBeVisible();
	await expect(page.getByRole("button", { name: "New event" })).toBeDisabled();

	await openEditorOfEvent(page);
	await page.getByLabel("Title").fill("Cena de empresa");
	await page.getByRole("button", { name: "Save event" }).click();
	await expect(
		page.getByRole("heading", { name: "Cena de empresa" }),
	).toBeVisible();
	expect(await savedTitles(page)).not.toContain("Cena de empresa");
	await backToListFromEvent(page);

	await context.setOffline(false);
	await expect(page.getByRole("button", { name: "New event" })).toBeEnabled();
	await expect
		.poll(() => savedTitles(page), { timeout: 30_000 })
		.toContain("Cena de empresa");
});

test("el manifiesto y el service worker se sirven y la app es instalable", async ({
	page,
}) => {
	await page.goto("/app/login");
	await waitForWorker(page);

	const href = await page.locator("link[rel=manifest]").getAttribute("href");
	const response = await page.request.get(href ?? "");
	expect(response.ok()).toBe(true);
	const manifest = (await response.json()) as Record<string, unknown>;
	expect(manifest["display"]).toBe("standalone");
	expect(manifest["scope"]).toBe("/app");
	expect(manifest["icons"]).not.toEqual([]);
});
