import { z } from "zod";

/**
 * Input of the read operations offered to an external agent. Strict: an
 * unknown key is a mistake to report, not something to ignore.
 */
export const eventSearchSchema = z.strictObject({
	query: z.string().max(200).optional(),
	from: z.iso.date({ error: "Expected a YYYY-MM-DD date" }).optional(),
	to: z.iso.date({ error: "Expected a YYYY-MM-DD date" }).optional(),
	tags: z.array(z.string().max(50)).max(20).optional(),
});

export const eventLookupSchema = z.strictObject({
	id: z.string().min(1).max(200),
});

export type EventSearch = z.infer<typeof eventSearchSchema>;
