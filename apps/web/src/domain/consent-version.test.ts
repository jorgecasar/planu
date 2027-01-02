import { describe, expect, it } from "vitest";
import * as notificationSettings from "./notification-settings.js";

describe("consent version (ADR 0034, point 6)", () => {
	it("the domain exports CURRENT_CONSENT_VERSION set to 2", () => {
		expect(notificationSettings).toHaveProperty("CURRENT_CONSENT_VERSION", 2);
	});

	it("a consent recorded under version 1 is older than the current text", () => {
		expect(notificationSettings.CURRENT_CONSENT_VERSION).toBeGreaterThan(1);
	});
});
