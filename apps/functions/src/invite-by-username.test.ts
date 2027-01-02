import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { beforeEach, describe, expect, it, vi } from "vitest";

type InviteRole = "viewer" | "editor";
type InviteOutcome = "invited" | "not-owner" | "has-access";

interface InviteInput {
	eventId: string;
	invitedBy: string;
	invitedByName: string;
	inviteeUid: string;
	inviteeEmailHash?: string;
	role: InviteRole;
	now: Date;
}

interface InviteStore {
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
	findOwner: (username: string) => Promise<string | null>;
	invite: (input: InviteInput) => Promise<InviteOutcome>;
}

interface Module {
	handleInviteByUsername: (
		call: unknown,
		deps: { store: InviteStore; now: Date },
	) => Promise<{ ok: true }>;
}

// Typed as `string`, so the typecheck does not depend on the module existing.
const MODULE_PATH: string = "./invite-by-username.js";

const OWNER_UID = "MARKER_OWNER_UID";
const GUEST_UID = "MARKER_GUEST_UID";
const OWNER_NAME = "MARKER_OWNER_NAME";
const OWNER_EMAIL = "marker.owner@example.com";
const GUEST_EMAIL = "Marker.Guest@Example.COM";
const EVENT_ID = "MARKER_EVENT_ID";
const USERNAME = "marker_guest";
const NOW = new Date("2026-12-26T10:00:00.000Z");

const sha256Hex = (value: string): string =>
	createHash("sha256").update(value).digest("hex");

const authedCall = (
	data: unknown,
	uid = OWNER_UID,
	token: Record<string, unknown> = {
		email_verified: true,
		name: OWNER_NAME,
		email: OWNER_EMAIL,
	},
) => ({
	auth: { uid, token },
	data,
});

const invalidEventIds: unknown[] = [
	"",
	"   ",
	"events/e1",
	42,
	null,
	undefined,
];
const invalidUsernames: unknown[] = [
	42,
	null,
	undefined,
	"ab",
	"Admin",
	"has space",
];
const invalidRoles: unknown[] = ["owner", "admin", "", null, undefined, 42];

async function loadModule(): Promise<Module> {
	return (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
}

async function captureError(
	promise: Promise<unknown>,
): Promise<{ code: string; message: string } | undefined> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof HttpsError) {
			return { code: error.code, message: error.message };
		}
		return {
			code: "other",
			message: error instanceof Error ? error.message : String(error),
		};
	}
	return undefined;
}

const authMocks = vi.hoisted(() => {
	const getUser = vi.fn(
		async (
			uid: string,
		): Promise<{
			uid: string;
			disabled: boolean;
			displayName?: string;
			email?: string;
		}> => ({
			uid,
			disabled: false,
			displayName: OWNER_NAME,
			email: OWNER_EMAIL,
		}),
	);
	return { getUser };
});

vi.mock("firebase-admin/auth", async (orig) => ({
	...(await orig<object>()),
	getAuth: vi.fn(() => ({ getUser: authMocks.getUser })),
}));

beforeEach(() => {
	authMocks.getUser.mockReset();
	authMocks.getUser.mockImplementation(async (uid: string) =>
		uid === OWNER_UID
			? {
					uid: OWNER_UID,
					disabled: false,
					displayName: OWNER_NAME,
					email: OWNER_EMAIL,
				}
			: { uid, disabled: false },
	);
});

function createStore() {
	const reserve = vi.fn(
		async (_key: string, _cap: number, _expiresAt: Date): Promise<boolean> =>
			true,
	);
	const findOwner = vi.fn(
		async (_username: string): Promise<string | null> => GUEST_UID,
	);
	const invite = vi.fn(
		async (_input: InviteInput): Promise<InviteOutcome> => "invited",
	);
	return { reserve, findOwner, invite };
}

