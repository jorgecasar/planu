import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { atEachViewport, expectNoViolations } from "./tests/axe.js";
import { expectNoHorizontalScroll } from "./tests/reflow.js";
import { signUpVerified } from "./verified-account.js";

const allowButton = (page: Page) =>
	page.getByRole("button", { name: "Allow notifications on this device" });

/**
 * Headless Chromium starts at "denied" without ever asking, so the browser's
 * API is replaced by one still undecided that then accepts.
 */
async function openSettings(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const notification = {
			permission: "default",
			requestPermission: async () => {
				notification.permission = "granted";
				return notification.permission;
			},
		};
		Object.defineProperty(window, "Notification", { value: notification });
	});
	await signUpVerified(page);
	// Not linked from anywhere until #802.
	await expect(page.locator('a[href*="/settings"]')).toHaveCount(0);
	await page.goto("/app/settings/notifications");
	await expect(page.getByRole("switch")).toHaveCount(3);
	await expect(allowButton(page)).toBeVisible();
}

test("the notification settings pass the axe scan on desktop and mobile", async ({
	page,
}) => {
	await openSettings(page);
	await atEachViewport(page, (name) =>
		expectNoViolations(page, `notification settings ${name}`),
	);
});

test("the notification settings do not scroll sideways at 320 px in Spanish", async ({
	page,
}) => {
	await openSettings(page);
	// The sign-in helpers need English; Spanish has the longest button.
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "languages", { value: ["es"] });
	});
	await page.reload();
	await expect(
		page.getByRole("button", {
			name: "Permitir notificaciones en este dispositivo",
		}),
	).toBeVisible();
	await expectNoHorizontalScroll(page, "notification settings in Spanish");
});

test("the keyboard alone reaches and works every notification setting", async ({
	page,
}) => {
	await openSettings(page);
	const group = (name: string) => page.getByRole("group", { name });
	const tabTo = async (control: Locator) => {
		await page.keyboard.press("Tab");
		await expect(control).toBeFocused();
	};
	const turnOn = async (type: Locator) => {
		const control = type.getByRole("switch", { name: "Notify me" });
		await tabTo(control);
		await page.keyboard.press("Space");
		await expect(control).toBeChecked();
	};
	const pickNextLead = async (type: Locator, from: string, to: string) => {
		const control = type.getByRole("combobox", { name: "How long before" });
		await tabTo(control);
		await page.keyboard.press("Space");
		await expect(type.getByRole("option", { name: from })).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await expect(control).toHaveValue(to);
		// It closes with an animation: until then Tab would land on the option.
		await expect(type.getByRole("option")).toHaveCount(0);
	};

	// The last stop before the page's own controls.
	await page
		.getByRole("main")
		.getByRole("link", { name: "Plans", exact: true })
		.focus();
	await turnOn(group("Invitations"));
	await turnOn(group("Ending soon"));
	await pickNextLead(group("Ending soon"), "2 days", "3 days");
	await turnOn(group("Starting soon"));
	await pickNextLead(group("Starting soon"), "1 day", "2 days");
	await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

	// Nothing so far has asked for the permission: only this button does.
	await tabTo(allowButton(page));
	await expect(page.getByText("has not been asked yet")).toBeVisible();
	await page.keyboard.press("Space");
	await expect(
		page.getByText("This device allows notifications"),
	).toBeVisible();
	await expect(allowButton(page)).toHaveCount(0);
	await expect(
		page.getByRole("heading", { name: "On this device" }),
	).toBeFocused();
});
