import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { requireLiveAccount } from "./reserve-username.js";
import {
	dailyWindow,
	requireVerified,
	type ShareLinkCall,
	type ShareLinkStore,
} from "./share-link.js";
import { validateUsername } from "./username.js";

const ATTEMPTS_PER_DAY = 20;
/** The cap `isValidInvite` in `firestore.rules` puts on `eventId`. */
const MAX_EVENT_ID_LENGTH = 128;

export type InviteRole = "viewer" | "editor";

export type InviteOutcome = "invited" | "not-owner" | "has-access";

export interface InviteInput {
	eventId: string;
	invitedBy: string;
	invitedByName: string;
	inviteeUid: string;
	/** Key of a pending email offer to delete; absent without an email. */
	inviteeEmailHash?: string;
	role: InviteRole;
	now: Date;
}

export interface InviteStore extends Pick<ShareLinkStore, "reserve"> {
	/** The uid holding the name; null when it is unknown or released. */
	findOwner(username: string): Promise<string | null>;
	/** Checks ownership and existing access and writes in ONE atomic operation. */
	invite(input: InviteInput): Promise<InviteOutcome>;
}

export interface InviteByUsernameDeps {
	store: InviteStore;
	now: Date;
}

interface InviteRequest {
	eventId: string;
	username: string;
	role: InviteRole;
}

/** One error for an unknown name and for a dead account: neither is told. */
function noSuchInvitee(): HttpsError {
	return new HttpsError("not-found", "No account has that username");
}

function invalid(message: string): HttpsError {
	return new HttpsError("invalid-argument", message);
}

function isEventId(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.trim().length > 0 &&
		value.length <= MAX_EVENT_ID_LENGTH &&
		!value.includes("/")
	);
}

function parseRequest(data: unknown): InviteRequest {
	const { eventId, username, role } = (data ?? {}) as Record<string, unknown>;
	if (!isEventId(eventId)) throw invalid("A valid event is required");
	const name =
		typeof username === "string" ? validateUsername(username) : undefined;
	if (!name?.ok) throw invalid("A valid username is required");
	if (role !== "viewer" && role !== "editor") {
		throw invalid("A valid role is required");
	}
	return { eventId, username: name.username, role };
}

async function spendAttempt(
	uid: string,
	{ store, now }: InviteByUsernameDeps,
): Promise<void> {
	const { day, dayEnd } = dailyWindow(now);
	const key = `invite_username_${uid}_${day}`;
	if (!(await store.reserve(key, ATTEMPTS_PER_DAY, dayEnd))) {
		throw new HttpsError("resource-exhausted", "Daily attempt limit reached");
	}
}

async function findInvitee(
	uid: string,
	username: string,
	store: InviteStore,
): Promise<string> {
	const inviteeUid = await store.findOwner(username);
	if (inviteeUid === null) throw noSuchInvitee();
	if (inviteeUid === uid) throw invalid("You cannot invite yourself");
	return inviteeUid;
}

/** The hash the rules key email offers by. The email itself goes no further. */
async function inviteeEmailHash(uid: string): Promise<string | undefined> {
	try {
		const { email } = await requireLiveAccount(uid);
		if (!email) return undefined;
		return createHash("sha256").update(email.toLowerCase()).digest("hex");
	} catch (error) {
		if (error instanceof HttpsError) throw noSuchInvitee();
		throw error;
	}
}

/** One message for a missing event and for someone else's: neither is told. */
function assertInvited(outcome: InviteOutcome): void {
	if (outcome === "not-owner") {
		throw new HttpsError(
			"permission-denied",
			"You cannot invite to this event",
		);
	}
	if (outcome === "has-access") {
		throw new HttpsError("already-exists", "That person already has access");
	}
}

/**
 * Invites the holder of a username to an event. The answer and the errors never
 * carry a uid or an email.
 */
export async function handleInviteByUsername(
	{ auth, data }: ShareLinkCall,
	deps: InviteByUsernameDeps,
): Promise<{ ok: true }> {
	const uid = requireVerified(auth);
	const { eventId, username, role } = parseRequest(data);
	const { displayName } = await requireLiveAccount(uid);
	await spendAttempt(uid, deps);
	const inviteeUid = await findInvitee(uid, username, deps.store);
	const emailHash = await inviteeEmailHash(inviteeUid);
	const outcome = await deps.store.invite({
		eventId,
		invitedBy: uid,
		invitedByName: displayName ?? "",
		inviteeUid,
		...(emailHash ? { inviteeEmailHash: emailHash } : {}),
		role,
		now: deps.now,
	});
	assertInvited(outcome);
	return { ok: true };
}
