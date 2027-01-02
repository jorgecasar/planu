import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../app-shell.js";
import "./profile-view.js";

import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { initLocale } from "../../i18n/localization.js";
import type { PlanuApp } from "../app-shell.js";
import type { PlanuProfileView } from "./profile-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const USER: SessionUser = {
	uid: "MARKER_UID_HU1209",
	email: "marker-hu1209@example.invalid",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const FAKE_SHARING = {
	watchReceivedInvites: () => () => {},
} as unknown as SharingPort;

const TOLERANCE_PX = 2;
const hosts: HTMLElement[] = [];

afterEach(async () => {
	for (const host of hosts.splice(0)) host.remove();
	vi.restoreAllMocks();
	await page.viewport(1280, 800);
});

async function waitUntil<T>(
	probe: () => T | null | undefined,
	timeoutMs = 1000,
): Promise<T | null> {
	const deadline = Date.now() + timeoutMs;
	let value = probe();
	while (!value && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		value = probe();
	}
	return value ?? null;
}

function createHost(): HTMLDivElement {
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: FAKE_SHARING,
	});
	document.body.append(host);
	hosts.push(host);
	return host;
}

async function mountAccountInApp() {
	window.history.pushState({}, "", "/app/profile");
	const app = document.createElement("planu-app") as PlanuApp;
	createHost().append(app);
	await app.updateComplete;
	const profile = await waitUntil(() =>
		app.shadowRoot?.querySelector<PlanuProfileView>("planu-profile-view"),
	);
	if (profile) await profile.updateComplete;
	const menu = app.shadowRoot?.querySelector('nav a[href="/app/profile"]');
	const heading = profile?.shadowRoot?.querySelector("h1, h2");
	return {
		profile,
		menuText: menu?.textContent?.trim() ?? "",
		headingText: heading?.textContent?.trim() ?? "",
	};
}

async function mountProfileView(): Promise<PlanuProfileView> {
	const profile = document.createElement(
		"planu-profile-view",
	) as PlanuProfileView;
	createHost().append(profile);
	await profile.updateComplete;
	return profile;
}

function measureLayout(profile: PlanuProfileView) {
	const root = profile.shadowRoot;
	const heading = root?.querySelector<HTMLElement>("h1, h2") ?? null;
	const cards = [...(root?.querySelectorAll<HTMLElement>("wa-card") ?? [])];
	const cardRects = cards.map((card) => card.getBoundingClientRect());
	const bodyItems = ["dl", "planu-display-name-form"]
		.map((sel) => root?.querySelector<HTMLElement>(sel))
		.filter((el): el is HTMLElement => el != null)
		.map((el) => el.getBoundingClientRect());
	return {
		hostRect: profile.getBoundingClientRect(),
		headingRect: heading?.getBoundingClientRect() ?? null,
		cardRects,
		firstCardRect: cardRects[0] ?? null,
		headingInsideCard: Boolean(heading && cards[0]?.contains(heading)),
		bodyItems,
	};
}

const diff = (a: number, b: number) => Math.abs(a - b);

test("heading and cards share one aligned column on desktop", async () => {
	await page.viewport(1280, 800);
	const layout = measureLayout(await mountProfileView());
	const { headingRect, firstCardRect } = layout;

	expect(headingRect).not.toBeNull();
	expect(firstCardRect).not.toBeNull();
	if (!headingRect || !firstCardRect) return;

	expect(headingRect.width).toBeGreaterThan(0);
	expect(firstCardRect.width).toBeGreaterThan(0);

	for (let i = 0; i < layout.cardRects.length; i++) {
		const rect = layout.cardRects[i];
		if (!rect) continue;
		expect(diff(rect.left, firstCardRect.left)).toBeLessThanOrEqual(
			TOLERANCE_PX,
		);
		expect(diff(rect.right, firstCardRect.right)).toBeLessThanOrEqual(
			TOLERANCE_PX,
		);
		const prev = layout.cardRects[i - 1];
		if (prev) expect(prev.bottom).toBeLessThanOrEqual(rect.top + 1);
	}

	const leftGap = firstCardRect.left - layout.hostRect.left;
	const rightGap = layout.hostRect.right - firstCardRect.right;
	expect(diff(leftGap, rightGap)).toBeLessThanOrEqual(TOLERANCE_PX);

	if (layout.headingInsideCard) {
		expect(headingRect.left).toBeGreaterThanOrEqual(firstCardRect.left - 1);
		expect(headingRect.right).toBeLessThanOrEqual(firstCardRect.right + 1);
		for (const item of layout.bodyItems) {
			expect(diff(headingRect.left, item.left)).toBeLessThanOrEqual(
				TOLERANCE_PX,
			);
		}
	} else {
		expect(diff(headingRect.left, firstCardRect.left)).toBeLessThanOrEqual(
			TOLERANCE_PX,
		);
		expect(headingRect.right).toBeLessThanOrEqual(
			firstCardRect.right + TOLERANCE_PX,
		);
		expect(headingRect.bottom).toBeLessThanOrEqual(firstCardRect.top + 1);
	}
});

test("heading and cards stay aligned without overflow on a narrow screen", async () => {
	await page.viewport(390, 844);
	const layout = measureLayout(await mountProfileView());
	const { headingRect, firstCardRect } = layout;

	expect(headingRect).not.toBeNull();
	expect(firstCardRect).not.toBeNull();
	if (!headingRect || !firstCardRect) return;

	expect(headingRect.left).toBeGreaterThanOrEqual(0);
	expect(headingRect.right).toBeLessThanOrEqual(window.innerWidth + 1);
	for (const rect of layout.cardRects) {
		expect(rect.left).toBeGreaterThanOrEqual(0);
		expect(rect.right).toBeLessThanOrEqual(window.innerWidth + 1);
		expect(diff(rect.left, firstCardRect.left)).toBeLessThanOrEqual(
			TOLERANCE_PX,
		);
	}
});

test("account screen heading matches the menu entry that opens it", async () => {
	const en = await mountAccountInApp();
	expect(en.profile).not.toBeNull();
	expect(en.menuText).toBe("My account");
	expect(en.headingText).toBe(en.menuText);

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");

	const es = await mountAccountInApp();
	expect(es.profile).not.toBeNull();
	expect(es.menuText).not.toBe(en.menuText);
	expect(es.headingText).toBe(es.menuText);
});
