import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
	collection,
	deleteDoc,
	doc,
	getDoc,
	getDocs,
	query,
	serverTimestamp,
	Timestamp,
	where,
} from "firebase/firestore";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "vitest";
import {
	initializeTestEnvironment,
	setDoc,
	updateDoc,
	writeBatch,
} from "./support/stamped-writes.js";

const OWNER = "owner";
const STRANGER = "stranger";
const EMAIL = "newcomer@example.com";

const DAY = 24 * 60 * 60 * 1000;
// The client picks the period (OFFER_TTL_DAYS); the rules only cap it.
const in_ = (days: number) => Timestamp.fromMillis(Date.now() + days * DAY);

const hash = (email: string) =>
	createHash("sha256").update(email.toLowerCase()).digest("hex");
const pathOf = (email = EMAIL, eventId = "an-event") =>
	`eventInvitesByEmail/${eventId}_${hash(email)}`;
const SEEDED_EMAIL = "seeded@example.com";
const SEEDED = pathOf(SEEDED_EMAIL);

// `undefined` drops a field, to test the ones that are required.
const anOffer = (extra: Record<string, unknown> = {}) =>
	Object.fromEntries(
		Object.entries({
			eventId: "an-event",
			eventTitle: "Concert",
			inviteeEmail: EMAIL,
			emailHash: hash(String(extra["inviteeEmail"] ?? EMAIL)),
			invitedBy: OWNER,
			invitedByName: "Ana",
			role: "viewer",
			createdAt: serverTimestamp(),
			expiresAt: in_(30),
			...extra,
		}).filter(([, v]) => v !== undefined),
	);

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-invites-by-email-test",
		firestore: {
			host: "localhost",
			port: 8181,
			rules: readFileSync("../../firestore.rules", "utf8"),
		},
	});
});

afterAll(async () => {
	await env?.cleanup();
});

beforeEach(async () => {
	await env.clearFirestore();
	await env.withSecurityRulesDisabled(async (ctx) => {
		const db = ctx.firestore();
		await setDoc(doc(db, "events/an-event"), { userId: OWNER });
		await setDoc(doc(db, "events/theirs"), { userId: STRANGER });
		const seeded = {
			inviteeEmail: SEEDED_EMAIL,
			emailHash: hash(SEEDED_EMAIL),
		};
		await setDoc(doc(db, SEEDED), anOffer(seeded));
	});
});

const as = (uid: string, email_verified = true) =>
	env.authenticatedContext(uid, { email_verified }).firestore();
const offer = (db = as(OWNER), extra = {}, path = pathOf()) =>
	setDoc(doc(db, path), anOffer(extra));

describe("an offer expires (HU-434)", () => {
	test("an offer without an expiry, or with one in the past, is refused", async () => {
		await assertFails(offer(as(OWNER), { expiresAt: undefined }));
		await assertFails(offer(as(OWNER), { expiresAt: in_(-1) }));
	});

	test("an expiry beyond the period plus a day of slack is refused", async () => {
		await assertSucceeds(offer(as(OWNER), { expiresAt: in_(30) }));
		await assertFails(
			offer(as(OWNER), { expiresAt: in_(60) }, pathOf("far@example.com")),
		);
		await assertFails(offer(as(OWNER), { expiresAt: "soon" }));
	});

	test("the invitee cannot read, or spend by claiming, an offer once it has expired", async () => {
		const gone = "gone@example.com";
		await env.withSecurityRulesDisabled(async (ctx) => {
			await setDoc(
				doc(ctx.firestore(), pathOf(gone)),
				anOffer({ inviteeEmail: gone, expiresAt: in_(-1) }),
			);
		});
		const guest = env
			.authenticatedContext("guest", { email: gone, email_verified: true })
			.firestore();
		await assertFails(getDoc(doc(guest, pathOf(gone))));
		// The claim deletes the offer in its own batch: refused when expired.
		await assertFails(deleteDoc(doc(guest, pathOf(gone))));
	});

	test("the sender can still revoke an expired offer", async () => {
		await env.withSecurityRulesDisabled(async (ctx) => {
			await setDoc(
				doc(ctx.firestore(), pathOf("old@example.com")),
				anOffer({ inviteeEmail: "old@example.com", expiresAt: in_(-1) }),
			);
		});
		await assertSucceeds(deleteDoc(doc(as(OWNER), pathOf("old@example.com"))));
	});
});

