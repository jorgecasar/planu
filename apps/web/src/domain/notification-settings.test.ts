import { describe, expect, it } from "vitest";
import {
	defaultNotificationSettings,
	LEAD_TIMES_MIN,
	leadLabel,
	notificationSettingsSchema,
	parseNotificationSettings,
} from "./notification-settings.js";

const enabled = {
	invitations: true,
	expiring: true,
	starting: true,
	expiringLeadMin: 60,
	startingLeadMin: 10080,
	consentVersion: 1,
	updatedAt: new Date("2026-12-24T10:00:00Z"),
} as const;

const allOff = {
	invitations: false,
	expiring: false,
	starting: false,
	expiringLeadMin: 2880,
	startingLeadMin: 1440,
	consentVersion: 0,
	updatedAt: null,
};

describe("notification settings", () => {
	it("defaults to everything off, 2 days before expiry, 1 before start", () => {
		expect(defaultNotificationSettings()).toEqual(allOff);
	});

	it("offers only 1h, 3h, 1, 2, 3 and 7 days", () => {
		expect(LEAD_TIMES_MIN).toEqual([60, 180, 1440, 2880, 4320, 10080]);
	});

	it("keeps valid data", () => {
		expect(parseNotificationSettings(enabled)).toEqual(enabled);
	});

	it.each([
		["missing", undefined],
		["null", null],
		["not an object", "yes"],
		["partial", { invitations: true }],
		["mistyped", { ...enabled, expiring: "true" }],
		["lead time off the list", { ...enabled, startingLeadMin: 90 }],
	])("turns everything off when the data is %s", (_, data) => {
		expect(parseNotificationSettings(data)).toEqual(allOff);
	});

	it.each(["expiringLeadMin", "startingLeadMin"])(
		"rejects a %s outside the list",
		(field) => {
			const result = notificationSettingsSchema.safeParse({
				...enabled,
				[field]: 120,
			});

			expect(result.success).toBe(false);
		},
	);
});

describe("leadLabel", () => {
	it.each([
		[60, "en", "1 hour"],
		[180, "en", "3 hours"],
		[1440, "en", "1 day"],
		[10080, "en", "7 days"],
		[2880, "es", "2 días"],
	])("labels %s minutes in %s as %s", (min, locale, label) => {
		expect(leadLabel(min, locale)).toBe(label);
	});
});

type NotificationSettingsPredicate = (
	settings: ReturnType<typeof defaultNotificationSettings>,
) => boolean;

async function loadNotificationSettingsExports(): Promise<{
	hasNoticeOn?: NotificationSettingsPredicate;
	wantsPushToken?: NotificationSettingsPredicate;
}> {
	const modulePath = "./notification-settings.js";
	return (await import(/* @vite-ignore */ modulePath)) as {
		hasNoticeOn?: NotificationSettingsPredicate;
		wantsPushToken?: NotificationSettingsPredicate;
	};
}

describe("hasNoticeOn", () => {
	it.each([0, 1])(
		"returns false when every notice is off (consentVersion %s)",
		async (consentVersion) => {
			const { hasNoticeOn } = await loadNotificationSettingsExports();
			expect(hasNoticeOn).toBeDefined();
			if (!hasNoticeOn) return;

			expect(
				hasNoticeOn({ ...defaultNotificationSettings(), consentVersion }),
			).toBe(false);
		},
	);

	it.each(["invitations", "expiring", "starting"] as const)(
		"returns true when only %s is active, regardless of consent",
		async (field) => {
			const { hasNoticeOn } = await loadNotificationSettingsExports();
			expect(hasNoticeOn).toBeDefined();
			if (!hasNoticeOn) return;

			expect(
				hasNoticeOn({
					...defaultNotificationSettings(),
					[field]: true,
					consentVersion: 0,
				}),
			).toBe(true);
		},
	);

	it("returns true when all notices are active", async () => {
		const { hasNoticeOn } = await loadNotificationSettingsExports();
		expect(hasNoticeOn).toBeDefined();
		if (!hasNoticeOn) return;

		expect(
			hasNoticeOn({
				...defaultNotificationSettings(),
				invitations: true,
				expiring: true,
				starting: true,
				consentVersion: 0,
			}),
		).toBe(true);
	});
});

describe("wantsPushToken", () => {
	it("returns false when every notice is off even with consent", async () => {
		const { wantsPushToken } = await loadNotificationSettingsExports();
		expect(wantsPushToken).toBeDefined();
		if (!wantsPushToken) return;

		expect(
			wantsPushToken({ ...defaultNotificationSettings(), consentVersion: 1 }),
		).toBe(false);
	});

	it.each(["invitations", "expiring", "starting"] as const)(
		"returns true when consent is given and only %s is active",
		async (field) => {
			const { wantsPushToken } = await loadNotificationSettingsExports();
			expect(wantsPushToken).toBeDefined();
			if (!wantsPushToken) return;

			expect(
				wantsPushToken({
					...defaultNotificationSettings(),
					[field]: true,
					consentVersion: 1,
				}),
			).toBe(true);
		},
	);

	it("returns true when consent is higher than 1 and multiple notices are active", async () => {
		const { wantsPushToken } = await loadNotificationSettingsExports();
		expect(wantsPushToken).toBeDefined();
		if (!wantsPushToken) return;

		expect(
			wantsPushToken({
				...defaultNotificationSettings(),
				expiring: true,
				starting: true,
				consentVersion: 2,
			}),
		).toBe(true);
	});

	it.each(["invitations", "expiring", "starting"] as const)(
		"returns false when %s is active without consent (consentVersion 0)",
		async (field) => {
			const { wantsPushToken } = await loadNotificationSettingsExports();
			expect(wantsPushToken).toBeDefined();
			if (!wantsPushToken) return;

			expect(
				wantsPushToken({
					...defaultNotificationSettings(),
					[field]: true,
					consentVersion: 0,
				}),
			).toBe(false);
		},
	);

	it("returns false when all notices are active without consent", async () => {
		const { wantsPushToken } = await loadNotificationSettingsExports();
		expect(wantsPushToken).toBeDefined();
		if (!wantsPushToken) return;

		expect(
			wantsPushToken({
				...defaultNotificationSettings(),
				invitations: true,
				expiring: true,
				starting: true,
				consentVersion: 0,
			}),
		).toBe(false);
	});
});

describe("timeZone", () => {
	it.each([
		"UTC",
		"Europe/Madrid",
		"America/Argentina/Buenos_Aires",
		"America/Santiago",
		"Etc/GMT+2",
	])("keeps valid IANA timeZone %s when parsing", (timeZone) => {
		const data = { ...enabled, timeZone };
		expect(parseNotificationSettings(data)).toEqual(data);
	});

	it.each([
		["empty string", ""],
		["unknown IANA zone", "Not/A_Zone"],
		["nonexistent zone", "Mars/Olympus"],
		["zone with whitespace", "Europe/ Madrid"],
		["oversized string", `Europe/${"a".repeat(200)}`],
		["number", 123],
		["null", null],
	])("rejects %s as timeZone", (_, timeZone) => {
		const data = { ...enabled, timeZone };
		expect(notificationSettingsSchema.safeParse(data).success).toBe(false);
		expect(parseNotificationSettings(data)).toEqual(allOff);
	});
});
