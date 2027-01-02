import { expect, test } from "vitest";
import type { AccountExportSource } from "./account-export.js";

const NOW = new Date("2026-11-23T10:00:00.000Z");

type ShareLinkSource = {
	eventId: string;
	ownerUid: string;
	digest: string;
	createdAt: Date;
	expiresAt: Date;
};

type ShareLinkExportEntry = {
	eventId: string;
	createdAt: string;
	expiresAt: string;
};

type SourceWithLinks = AccountExportSource & {
	shareLinks?: ShareLinkSource[];
	shareLinksReadError?: boolean;
};
type ExportWithLinks = { shareLinks?: ShareLinkExportEntry[] };

function source(over: Partial<SourceWithLinks> = {}): SourceWithLinks {
	return {
		uid: "me",
		email: "me@example.com",
		displayName: "Me",
		profile: { displayName: "Me", photoURL: "" },
		directoryEntry: { displayName: "Me", photoURL: "" },
		events: [],
		sentInvites: [],
		receivedInvites: [],
		notificationSettings: null,
		...over,
	};
}

const MARKER_HU987_DIGEST_A = "MARKER_HU987_DIGEST_A";
const MARKER_HU987_DIGEST_B = "MARKER_HU987_DIGEST_B";

test("the export carries the person's own share links, without their digest", async () => {
	const { buildAccountExport } = await import("./account-export.js");
	const createdAt = new Date("2026-12-01T10:00:00.000Z");
	const expiresAt = new Date("2026-12-31T10:00:00.000Z");

	const out = buildAccountExport(
		source({
			shareLinks: [
				{
					eventId: "e1",
					ownerUid: "me",
					digest: MARKER_HU987_DIGEST_A,
					createdAt,
					expiresAt,
				},
			],
		}),
		NOW,
	) as ExportWithLinks;

	expect(out.shareLinks).toEqual([
		{
			eventId: "e1",
			createdAt: createdAt.toISOString(),
			expiresAt: expiresAt.toISOString(),
		},
	]);

	const text = JSON.stringify(out);
	expect(text).not.toContain(MARKER_HU987_DIGEST_A);
});

test("the export never leaks a link's digest", async () => {
	const { buildAccountExport } = await import("./account-export.js");

	const out = buildAccountExport(
		source({
			shareLinks: [
				{
					eventId: "e1",
					ownerUid: "me",
					digest: MARKER_HU987_DIGEST_A,
					createdAt: new Date(),
					expiresAt: new Date(),
				},
				{
					eventId: "e2",
					ownerUid: "me",
					digest: MARKER_HU987_DIGEST_B,
					createdAt: new Date(),
					expiresAt: new Date(),
				},
			],
		}),
		NOW,
	) as ExportWithLinks;

	expect(out.shareLinks).toHaveLength(2);
	for (const link of out.shareLinks ?? []) {
		expect(link).not.toHaveProperty("digest");
	}

	const text = JSON.stringify(out);
	expect(text).not.toContain(MARKER_HU987_DIGEST_A);
	expect(text).not.toContain(MARKER_HU987_DIGEST_B);
});

test("a person with no links still gets a complete file", async () => {
	const { buildAccountExport } = await import("./account-export.js");

	const out = buildAccountExport(source(), NOW) as ExportWithLinks;

	expect(out.shareLinks).toEqual([]);
});

test("when the links could not be read, the file states it explicitly instead of an empty list", async () => {
	const { buildAccountExport } = await import("./account-export.js");

	const out = buildAccountExport(
		source({ shareLinksReadError: true }),
		NOW,
	) as ExportWithLinks & { shareLinksReadError?: boolean };

	expect(out.shareLinks).toEqual([]);
	expect(out.shareLinksReadError).toBe(true);

	const text = JSON.stringify(out);
	expect(text).toContain("shareLinksReadError");
	expect(text).toContain("true");
});
