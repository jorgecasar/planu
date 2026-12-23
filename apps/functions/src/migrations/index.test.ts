import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrations } from "./index.js";

describe("the migration list", () => {
	it("registers every NNNN-*.ts file, under its file name, in order", () => {
		const files = readdirSync(new URL(".", import.meta.url))
			.filter((name) => /^\d{4}-.*\.ts$/.test(name))
			.filter((name) => !name.endsWith(".test.ts"))
			.map((name) => name.replace(/\.ts$/, ""))
			.sort();

		expect(migrations.map(({ id }) => id)).toEqual(files);
	});
});
