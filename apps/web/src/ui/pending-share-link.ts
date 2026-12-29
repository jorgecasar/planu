/**
 * The share link still to be redeemed, kept in this browser for an hour so it
 * survives a reload or an email verified in another tab (ADR 0046).
 */

// Same cap the server enforces when a link is redeemed.
const MAX_TOKEN_LENGTH = 128;
const LIFETIME_MS = 60 * 60 * 1000;
const KEY = "planu.pending-share-link";

export type ShareLink = { eventId: string; token: string };
// `uid` is the session that held the link; absent while nobody is signed in.
type Pending = ShareLink & { expiresAt: number; uid?: string | undefined };

export const toShareLink = (
	eventId: unknown,
	token: unknown,
): ShareLink | null => {
	if (typeof eventId !== "string" || typeof token !== "string") return null;
	if (!eventId || eventId.includes("/")) return null;
	if (!token || token.length > MAX_TOKEN_LENGTH) return null;
	return { eventId, token };
};

// Only for a browser that refuses storage: the link then lasts as long as the
// page. On the global, like the captured one, to be shared between copies of
// this module.
const MEMORY = Symbol.for("planu.share-link-held");
const memory = globalThis as { [MEMORY]?: string | null };

const readRaw = (): string | null => {
	try {
		return memory[MEMORY] ?? localStorage.getItem(KEY);
	} catch {
		// Refused storage: nothing was ever written there.
		return null;
	}
};

export function dropPendingShareLink(): void {
	memory[MEMORY] = null;
	try {
		localStorage.removeItem(KEY);
	} catch {
		// Refused storage holds nothing to remove.
	}
}

const write = (pending: Pending): void => {
	// An older link must not outlive a failed write.
	dropPendingShareLink();
	const raw = JSON.stringify(pending);
	try {
		localStorage.setItem(KEY, raw);
	} catch {
		// Refused or full storage: the link lasts as long as the page.
		memory[MEMORY] = raw;
	}
};

export function savePendingShareLink(link: ShareLink, uid?: string): void {
	write({ ...link, uid, expiresAt: Date.now() + LIFETIME_MS });
}

/** Anyone can edit storage: what is read is checked like a fresh link. */
const parsePending = (raw: string): Pending | null => {
	try {
		const { eventId, token, expiresAt, uid } = JSON.parse(raw) as Pending;
		const left = expiresAt - Date.now();
		if (!(left > 0 && left <= LIFETIME_MS)) return null;
		const link = toShareLink(eventId, token);
		return link && { ...link, expiresAt, uid };
	} catch {
		// Not JSON: somebody else wrote it, so it is no link.
		return null;
	}
};

/** An expired or broken entry is deleted. */
const readPending = (): Pending | null => {
	const raw = readRaw();
	if (raw === null) return null;
	const pending = parsePending(raw);
	if (!pending) dropPendingShareLink();
	return pending;
};

/** The pending link, if still valid. */
export function readPendingShareLink(): ShareLink | null {
	const pending = readPending();
	return pending && { eventId: pending.eventId, token: pending.token };
}

/** Ties the pending link to this session; another account's is deleted. */
export function claimPendingShareLink(uid: string): void {
	const pending = readPending();
	if (!pending || pending.uid === uid) return;
	if (pending.uid === undefined) write({ ...pending, uid });
	else dropPendingShareLink();
}
