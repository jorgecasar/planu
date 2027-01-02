/**
 * Seeds the emulators with the accounts and events the landing screenshots show
 * (#271, R4): one demo account per language, invented text from
 * `landing-demo.js`, synthetic covers from `landing-covers.js`, no real person
 * or data (decision D14).
 *
 * ```bash
 * npm run emulators        # in another terminal
 * npm run seed:landing
 * ```
 * Writes as the user, through `firestore.rules`, like `seed-emulator.js`, and
 * dates are relative to today so the list always shows what is coming.
 */
import { randomUUID } from "node:crypto";
import { COVER_NAMES, coverUrl } from "./landing-covers.js";
import {
	EVENTS,
	emailOf,
	guestEmailOf,
	LANGUAGES,
	PASSWORD,
} from "./landing-demo.js";
import { openVerifiedSession } from "./seed-session.js";
import {
	buildSeedEventFields,
	createEventWrites,
	deleteEventWrites,
} from "./seed-writes.js";

const FIRESTORE =
	"http://localhost:8181/v1/projects/demo-planu/databases/planu/documents";

const at = (days, hour) => {
	const d = new Date();
	d.setDate(d.getDate() + days);
	d.setHours(hour, 0, 0, 0);
	return d.toISOString();
};
const text = (stringValue) => ({ stringValue });

async function json(url, options) {
	const response = await fetch(url, options);
	const body = await response.json().catch(() => ({}));
	if (!response.ok) {
		throw new Error(`${response.status} ${url}\n${JSON.stringify(body)}`);
	}
	return body;
}

// `:commit` takes the document itself in `update` and the bare name in `delete`.
const toRestWrite = (w) =>
	w.delete ? { delete: w.delete.name } : { update: w.update.document };

const commit = (headers, writes) =>
	json(`${FIRESTORE}:commit`, {
		method: "POST",
		headers,
		body: JSON.stringify({ writes: writes.map(toRestWrite) }),
	});

// A missing quota document means the account has not created any event yet.
async function readQuota(headers, uid) {
	const url = `${FIRESTORE}/userQuotas/${uid}`;
	const response = await fetch(url, { headers });
	if (response.status === 404) return null;
	const body = await response.json();
	if (!response.ok) {
		throw new Error(`${response.status} ${url}\n${JSON.stringify(body)}`);
	}
	const { events, lastEventId } = body.fields;
	return {
		events: Number(events.integerValue),
		lastEventId: lastEventId.stringValue,
	};
}

if (EVENTS.some(({ cover }) => !COVER_NAMES.includes(cover))) {
	throw new Error("an event names a cover that does not exist");
}

/** Replaces the events of one language's account with the demo ones. */
async function seed(lang) {
	const email = emailOf(lang);
	const { idToken, localId: uid } = await openVerifiedSession({
		email,
		password: PASSWORD,
	});
	const headers = {
		"Content-Type": "application/json",
		Authorization: `Bearer ${idToken}`,
	};
	const previous = await json(`${FIRESTORE}:runQuery`, {
		method: "POST",
		headers,
		body: JSON.stringify({
			structuredQuery: {
				from: [{ collectionId: "events" }],
				where: {
					fieldFilter: {
						field: { fieldPath: "memberIds" },
						op: "ARRAY_CONTAINS",
						value: text(uid),
					},
				},
			},
		}),
	});
	// Shared events also match the query, and only their owner can delete them.
	const own = previous.filter(
		(r) => r.document?.fields.userId.stringValue === uid,
	);
	for (const row of own) {
		const eventId = row.document.name.split("/").at(-1);
		const quota = await readQuota(headers, uid);
		await commit(headers, deleteEventWrites(uid, eventId, quota));
	}
	for (const event of EVENTS) {
		const { title, location, description, tags } = event[lang];
		const document = {
			id: randomUUID(),
			fields: buildSeedEventFields(uid, {
				title,
				description,
				location,
				imageUrl: coverUrl(event.cover),
				tags,
				allDay: false,
				startDate: at(event.days, event.hour),
				endDate: at(event.days, event.hour + 2),
				createdAt: new Date().toISOString(),
			}),
		};
		const quota = await readQuota(headers, uid);
		await commit(headers, createEventWrites(uid, document, quota));
	}
	console.log(`${EVENTS.length} events for ${email}`);
}

for (const lang of LANGUAGES) {
	await seed(lang);
	// The guest the share dialog will show; the capture script invites them.
	await openVerifiedSession({
		email: guestEmailOf(lang),
		password: PASSWORD,
	});
}
