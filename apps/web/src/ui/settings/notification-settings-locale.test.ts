import { afterEach, expect, test, vi } from "vitest";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import { defaultNotificationSettings } from "../../domain/notification-settings.js";
import { initLocale } from "../../i18n/localization.js";

const USER = { uid: "ana" } as SessionUser;

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("notifications screen heading is Avisos in Spanish while privacy policy keeps Notificaciones (HU-1340)", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const view = await import("./notification-settings-view.js");
	const el = document.createElement(
		"planu-notification-settings-view",
	) as InstanceType<typeof view.PlanuNotificationSettingsView>;
	const port: NotificationSettingsPort = {
		load: vi.fn(async () => defaultNotificationSettings()),
		save: vi.fn(async () => {}),
	};
	Object.assign(el, { user: USER, port });
	document.body.append(el);
	await el.updateComplete;

	const heading = el.shadowRoot?.querySelector("h2");
	expect(heading?.textContent?.trim()).toBe("Avisos");

	const legal = await import("../landing/legal.js");
	const { render } = await import("lit");
	const host = document.createElement("div");
	render(legal.privacyPage(), host);
	const headings = [...host.querySelectorAll("h2")].map((h) =>
		h.textContent?.trim(),
	);
	// The app catalogue leaves public pages in English; the prerender uses
	// the landing catalogue, which holds the Spanish heading.
	expect(headings).toContain("Push notifications");
	// Read as text: the generated module has no type declarations.
	const { default: catalogue } = await import(
		"../../generated/landing-locales/es.js?raw"
	);
	const { generateMsgId } = await import(
		"@lit/localize/internal/id-generation.js"
	);
	const id = generateMsgId(["Push notifications"], false);
	expect(catalogue).toContain(`${id}: \`Notificaciones\``);
});
