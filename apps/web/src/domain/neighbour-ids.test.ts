import { expect, test } from "vitest";
import { neighbourIds } from "./neighbour-ids.js";

test("gives the ids right after and right before the given one", () => {
	expect(neighbourIds(["a", "b", "c"], "b")).toEqual({
		next: "c",
		previous: "a",
	});
});

test("the first item has no previous and the last has no next", () => {
	expect(neighbourIds(["a", "b", "c"], "a")).toEqual({
		next: "b",
		previous: undefined,
	});
	expect(neighbourIds(["a", "b", "c"], "c")).toEqual({
		next: undefined,
		previous: "b",
	});
});

test("an id that is not in the list, or a list of one, has no neighbours", () => {
	expect(neighbourIds(["a", "b"], "z")).toEqual({
		next: undefined,
		previous: undefined,
	});
	expect(neighbourIds(["a"], "a")).toEqual({
		next: undefined,
		previous: undefined,
	});
});

test("repeated ids use the first occurrence", () => {
	expect(neighbourIds(["a", "b", "a", "c"], "a")).toEqual({
		next: "b",
		previous: undefined,
	});
});
