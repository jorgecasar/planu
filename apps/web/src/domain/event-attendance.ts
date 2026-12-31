import { z } from "zod";

/** Companions a yes can bring (ADR 0047). */
export const MAX_GUESTS = 5;

const answer = z.enum(["yes", "no"]);
const guests = z.int().min(0).max(MAX_GUESTS).default(0);

/** What a person answers to a plan. */
export const eventAttendanceInputSchema = z.object({ answer, guests });
export type EventAttendanceInput = z.input<typeof eventAttendanceInputSchema>;

/** One member's stored answer. */
export const eventAttendanceSchema = z.object({
	userId: z.string().min(1),
	answer,
	guests,
	/** Null while the server has not stamped the write yet. */
	updatedAt: z.date().nullable(),
});
export type EventAttendance = z.infer<typeof eventAttendanceSchema>;