describe("offering an event to an email", () => {
	test("the verified owner offers their own event, case-insensitively", async () => {
		await assertSucceeds(offer());
		const upper = { inviteeEmail: "Up@Example.com" };
		await assertSucceeds(offer(as(OWNER), upper, pathOf("up@example.com")));
		const unnamed = { inviteeEmail: "b@example.com", invitedByName: undefined };
		await assertSucceeds(offer(as(OWNER), unnamed, pathOf("b@example.com")));
	});

	test("only the verified owner, on their own event, in their own name", async () => {
		await assertFails(offer(as(OWNER, false)));
		await assertFails(offer(as(STRANGER), { invitedBy: STRANGER }));
		await assertFails(offer(as(OWNER), { invitedBy: STRANGER }));
		const theirs = { eventId: "theirs" };
		await assertFails(offer(as(OWNER), theirs, pathOf(EMAIL, "theirs")));
		const gone = { eventId: "gone" };
		await assertFails(offer(as(OWNER), gone, pathOf(EMAIL, "gone")));
	});

	// Joining would never spend it, and the owner can't see a member's address
	// to spend it on removal (GH-147, T5).
	test("not to an address that is already a member", async () => {
		await env.withSecurityRulesDisabled(async (ctx) => {
			const db = ctx.firestore();
			await setDoc(doc(db, `userDirectory/${hash(EMAIL)}`), { uid: "x" });
			const members = { userId: OWNER, memberIds: [OWNER, "x"] };
			await setDoc(doc(db, "events/an-event"), members);
		});
		await assertFails(offer());
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), "events/an-event"), { userId: OWNER }),
		);
		await assertSucceeds(offer());
	});

	test("the id is the event plus the hash of the stored address", async () => {
		await assertFails(offer(as(OWNER), {}, pathOf("someone@example.com")));
		await assertFails(offer(as(OWNER), {}, pathOf(EMAIL, "theirs")));
	});

	test.each([
		["a client-set date", { createdAt: Timestamp.fromMillis(0) }],
		["an unknown field", { filler: "x" }],
		["an unknown role", { role: "owner" }],
		["no title", { eventTitle: undefined }],
		["no role", { role: undefined }],
		["no date", { createdAt: undefined }],
		["an over-long title", { eventTitle: "x".repeat(201) }],
		["an over-long inviter name", { invitedByName: "x".repeat(201) }],
		["a non-string inviter name", { invitedByName: 1 }],
	])("rejects %s", async (_name, extra) => {
		await assertFails(offer(as(OWNER), extra));
	});

	test("rejects an over-long address", async () => {
		const long = `${"x".repeat(310)}@example.com`;
		await assertFails(offer(as(OWNER), { inviteeEmail: long }, pathOf(long)));
	});

	test("rejects an over-long event id, even on an owned event", async () => {
		const eventId = "x".repeat(129);
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), `events/${eventId}`), { userId: OWNER }),
		);
		await assertFails(offer(as(OWNER), { eventId }, pathOf(EMAIL, eventId)));
	});

	test("nobody updates an offer, not even its sender", async () => {
		await assertFails(updateDoc(doc(as(OWNER), SEEDED), { role: "editor" }));
		const again = { inviteeEmail: SEEDED_EMAIL };
		await assertFails(offer(as(OWNER), again, SEEDED));
	});
});

describe("the sender's side of an offer", () => {
	const own = (db: ReturnType<typeof as>) =>
		getDocs(
			query(
				collection(db, "eventInvitesByEmail"),
				where("invitedBy", "==", OWNER),
			),
		);

	test("its verified sender reads, lists and withdraws it", async () => {
		await assertSucceeds(getDoc(doc(as(OWNER), SEEDED)));
		await assertSucceeds(own(as(OWNER)));
		await assertSucceeds(deleteDoc(doc(as(OWNER), SEEDED)));
	});

	test("an unverified sender cannot", async () => {
		await assertFails(getDoc(doc(as(OWNER, false), SEEDED)));
		await assertFails(own(as(OWNER, false)));
		await assertFails(deleteDoc(doc(as(OWNER, false), SEEDED)));
	});

	test("nobody else reads, lists or deletes it", async () => {
		await assertFails(getDoc(doc(as(STRANGER), SEEDED)));
		await assertFails(own(as(STRANGER)));
		await assertFails(getDocs(collection(as(OWNER), "eventInvitesByEmail")));
		await assertFails(deleteDoc(doc(as(STRANGER), SEEDED)));
	});
});

