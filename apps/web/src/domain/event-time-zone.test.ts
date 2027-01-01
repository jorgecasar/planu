import { expect, test } from "vitest";

const base = {
	title: "Summer concert",
	description: "",
	location: "",
	userId: "owner-uid",
	memberIds: ["owner-uid"],
	roles: {},
};

test("un plan sin zona se lee como hasta ahora y no inventa una", async () => {
	const { eventSchema } = await import("./event.js");
	const result = eventSchema().safeParse({ ...base });

	expect(result.success).toBe(true);
	expect((result.data as Record<string, unknown>)["timeZone"]).toBeUndefined();
	expect("timeZone" in (result.data as object)).toBe(false);
});

test("timeZone acepta un nombre IANA corto y lo conserva", async () => {
	const { eventSchema } = await import("./event.js");
	const result = eventSchema().safeParse({
		...base,
		timeZone: "Europe/Madrid",
	});

	expect(result.success).toBe(true);
	expect((result.data as Record<string, unknown>)["timeZone"]).toBe(
		"Europe/Madrid",
	);
});
