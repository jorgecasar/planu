import { expect, test } from "vitest";
import {
	claimShared,
	claimSharedImage,
	consumeSharedParam,
	expectSharedImage,
} from "./shared-image-inbox.js";

const file = new File(["x"], "shared-image.png", { type: "image/png" });

test("with nothing announced there is nothing to claim", async () => {
	expect(await claimSharedImage()).toBeNull();
});

test("the announced image is handed out once, even while it is still being read", async () => {
	expectSharedImage(
		new Promise((resolve) => setTimeout(() => resolve(file), 5)),
	);

	expect(await claimSharedImage()).toBe(file);
	expect(await claimSharedImage()).toBeNull();
});

test("a failed read is no image", async () => {
	expectSharedImage(Promise.reject(new Error("boom")));
	expect(await claimSharedImage()).toBeNull();
});

test("consumeSharedParam reports the flag and cleans the address, keeping the rest", () => {
	const calls: string[] = [];
	const history = {
		replaceState: (_s: unknown, _t: string, url: string) => calls.push(url),
	};
	expect(
		consumeSharedParam(
			{ pathname: "/app", search: "?shared=1&x=2", hash: "#h" },
			history,
		),
	).toBe(true);
	expect(calls).toEqual(["/app?x=2#h"]);
	expect(
		consumeSharedParam(
			{ pathname: "/app", search: "?shared=1", hash: "" },
			history,
		),
	).toBe(true);
	expect(calls[1]).toBe("/app");
});

test("consumeSharedParam leaves any other address alone", () => {
	const calls: string[] = [];
	const history = {
		replaceState: (_s: unknown, _t: string, url: string) => calls.push(url),
	};
	expect(
		consumeSharedParam({ pathname: "/app", search: "", hash: "" }, history),
	).toBe(false);
	expect(
		consumeSharedParam(
			{ pathname: "/app", search: "?shared=0", hash: "" },
			history,
		),
	).toBe(false);
	expect(calls).toEqual([]);
});

test("claimShared hands out a shared text too, once; nothing announced is undefined", async () => {
	expect(claimShared()).toBeUndefined();
	expectSharedImage(Promise.resolve("Cena el viernes"));
	expect(await claimShared()).toBe("Cena el viernes");
	expect(claimShared()).toBeUndefined();
});

test("claimSharedImage ignores a shared text", async () => {
	expectSharedImage(Promise.resolve("Cena"));
	expect(await claimSharedImage()).toBeNull();
});

test("a failed read claimed with claimShared is nothing", async () => {
	expectSharedImage(Promise.reject(new Error("boom")));
	expect(await claimShared()).toBeNull();
});
