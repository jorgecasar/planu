import { describe, expect, test } from "vitest";
import { z } from "zod";
import { eventSchema } from "./event.js";

const base = {
	title: "Concierto de verano",
	description: "",
	location: "",
	userId: "owner-1",
	memberIds: ["owner-1"],
	roles: {},
};

const parse = (extra: Record<string, unknown> = {}) =>
	eventSchema().safeParse({ ...base, ...extra });

describe("eventSchema updatedBy (HU-1356)", () => {
	test("declares updatedBy as an optional string without a default so legacy plans stay readable", () => {
		const shape = eventSchema().shape as { updatedBy?: unknown };
		const omitted = parse();
		const explicitUndefined = parse({ updatedBy: undefined });

		expect(shape.updatedBy).toBeDefined();
		expect(shape.updatedBy).not.toBeInstanceOf(z.ZodDefault);
		expect(omitted.success).toBe(true);
		expect(
			(omitted.data as { updatedBy?: unknown } | undefined)?.updatedBy,
		).toBeUndefined();
		expect(explicitUndefined.success).toBe(true);
		expect(
			(explicitUndefined.data as { updatedBy?: unknown } | undefined)
				?.updatedBy,
		).toBeUndefined();
	});

	test("preserves a string updatedBy and rejects non-string values", () => {
		const valid = parse({ updatedBy: "MARKER_WRITER_HU1356" });

		expect(valid.success).toBe(true);
		expect((valid.data as { updatedBy?: unknown } | undefined)?.updatedBy).toBe(
			"MARKER_WRITER_HU1356",
		);

		for (const invalid of [42, true, null, {}, ["uid"]]) {
			expect(parse({ updatedBy: invalid }).success).toBe(false);
		}
	});
});
