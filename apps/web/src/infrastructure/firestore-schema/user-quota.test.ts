import { expect, test } from "vitest";
import * as userQuota from "./user-quota.js";

test("exports USER_QUOTAS_COLLECTION without unused MAX_EVENTS_PER_USER", () => {
	expect(userQuota.USER_QUOTAS_COLLECTION).toBe("userQuotas");
	expect("MAX_EVENTS_PER_USER" in userQuota).toBe(false);
});
