import { createHash } from "node:crypto";
import { buildIcs, type CalendarEvent, ICS_MIME_TYPE } from "./build-ics.js";
import type { CalendarLinkRecord } from "./calendar-link.js";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
// Calendar apps poll a few times a day; this leaves room for several devices.
const READS_PER_HOUR = 30;
const MAX_TOKEN_LENGTH = 128;

/** Sent on every answer: the URL holds the secret. */
export const SECURITY_HEADERS = {
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
};

/** A plan as the feed needs it. */
export interface FeedPlan extends CalendarEvent {
	/** IANA zone the dates were written in (ADR 0049). */
	timeZone?: string | undefined;
}

export interface CalendarFeedDeps {
	links: {
		findByTokenHash(tokenHash: string): Promise<CalendarLinkRecord | undefined>;
	};
	store: {
		/** False for a disabled, deleted or unverified account. */
		isAccountUsable(ownerUid: string): Promise<boolean>;
		/** Plans the person is a member of right now, own and shared. */
		listPlans(ownerUid: string): Promise<FeedPlan[]>;
	};
	rateLimit: {
		reserve(key: string, cap: number, expiresAt: Date): Promise<boolean>;
	};
	now: () => Date;
}

export interface CalendarFeedResult {
	status: number;
	headers: Record<string, string>;
	body: string;
}

/** The calendar date `instant` falls on in `timeZone`; undefined if unknown. */
function dateInZone(instant: Date, timeZone: string): number[] | undefined {
	try {
		const parts = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(instant);
		return parts.split("-").map(Number);
	} catch (error) {
		// The rules accept any short string: an invalid zone counts as none.
		if (error instanceof RangeError) return undefined;
		throw error;
	}
}

/**
 * All-day dates are stored as local midnight, which the server (UTC) would
 * read as another day. Without a zone, the nearest UTC midnight is the date.
 */
function localDay(instant: Date, timeZone: string | undefined): Date {
	const nearest = new Date(instant.getTime() + DAY_MS / 2);
	const [year = 0, month = 1, day = 1] =
		(timeZone ? dateInZone(instant, timeZone) : undefined) ??
		nearest.toISOString().slice(0, 10).split("-").map(Number);
	return new Date(year, month - 1, day);
}

function toServerDays(plan: FeedPlan): FeedPlan {
	if (plan.allDay === false) return plan;
	const { startDate, endDate, timeZone } = plan;
	return {
		...plan,
		startDate: startDate && localDay(startDate, timeZone),
		endDate: endDate && localDay(endDate, timeZone),
	};
}

function calendar(plans: FeedPlan[], now: Date): CalendarFeedResult {
	return {
		status: 200,
		headers: {
			...SECURITY_HEADERS,
			"content-type": ICS_MIME_TYPE,
			"cache-control": "private, max-age=3600, must-revalidate",
		},
		body: buildIcs(plans.map(toServerDays), { now }),
	};
}

function tooManyReads(retryAfterSeconds: number): CalendarFeedResult {
	return {
		status: 429,
		headers: {
			...SECURITY_HEADERS,
			"cache-control": "no-store",
			"retry-after": String(retryAfterSeconds),
		},
		body: "",
	};
}

/**
 * Fixed one-hour window, keyed by the token hash: never the secret. Returns
 * the seconds to wait when the window is spent, nothing otherwise.
 */
async function reserveRead(
	tokenHash: string,
	{ rateLimit, now }: CalendarFeedDeps,
): Promise<number | undefined> {
	const instant = now().getTime();
	const hour = Math.floor(instant / HOUR_MS);
	const windowEnd = (hour + 1) * HOUR_MS;
	const allowed = await rateLimit.reserve(
		`calendarFeed_${tokenHash}_${hour}`,
		READS_PER_HOUR,
		new Date(windowEnd),
	);
	return allowed ? undefined : Math.ceil((windowEnd - instant) / 1000);
}

/** The owner of a live link on a usable account, or nobody. */
async function findOwner(
	tokenHash: string,
	{ links, store, now }: CalendarFeedDeps,
): Promise<string | undefined> {
	const link = await links.findByTokenHash(tokenHash);
	if (!link || link.expiresAt <= now()) return undefined;
	return (await store.isAccountUsable(link.ownerUid))
		? link.ownerUid
		: undefined;
}

/**
 * Serves the plans behind a secret link (ADR 0052). Every dead link gets the
 * same empty calendar, and the limit applies before the link is looked up, so
 * no answer tells one case from another.
 */
export async function handleCalendarFeed(
	{ token }: { token: unknown },
	deps: CalendarFeedDeps,
): Promise<CalendarFeedResult> {
	const empty = () => calendar([], deps.now());
	if (
		typeof token !== "string" ||
		token === "" ||
		token.length > MAX_TOKEN_LENGTH
	) {
		return empty();
	}
	const tokenHash = createHash("sha256").update(token).digest("hex");
	const retryAfter = await reserveRead(tokenHash, deps);
	if (retryAfter !== undefined) return tooManyReads(retryAfter);
	const ownerUid = await findOwner(tokenHash, deps);
	if (!ownerUid) return empty();
	return calendar(await deps.store.listPlans(ownerUid), deps.now());
}
