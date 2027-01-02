import { HttpsError } from "firebase-functions/v2/https";
import type { CallerAuth } from "./admin-guard.js";
import type { SuggestInfoRequest } from "./suggest-info-ai.js";
import * as contract from "./suggested-info.js";

/** The event fields the handler reads; unchecked, as they come from storage. */
export interface SuggestEventRecord {
	memberIds?: unknown;
	isPublic?: unknown;
	infoUrl?: unknown;
	endDate?: Date | null;
}

export interface SuggestEventInfoDeps {
	events: { get(eventId: string): Promise<SuggestEventRecord | undefined> };
	/** Shared cache, keyed by `infoUrlKey`. */
	cache: {
		get(key: string): Promise<contract.SuggestedInfo | undefined>;
		set(info: contract.SuggestedInfo): Promise<void>;
	};
	generate(request: SuggestInfoRequest): Promise<contract.SuggestedInfo>;
	now?: () => Date;
}

export interface SuggestEventInfoCall {
	auth?: CallerAuth | undefined;
	data: unknown;
}

function requirePremium(auth: CallerAuth | undefined): string {
	if (!auth) throw new HttpsError("unauthenticated", "Sign in first");
	const { token } = auth;
	if (token["email_verified"] !== true || token["premium"] !== true) {
		throw new HttpsError("permission-denied", "Verified premium accounts only");
	}
	return auth.uid;
}

function parseEventId(data: unknown): string {
	const id = (data as { eventId?: unknown } | null)?.eventId;
	if (typeof id !== "string" || id.trim() === "" || id.includes("/")) {
		throw new HttpsError("invalid-argument", "A valid eventId is required");
	}
	return id;
}

/** One error for a missing and a foreign event, so ids cannot be probed. */
async function readOwnEvent(
	eventId: string,
	userId: string,
	events: SuggestEventInfoDeps["events"],
): Promise<SuggestEventRecord> {
	const event = await events.get(eventId);
	const members = event?.memberIds;
	if (!event || !Array.isArray(members) || !members.includes(userId)) {
		throw new HttpsError("permission-denied", "Event not available");
	}
	return event;
}

function publicInfoUrl({ isPublic, infoUrl }: SuggestEventRecord): string {
	const url =
		isPublic === true && typeof infoUrl === "string"
			? contract.normalizeInfoUrl(infoUrl)
			: null;
	if (url === null) {
		throw new HttpsError(
			"failed-precondition",
			"The event needs to be public and have a valid information URL",
		);
	}
	return url;
}

/** Only the strictly parsed document reaches the cache, which is shared. */
async function generateAndCache(
	request: Required<SuggestInfoRequest>,
	now: Date,
	deps: SuggestEventInfoDeps,
): Promise<contract.SuggestedInfo> {
	const parsed = contract.parseSuggestedInfo(await deps.generate(request));
	if (!parsed) {
		throw new HttpsError("internal", "The suggestion was invalid");
	}
	const expiresAt = contract.suggestedInfoExpiresAt(request.expiresFrom);
	const info = { ...parsed, updatedAt: now, expiresAt };
	if (expiresAt > now) await deps.cache.set(info);
	return info;
}

/**
 * Suggested info of a public event of the caller (ADR 0035). Logs nothing:
 * `infoUrl` and the event fields are private to its members.
 */
export async function handleSuggestEventInfo(
	{ auth, data }: SuggestEventInfoCall,
	deps: SuggestEventInfoDeps,
): Promise<contract.SuggestedInfo> {
	const userId = requirePremium(auth);
	const event = await readOwnEvent(parseEventId(data), userId, deps.events);
	const infoUrl = publicInfoUrl(event);
	// A normalized URL always has a key.
	const key = (await contract.infoUrlKey(infoUrl)) as string;
	const now = deps.now?.() ?? new Date();
	const cached = await deps.cache.get(key);
	if (cached && cached.expiresAt > now) return cached;
	const expiresFrom = event.endDate ?? now;
	return generateAndCache({ userId, infoUrl, expiresFrom }, now, deps);
}
