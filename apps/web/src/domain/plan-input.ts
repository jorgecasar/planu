import { z } from "zod";
import { fromDateFields, parseInputDate } from "./date-fields.js";
import { eventSchema } from "./event.js";
import { completeEnd, writableEventSchema } from "./event-period.js";

/** Keys of `eventSchema()` an agent may not set. */
export const EXCLUDED_PLAN_FIELDS: readonly string[] = [
	"id",
	"imageUrl",
	"coverFocus",
	"userId",
	"updatedBy",
	"memberIds",
	"roles",
	"createdAt",
	"timeZone",
	"isPublic",
	"shifts",
	"closedDays",
];

/** `""` is how an agent sends a field left blank: it counts as absent. */
const blankOr = (schema: z.ZodType<string, string>, error: string) =>
	z.union([z.literal(""), schema], { error }).optional();

const date = blankOr(z.iso.date(), "Expected a YYYY-MM-DD date");
const time = blankOr(z.iso.time({ precision: -1 }), "Expected an HH:MM time");

/** Applies the domain's rule, built at parse time so its message is translated. */
const domainRule =
	(field: "description" | "infoUrl") =>
	(value: string, context: z.RefinementCtx) => {
		const checked = eventSchema().shape[field].safeParse(value);
		for (const { message } of checked.error?.issues ?? []) {
			context.addIssue({ code: "custom", message });
		}
	};

/**
 * What an agent may set; anything else (owner, members, visibility) is
 * dropped. The lengths are those of `firestore.rules`.
 */
export const planInputSchema = z
	.object({
		title: z.string().min(3).max(200),
		// `.default().optional()` keeps it out of the published `required`.
		description: z
			.string()
			.max(5000)
			.superRefine(domainRule("description"))
			.default("")
			.optional(),
		location: z.string().max(200).default("").optional(),
		startDate: date,
		startTime: time,
		endDate: date,
		endTime: time,
		tags: z.array(z.string().max(50)).max(20).default([]).optional(),
		kind: eventSchema().shape.kind,
		plannedAt: date,
		plannedDurationMin: eventSchema().shape.plannedDurationMin,
		infoUrl: z.string().trim().superRefine(domainRule("infoUrl")).optional(),
	})
	.refine(
		({ startDate, startTime, endDate, endTime }) =>
			(!startTime || Boolean(startDate)) &&
			(!endTime || Boolean(endDate)) &&
			(!(startDate && endDate) || Boolean(startTime) === Boolean(endTime)),
		{
			message:
				"A time needs its date; with both dates, give both times or none.",
			path: ["startTime/endTime"],
		},
	);

interface PlanContext {
	ownerUid: string;
	timeZone: string;
}

/**
 * Validates the whole plan, before anything is written. Dates are read in the
 * local time of whoever runs this: `timeZone` must name that same zone.
 */
export function toPlan(input: unknown, { ownerUid, timeZone }: PlanContext) {
	const parsed = planInputSchema.safeParse(input);
	if (!parsed.success) return parsed;
	const {
		startDate = "",
		startTime = "",
		endDate = "",
		endTime = "",
		plannedAt = "",
		...content
	} = parsed.data;
	const period = fromDateFields({ startDate, startTime, endDate, endTime });
	return writableEventSchema().safeParse({
		...content,
		...completeEnd(period),
		plannedAt: parseInputDate(plannedAt),
		userId: ownerUid,
		timeZone,
	});
}
