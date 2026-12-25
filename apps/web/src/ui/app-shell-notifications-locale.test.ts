import { afterAll, expect, test, vi } from "vitest";
import "./app-shell.js";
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

async function notificationsMenuLabel(): Promise<string | null> {
	window.history.pushState({}, "", "/app/profile");
	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	try {
		(el as unknown as { user: SessionUser | null | undefined }).user =
			verifiedUser;
		el.requestUpdate();
		const menu = await vi.waitFor(() => {
			const found = el.shadowRoot?.querySelector("wa-dropdown");
			if (!found) throw new Error("no header yet");
			return found;
		});
		const item = menu.querySelector('wa-dropdown-item[value="notifications"]');
		return item?.textContent?.trim() ?? null;
	} finally {
		el.remove();
	}
}

afterAll(() => {
	vi.restoreAllMocks();
});

test("the Notifications menu option is translated with lit-localize", async () => {
	const english = await notificationsMenuLabel();
	expect(english).toBe("Notifications");

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const spanish = await notificationsMenuLabel();
	expect(spanish).toBe("Notificaciones");
	expect(spanish).not.toBe(english);
});
