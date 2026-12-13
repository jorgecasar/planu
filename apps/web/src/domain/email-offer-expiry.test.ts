import { describe, expect, test } from "vitest";
import {
	isOfferExpired,
	OFFER_TTL_DAYS,
	offerExpiresAt,
} from "./email-offer-expiry.js";

const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

describe("email offer expiry", () => {
	test("an offer lasts 30 days, the period owner chose", () => {
		expect(OFFER_TTL_DAYS).toBe(30);
		expect(offerExpiresAt(NOW)).toBe(Date.UTC(2027, 0, 12, 12, 0, 0));
	});

	test("it is valid until its date, then expired", () => {
		const expires = offerExpiresAt(NOW);
		expect(isOfferExpired(expires, NOW)).toBe(false);
		expect(isOfferExpired(expires, expires - 1)).toBe(false);
		expect(isOfferExpired(expires, expires)).toBe(true);
		expect(isOfferExpired(expires, expires + 1)).toBe(true);
	});

	test("an offer with no date counts as expired, like the rules do", () => {
		expect(isOfferExpired(undefined, NOW)).toBe(true);
	});
});
