/**
 * Captures the landing screenshots of the app, per language (#271, R4): the
 * hero list, the export menu open and a phone crop of the hero.
 *
 * Needs `npm run emulators`, `npm run seed:landing` and `npm run dev` running.
 * For each language it signs in as that language's demo account (the form is
 * always read in English), keeps the session with its IndexedDB, reopens the
 * app in the language to capture, answers every cover request with the
 * synthetic SVG of `landing-covers.js` instead of the network, and writes
 * `apps/web/public/assets/landing/{hero,export,hero-mobile}-<lang>.webp`.
 *
 * Chromium cannot encode webp from `screenshot`, so the PNG goes through a
 * canvas in the page: no image dependency is added. Each file must stay under
 * 60 KB, or the run fails and says which one.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import {
	cardOpenSelector,
	cardSelector,
	exportCalendarName,
	invitationSentText,
	inviteButtonSelector,
	inviteEmailLabel,
	shareActionSelector,
	shareDialogSelector,
} from "../apps/web/scripts-support/landing-selectors.js";
import { coverNameOf, coverSvg } from "./landing-covers.js";
import { emailOf, guestEmailOf, PASSWORD } from "./landing-demo.js";

const BASE = process.env.CAPTURE_BASE ?? "http://localhost:3000";
const OUT = "apps/web/public/assets/landing";
const SIZE = { width: 1200, height: 675 };
const PHONE = { width: 390, height: 640 };
// Leaves the "Next up" heading near the top of the phone crop.
const PHONE_CARD_TOP = 170;
const SHARE = { width: 544, height: 600 };
const EXPORT_HEIGHT = 420;
const MAX_BYTES = 60 * 1024;
const LANGUAGES = [
	["en", "en-US"],
	["es", "es-ES"],
];

const browser = await chromium.launch();
const withCovers = async (context) => {
	await context.route("https://firebasestorage.googleapis.com/**", (route) => {
		const name = coverNameOf(route.request().url());
		return name
			? route.fulfill({ contentType: "image/svg+xml", body: coverSvg(name) })
			: route.abort();
	});
};

/** Signs in with the English form and returns the saved session. */
async function signIn(email) {
	const context = await browser.newContext({ locale: "en-US", viewport: SIZE });
	await withCovers(context);
	const page = await context.newPage();
	await page.goto(`${BASE}/app/login`);
	// Both tab panels carry the labels; the sign-in one comes first.
	await page.getByLabel("Email").first().fill(email);
	await page.getByLabel("Password", { exact: true }).first().fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in" }).click();
	await page.waitForURL(`${BASE}/app`);
	// The answer is saved with the session, so the banner covers no capture.
	await page.getByRole("button", { name: "Do not allow" }).click();
	// Signing in publishes the user to the directory in the background; leaving
	// at once left the guest unfindable by email.
	await page.waitForTimeout(3000);
	const state = await context.storageState({ indexedDB: true });
	await context.close();
	return state;
}

/** Opens the list of a signed-in session, with covers and fonts painted. */
async function openList(state, locale, viewport) {
	const context = await browser.newContext({
		locale,
		viewport,
		storageState: state,
	});
	await withCovers(context);
	const page = await context.newPage();
	await page.goto(`${BASE}/app`);
	await page.locator(cardSelector).first().waitFor();
	// The covers live in shadow roots, out of `document.images`; Playwright's
	// CSS engine pierces them. No `networkidle`: Vite and Firestore keep sockets open.
	const covers = page.locator(`${cardSelector} img`);
	await covers.first().waitFor();
	await page.waitForFunction(async () => {
		await document.fonts.ready;
		return true;
	});
	for (const cover of await covers.all()) {
		await cover.evaluate((img) => img.decode());
	}
	return { context, page };
}

/** Writes the screenshot as a webp and fails if it is over the size limit. */
async function save(page, name, clip) {
	const png = await page.screenshot({ type: "png", clip });
	const webp = await page.evaluate(async (b64) => {
		const bitmap = await createImageBitmap(
			await (await fetch(`data:image/png;base64,${b64}`)).blob(),
		);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		canvas.getContext("2d").drawImage(bitmap, 0, 0);
		const blob = await canvas.convertToBlob({
			type: "image/webp",
			quality: 0.8,
		});
		return [...new Uint8Array(await blob.arrayBuffer())];
	}, png.toString("base64"));
	const bytes = Buffer.from(webp);
	if (bytes.length > MAX_BYTES) {
		throw new Error(`${name}.webp is ${bytes.length} bytes, over ${MAX_BYTES}`);
	}
	writeFileSync(`${OUT}/${name}.webp`, bytes);
	console.log(`${name}.webp ${bytes.length} bytes`);
}

/**
 * Invites the demo guest to the owner's first event and has them accept, so the
 * share dialog has a real row. Done in English, whatever the language being
 * captured: the form is only read here, not shown. Needs a fresh seed: a guest
 * who is already in the event makes the invitation fail.
 */
