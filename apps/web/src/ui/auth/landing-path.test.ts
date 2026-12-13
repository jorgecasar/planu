import { describe, expect, test, vi } from "vitest";
import type { SessionPort } from "../../application/ports/session.js";
import { landingPathFor, signOutToLanding } from "./landing-path.js";

describe("landingPathFor", () => {
	test("the source language lives at the root, the others under their code", () => {
		expect(landingPathFor("en")).toBe("/");
		expect(landingPathFor("es")).toBe("/es/");
	});

	test("a locale the landing does not have falls back to the root", () => {
		expect(landingPathFor("fr")).toBe("/");
		expect(landingPathFor(undefined)).toBe("/");
	});
});

describe("signOutToLanding", () => {
	const session = (signOut: () => Promise<void>) =>
		({ signOut }) as unknown as SessionPort;

	test("ends the session and then leaves for the landing, not for the login", async () => {
		const order: string[] = [];
		const go = vi.fn((url: string) => order.push(`go ${url}`));

		await signOutToLanding(
			session(async () => {
				order.push("signOut");
			}),
			"es",
			go,
		);

		expect(order).toEqual(["signOut", "go /es/"]);
	});

	test("stays where it is if signing out fails", async () => {
		const go = vi.fn();

		await expect(
			signOutToLanding(
				session(() => Promise.reject(new Error("offline"))),
				"en",
				go,
			),
		).rejects.toThrow("offline");
		expect(go).not.toHaveBeenCalled();
	});
});