describe("HU-1281 invite by username", () => {
	it("exports handleInviteByUsername", async () => {
		const mod = await import(/* @vite-ignore */ MODULE_PATH).catch(
			() => undefined,
		);
		expect(mod).toBeDefined();
		expect(typeof mod?.handleInviteByUsername).toBe("function");
	});

	it("rejects a call without a session as unauthenticated without checking Auth or spending an attempt", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		const call = {
			data: { eventId: EVENT_ID, username: USERNAME, role: "viewer" },
		};
		const err = await captureError(
			mod.handleInviteByUsername(call, { store, now: NOW }),
		);
		expect(err?.code).toBe("unauthenticated");
		expect(authMocks.getUser).not.toHaveBeenCalled();
		expect(store.reserve).not.toHaveBeenCalled();
		expect(store.findOwner).not.toHaveBeenCalled();
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("rejects an unverified account as permission-denied without checking Auth or spending an attempt", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		const call = authedCall(
			{ eventId: EVENT_ID, username: USERNAME, role: "viewer" },
			OWNER_UID,
			{},
		);
		const err = await captureError(
			mod.handleInviteByUsername(call, { store, now: NOW }),
		);
		expect(err?.code).toBe("permission-denied");
		expect(authMocks.getUser).not.toHaveBeenCalled();
		expect(store.reserve).not.toHaveBeenCalled();
		expect(store.findOwner).not.toHaveBeenCalled();
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("rejects invalid eventId, username or role as invalid-argument without spending an attempt", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		const badPayloads: unknown[] = [
			...invalidEventIds.map((eventId) => ({
				eventId,
				username: USERNAME,
				role: "viewer",
			})),
			...invalidUsernames.map((username) => ({
				eventId: EVENT_ID,
				username,
				role: "viewer",
			})),
			...invalidRoles.map((role) => ({
				eventId: EVENT_ID,
				username: USERNAME,
				role,
			})),
		];

		for (const payload of badPayloads) {
			const err = await captureError(
				mod.handleInviteByUsername(authedCall(payload), { store, now: NOW }),
			);
			expect(err?.code).toBe("invalid-argument");
		}
		expect(authMocks.getUser).not.toHaveBeenCalled();
		expect(store.reserve).not.toHaveBeenCalled();
		expect(store.findOwner).not.toHaveBeenCalled();
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("rejects a deleted account as unauthenticated without spending an attempt", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		const userNotFound = Object.assign(new Error("auth/user-not-found"), {
			code: "auth/user-not-found",
		});
		authMocks.getUser.mockRejectedValueOnce(userNotFound);

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("unauthenticated");
		expect(store.reserve).not.toHaveBeenCalled();
		expect(store.findOwner).not.toHaveBeenCalled();
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("rejects a disabled account as permission-denied without spending an attempt", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		authMocks.getUser.mockResolvedValueOnce({
			uid: OWNER_UID,
			disabled: true,
			displayName: OWNER_NAME,
		});

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("permission-denied");
		expect(store.reserve).not.toHaveBeenCalled();
		expect(store.findOwner).not.toHaveBeenCalled();
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("propagates an Auth error other than user-not-found without spending an attempt", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		const internalError = Object.assign(new Error("auth/internal-error"), {
			code: "auth/internal-error",
		});
		authMocks.getUser.mockRejectedValueOnce(internalError);

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("other");
		expect(store.reserve).not.toHaveBeenCalled();
		expect(store.findOwner).not.toHaveBeenCalled();
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("spends one daily attempt with key invite_username_<uid>_<day>, cap 20, and next UTC midnight expiry", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		const result = await mod.handleInviteByUsername(
			authedCall({
				eventId: EVENT_ID,
				username: "MARKER_Guest",
				role: "editor",
			}),
			{ store, now: NOW },
		);

		expect(result).toEqual({ ok: true });
		expect(Object.keys(result)).toEqual(["ok"]);
		expect(store.reserve).toHaveBeenCalledWith(
			`invite_username_${OWNER_UID}_2026-12-26`,
			20,
			new Date("2026-12-27T00:00:00.000Z"),
		);
		expect(store.findOwner).toHaveBeenCalledWith("marker_guest");
		expect(store.invite).toHaveBeenCalledWith({
			eventId: EVENT_ID,
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "editor",
			now: NOW,
		});
	});

	it("throws resource-exhausted when the daily limit is reached without looking up the username", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		store.reserve.mockResolvedValueOnce(false);

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("resource-exhausted");
		expect(store.findOwner).not.toHaveBeenCalled();
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("rejects an unknown or released username as not-found after spending an attempt and leaks no email or uid", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		store.findOwner.mockResolvedValueOnce(null);

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("not-found");
		expect(err?.message).not.toContain("@");
		expect(err?.message).not.toContain(OWNER_UID);
		expect(err?.message).not.toContain(GUEST_UID);
		expect(store.reserve).toHaveBeenCalledTimes(1);
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("rejects inviting oneself as invalid-argument after spending an attempt and leaks no email or uid", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		store.findOwner.mockResolvedValueOnce(OWNER_UID);

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("invalid-argument");
		expect(err?.message).not.toContain("@");
		expect(err?.message).not.toContain(OWNER_UID);
		expect(store.reserve).toHaveBeenCalledTimes(1);
		expect(store.invite).not.toHaveBeenCalled();
	});

	it("rejects not-owner as permission-denied without leaking any email or uid", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		store.invite.mockResolvedValueOnce("not-owner");

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("permission-denied");
		expect(err?.message).not.toContain("@");
		expect(err?.message).not.toContain(OWNER_UID);
		expect(err?.message).not.toContain(GUEST_UID);
	});

	it("rejects has-access as already-exists without leaking any email or uid", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		store.invite.mockResolvedValueOnce("has-access");

		const err = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store, now: NOW },
			),
		);
		expect(err?.code).toBe("already-exists");
		expect(err?.message).not.toContain("@");
		expect(err?.message).not.toContain(OWNER_UID);
		expect(err?.message).not.toContain(GUEST_UID);
	});

	it("passes an empty invitedByName instead of the inviter email when displayName is absent", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		authMocks.getUser.mockResolvedValueOnce({
			uid: OWNER_UID,
			disabled: false,
			email: OWNER_EMAIL,
		});

		const result = await mod.handleInviteByUsername(
			authedCall(
				{ eventId: EVENT_ID, username: USERNAME, role: "viewer" },
				OWNER_UID,
				{ email_verified: true, email: OWNER_EMAIL },
			),
			{ store, now: NOW },
		);

		expect(result).toEqual({ ok: true });
		const passed = store.invite.mock.calls[0]?.[0];
		expect(passed?.invitedByName).toBe("");
		expect(passed?.invitedByName).not.toContain("@");
	});

	it("passes the sha256 hex of the invitee's lowercased Auth email to store.invite without exposing the email", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();
		const store = createStore();
		authMocks.getUser.mockImplementation(async (uid: string) =>
			uid === OWNER_UID
				? {
						uid: OWNER_UID,
						disabled: false,
						displayName: OWNER_NAME,
						email: OWNER_EMAIL,
					}
				: { uid: GUEST_UID, disabled: false, email: GUEST_EMAIL },
		);

		const result = await mod.handleInviteByUsername(
			authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
			{ store, now: NOW },
		);

		expect(result).toEqual({ ok: true });
		expect(Object.keys(result)).toEqual(["ok"]);
		expect(authMocks.getUser).toHaveBeenCalledWith(GUEST_UID);
		const passed = store.invite.mock.calls[0]?.[0];
		expect(passed?.inviteeEmailHash).toBe(sha256Hex(GUEST_EMAIL.toLowerCase()));
		expect(JSON.stringify(passed)).not.toContain("@");
		expect(JSON.stringify(passed)).not.toContain(GUEST_EMAIL.toLowerCase());
	});

	it("rejects a deleted or disabled invitee with the same not-found error as an unknown username without writing", async () => {
		await expect(import(/* @vite-ignore */ MODULE_PATH)).resolves.toBeDefined();
		const mod = await loadModule();

		const unknownStore = createStore();
		unknownStore.findOwner.mockResolvedValueOnce(null);
		const unknownErr = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store: unknownStore, now: NOW },
			),
		);

		const deletedStore = createStore();
		const userNotFound = Object.assign(new Error("auth/user-not-found"), {
			code: "auth/user-not-found",
		});
		authMocks.getUser.mockImplementation(async (uid: string) => {
			if (uid === GUEST_UID) throw userNotFound;
			return {
				uid: OWNER_UID,
				disabled: false,
				displayName: OWNER_NAME,
				email: OWNER_EMAIL,
			};
		});
		const deletedErr = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store: deletedStore, now: NOW },
			),
		);

		const disabledStore = createStore();
		authMocks.getUser.mockImplementation(async (uid: string) =>
			uid === GUEST_UID
				? { uid: GUEST_UID, disabled: true, email: GUEST_EMAIL }
				: {
						uid: OWNER_UID,
						disabled: false,
						displayName: OWNER_NAME,
						email: OWNER_EMAIL,
					},
		);
		const disabledErr = await captureError(
			mod.handleInviteByUsername(
				authedCall({ eventId: EVENT_ID, username: USERNAME, role: "viewer" }),
				{ store: disabledStore, now: NOW },
			),
		);

		expect(unknownErr?.code).toBe("not-found");
		expect(deletedErr).toEqual(unknownErr);
		expect(disabledErr).toEqual(unknownErr);
		expect(deletedErr?.message).not.toContain("@");
		expect(deletedErr?.message).not.toContain(GUEST_UID);
		expect(deletedStore.reserve).toHaveBeenCalledTimes(1);
		expect(deletedStore.invite).not.toHaveBeenCalled();
		expect(disabledStore.reserve).toHaveBeenCalledTimes(1);
		expect(disabledStore.invite).not.toHaveBeenCalled();
	});
});