const INVITEE = "newcomer-uid";
const holder = (email = SEEDED_EMAIL, email_verified = true, uid = INVITEE) =>
	env.authenticatedContext(uid, { email, email_verified }).firestore();

describe("the invitee's side of an offer", () => {
	test("the verified holder of the address reads and declines it", async () => {
		await assertSucceeds(getDoc(doc(holder("Seeded@Example.com"), SEEDED)));
		await assertSucceeds(deleteDoc(doc(holder(), SEEDED)));
	});

	test("a missing id reads only if it ends in the caller's own hash", async () => {
		const mine = pathOf(SEEDED_EMAIL, "another-event");
		await assertSucceeds(getDoc(doc(holder(), mine)));
		await assertFails(getDoc(doc(holder(), pathOf(EMAIL, "another-event"))));
		await assertFails(getDoc(doc(holder(SEEDED_EMAIL, false), mine)));
	});

	test("an unverified holder or another address cannot", async () => {
		await assertFails(getDoc(doc(holder(SEEDED_EMAIL, false), SEEDED)));
		await assertFails(deleteDoc(doc(holder(SEEDED_EMAIL, false), SEEDED)));
		await assertFails(getDoc(doc(holder(EMAIL), SEEDED)));
		await assertFails(deleteDoc(doc(holder(EMAIL), SEEDED)));
	});

	test("nor list offers, even filtered on their own address", async () => {
		const mine = query(
			collection(holder(), "eventInvitesByEmail"),
			where("inviteeEmail", "==", SEEDED_EMAIL),
		);
		await assertFails(getDocs(mine));
	});

	// GH-280: the offers waiting for an address are found by a query on the
	// hash of that address, which the rule forces to be the caller's own.
	const byHash = (db: ReturnType<typeof as>, emailHash: string) =>
		getDocs(
			query(
				collection(db, "eventInvitesByEmail"),
				where("emailHash", "==", emailHash),
			),
		);

	test("lists the offers waiting for their own address, by its hash", async () => {
		const found = await assertSucceeds(byHash(holder(), hash(SEEDED_EMAIL)));
		expect(found.docs.map((d) => d.id)).toEqual([SEEDED.split("/")[1]]);
	});

	test("a list with no offers for their own hash is empty, not an error", async () => {
		const none = await assertSucceeds(byHash(holder(EMAIL), hash(EMAIL)));
		expect(none.empty).toBe(true);
	});

	test("never lists by someone else's hash, unfiltered, unverified or with no email", async () => {
		await assertFails(byHash(holder(EMAIL), hash(SEEDED_EMAIL)));
		await assertFails(byHash(holder(SEEDED_EMAIL, false), hash(SEEDED_EMAIL)));
		await assertFails(getDocs(collection(holder(), "eventInvitesByEmail")));
		const noEmail = env
			.authenticatedContext(INVITEE, { email_verified: true })
			.firestore();
		await assertFails(byHash(noEmail, hash(SEEDED_EMAIL)));
	});
});

describe("the hash stored on an offer", () => {
	test("the owner stores the hash of the address, and only that", async () => {
		await assertSucceeds(offer(as(OWNER), { emailHash: hash(EMAIL) }));
		await assertFails(
			offer(as(OWNER), { emailHash: hash("someone@example.com") }),
		);
	});

	test("an offer without the hash is refused", async () => {
		await assertFails(offer(as(OWNER), { emailHash: undefined }));
	});

	test("an offer made before the hash was required stays readable and deletable", async () => {
		const legacy = pathOf("legacy@example.com");
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(
				doc(ctx.firestore(), legacy),
				anOffer({ inviteeEmail: "legacy@example.com", emailHash: undefined }),
			),
		);
		await assertSucceeds(getDoc(doc(as(OWNER), legacy)));
		await assertFails(
			offer(
				as(OWNER),
				{ inviteeEmail: "legacy@example.com", emailHash: undefined },
				legacy,
			),
		);
		await assertSucceeds(deleteDoc(doc(as(OWNER), legacy)));
	});
});