async function inviteGuest(ownerState, lang) {
	const guestState = await signIn(guestEmailOf(lang));
	const owner = await openList(ownerState, "en-US", SIZE);
	await openShare(owner.page);
	const dialog = owner.page.locator(shareDialogSelector);
	await dialog.getByLabel(inviteEmailLabel).fill(guestEmailOf(lang));
	await dialog.locator(inviteButtonSelector).click();
	await dialog.getByText(invitationSentText).waitFor();
	const eventId = new URL(owner.page.url()).pathname.split("/").at(-1);
	await owner.context.close();
	// No list to wait for yet: the invitation is what the guest sees first.
	const context = await browser.newContext({
		locale: "en-US",
		viewport: SIZE,
		storageState: guestState,
	});
	await withCovers(context);
	const page = await context.newPage();
	await page.goto(`${BASE}/app/inbox`);
	// Every reseed leaves the guest pending invitations to deleted plans, and
	// accepting one of those is denied: answer the one just sent.
	await page
		.locator(`li[data-invite^="${eventId}_"]`)
		.getByRole("button", { name: "Accept" })
		.click();
	// Only shown once the acceptance is saved: leaving earlier could drop it.
	await page.getByRole("button", { name: "Open plan" }).waitFor();
	await page.goto(`${BASE}/app`);
	await page.locator(cardSelector).first().waitFor();
	await context.close();
}

/** Opens the first plan's page and its share dialog, in any language. */
async function openShare(page) {
	await page.locator(cardSelector).first().locator(cardOpenSelector).click();
	await page.locator(shareActionSelector).click();
	await page.getByRole("dialog").waitFor();
}

/** The export menu open, on the account page, which is where it lives. */
async function captureExport(page, lang) {
	await page.goto(`${BASE}/app/profile`);
	const trigger = page.getByRole("button", { name: exportCalendarName });
	await trigger.evaluate((el) => el.scrollIntoView({ block: "center" }));
	await trigger.click();
	await page.getByRole("menu").waitFor();
	// The menu fades in with the Web Animations API; a shot taken mid-fade
	// shows the item half transparent.
	await page.evaluate(() =>
		Promise.all(document.getAnimations().map((a) => a.finished)),
	);
	// The item is painted a beat after the animation reports done.
	await page.waitForTimeout(600);
	const box = await trigger.boundingBox();
	if (!box) throw new Error("the export button has no box");
	// The menu hangs below its trigger: a crop that holds both.
	await save(page, `export-${lang}`, {
		x: 0,
		y: Math.min(Math.max(0, box.y - 150), SIZE.height - EXPORT_HEIGHT),
		width: SIZE.width,
		height: EXPORT_HEIGHT,
	});
}

/** The hero list, the export menu, the share dialog and the phone crop. */
async function capture(state, [lang, locale]) {
	const desktop = await openList(state, locale, SIZE);
	await save(desktop.page, `hero-${lang}`);
	await captureExport(desktop.page, lang);
	await desktop.context.close();
	// Tall enough for the dialog not to scroll.
	const share = await openList(state, locale, { ...SIZE, height: 1000 });
	await openShare(share.page);
	// Link sharing needs App Check and Functions, which the local setup lacks:
	// the section would only show its load error.
	await share.page
		.locator(`${shareDialogSelector} .share-link`)
		.evaluate((section) => {
			section.style.display = "none";
		});
	await share.page.waitForTimeout(600);
	await share.page.evaluate(() =>
		Promise.all(document.getAnimations().map((a) => a.finished)),
	);
	const box = await share.page.getByRole("dialog").boundingBox();
	if (!box) throw new Error("the share dialog has no box");
	if (box.height > SHARE.height) {
		throw new Error(`the share dialog is ${box.height}px tall, over the crop`);
	}
	// A fixed size, centred on the dialog: its height changes with the language
	// and the page declares one width and height for both.
	await save(share.page, `share-${lang}`, {
		x: Math.max(0, box.x + box.width / 2 - SHARE.width / 2),
		y: Math.max(0, box.y + box.height / 2 - SHARE.height / 2),
		...SHARE,
	});
	await share.context.close();
	const phone = await openList(state, locale, PHONE);
	// Scrolled so the crop holds the first card's date and title, not just its cover.
	await phone.page
		.locator(cardSelector)
		.first()
		.evaluate((card, top) => {
			window.scrollBy(0, card.getBoundingClientRect().top - top);
		}, PHONE_CARD_TOP);
	// Cropped above the bottom navigation bar, which would sit on the card.
	await save(phone.page, `hero-mobile-${lang}`, {
		x: 0,
		y: 0,
		width: PHONE.width,
		height: PHONE.height - 90,
	});
	await phone.context.close();
}

try {
	mkdirSync(OUT, { recursive: true });
	for (const language of LANGUAGES) {
		const state = await signIn(emailOf(language[0]));
		await inviteGuest(state, language[0]);
		await capture(state, language);
	}
} finally {
	await browser.close();
}
