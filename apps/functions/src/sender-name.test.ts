import { describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-1498: keeping `invitedByName` on invitation documents aligned
 * with the sender's account display name.
 *
 * Public interface fixed by these tests:
 * - `./sender-name.js` exports `handleSenderName(doc, deps)` where `deps`
 *   provides `getDisplayName(uid)` and `setSenderName(name)`.
 * - `./index.js` exports two `onDocumentWritten` triggers on database `"planu"`
 *   in `FUNCTIONS_REGION`, one for `eventInvites/{id}` and one for
 *   `eventInvitesByEmail/{id}`, updating only `invitedByName` from the sender's
 *   Auth `displayName` without recreating a deleted document.
 */

interface SenderNameDeps {
	getDisplayName(uid: string): Promise<string | undefined>;
	setSenderName(name: string): Promise<void>;
}

interface SenderNameModule {
	handleSenderName(
		doc: Record<string, unknown> | undefined,
		deps: SenderNameDeps,
	): Promise<void>;
}

interface EndpointShape {
	region?: string[];
	eventTrigger?: {
		eventType?: string;
		eventFilters?: {
			database?: string;
		};
		eventFilterPathPatterns?: {
			document?: string;
		};
	};
}

interface WrittenTrigger {
	__endpoint?: EndpointShape;
	run(event: unknown): Promise<void>;
}

const SENDER_NAME_MODULE_PATH: string = "./sender-name.js";
const INDEX_MODULE_PATH: string = "./index.js";

const MARKER_INVITER_UID = "MARKER_SENDER_UID_1498";
const MARKER_ACCOUNT_NAME = "MARKER_ACCOUNT_DISPLAY_NAME";
const MARKER_OTHER_NAME = "MARKER_OTHER_SENDER_NAME";
const MARKER_EVENT_TITLE = "MARKER_EVENT_TITLE_1498";

async function loadSenderName(): Promise<SenderNameModule | undefined> {
	try {
		return (await import(SENDER_NAME_MODULE_PATH)) as SenderNameModule;
	} catch {
		return undefined;
	}
}

function findWrittenTrigger(
	indexModule: Record<string, unknown>,
	pattern: RegExp,
): WrittenTrigger | undefined {
	for (const value of Object.values(indexModule)) {
		const candidate = value as WrittenTrigger | undefined;
		const eventTrigger = candidate?.__endpoint?.eventTrigger;
		if (
			eventTrigger?.eventType ===
				"google.cloud.firestore.document.v1.written" &&
			typeof eventTrigger.eventFilterPathPatterns?.document === "string" &&
			pattern.test(eventTrigger.eventFilterPathPatterns.document)
		) {
			return candidate;
		}
	}
	return undefined;
}

describe("handleSenderName (HU-1498)", () => {
	it("sets the account display name when invitedByName differs", async () => {
		const mod = await loadSenderName();
		expect(mod?.handleSenderName).toBeTypeOf("function");
		if (!mod?.handleSenderName) return;

		const getDisplayName = vi.fn(async (_uid: string) => MARKER_ACCOUNT_NAME);
		const setSenderName = vi.fn(async (_name: string) => {});

		await mod.handleSenderName(
			{
				invitedBy: MARKER_INVITER_UID,
				invitedByName: MARKER_OTHER_NAME,
			},
			{ getDisplayName, setSenderName },
		);

		expect(getDisplayName).toHaveBeenCalledWith(MARKER_INVITER_UID);
		expect(setSenderName).toHaveBeenCalledTimes(1);
		expect(setSenderName).toHaveBeenCalledWith(MARKER_ACCOUNT_NAME);
	});

	it("caps the account display name to 200 characters", async () => {
		const mod = await loadSenderName();
		expect(mod?.handleSenderName).toBeTypeOf("function");
		if (!mod?.handleSenderName) return;

		const longName = "A".repeat(240);
		const expectedName = longName.slice(0, 200);
		const getDisplayName = vi.fn(async (_uid: string) => longName);
		const setSenderName = vi.fn(async (_name: string) => {});

		await mod.handleSenderName(
			{
				invitedBy: MARKER_INVITER_UID,
				invitedByName: MARKER_OTHER_NAME,
			},
			{ getDisplayName, setSenderName },
		);

		expect(setSenderName).toHaveBeenCalledTimes(1);
		expect(setSenderName).toHaveBeenCalledWith(expectedName);
	});

	it("writes an empty string when the account has no display name", async () => {
		const mod = await loadSenderName();
		expect(mod?.handleSenderName).toBeTypeOf("function");
		if (!mod?.handleSenderName) return;

		const getDisplayName = vi.fn(async (_uid: string) => undefined);
		const setSenderName = vi.fn(async (_name: string) => {});

		await mod.handleSenderName(
			{
				invitedBy: MARKER_INVITER_UID,
				invitedByName: MARKER_OTHER_NAME,
			},
			{ getDisplayName, setSenderName },
		);

		expect(setSenderName).toHaveBeenCalledTimes(1);
		expect(setSenderName).toHaveBeenCalledWith("");
	});

	it("does nothing when invitedByName already equals the account display name", async () => {
		const mod = await loadSenderName();
		expect(mod?.handleSenderName).toBeTypeOf("function");
		if (!mod?.handleSenderName) return;

		const longName = "B".repeat(240);
		const setSenderName = vi.fn(async (_name: string) => {});

		await mod.handleSenderName(
			{
				invitedBy: MARKER_INVITER_UID,
				invitedByName: MARKER_ACCOUNT_NAME,
			},
			{
				getDisplayName: vi.fn(async () => MARKER_ACCOUNT_NAME),
				setSenderName,
			},
		);
		await mod.handleSenderName(
			{
				invitedBy: MARKER_INVITER_UID,
				invitedByName: longName.slice(0, 200),
			},
			{
				getDisplayName: vi.fn(async () => longName),
				setSenderName,
			},
		);
		await mod.handleSenderName(
			{
				invitedBy: MARKER_INVITER_UID,
				invitedByName: "",
			},
			{
				getDisplayName: vi.fn(async () => undefined),
				setSenderName,
			},
		);

		expect(setSenderName).not.toHaveBeenCalled();
	});

	it("does nothing for deleted documents", async () => {
		const mod = await loadSenderName();
		expect(mod?.handleSenderName).toBeTypeOf("function");
		if (!mod?.handleSenderName) return;

		const getDisplayName = vi.fn(async (_uid: string) => MARKER_ACCOUNT_NAME);
		const setSenderName = vi.fn(async (_name: string) => {});

		await mod.handleSenderName(undefined, { getDisplayName, setSenderName });

		expect(getDisplayName).not.toHaveBeenCalled();
		expect(setSenderName).not.toHaveBeenCalled();
	});

	it("does nothing when the document has no invitedByName field", async () => {
		const mod = await loadSenderName();
		expect(mod?.handleSenderName).toBeTypeOf("function");
		if (!mod?.handleSenderName) return;

		const getDisplayName = vi.fn(async (_uid: string) => MARKER_ACCOUNT_NAME);
		const setSenderName = vi.fn(async (_name: string) => {});

		await mod.handleSenderName(
			{ invitedBy: MARKER_INVITER_UID, status: "pending" },
			{ getDisplayName, setSenderName },
		);

		expect(getDisplayName).not.toHaveBeenCalled();
		expect(setSenderName).not.toHaveBeenCalled();
	});

	it("does nothing when invitedBy is missing, blank or not a string", async () => {
		const mod = await loadSenderName();
		expect(mod?.handleSenderName).toBeTypeOf("function");
		if (!mod?.handleSenderName) return;

		const getDisplayName = vi.fn(async (_uid: string) => MARKER_ACCOUNT_NAME);
		const setSenderName = vi.fn(async (_name: string) => {});

		await mod.handleSenderName(
			{ invitedByName: MARKER_OTHER_NAME },
			{ getDisplayName, setSenderName },
		);
		await mod.handleSenderName(
			{ invitedBy: "", invitedByName: MARKER_OTHER_NAME },
			{ getDisplayName, setSenderName },
		);
		await mod.handleSenderName(
			{ invitedBy: "   ", invitedByName: MARKER_OTHER_NAME },
			{ getDisplayName, setSenderName },
		);
		await mod.handleSenderName(
			{ invitedBy: 123, invitedByName: MARKER_OTHER_NAME },
			{ getDisplayName, setSenderName },
		);

		expect(getDisplayName).not.toHaveBeenCalled();
		expect(setSenderName).not.toHaveBeenCalled();
	});
});

describe("sender name triggers in index.ts (HU-1498)", () => {
	it("exports onDocumentWritten triggers for eventInvites and eventInvitesByEmail on database planu in FUNCTIONS_REGION", async () => {
		const indexModule = (await import(INDEX_MODULE_PATH)) as Record<
			string,
			unknown
		>;
		const inviteTrigger = findWrittenTrigger(
			indexModule,
			/^eventInvites\/\{[^/]+\}$/,
		);
		const emailTrigger = findWrittenTrigger(
			indexModule,
			/^eventInvitesByEmail\/\{[^/]+\}$/,
		);

		expect(inviteTrigger).toBeDefined();
		expect(emailTrigger).toBeDefined();
		expect(inviteTrigger?.__endpoint?.region).toEqual([FUNCTIONS_REGION]);
		expect(
			inviteTrigger?.__endpoint?.eventTrigger?.eventFilters?.database,
		).toBe("planu");
		expect(emailTrigger?.__endpoint?.region).toEqual([FUNCTIONS_REGION]);
		expect(emailTrigger?.__endpoint?.eventTrigger?.eventFilters?.database).toBe(
			"planu",
		);
	});

	it("updates only invitedByName from getAuth().getUser in both triggers", async () => {
		const getUser = vi.fn(async (_uid: string) => ({
			uid: MARKER_INVITER_UID,
			displayName: MARKER_ACCOUNT_NAME,
		}));
		const update = vi.fn(async (_fields: Record<string, unknown>) => {});
		const set = vi.fn(async (_data: Record<string, unknown>) => {});

		vi.resetModules();
		vi.doMock("firebase-admin/auth", () => ({
			getAuth: () => ({ getUser }),
		}));
		const actualFirestore = await vi.importActual<
			typeof import("firebase-admin/firestore")
		>("firebase-admin/firestore");
		vi.doMock("firebase-admin/firestore", () => ({
			...actualFirestore,
			getFirestore: () => ({
				collection: () => ({
					doc: () => ({ update, set }),
				}),
			}),
		}));
		try {
			const indexModule = (await import(INDEX_MODULE_PATH)) as Record<
				string,
				unknown
			>;
			const inviteTrigger = findWrittenTrigger(
				indexModule,
				/^eventInvites\/\{[^/]+\}$/,
			);
			const emailTrigger = findWrittenTrigger(
				indexModule,
				/^eventInvitesByEmail\/\{[^/]+\}$/,
			);
			expect(inviteTrigger).toBeDefined();
			expect(emailTrigger).toBeDefined();

			const docData = {
				invitedBy: MARKER_INVITER_UID,
				invitedByName: MARKER_OTHER_NAME,
				eventTitle: MARKER_EVENT_TITLE,
			};
			const event = {
				params: { id: "MARKER_DOC_1498", inviteId: "MARKER_DOC_1498" },
				data: {
					before: { exists: false, data: () => undefined },
					after: {
						exists: true,
						data: () => docData,
						ref: { update, set },
					},
				},
			};

			await inviteTrigger?.run(event);
			await emailTrigger?.run(event);

			expect(getUser).toHaveBeenCalledTimes(2);
			expect(getUser).toHaveBeenCalledWith(MARKER_INVITER_UID);
			expect(update).toHaveBeenCalledTimes(2);
			expect(update).toHaveBeenNthCalledWith(1, {
				invitedByName: MARKER_ACCOUNT_NAME,
			});
			expect(update).toHaveBeenNthCalledWith(2, {
				invitedByName: MARKER_ACCOUNT_NAME,
			});
			expect(set).not.toHaveBeenCalled();
		} finally {
			vi.doUnmock("firebase-admin/auth");
			vi.doUnmock("firebase-admin/firestore");
			vi.resetModules();
		}
	});

	it("does not recreate a document deleted meanwhile", async () => {
		const getUser = vi.fn(async (_uid: string) => ({
			uid: MARKER_INVITER_UID,
			displayName: MARKER_ACCOUNT_NAME,
		}));
		const notFoundError = Object.assign(
			new Error("5 NOT_FOUND: No document to update"),
			{ code: 5 },
		);
		const update = vi.fn(async (_fields: Record<string, unknown>) => {
			throw notFoundError;
		});
		const set = vi.fn(async (_data: Record<string, unknown>) => {});

		vi.resetModules();
		vi.doMock("firebase-admin/auth", () => ({
			getAuth: () => ({ getUser }),
		}));
		const actualFirestore = await vi.importActual<
			typeof import("firebase-admin/firestore")
		>("firebase-admin/firestore");
		vi.doMock("firebase-admin/firestore", () => ({
			...actualFirestore,
			getFirestore: () => ({
				collection: () => ({
					doc: () => ({ update, set }),
				}),
			}),
		}));
		try {
			const indexModule = (await import(INDEX_MODULE_PATH)) as Record<
				string,
				unknown
			>;
			const inviteTrigger = findWrittenTrigger(
				indexModule,
				/^eventInvites\/\{[^/]+\}$/,
			);
			const emailTrigger = findWrittenTrigger(
				indexModule,
				/^eventInvitesByEmail\/\{[^/]+\}$/,
			);
			expect(inviteTrigger).toBeDefined();
			expect(emailTrigger).toBeDefined();

			const event = {
				params: { id: "MARKER_DOC_DELETED", inviteId: "MARKER_DOC_DELETED" },
				data: {
					before: { exists: false, data: () => undefined },
					after: {
						exists: true,
						data: () => ({
							invitedBy: MARKER_INVITER_UID,
							invitedByName: MARKER_OTHER_NAME,
						}),
						ref: { update, set },
					},
				},
			};

			await expect(inviteTrigger?.run(event)).resolves.toBeUndefined();
			await expect(emailTrigger?.run(event)).resolves.toBeUndefined();
			expect(update).toHaveBeenCalledTimes(2);
			expect(set).not.toHaveBeenCalled();
		} finally {
			vi.doUnmock("firebase-admin/auth");
			vi.doUnmock("firebase-admin/firestore");
			vi.resetModules();
		}
	});
});
