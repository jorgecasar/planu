import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	handlePreviewShareLink,
	type PublicSnapshot,
	type ShareLinkRecord,
	type ShareLinkStore,
} from "./share-link.js";

/**
 * Unit contract for `handlePreviewShareLink` (HU-985): the handler behind the
 * `previewShareLink` callable. No account is required: holding a live token is
 * the only credential.
 *
 * Public interface fixed by these tests (exported from `./share-link.js`):
 * - `handlePreviewShareLink({ data }, { store, now })`: input
 *   `{ eventId, token }`. Returns exactly
 *   `{ title, startsAt, endsAt, ownerName }` (dates as ISO strings, `null`
 *   when absent). Never returns emails, uids, description or location.
 *   An invalid, wrong, revoked or expired link answers identically
 *   (`not-found`, "Link not available"). Usage is rate-limited per link
 *   (`resource-exhausted`, "Too many previews") over 3 previews per minute,
 *   keyed by the token hash in a fixed one-minute window.
 */

const DAY_MS = 86_400_000;
const TTL_MS = 30 * DAY_MS;
const MINUTE_MS = 60_000;
const PREVIEWS_PER_MINUTE = 3;
const NOW = new Date("2026-12-26T10:00:00.000Z");
let nowFn = () => NOW;

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU985_HANDLER";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU985_HANDLER";
const MARKER_TOKEN = "MARKER_TOKEN_HU985_HANDLER";
const MARKER_WRONG_TOKEN = "MARKER_WRONG_TOKEN_HU985_HANDLER";
const MARKER_TITLE = "MARKER_TITLE_HU985_HANDLER";
const MARKER_OWNER_NAME = "MARKER_OWNER_NAME_HU985_HANDLER";

const tokenHash = createHash("sha256").update(MARKER_TOKEN).digest("hex");

const liveLink: ShareLinkRecord = {
	eventId: MARKER_EVENT_ID,
	ownerUid: MARKER_OWNER_UID,
	tokenHash,
	createdAt: NOW,
	expiresAt: new Date(NOW.getTime() + TTL_MS),
	title: MARKER_TITLE,
	startsAt: "2026-12-27T09:00:00.000Z",
	endsAt: "2026-12-27T10:00:00.000Z",
	ownerName: MARKER_OWNER_NAME,
};

const data = (eventId: string, token: string) => ({ eventId, token });

const expectedPreview: PublicSnapshot = {
	title: MARKER_TITLE,
	startsAt: "2026-12-27T09:00:00.000Z",
	endsAt: "2026-12-27T10:00:00.000Z",
	ownerName: MARKER_OWNER_NAME,
};

function makeStore(link: ShareLinkRecord | undefined): ShareLinkStore {
	const reserves = new Map<string, number>();
	return {
		getEventOwner: vi.fn(),
		getEventSummary: vi.fn(),
		reserve: vi.fn(async (key: string, _cap: number, _expiresAt: Date) => {
			const count = (reserves.get(key) ?? 0) + 1;
			reserves.set(key, count);
			return count <= PREVIEWS_PER_MINUTE;
		}),
		save: vi.fn(),
		find: vi.fn(async () => link),
		remove: vi.fn(),
	};
}

async function call(
	store: ShareLinkStore,
	payload: unknown,
): Promise<{ [K in keyof PublicSnapshot]-?: string | null }> {
	return handlePreviewShareLink({ data: payload }, { store, now: nowFn });
}

async function captureError(
	promise: Promise<unknown>,
): Promise<[string, string, unknown] | null> {
	try {
		await promise;
		return null;
	} catch (error) {
		if (error instanceof HttpsError) {
			return [error.code, error.message, error.details];
		}
		return [
			"other",
			error instanceof Error ? error.message : String(error),
			undefined,
		];
	}
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	nowFn = () => NOW;
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("handlePreviewShareLink returns only title, dates and owner name", () => {
	it("returns exactly the four public fields for a live link", async () => {
		const store = makeStore(liveLink);

		const result = await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));

		expect(Object.keys(result).sort()).toEqual([
			"endsAt",
			"ownerName",
			"startsAt",
			"title",
		]);
		expect(result).toEqual(expectedPreview);
		expect(result).not.toHaveProperty("ownerUid");
		expect(result).not.toHaveProperty("email");
		expect(result).not.toHaveProperty("description");
		expect(result).not.toHaveProperty("location");
		expect(result).not.toHaveProperty("tokenHash");
		expect(result).not.toHaveProperty("eventId");
	});

	it("returns null for each absent public field", async () => {
		const store = makeStore({
			eventId: MARKER_EVENT_ID,
			ownerUid: MARKER_OWNER_UID,
			tokenHash,
			createdAt: NOW,
			expiresAt: new Date(NOW.getTime() + TTL_MS),
		});

		const result = await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));

		expect(Object.keys(result).sort()).toEqual([
			"endsAt",
			"ownerName",
			"startsAt",
			"title",
		]);
		expect(result.title).toBeNull();
		expect(result.startsAt).toBeNull();
		expect(result.endsAt).toBeNull();
		expect(result.ownerName).toBeNull();
	});
});

