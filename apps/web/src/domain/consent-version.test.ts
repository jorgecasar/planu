import { describe, expect, it } from "vitest";
import * as notificationSettings from "./notification-settings.js";

describe("consent version (ADR 0034, point 6)", () => {
	it("the domain exports CURRENT_CONSENT_VERSION set to 1", () => {
		expect(notificationSettings).toHaveProperty("CURRENT_CONSENT_VERSION", 1);
	});
});
