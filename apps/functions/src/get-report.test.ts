import { HttpsError } from "firebase-functions/v2/https";
import { describe, expect, it, vi } from "vitest";

interface FakeFirestore {
	collection: (name: string) => {
		doc: (id: string) => {
			get: () => Promise<{
				exists: boolean;
				id: string;
				data: () => Record<string, unknown> | undefined;
			}>;
		};
	};
}

interface GetReportDeps {
	firestore: FakeFirestore;
	getClaims: (uid: string) => Promise<Record<string, unknown> | undefined>;
}

interface Module {
	handleGetReport: (
		call: unknown,
		deps: GetReportDeps,
	) => Promise<{
		issueNumber: number;
		uid: string;
		comment: string;
		type: string;
		status: string;
	}>;
}

const MODULE_PATH: string = "./get-report.js";
const ISSUE_NUMBER = 812;
const SENDER_UID = "MARKER_SENDER_UID_HU1506";
const ADMIN_UID = "MARKER_ADMIN_UID_HU1506";
const OTHER_UID = "MARKER_OTHER_UID_HU1506";
const COMMENT = "MARKER_COMMENT_HU1506_PRIVATE";

function fakeFirestore(record?: Record<string, unknown>): FakeFirestore {
	return {
		collection: (name: string) => ({
			doc: (id: string) => ({
				async get() {
					const match =
						name === "reports" &&
						id === String(ISSUE_NUMBER) &&
						record !== undefined;
					return {
						exists: match,
						id,
						data: () => (match ? { ...record } : undefined),
					};
				},
			}),
		}),
	};
}

function authed(uid: string, admin = false) {
	return {
		auth: {
			uid,
			token: { email_verified: true, admin },
		},
		data: { issueNumber: ISSUE_NUMBER },
	};
}

describe("HU-1506 get-report callable", () => {
	it("exposes handleGetReport and lets the sender read the comment, account id and issue number", async () => {
		await expect(
			import(/* @vite-ignore */ MODULE_PATH),
		).resolves.toHaveProperty("handleGetReport");
		const mod = (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
		const result = await mod.handleGetReport(authed(SENDER_UID), {
			firestore: fakeFirestore({
				uid: SENDER_UID,
				type: "problem",
				status: "open",
				issueNumber: ISSUE_NUMBER,
				comment: COMMENT,
				date: new Date("2026-12-26T10:00:00.000Z"),
			}),
			getClaims: vi.fn(async () => ({})),
		});

		expect(result).toEqual({
			issueNumber: ISSUE_NUMBER,
			uid: SENDER_UID,
			comment: COMMENT,
			type: "problem",
			status: "open",
		});
	});

	it("lets a live admin read the report", async () => {
		const mod = (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
		const result = await mod.handleGetReport(authed(ADMIN_UID, true), {
			firestore: fakeFirestore({
				uid: SENDER_UID,
				type: "problem",
				status: "open",
				issueNumber: ISSUE_NUMBER,
				comment: COMMENT,
				date: new Date("2026-12-26T10:00:00.000Z"),
			}),
			getClaims: vi.fn(async () => ({ admin: true })),
		});

		expect(result.comment).toBe(COMMENT);
		expect(result.uid).toBe(SENDER_UID);
		expect(result.issueNumber).toBe(ISSUE_NUMBER);
	});

	it("rejects another account, signed out, and unknown number without revealing whether the report exists", async () => {
		const mod = (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
		const deps: GetReportDeps = {
			firestore: fakeFirestore({
				uid: SENDER_UID,
				type: "problem",
				status: "open",
				issueNumber: ISSUE_NUMBER,
				comment: COMMENT,
				date: new Date("2026-12-26T10:00:00.000Z"),
			}),
			getClaims: vi.fn(async () => ({})),
		};

		const other = await mod
			.handleGetReport(authed(OTHER_UID), deps)
			.catch((error: unknown) => error);
		const signedOut = await mod
			.handleGetReport({ data: { issueNumber: ISSUE_NUMBER } }, deps)
			.catch((error: unknown) => error);
		const unknown = await mod
			.handleGetReport(authed(SENDER_UID), {
				firestore: fakeFirestore(undefined),
				getClaims: vi.fn(async () => ({})),
			})
			.catch((error: unknown) => error);

		expect(other).toBeInstanceOf(HttpsError);
		expect(signedOut).toBeInstanceOf(HttpsError);
		expect(unknown).toBeInstanceOf(HttpsError);

		// Must not reveal whether the report exists: same error for "other" and "unknown".
		expect((other as HttpsError).code).toBe((unknown as HttpsError).code);
		expect((other as HttpsError).message).toBe((unknown as HttpsError).message);
		expect((other as HttpsError).message).not.toContain(String(ISSUE_NUMBER));
		expect((other as HttpsError).message).not.toContain("exists");
		expect((unknown as HttpsError).message).not.toContain(String(ISSUE_NUMBER));

		// Signed out also must not reveal existence.
		expect((signedOut as HttpsError).code).toBe("unauthenticated");
		expect((signedOut as HttpsError).message).not.toContain(
			String(ISSUE_NUMBER),
		);
	});

	it("rejects invalid issue numbers", async () => {
		const mod = (await import(/* @vite-ignore */ MODULE_PATH)) as Module;
		const deps: GetReportDeps = {
			firestore: fakeFirestore({
				uid: SENDER_UID,
				type: "problem",
				status: "open",
				issueNumber: ISSUE_NUMBER,
				comment: COMMENT,
				date: new Date("2026-12-26T10:00:00.000Z"),
			}),
			getClaims: vi.fn(async () => ({})),
		};

		const badValues = [0, -1, 1.2, "812", "", null, undefined];
		for (const issueNumber of badValues) {
			const error = await mod
				.handleGetReport(
					{
						auth: {
							uid: SENDER_UID,
							token: { email_verified: true, admin: false },
						},
						data: { issueNumber },
					},
					deps,
				)
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(HttpsError);
			expect((error as HttpsError).code).toBe("invalid-argument");
		}
	});
});
