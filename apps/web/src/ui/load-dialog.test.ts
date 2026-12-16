import { beforeEach, expect, test, vi } from "vitest";
import { loadDialog } from "./load-dialog.js";

beforeEach(() => {
	window.sessionStorage.clear();
});

test("loads the module once and shares it between callers", async () => {
	const importer = vi.fn(async () => ({}));
	const load = loadDialog(importer);
	await Promise.all([load(), load()]);
	await load();
	expect(importer).toHaveBeenCalledTimes(1);
});

test("a failed import is retried on the next call and asks for one reload", async () => {
	const reload = vi.fn();
	const importer = vi
		.fn<() => Promise<unknown>>()
		.mockRejectedValueOnce(new Error("chunk gone"))
		.mockResolvedValue({});
	const load = loadDialog(importer, reload);
	await expect(load()).resolves.toBe(false);
	expect(reload).toHaveBeenCalledTimes(1);
	await expect(load()).resolves.toBe(true);
	expect(importer).toHaveBeenCalledTimes(2);
});