describe("claiming an offer as an invitation", () => {
	const INVITE = `eventInvites/an-event_${INVITEE}`;
	const anInvite = (extra: Record<string, unknown> = {}) => ({
		eventId: "an-event",
		eventTitle: "Concert",
		inviteeUid: INVITEE,
		inviteeEmail: SEEDED_EMAIL,
		invitedBy: OWNER,
		invitedByName: "Ana",
		role: "viewer",
		status: "pending",
		createdAt: serverTimestamp(),
		decidedAt: null,
		...extra,
	});
	const claim = (db = holder(), extra = {}, invite = INVITE) => {
		const batch = writeBatch(db);
		batch.delete(doc(db, SEEDED));
		batch.set(doc(db, invite), anInvite(extra));
		return batch.commit();
	};

	test("the verified holder turns it into an invitation, once", async () => {
		await assertSucceeds(claim());
		await assertFails(claim());
	});

	test("only while spending the offer in the same batch", async () => {
		await assertFails(setDoc(doc(holder(), INVITE), anInvite()));
	});

	test("only by the verified holder, for themselves", async () => {
		await assertFails(claim(holder(SEEDED_EMAIL, false)));
		await assertFails(claim(holder(EMAIL)));
		const other = "eventInvites/an-event_someone";
		await assertFails(claim(holder(), { inviteeUid: "someone" }, other));
	});

	test.each([
		["another role", { role: "editor" }],
		["another inviter", { invitedBy: STRANGER }],
		["another title", { eventTitle: "Other" }],
		["another address", { inviteeEmail: EMAIL }],
		["another inviter name", { invitedByName: "Eve" }],
	])("copies the offer exactly, not with %s", async (_name, extra) => {
		await assertFails(claim(holder(), extra));
	});

	test("not once the inviter no longer owns the event", async () => {
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), "events/an-event"), { userId: STRANGER }),
		);
		await assertFails(claim());
	});
});

// GH-791: when and where, copied onto the offer because the invitee cannot
// read the event before accepting. Optional, so older offers stay valid.
describe("the event's dates and place on an offer", () => {
	const START = Timestamp.fromDate(new Date(2027, 0, 5, 18, 0));
	const END = Timestamp.fromDate(new Date(2027, 0, 5, 21, 0));
	const DETAILS = {
		eventStartDate: START,
		eventEndDate: END,
		eventAllDay: false,
		eventLocation: "Plaza Mayor",
	};

	test("the owner may carry them, or null dates for an event with none", async () => {
		await assertSucceeds(offer(as(OWNER), DETAILS));
		await assertSucceeds(
			offer(
				as(OWNER),
				{
					inviteeEmail: "other@example.com",
					eventStartDate: null,
					eventEndDate: null,
					eventAllDay: true,
				},
				pathOf("other@example.com"),
			),
		);
	});

	test.each([
		["a date that is not a timestamp", { eventStartDate: "tomorrow" }],
		["an end that is not a timestamp", { eventEndDate: 5 }],
		["an all-day flag that is not a boolean", { eventAllDay: "yes" }],
		["a place that is not text", { eventLocation: 7 }],
		["an over-long place", { eventLocation: "x".repeat(201) }],
	])("rejects %s", async (_name, extra) => {
		await assertFails(offer(as(OWNER), extra));
	});

	test("a claim copies them exactly, and cannot drop or change them", async () => {
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(
				doc(ctx.firestore(), SEEDED),
				anOffer({
					inviteeEmail: SEEDED_EMAIL,
					emailHash: hash(SEEDED_EMAIL),
					...DETAILS,
				}),
			),
		);
		const INVITE = `eventInvites/an-event_${INVITEE}`;
		const claim = (extra: Record<string, unknown>) => {
			const db = holder();
			const batch = writeBatch(db);
			batch.delete(doc(db, SEEDED));
			batch.set(doc(db, INVITE), {
				eventId: "an-event",
				eventTitle: "Concert",
				inviteeUid: INVITEE,
				inviteeEmail: SEEDED_EMAIL,
				invitedBy: OWNER,
				invitedByName: "Ana",
				role: "viewer",
				status: "pending",
				createdAt: serverTimestamp(),
				decidedAt: null,
				...extra,
			});
			return batch.commit();
		};

		await assertFails(claim({}));
		await assertFails(claim({ ...DETAILS, eventLocation: "Elsewhere" }));
		await assertFails(claim({ ...DETAILS, eventStartDate: END }));
		await assertFails(claim({ ...DETAILS, eventAllDay: true }));
		await assertSucceeds(claim(DETAILS));
	});
});
