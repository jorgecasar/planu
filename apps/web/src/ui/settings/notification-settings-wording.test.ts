import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";

import { afterEach, expect, test, vi } from "vitest";
import type {
	NotificationPermissionPort,
	NotificationPermissionState,
} from "../../application/ports/notification-permission.js";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import { defaultNotificationSettings } from "../../domain/notification-settings.js";
import { initLocale } from "../../i18n/localization.js";

const USER = { uid: "MARKER_HU1411_SETTINGS_UID" } as SessionUser;

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("notification settings uses avisos wording in Spanish for own texts (HU-1411)", async () => {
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
	const permission: NotificationPermissionPort = {
		state: (): NotificationPermissionState => "default",
		request: async (): Promise<NotificationPermissionState> => "default",
	};
	Object.assign(el, {
		user: USER,
		port,
		loadPermission: async () => permission,
	});
	document.body.append(el);
	await el.updateComplete;
	await vi.waitFor(() => {
		expect(el.shadowRoot?.querySelector("#allow")).not.toBeNull();
	});
	await el.updateComplete;

	const text = el.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
	const allow =
		el.shadowRoot
			?.querySelector("#allow")
			?.textContent?.replace(/\s+/g, " ")
			.trim() ?? "";

	// Own UI must say "avisos", not "notificaciones" (browser/system references may remain).
	expect(allow).toBe("Permitir avisos en este dispositivo");
	expect(text).toContain("avisos que actives arriba");
	expect(text).not.toMatch(
		/Permitir notificaciones en este dispositivo|notificaciones que actives arriba/,
	);

	// Browser/system setting reference is allowed to keep "notificaciones".
	// Only the denied and granted states name it.
	const blocked = document.createElement(
		"planu-notification-settings-view",
	) as InstanceType<typeof view.PlanuNotificationSettingsView>;
	Object.assign(blocked, {
		user: USER,
		port,
		loadPermission: async () => ({ ...permission, state: () => "denied" }),
	});
	document.body.append(blocked);
	await vi.waitFor(() => {
		expect(blocked.shadowRoot?.textContent).toMatch(
			/Los avisos están bloqueados[\s\S]*notificaciones para este sitio/,
		);
	});
});
