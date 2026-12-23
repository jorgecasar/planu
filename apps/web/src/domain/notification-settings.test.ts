import { describe, expect, it } from "vitest";
import {
	defaultNotificationSettings,
	LEAD_TIMES_MIN,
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
