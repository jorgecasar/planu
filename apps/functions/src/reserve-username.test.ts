import { HttpsError } from "firebase-functions/v2/https";
import { beforeEach, describe, expect, it, vi } from "vitest";

type ClaimOutcome = "claimed" | "unchanged" | "taken";
type DecideResult = "claimed" | "unchanged" | "taken";

interface Store {
	claim: (uid: string, username: string, now: Date) => Promise<ClaimOutcome>;
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
}

interface Existing {
	ownerUid: string | null;
	releasedAt: Date | null;
	releasedBy: string | null;
}

interface Module {
	handleReserveUsername: (
		call: unknown,
		options: { store: Store; now: Date },
	) => Promise<{ username: string }>;
	decideClaim: (
		existing: Existing | undefined,
		uid: string,
		now: Date,
		lastReleasedAt?: Date,
	) => DecideResult;
	requireLiveAccount: (
		uid: string,
	) => Promise<{ uid: string; disabled: boolean }>;
}

// Typed as `string`, so the typecheck does not depend on the module existing.
const MODULE_PATH: string = "./reserve-username.js";

const UID = "MARKER_RESERVE_UID";
const OTHER_UID = "MARKER_OTHER_RESERVE_UID";
const NOW = new Date("2026-12-26T10:00:00.000Z");
const DAY_MS = 86_400_000;

const authedCall = (username: unknown, uid = UID) => ({
	auth: { uid, token: { email_verified: true } },
	data: { username },
});

const invalidUsernames: unknown[] = [
	42,
	null,
	undefined,
	"ab",
	"Admin",
	"has space",
];

async function loadModule(): Promise<Module> {
	return (await import(MODULE_PATH)) as Module;
}

async function errorCode(
	promise: Promise<unknown>,
): Promise<string | undefined> {
	try {
		await promise;
	} catch (error) {
		return error instanceof HttpsError ? error.code : "other";
	}
	return undefined;
}

const authMocks = vi.hoisted(() => {
	const getUser = vi.fn(async (_uid: string) => ({
		uid: _uid,
		disabled: false,
	}));
	return { getUser };
});

vi.mock("firebase-admin/auth", async (orig) => ({
	...(await orig<object>()),
	getAuth: vi.fn(() => ({ getUser: authMocks.getUser })),
}));

beforeEach(() => {
	authMocks.getUser.mockReset();
	authMocks.getUser.mockResolvedValue({ uid: UID, disabled: false });
});

function createStore() {
	const claim = vi.fn(
		async (
			_uid: string,
			_username: string,
			_now: Date,
		): Promise<ClaimOutcome> => "claimed",
	);
	const reserve = vi.fn(
		async (_key: string, _cap: number, _expiresAt: Date): Promise<boolean> =>
			true,
	);
	return { claim, reserve };
}

