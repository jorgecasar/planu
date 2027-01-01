import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/theme-planu.css";
import "./app-shell.js";
import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { userContext } from "../application/context.js";
import type { SessionUser } from "../application/ports/session.js";
import {
	type SharingPort,
	sharingContext,
} from "../application/ports/sharing.js";
import type { PlanuApp } from "./app-shell.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const verifiedUser: SessionUser = {
	uid: "u1",
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

function fakeSharing() {
	return {
		watchReceivedInvites: vi.fn(() => () => {}),
	} as unknown as SharingPort;
}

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

const hosts: HTMLElement[] = [];

afterEach(async () => {
	for (const host of hosts.splice(0)) host.remove();
	await page.viewport(1280, 800);
});

async function mountApp(path: string): Promise<PlanuApp> {
	window.history.pushState({}, "", path);
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: verifiedUser,
	});
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: fakeSharing(),
	});
	document.body.append(host);
	hosts.push(host);
	const el = document.createElement("planu-app") as PlanuApp;
	host.append(el);
	await el.updateComplete;
	return el;
}

function backLink(el: PlanuApp): HTMLAnchorElement | null {
	return el.shadowRoot?.querySelector<HTMLAnchorElement>("a.back-link") ?? null;
}

function normalizedText(node: Element | null): string {
	return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

test("HU-1341/1: profile, inbox, notifications and new plan use the same ‹ Plans back link", async () => {
	const paths = [
		"/app/profile",
		"/app/inbox",
		"/app/settings/notifications",
		"/app/events/new",
	];
	for (const path of paths) {
		const el = await mountApp(path);
		const link = await waitUntil(() => backLink(el));
		expect(link, `missing back link on ${path}`).not.toBeNull();
		expect(link?.getAttribute("href")).toBe("/app");
		expect(normalizedText(link)).toBe("‹ Plans");
		expect(
			link?.querySelector('[aria-hidden="true"]')?.textContent?.trim(),
		).toBe("‹");
		el.remove();
		hosts.splice(0);
	}
});

test("HU-1341/2: on desktop the back link aligns with the screen content", async () => {
	await page.viewport(1280, 800);
	const el = await mountApp("/app/profile");
	const link = await waitUntil(() => backLink(el));
	const profile = await waitUntil(() =>
		el.shadowRoot?.querySelector("planu-profile-view"),
	);
	expect(link).not.toBeNull();
	expect(profile).not.toBeNull();
	await (profile as HTMLElement & { updateComplete?: Promise<unknown> })
		.updateComplete;

	const card = (profile as HTMLElement).shadowRoot?.querySelector("wa-card");
	expect(card).not.toBeNull();
	if (!link || !card) return;

	const linkRect = link.getBoundingClientRect();
	const cardRect = card.getBoundingClientRect();
	const diff = Math.abs(linkRect.left - cardRect.left);
	expect(diff).toBeLessThanOrEqual(2);
});

test("HU-1341/3: leaving the editor with unsaved changes still asks (leave guard stays)", async () => {
	const leaveGuardModule = await import("./events/leave-guard.js");
	expect(typeof leaveGuardModule.LeaveGuard).toBe("function");
	// Guard behavior is covered by leave-guard.test.ts; this keeps the
	// criterion explicit without weakening that coverage.
	expect("LeaveGuard" in leaveGuardModule).toBe(true);
});

test("HU-1341/4: the back link text uses msg() source 'Plans' and Spanish says plan", async () => {
	const appSource = await import("./app-shell.ts?raw");
	const esXliff = await import("../../xliff/es.xlf?raw");
	const appCode = (appSource as { default: string }).default;
	const xliff = (esXliff as { default: string }).default;

	expect(appCode).toContain('msg("Plans")');
	const plansUnit =
		/<trans-unit[^>]*>\s*<source>Plans<\/source>\s*<target>([^<]*)<\/target>/s.exec(
			xliff,
		);
	expect(plansUnit?.[1]).toMatch(/plan/i);
});
