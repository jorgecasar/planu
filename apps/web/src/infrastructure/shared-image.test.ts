import { afterEach, beforeEach, expect, test } from "vitest";
import {
	SHARE_CACHE,
	SHARED_AT_HEADER,
	SHARED_KEY,
	SHARED_TEXT_KEY,
} from "./service-worker/sw-core.js";
import {
	MAX_SHARED_AGE_MS,
	takeShared,
	takeSharedImage,
	takeSharedText,
} from "./shared-image.js";

async function keep(body: string, type = "image/png", at = Date.now()) {
	const cache = await caches.open(SHARE_CACHE);
	await cache.put(
		SHARED_KEY,
		new Response(body, {
			headers: { "Content-Type": type, [SHARED_AT_HEADER]: String(at) },
		}),
	);
}

beforeEach(async () => {
	await caches.delete(SHARE_CACHE);
});
afterEach(async () => {
	await caches.delete(SHARE_CACHE);
});

test("reads the kept image as a file and empties the cache", async () => {
	await keep("png-bytes");

	const file = await takeSharedImage();

	expect(file?.type).toBe("image/png");
	expect(file?.name).toBe("shared-image.png");
	expect(await file?.text()).toBe("png-bytes");
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("is null, and leaves nothing, when nothing was shared", async () => {
	expect(await takeSharedImage()).toBeNull();
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("ignores, and drops, an image left there for too long", async () => {
	await keep("old", "image/png", Date.now() - MAX_SHARED_AGE_MS - 1);

	expect(await takeSharedImage()).toBeNull();
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("ignores, and drops, something that is not an image or has no date", async () => {
	await keep("<html>", "text/html");
	expect(await takeSharedImage()).toBeNull();
	expect(await caches.keys()).not.toContain(SHARE_CACHE);

	const cache = await caches.open(SHARE_CACHE);
	await cache.put(
		SHARED_KEY,
		new Response("x", { headers: { "Content-Type": "image/png" } }),
	);
	expect(await takeSharedImage()).toBeNull();
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("deletes the cache even when reading fails", async () => {
	await keep("x");
	const storage = {
		open: async () => {
			throw new Error("boom");
		},
		delete: (name: string) => caches.delete(name),
	} as unknown as CacheStorage;

	expect(await takeSharedImage({ storage })).toBeNull();
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("never throws without a Cache API", async () => {
	expect(await takeSharedImage({ storage: undefined })).toBeNull();
});

async function keepText(body: string, at = Date.now()) {
	const cache = await caches.open(SHARE_CACHE);
	await cache.put(
		SHARED_TEXT_KEY,
		new Response(body, {
			headers: {
				"Content-Type": "text/plain;charset=utf-8",
				[SHARED_AT_HEADER]: String(at),
			},
		}),
	);
}

test("reads the kept text and empties the cache", async () => {
	await keepText("Cena el viernes");

	expect(await takeSharedText()).toBe("Cena el viernes");
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("the text is null, and dropped, when it is old, missing or empty", async () => {
	expect(await takeSharedText()).toBeNull();

	await keepText("old", Date.now() - MAX_SHARED_AGE_MS - 1);
	expect(await takeSharedText()).toBeNull();
	expect(await caches.keys()).not.toContain(SHARE_CACHE);

	await keepText("   ");
	expect(await takeSharedText()).toBeNull();
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("takeShared hands out whichever was kept, once", async () => {
	await keepText("Cena");
	expect(await takeShared()).toBe("Cena");
	expect(await takeShared()).toBeNull();

	await keep("png-bytes");
	const item = await takeShared();
	expect(item).toBeInstanceOf(File);
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("takeShared never throws without a Cache API", async () => {
	expect(await takeShared({ storage: undefined })).toBeNull();
	expect(await takeSharedText({ storage: undefined })).toBeNull();
});
