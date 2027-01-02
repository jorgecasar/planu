import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/theme-planu.css";

import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "./app-shell.js";
import type { PlanuApp } from "./app-shell.js";

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;

const settle = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

const nextFrames = (): Promise<void> =>
	new Promise((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
	});

async function setViewport(width: number, height: number): Promise<void> {
	await page.viewport(width, height);
	await nextFrames();
	await settle();
	await nextFrames();
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
	return !(
		a.right <= b.left + 1 ||
		a.left >= b.right - 1 ||
		a.bottom <= b.top + 1 ||
		a.top >= b.bottom - 1
	);
}

afterEach(async () => {
	document.documentElement.style.fontSize = "";
	await setViewport(INITIAL_WIDTH, INITIAL_HEIGHT);
	for (const el of document.body.querySelectorAll("planu-app")) el.remove();
});

async function mount(): Promise<PlanuApp> {
	window.history.pushState({}, "", "/app/login");
	const el = document.createElement("planu-app") as PlanuApp;
	(el as unknown as { user: unknown }).user = {
		uid: "u-nav",
		email: "a@b.c",
		displayName: "A",
		photoURL: null,
		emailVerified: true,
		provider: "password",
	};
	document.body.append(el);
	el.requestUpdate();
	await el.updateComplete;
	await nextFrames();
	return el;
}

test("bottom nav keeps Bandeja and its badge from overlapping neighbours at 320px with 200% text (HU-1411)", async () => {
	await setViewport(320, 800);
	document.documentElement.style.fontSize = "200%";

	const el = await mount();
	const navLinks = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(".sections a") ?? []),
	];
	const inbox = navLinks.find((a) => a.getAttribute("href") === "/app/inbox");
	expect(inbox).toBeTruthy();

	const inboxLink = (inbox as HTMLElement).querySelector("planu-inbox-link");
	const badge = document.createElement("span");
	badge.className = "count";
	badge.textContent = "3";
	badge.setAttribute("aria-hidden", "true");
	inboxLink?.append(badge);
	await nextFrames();

	const inboxRect = (inbox as HTMLElement).getBoundingClientRect();
	const overlapsNeighbour = navLinks
		.filter((a) => a !== inbox)
		.some((a) => rectsOverlap(inboxRect, a.getBoundingClientRect()));

	const inboxStyle = getComputedStyle(inbox as HTMLElement);
	const canShrink = inboxStyle.minInlineSize === "0px";
	const canWrap = inboxStyle.flexWrap !== "nowrap";
	const paddingInline =
		Number.parseFloat(inboxStyle.paddingLeft) +
		Number.parseFloat(inboxStyle.paddingRight);
	const badgeShrinks = getComputedStyle(badge).flexShrink !== "0";

	// No overlap, links may shrink/wrap at small widths, reduced padding, and badge keeps size.
	expect(overlapsNeighbour).toBe(false);
	expect(canShrink).toBe(true);
	expect(canWrap).toBe(true);
	expect(badgeShrinks).toBe(false);
	expect(paddingInline).toBeLessThanOrEqual(16);
});
