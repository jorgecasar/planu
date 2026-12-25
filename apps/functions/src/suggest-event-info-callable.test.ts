import { expect, it, vi } from "vitest";

const getFirestore = vi.fn((_app: unknown, _databaseId?: string) =>
	stubFirestore(),
);
vi.mock("firebase-admin/firestore", async (original) => ({
	...(await original<object>()),
	getFirestore,
}));
const onCall = vi.fn((_options: unknown, handler: unknown) => handler);
vi.mock("firebase-functions/v2/https", async (original) => ({
	...(await original<object>()),
	onCall,
}));

function stubFirestore() {
	return {
		collection: vi.fn(() => ({
			doc: vi.fn(() => ({
				get: vi.fn(async () => ({ exists: false, data: () => ({}) })),
				set: vi.fn(async () => {}),
			})),
		})),
	};
}

async function loadIndex() {
	try {
		return await import("./index.js");
	} catch (error) {
		expect.fail(
			`index.js must compile and export suggestEventInfo: ${
				(error as Error).message
			}`,
		);
	}
}

it("suggestEventInfo enforces App Check in europe-west1 with a 30s timeout and the planu database", async () => {
	const mod = await loadIndex();
	expect(typeof mod.suggestEventInfo).toBe("function");
	const registration = onCall.mock.calls.find(
		([, handler]) => handler === mod.suggestEventInfo,
	);
	expect(registration).toBeDefined();
	const options = registration?.[0];
	expect(options).toMatchObject({
		region: "europe-west1",
		enforceAppCheck: true,
		timeoutSeconds: 30,
	});
	const okAuth = {
		uid: "MARKER_UID_HU911",
		token: { email_verified: true, premium: true },
	};
	try {
		await mod.suggestEventInfo({
			auth: okAuth,
			data: { eventId: "MARKER_EVENT_HU911" },
		});
	} catch {}
	expect(getFirestore).toHaveBeenCalledWith(expect.anything(), "planu");
});
