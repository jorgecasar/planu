import { expect, test, vi } from "vitest";
import {
	createBrowserPermission,
	type PermissionWindow,
} from "./browser-permission.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)";

function fakeWindow(
	options: {
		permission?: NotificationPermission;
		unsupported?: boolean;
		userAgent?: string;
		standalone?: boolean;
		iosStandalone?: boolean;
	} = {},
) {
	const notification = {
		permission: options.permission ?? ("default" as NotificationPermission),
		requestPermission: vi.fn(async () => {
			notification.permission = "granted";
			return notification.permission;
		}),
	};
	const win: PermissionWindow = {
		matchMedia: (query) => ({
			matches: query === "(display-mode: standalone)" && !!options.standalone,
		}),
		navigator: {
			userAgent: options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64)",
			...(options.iosStandalone ? { standalone: true } : {}),
		},
		...(options.unsupported ? {} : { Notification: notification }),
	};
	return { notification, port: createBrowserPermission(win) };
}

test.each(["default", "granted", "denied"] as const)(
	"state() reports %s without prompting",
	(permission) => {
		const { port, notification } = fakeWindow({ permission });
		expect(port.state()).toBe(permission);
		expect(notification.requestPermission).not.toHaveBeenCalled();
	},
);

test("state() follows a change made in the browser settings", () => {
	const { port, notification } = fakeWindow();
	notification.permission = "denied";
	expect(port.state()).toBe("denied");
});

test("request() prompts and resolves with the answer", async () => {
	const { port, notification } = fakeWindow();
	await expect(port.request()).resolves.toBe("granted");
	expect(notification.requestPermission).toHaveBeenCalledOnce();
});

test("without the Notification API it is unsupported", async () => {
	const { port } = fakeWindow({ unsupported: true });
	expect(port.state()).toBe("unsupported");
	await expect(port.request()).resolves.toBe("unsupported");
});

test.each([true, false])(
	"iOS outside the installed app needs install (API missing: %s)",
	async (unsupported) => {
		const { port, notification } = fakeWindow({
			userAgent: IPHONE,
			unsupported,
		});
		expect(port.state()).toBe("needs-install");
		await expect(port.request()).resolves.toBe("needs-install");
		expect(notification.requestPermission).not.toHaveBeenCalled();
	},
);

test.each([{ standalone: true }, { iosStandalone: true }])(
	"the installed iOS app reports the permission (%o)",
	(installed) => {
		const { port } = fakeWindow({ userAgent: IPHONE, ...installed });
		expect(port.state()).toBe("default");
	},
);