describe("handlePreviewShareLink needs no account", () => {
	it("works without signing in: the handler never reads auth", async () => {
		const store = makeStore(liveLink);

		const result = await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));
		expect(result.title).toBe(MARKER_TITLE);
	});
});

describe("handlePreviewShareLink invalid links answer identically", () => {
	it("returns the same not-found for unknown event, wrong token, expired link and revoked link, without counting a preview", async () => {
		const unknownStore = makeStore(undefined);
		const unknown = await captureError(
			call(unknownStore, data("does-not-exist", MARKER_TOKEN)),
		);

		const wrongToken = await captureError(
			call(makeStore(liveLink), data(MARKER_EVENT_ID, MARKER_WRONG_TOKEN)),
		);

		const expiredStore = makeStore({
			...liveLink,
			expiresAt: new Date(NOW.getTime() - 1),
		});
		const expired = await captureError(
			call(expiredStore, data(MARKER_EVENT_ID, MARKER_TOKEN)),
		);

		const revokedStore = makeStore(undefined);
		const revoked = await captureError(
			call(revokedStore, data(MARKER_EVENT_ID, MARKER_TOKEN)),
		);

		expect(unknown?.[0]).toBe("not-found");
		expect(unknown?.[1]).toBe("Link not available");
		expect(wrongToken).toEqual(unknown);
		expect(expired).toEqual(unknown);
		expect(revoked).toEqual(unknown);

		expect(unknownStore.reserve).not.toHaveBeenCalled();
		expect(expiredStore.reserve).not.toHaveBeenCalled();
		expect(revokedStore.reserve).not.toHaveBeenCalled();
	});
});

describe("handlePreviewShareLink rate limit per link", () => {
	it("allows 3 previews per link per minute then throws resource-exhausted", async () => {
		const store = makeStore(liveLink);

		for (let i = 0; i < PREVIEWS_PER_MINUTE; i += 1) {
			const result = await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));
			expect(result.title).toBe(MARKER_TITLE);
		}

		const overLimit = await captureError(
			call(store, data(MARKER_EVENT_ID, MARKER_TOKEN)),
		);
		expect(overLimit?.[0]).toBe("resource-exhausted");
		expect(overLimit?.[1]).toBe("Too many previews");
	});

	it("keeps a separate cap per link (token hash)", async () => {
		const store = makeStore(liveLink);

		for (let i = 0; i < PREVIEWS_PER_MINUTE; i += 1) {
			await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));
		}

		const otherHash = createHash("sha256")
			.update("MARKER_OTHER_TOKEN_HU985_HANDLER")
			.digest("hex");
		const otherStore = makeStore({
			...liveLink,
			tokenHash: otherHash,
		});
		const result = await call(
			otherStore,
			data(MARKER_EVENT_ID, "MARKER_OTHER_TOKEN_HU985_HANDLER"),
		);
		expect(result.title).toBe(MARKER_TITLE);
	});

	it("resets the cap at the next minute window", async () => {
		const store = makeStore(liveLink);

		for (let i = 0; i < PREVIEWS_PER_MINUTE; i += 1) {
			await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));
		}
		expect(
			(
				await captureError(call(store, data(MARKER_EVENT_ID, MARKER_TOKEN)))
			)?.[0],
		).toBe("resource-exhausted");

		nowFn = () => new Date(NOW.getTime() + MINUTE_MS);
		const result = await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));
		expect(result.title).toBe(MARKER_TITLE);
	});

	it("reserves in a one-minute window keyed by the token hash", async () => {
		const store = makeStore(liveLink);

		await call(store, data(MARKER_EVENT_ID, MARKER_TOKEN));

		const minute = Math.floor(NOW.getTime() / MINUTE_MS);
		const expectedKey = `shareLinkPreview_${tokenHash}_${minute}`;
		const expectedEnd = new Date((minute + 1) * MINUTE_MS);

		expect(store.reserve).toHaveBeenCalledTimes(1);
		expect(store.reserve).toHaveBeenCalledWith(
			expectedKey,
			PREVIEWS_PER_MINUTE,
			expectedEnd,
		);
	});
});