describe("HU-1128 reserve username", () => {
	describe("handleReserveUsername", () => {
		it("rejects a call without a session as unauthenticated", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			const call = { data: { username: "MARKER_username" } };
			expect(
				await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
			).toBe("unauthenticated");
			expect(store.reserve).not.toHaveBeenCalled();
		});

		it("rejects a token without a verified email as permission-denied", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			const call = {
				auth: { uid: UID, token: {} },
				data: { username: "MARKER_username" },
			};
			expect(
				await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
			).toBe("permission-denied");
			expect(store.reserve).not.toHaveBeenCalled();
		});

		it("rejects a non-string or invalid username as invalid-argument without spending an attempt", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			for (const username of invalidUsernames) {
				const call = authedCall(username);
				expect(
					await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
				).toBe("invalid-argument");
			}
			expect(store.reserve).not.toHaveBeenCalled();
			expect(store.claim).not.toHaveBeenCalled();
		});

		it("claims a valid username and returns the lowercase canonical form", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			const call = authedCall("MARKER_MixedCase");
			const result = await mod.handleReserveUsername(call, { store, now: NOW });
			expect(result).toEqual({ username: "marker_mixedcase" });
			expect(store.claim).toHaveBeenCalledWith(UID, "marker_mixedcase", NOW);
			expect(store.reserve).toHaveBeenCalled();
			const reserveArgs = store.reserve.mock.calls[0];
			expect(reserveArgs?.[1]).toBe(5);
		});

		it("scopes the daily attempt key to the uid and UTC day with expiry at next UTC midnight", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			const call = authedCall("marker_username");
			await mod.handleReserveUsername(call, { store, now: NOW });
			expect(store.reserve).toHaveBeenCalledTimes(1);
			const reserveArgs = store.reserve.mock.calls[0];
			expect(reserveArgs?.[0]).toContain(UID);
			expect(reserveArgs?.[0]).toContain("2026-12-26");
			expect(reserveArgs?.[2]).toEqual(new Date("2026-12-27T00:00:00.000Z"));
		});

		it("succeeds and changes nothing when the name is already held by the caller", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			store.claim.mockResolvedValueOnce("unchanged");
			const call = authedCall("marker_username");
			const result = await mod.handleReserveUsername(call, { store, now: NOW });
			expect(result).toEqual({ username: "marker_username" });
			expect(store.claim).toHaveBeenCalledTimes(1);
		});

		it("throws already-exists when the name is taken, after spending an attempt", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			store.claim.mockResolvedValueOnce("taken");
			const call = authedCall("marker_username", OTHER_UID);
			expect(
				await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
			).toBe("already-exists");
			expect(store.reserve).toHaveBeenCalled();
		});

		it("throws resource-exhausted when the daily attempt cap is reached", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			store.reserve.mockResolvedValueOnce(false);
			const call = authedCall("marker_username");
			expect(
				await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
			).toBe("resource-exhausted");
			expect(store.claim).not.toHaveBeenCalled();
		});

		it("rejects a deleted account (user-not-found) without writing", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			const userNotFound = Object.assign(new Error("auth/user-not-found"), {
				code: "auth/user-not-found",
			});
			authMocks.getUser.mockRejectedValueOnce(userNotFound);
			const call = authedCall("marker_username");
			expect(
				await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
			).toBe("unauthenticated");
			expect(store.reserve).not.toHaveBeenCalled();
			expect(store.claim).not.toHaveBeenCalled();
		});

		it("rejects a disabled account without writing", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			authMocks.getUser.mockResolvedValueOnce({ uid: UID, disabled: true });
			const call = authedCall("marker_username");
			expect(
				await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
			).toBe("permission-denied");
			expect(store.reserve).not.toHaveBeenCalled();
			expect(store.claim).not.toHaveBeenCalled();
		});

		it("propagates an Auth failure other than user-not-found without writing", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const store = createStore();
			const internalError = Object.assign(new Error("auth/internal-error"), {
				code: "auth/internal-error",
			});
			authMocks.getUser.mockRejectedValueOnce(internalError);
			const call = authedCall("marker_username");
			expect(
				await errorCode(mod.handleReserveUsername(call, { store, now: NOW })),
			).toBe("other");
			expect(store.reserve).not.toHaveBeenCalled();
			expect(store.claim).not.toHaveBeenCalled();
		});
	});

	describe("decideClaim", () => {
		it("returns claimed for an undefined existing", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			expect(mod.decideClaim(undefined, UID, NOW)).toBe("claimed");
		});

		it("returns taken for a name held by another account", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const existing: Existing = {
				ownerUid: OTHER_UID,
				releasedAt: null,
				releasedBy: null,
			};
			expect(mod.decideClaim(existing, UID, NOW)).toBe("taken");
		});

		it("returns unchanged for a name held by the caller", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const existing: Existing = {
				ownerUid: UID,
				releasedAt: null,
				releasedBy: null,
			};
			expect(mod.decideClaim(existing, UID, NOW)).toBe("unchanged");
		});

		it("returns taken for a name released less than 90 days ago by another account", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const existing: Existing = {
				ownerUid: OTHER_UID,
				releasedAt: new Date(NOW.getTime() - 89 * DAY_MS),
				releasedBy: null,
			};
			expect(mod.decideClaim(existing, UID, NOW)).toBe("taken");
		});

		it("returns claimed for a name released 90 days ago or more by another account", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const existing: Existing = {
				ownerUid: OTHER_UID,
				releasedAt: new Date(NOW.getTime() - 90 * DAY_MS),
				releasedBy: null,
			};
			expect(mod.decideClaim(existing, UID, NOW)).toBe("claimed");
		});

		it("returns claimed for the last name the caller released during the 90-day wait", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const releasedAt = new Date(NOW.getTime() - 5 * DAY_MS);
			const existing: Existing = {
				ownerUid: UID,
				releasedAt,
				releasedBy: UID,
			};
			expect(mod.decideClaim(existing, UID, NOW, releasedAt)).toBe("claimed");
		});

		it("returns taken for an earlier name the caller released during the 90-day wait", async () => {
			await expect(import(MODULE_PATH)).resolves.toBeDefined();
			const mod = await loadModule();
			const releasedAt = new Date(NOW.getTime() - 5 * DAY_MS);
			const lastReleasedAt = new Date(NOW.getTime() - 1 * DAY_MS);
			const existing: Existing = {
				ownerUid: UID,
				releasedAt,
				releasedBy: UID,
			};
			expect(mod.decideClaim(existing, UID, NOW, lastReleasedAt)).toBe("taken");
		});
	});

	describe("requireLiveAccount", () => {
		it("returns the Auth user record for an active account", async () => {
			await expect(import(MODULE_PATH)).resolves.toHaveProperty(
				"requireLiveAccount",
			);
			const mod = await loadModule();
			const user = await mod.requireLiveAccount(UID);
			expect(user).toEqual({ uid: UID, disabled: false });
			expect(authMocks.getUser).toHaveBeenCalledWith(UID);
		});

		it("throws unauthenticated when the account is missing and permission-denied when disabled", async () => {
			await expect(import(MODULE_PATH)).resolves.toHaveProperty(
				"requireLiveAccount",
			);
			const mod = await loadModule();
			const userNotFound = Object.assign(new Error("auth/user-not-found"), {
				code: "auth/user-not-found",
			});
			authMocks.getUser.mockRejectedValueOnce(userNotFound);
			expect(await errorCode(mod.requireLiveAccount(UID))).toBe(
				"unauthenticated",
			);

			authMocks.getUser.mockResolvedValueOnce({ uid: UID, disabled: true });
			expect(await errorCode(mod.requireLiveAccount(UID))).toBe(
				"permission-denied",
			);

			const internalError = Object.assign(new Error("auth/internal-error"), {
				code: "auth/internal-error",
			});
			authMocks.getUser.mockRejectedValueOnce(internalError);
			expect(await errorCode(mod.requireLiveAccount(UID))).toBe("other");
		});
	});
});
