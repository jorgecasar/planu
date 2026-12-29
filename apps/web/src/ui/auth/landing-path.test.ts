import { afterEach, describe, expect, test, vi } from "vitest";
import type { SessionPort } from "../../application/ports/session.js";
import { holdShareLink, takeLinkToRedeem } from "../share-link-fragment.js";
import { landingPathFor, signOutToLanding } from "./landing-path.js";

function storageContains(storage: Storage, needle: string): boolean {
	for (let i = 0; i < storage.length; i += 1) {
		const key = storage.key(i);
		if (!key) continue;
		if (key.includes(needle)) return true;
		if ((storage.getItem(key) ?? "").includes(needle)) return true;
	}
	return false;
}

afterEach(() => {
	const slots = globalThis as Record<symbol, unknown>;
	delete slots[Symbol.for("planu.share-link")];
	delete slots[Symbol.for("planu.share-link-held")];
	localStorage.clear();
	sessionStorage.clear();
});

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

	test("clears any pending share link from browser storage when signing out", async () => {
		const markerValue = ["MARKER", "SIGNOUT", "1153"].join("_");
		holdShareLink({ eventId: "MARKER_EVT_1153", token: markerValue });
		const go = vi.fn();

		await signOutToLanding(
			session(async () => {}),
			"en",
			go,
		);

		expect(takeLinkToRedeem()).toBeNull();
		expect(storageContains(localStorage, markerValue)).toBe(false);
		expect(storageContains(sessionStorage, markerValue)).toBe(false);
	});
});
