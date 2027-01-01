import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../app-shell.js";

import { ContextProvider } from "@lit/context";
import { afterAll, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import { initLocale } from "../../i18n/localization.js";
import type { PlanuApp } from "../app-shell.js";

const verifiedUser: SessionUser = {
	uid: "u1",
	email: "a@example.com",
	displayName: null,
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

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

async function inboxNavLabel(): Promise<string | null> {
	window.history.pushState({}, "", "/app/profile");
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: verifiedUser,
	});
	document.body.append(host);
	const el = document.createElement("planu-app") as PlanuApp;
	host.append(el);
	try {
		await waitUntil(() => el.shadowRoot?.querySelector("nav.sections"), 1000);
		const link = el.shadowRoot?.querySelector(
			'nav.sections a[href="/app/inbox"]',
		);
		// The link contains the label text plus the <planu-inbox-link> child.
		const label = [...(link?.childNodes ?? [])]
			.filter((node) => node.nodeType === Node.TEXT_NODE)
			.map((node) => node.textContent?.trim() ?? "")
			.join("")
			.trim();
		return label || null;
	} finally {
		host.remove();
	}
}

afterAll(() => {
	vi.restoreAllMocks();
});

test("the main navigation Inbox label is the single word Bandeja in Spanish (HU-1340)", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const label = await inboxNavLabel();
	expect(label).toBe("Bandeja");
});

test("the Bandeja nav label fits on one line at 320px width (HU-1340)", async () => {
	await page.viewport(320, 600);
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	window.history.pushState({}, "", "/app/profile");
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: verifiedUser,
	});
	document.body.append(host);
	const el = document.createElement("planu-app") as PlanuApp;
	host.append(el);
	try {
		await waitUntil(() => el.shadowRoot?.querySelector("nav.sections"), 1000);
		const link = el.shadowRoot?.querySelector<HTMLElement>(
			'nav.sections a[href="/app/inbox"]',
		);
		expect(link).not.toBeNull();
		const linkEl = link as HTMLElement;
		const label = [...(linkEl.childNodes ?? [])]
			.filter((node) => node.nodeType === Node.TEXT_NODE)
			.map((node) => node.textContent?.trim() ?? "")
			.join("")
			.trim();
		expect(label).toBe("Bandeja");
		const rect = linkEl.getBoundingClientRect();
		// The nav link must not wrap at 320px: its rendered text fits on one line.
		const range = document.createRange();
		for (const node of [...linkEl.childNodes]) {
			if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
				range.selectNodeContents(node);
				break;
			}
		}
		const textRect = range.getBoundingClientRect();
		expect(textRect.height).toBeLessThan(32);
		expect(rect.width).toBeLessThan(120);
	} finally {
		host.remove();
		await page.viewport(1280, 800);
	}
});
