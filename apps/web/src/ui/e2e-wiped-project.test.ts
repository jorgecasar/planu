import { describe, expect, test } from "vitest";
import firebaseJson from "../../../../firebase.json?raw";
import seedEmulator from "../../../../scripts/seed-emulator.js?raw";
import e2eFixtures from "../../e2e/fixtures.ts?raw";
import verifiedAccount from "../../e2e/verified-account.ts?raw";

const devPorts = {
	auth: JSON.parse(firebaseJson).emulators.auth.port,
	firestore: JSON.parse(firebaseJson).emulators.firestore.port,
	storage: JSON.parse(firebaseJson).emulators.storage.port,
};

const seedPort = Number(seedEmulator.match(/localhost:(\d+)/)?.[1]);

function portFor(source: string, pattern: RegExp): number {
	const match = source.match(pattern);
	return match ? Number(match[1]) : NaN;
}

const e2eAuthWipe = portFor(
	e2eFixtures,
	/127\.0\.0\.1:(\d+)\/emulator\/v1\/projects\/demo-planu\/accounts/,
);
const e2eFirestoreWipe = portFor(
	e2eFixtures,
	/127\.0\.0\.1:(\d+)\/emulator\/v1\/projects\/demo-planu\/databases\/planu\/documents/,
);
const e2eAuthConnect = portFor(
	verifiedAccount,
	/127\.0\.0\.1:(\d+)\/identitytoolkit.googleapis.com\/v1/,
);

describe("e2e uses its own emulator ports (HU-1157)", () => {
	test("the Auth port the e2e wipes differs from the dev Auth port", () => {
		expect(Number.isFinite(e2eAuthWipe)).toBe(true);
		expect(e2eAuthWipe).not.toBe(devPorts.auth);
	});

	test("the Firestore port the e2e wipes differs from the dev Firestore port", () => {
		expect(Number.isFinite(e2eFirestoreWipe)).toBe(true);
		expect(e2eFirestoreWipe).not.toBe(devPorts.firestore);
	});

	test("the Firestore port the e2e wipes differs from the seed Firestore port", () => {
		expect(Number.isFinite(e2eFirestoreWipe)).toBe(true);
		expect(Number.isFinite(seedPort)).toBe(true);
		expect(e2eFirestoreWipe).not.toBe(seedPort);
	});

	test("the Auth port the e2e connects to differs from the dev Auth port", () => {
		expect(Number.isFinite(e2eAuthConnect)).toBe(true);
		expect(e2eAuthConnect).not.toBe(devPorts.auth);
	});

	test("no port the e2e wipes or connects to equals a dev emulator port", () => {
		const devValues = Object.values(devPorts);
		for (const port of [e2eAuthWipe, e2eFirestoreWipe, e2eAuthConnect]) {
			expect(Number.isFinite(port)).toBe(true);
			expect(devValues).not.toContain(port);
		}
	});
});
