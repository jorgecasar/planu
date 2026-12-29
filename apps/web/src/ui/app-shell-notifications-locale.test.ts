import { ContextProvider } from "@lit/context";
import { afterAll, expect, test, vi } from "vitest";
import "./app-shell.js";
import { userContext } from "../application/context.js";
import type { SessionUser } from "../application/ports/session.js";
import { initLocale } from "../i18n/localization.js";
import type { PlanuApp } from "./app-shell.js";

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
	timeoutMs = 200,
): Promise<T | null> {
	const deadline = Date.now() + timeoutMs;
	let value = probe();
	while (!value && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		value = probe();
	}
	return value ?? null;
}

async function notificationsAccountLabel(): Promise<string | null> {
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
		const profile = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		if (!profile) return null;
		const link = await waitUntil(
			() =>
				profile.shadowRoot?.querySelector(
					'[href="/app/settings/notifications"]',
				),
			200,
		);
		return link?.textContent?.trim() ?? null;
	} finally {
		host.remove();
	}
}

afterAll(() => {
	vi.restoreAllMocks();
});

test("the Notifications option in My account is translated with lit-localize", async () => {
	const english = await notificationsAccountLabel();
	expect(english).toBe("Notifications");

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const spanish = await notificationsAccountLabel();
	expect(spanish).toBe("Notificaciones");
	expect(spanish).not.toBe(english);
});
