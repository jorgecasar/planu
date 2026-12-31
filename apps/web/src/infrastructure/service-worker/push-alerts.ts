/**
 * What a push turns into: the notice to show and the little it remembers for the
 * tap. Texts are fixed; no event data is ever shown, and only ids are stored.
 */

type Kind = "starting" | "expiring";

interface Texts {
	invitation: string;
	deleted: string;
	changed: string;
	one: Readonly<Record<Kind, string>>;
	many: Readonly<Record<Kind | "mixed", (count: number) => string>>;
}

/** `msg()` needs the page's locale setup, which the worker does not have. */
export const TEXTS: Readonly<Record<string, Texts>> = {
	en: {
		invitation: "You have a new invitation",
		deleted: "A shared plan has been cancelled",
		changed: "A shared plan has changed",
		one: {
			starting: "A plan is about to start",
			expiring: "A plan is about to expire",
		},
		many: {
			starting: (count) => `${count} plans are about to start`,
			expiring: (count) => `${count} plans are about to expire`,
			mixed: (count) => `${count} plan alerts`,
		},
	},
	es: {
		invitation: "Tienes una invitación nueva",
		deleted: "Un plan compartido se ha cancelado",
		changed: "Un plan compartido ha cambiado",
		one: {
			starting: "Un plan está a punto de empezar",
			expiring: "Un plan está a punto de caducar",
		},
		many: {
			starting: (count) => `${count} planes están a punto de empezar`,
			expiring: (count) => `${count} planes están a punto de caducar`,
			mixed: (count) => `${count} avisos de planes`,
		},
	},
};

/** Where a tap leads, as stored in the notification's `data`. */
export type Target =
	{ inviteId: string } | { eventId: string } | { home: true };

export interface Notice {
	body: (texts: Texts) => string;
	target?: Target;
}

const field = (data: unknown, name: string): unknown =>
	(data as Record<string, unknown> | null | undefined)?.[name];

const textOf = (data: unknown, name: string): string | undefined => {
	const value = field(data, name);
	return typeof value === "string" && value.trim() !== "" ? value : undefined;
};

/** Dot segments would leave the events path; lone surrogates cannot be encoded. */
const eventIdOf = (data: unknown): string | undefined => {
	const id = textOf(data, "eventId");
	return id && !/^\.\.?$|\p{Surrogate}/u.test(id) ? id : undefined;
};

/** A whole number of 2 or more, sent as a number or as digits. */
function groupSizeOf(data: unknown): number | undefined {
	const raw = field(data, "count");
	const count =
		typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
	return Number.isSafeInteger(count) && (count as number) >= 2
		? (count as number)
		: undefined;
}

const kindOf = (data: unknown): Kind | undefined => {
	const kind = field(data, "kind");
	return kind === "starting" || kind === "expiring" ? kind : undefined;
};

/** The stored target of a notification; anything unrecognised is ignored. */
export function targetOf(data: unknown): Target | undefined {
	const inviteId = textOf(data, "inviteId");
	if (inviteId) return { inviteId };
	const eventId = eventIdOf(data);
	if (eventId) return { eventId };
	return field(data, "home") === true ? { home: true } : undefined;
}

export function noticeOf(data: unknown): Notice {
	// A deleted plan has no page left: the tap opens the plan list (HU-1337).
	if (field(data, "kind") === "deleted") {
		return { body: (texts) => texts.deleted, target: { home: true } };
	}
	if (field(data, "kind") === "changed") {
		const eventId = eventIdOf(data);
		return {
			body: (texts) => texts.changed,
			target: eventId ? { eventId } : { home: true },
		};
	}
	const inviteId = textOf(data, "inviteId");
	const kind = kindOf(data);
	const count = groupSizeOf(data);
	if (!inviteId && count) {
		return {
			body: (texts) => texts.many[kind ?? "mixed"](count),
			target: { home: true },
		};
	}
	if (!inviteId && kind) {
		const eventId = eventIdOf(data);
		return {
			body: (texts) => texts.one[kind],
			target: eventId ? { eventId } : { home: true },
		};
	}
	return {
		body: (texts) => texts.invitation,
		...(inviteId ? { target: { inviteId } } : {}),
	};
}
