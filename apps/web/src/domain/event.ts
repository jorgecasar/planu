import { msg } from "@lit/localize";
import { z } from "zod";
import { isHttpUrl, MAX_URL_LENGTH } from "../domain/linkify.js";
import { normalizeTags } from "../domain/tags.js";
import { coverFocusSchema } from "./cover-focus.js";
import { MAX_CLOSED_DAYS, MAX_SHIFTS, shiftSchema } from "./opening-hours.js";
import { utf8ByteLength } from "./utf8.js";

/**
 * The longest description an event stores, in UTF-8 bytes. Defined here so the
 * event schema does not pull the extraction code into its chunk.
 */
export const MAX_DESCRIPTION_BYTES = 5000;

/** The longest time zone name stored; the rules apply the same cap. */
export const MAX_TIME_ZONE_LENGTH = 64;

/** Also shown by the editor when the browser itself rejects the title. */
export const titleTooShortMessage = () =>
	msg("Title must be at least 3 characters.");

/**
 * Factory and not a constant: validation messages are interface and must be
 * translated, so they are built when the schema is used, not when it is
 * imported.
 */
export const eventSchema = () =>
	z
		.object({
			id: z.string().optional(),
			title: z.string().min(3, { message: titleTooShortMessage() }),
			description: z
				.string()
				.refine((text) => utf8ByteLength(text) <= MAX_DESCRIPTION_BYTES, {
					message: msg("The description is too long."),
				})
				.optional(),
			location: z.string().optional(),
			startDate: z.coerce.date().nullable().optional(),
			endDate: z.coerce.date().nullable().optional(),
			imageUrl: z
				.string()
				.url({ message: msg("Must be a valid URL.") })
				.optional()
				.or(z.literal("")),
			/** Where the listing crops the cover (HU-807). Centred by default. */
			coverFocus: coverFocusSchema,
			/**
			 * «More information» link (GH-785). Every member opens it, so only
			 * http(s): a `javascript:` or `data:` URL here would run in whoever
			 * clicks. Empty means no link. The rules apply the same check.
			 */
			infoUrl: z
				.string()
				.trim()
				.refine((url) => utf8ByteLength(url) <= MAX_URL_LENGTH, {
					message: msg("The link is too long."),
				})
				.refine((url) => url === "" || isHttpUrl(url), {
					message: msg("The link must start with http:// or https://."),
				})
				.optional(),
			userId: z.string().optional(),
			/** Uid of the last writer. Absent on plans not written since HU-1356. */
			updatedBy: z.string().optional(),
			/**
			 * Who can see the event, its owner included. This is what the
			 * listing queries with `array-contains`, so an event without it is
			 * an invisible event. See ADR 0006.
			 */
			memberIds: z.array(z.string()).default([]),
			/**
			 * Each guest's role. The owner is absent here: their authority comes
			 * from `userId`, and giving them a role entry as well would open the
			 * door to demoting them.
			 */
			roles: z.record(z.string(), z.enum(["viewer", "editor"])).default({}),
			createdAt: z.coerce.date().nullable().optional(),
			/**
			 * All-day flag. default(true): earlier events don't carry the
			 * field and all of them are all-day — the editor saved them at
			 * T00:00:00. With false as the default, every existing event
			 * would turn into a midnight appointment in the .ics.
			 */
			allDay: z.boolean().default(true),
			/**
			 * Tipo de evento (ADR 0032): `multiDay` dura todos los días del
			 * periodo; `window` permite ir cualquier día de él. El esquema no
			 * le pone un default: `window` se asume solo en la capa de
			 * aplicación (`effectiveKind`) y al escribir (`writableEventSchema`).
			 */
			kind: z.enum(["multiDay", "window"]).optional(),
			/**
			 * Día concreto elegido dentro del periodo (opcional). Se lee como
			 * fecha local; el esquema no le pone un default.
			 */
			plannedAt: z.coerce.date().nullable().optional(),
			/**
			 * Duración del plan en minutos (15..1440), sin default: los 120
			 * minutos se aplican solo cuando hay `plannedAt` (`plannedEnd`).
			 */
			plannedDurationMin: z.number().int().min(15).max(1440).optional(),
			/**
			 * IANA zone the dates and hours were written in (ADR 0049). Absent
			 * on plans stored before HU-1325.
			 */
			timeZone: z.string().min(1).max(MAX_TIME_ZONE_LENGTH).optional(),
			/**
			 * Allows suggested information (ADR 0035). Missing means private. */
			isPublic: z.boolean().default(false),
			/**
			 * Opening hours (ADR 0041). The rules only bound the list sizes, so
			 * each element is validated here; the caps are the rules' own.
			 */
			shifts: z.array(shiftSchema).max(MAX_SHIFTS).optional(),
			closedDays: z.array(z.date()).max(MAX_CLOSED_DAYS).optional(),
			/**
			 * Free-form tags, normalized by `domain/tags.ts`.
			 *
			 * Sanitized instead of rejected, hence the `unknown`: this schema
			 * also validates what is read from Firestore, and there a `tags`
			 * with junk inside would drop the whole event from the listing. An
			 * impossible tag gets discarded; the event keeps showing.
			 *
			 * The `.optional()` is not decorative: in Zod 4 a bare `z.unknown()`
			 * accepts the key set to `undefined` but **not** it being missing,
			 * and that is exactly what events predating F6 bring —the same ones
			 * the rules bother to leave editable without `tags` in `hasAll`—.
			 * Without it, the resilience this comment promises depended on
			 * `toEvent` listing the key by hand: parsing a legacy document with
			 * a *spread* dropped all of them from the listing.
			 */
			tags: z
				.unknown()
				.optional()
				.transform((value) =>
					normalizeTags(
						Array.isArray(value)
							? value.filter((item): item is string => typeof item === "string")
							: [],
					),
				),
		})
		.refine(
			(data) => {
				if (data.startDate && data.endDate) {
					return data.startDate <= data.endDate;
				}
				return true;
			},
			{
				message: msg("End date cannot be earlier than start date."),
				path: ["endDate"],
			},
		);

/**
 * In the prototype this type was called `Event` and shadowed the DOM's
 * `Event` in every component, with hard-to-read type errors. Renamed.
 */
export type PlanuEvent = z.infer<ReturnType<typeof eventSchema>>;

/** A guest's role. The owner carries none: they are one by `userId`. */
export type EventRole = "viewer" | "editor";

/** An event already read from the repository, with its identifier. */
export type StoredEvent = PlanuEvent & { id: string };
