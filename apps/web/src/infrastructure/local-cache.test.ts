import { expect, test, vi } from "vitest";
import {
	CACHE_OWNER_KEY,
	clearLocalCache,
	openFirestore,
	prepareLocalCache,
	wipeFirestoreDatabases,
} from "./local-cache.js";
import { COVER_CACHE, SHARE_CACHE } from "./service-worker/sw-core.js";

/** An IndexedDB factory that remembers which databases it was asked to drop. */
function fakeIdb(names: string[], outcome: "success" | "blocked" = "success") {
	const deleted: string[] = [];
	const idb = {
		databases: async () => names.map((name) => ({ name })),
		deleteDatabase: (name: string) => {
			deleted.push(name);
			const request: {
				onsuccess: (() => void) | null;
				onerror: (() => void) | null;
				onblocked: (() => void) | null;
			} = { onsuccess: null, onerror: null, onblocked: null };
			queueMicrotask(() =>
				outcome === "success" ? request.onsuccess?.() : request.onblocked?.(),
			);
			return request;
		},
	};
	return { idb: idb as unknown as IDBFactory, deleted };
}

function fakeStorage(initial: Record<string, string> = {}) {
	const map = new Map(Object.entries(initial));
	const storage = {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => void map.set(key, value),
		removeItem: (key: string) => void map.delete(key),
	};
	return { storage: storage as unknown as Storage, map };
}

test("drops only the Firestore databases", async () => {
	const { idb, deleted } = fakeIdb([
		"firestore/[DEFAULT]/planu-app/main",
		"firebaseLocalStorageDb",
		"firestore/[DEFAULT]/planu-app/main-other",
	]);

	const verified = await wipeFirestoreDatabases(idb);

	expect(verified).toBe(true);
	expect(deleted).toEqual([
		"firestore/[DEFAULT]/planu-app/main",
		"firestore/[DEFAULT]/planu-app/main-other",
	]);
});

test("a blocked deletion is not waited for and is not counted as done", async () => {
	const { idb } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"], "blocked");
	await expect(wipeFirestoreDatabases(idb)).resolves.toBe(false);
});

test("another person's start does not use a copy whose deletion is blocked", async () => {
	const { idb } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"], "blocked");
	const { storage, map } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });

	const usable = await prepareLocalCache("uid-b", { idb, storage });

	expect(usable).toBe(false);
	expect(map.get(CACHE_OWNER_KEY)).toBe("uid-a");
});

test("a browser that cannot list databases cannot verify the wipe and does not throw", async () => {
	const idb = { deleteDatabase: vi.fn() } as unknown as IDBFactory;
	await expect(wipeFirestoreDatabases(idb)).resolves.toBe(false);
	expect(idb.deleteDatabase).not.toHaveBeenCalled();
});

test("no IndexedDB at all is not an error", async () => {
	await expect(wipeFirestoreDatabases(undefined)).resolves.toBe(true);
});

test("when the old copy cannot be verified as gone, the new owner is not marked and the cache is not used", async () => {
	const idb = {
		databases: () => Promise.reject(new Error("denied")),
		deleteDatabase: vi.fn(),
	} as unknown as IDBFactory;
	const { storage, map } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });
	const error = vi.spyOn(console, "error").mockImplementation(() => {});

	const usable = await prepareLocalCache("uid-b", { idb, storage });

	expect(usable).toBe(false);
	expect(map.get(CACHE_OWNER_KEY)).toBe("uid-a");
	error.mockRestore();
});

test("a first start marks the owner and wipes the leftovers of nobody", async () => {
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage, map } = fakeStorage();

	const usable = await prepareLocalCache("uid-a", { idb, storage });

	expect(usable).toBe(true);
	expect(deleted).toHaveLength(1);
	expect(map.get(CACHE_OWNER_KEY)).toBe("uid-a");
});

test("the same owner keeps the cache", async () => {
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });

	const usable = await prepareLocalCache("uid-a", { idb, storage });

	expect(usable).toBe(true);
	expect(deleted).toEqual([]);
});

test("another person signing in finds an empty cache", async () => {
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage, map } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });

	await prepareLocalCache("uid-b", { idb, storage });

	expect(deleted).toHaveLength(1);
	expect(map.get(CACHE_OWNER_KEY)).toBe("uid-b");
});

test("clearing closes Firestore first, drops the databases and forgets the owner", async () => {
	const order: string[] = [];
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage, map } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });

	await clearLocalCache({
		idb,
		storage,
		terminate: async () => {
			order.push(`terminate:${deleted.length}`);
		},
	});

	expect(order).toEqual(["terminate:0"]);
	expect(deleted).toHaveLength(1);
	expect(map.has(CACHE_OWNER_KEY)).toBe(false);
});

test("clearing without closing Firestore still drops the databases", async () => {
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage, map } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });

	await clearLocalCache({ idb, storage });

	expect(deleted).toHaveLength(1);
	expect(map.has(CACHE_OWNER_KEY)).toBe(false);
});

test("a failure while closing Firestore does not stop the databases and the owner from going", async () => {
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage, map } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });
	const error = vi.spyOn(console, "error").mockImplementation(() => {});

	await clearLocalCache({
		idb,
		storage,
		terminate: async () => {
			throw new Error("boom");
		},
	});

	expect(deleted).toHaveLength(1);
	expect(map.has(CACHE_OWNER_KEY)).toBe(false);
	error.mockRestore();
});

test("a browser that refuses to list databases cannot verify the wipe and does not throw", async () => {
	const idb = {
		databases: () => Promise.reject(new Error("denied")),
		deleteDatabase: vi.fn(),
	} as unknown as IDBFactory;

	await expect(wipeFirestoreDatabases(idb)).resolves.toBe(false);
});

test("a failure while clearing never throws, so signing out always goes on", async () => {
	const { idb } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage } = fakeStorage();
	const error = vi.spyOn(console, "error").mockImplementation(() => {});

	await expect(
		clearLocalCache({
			idb,
			storage,
			terminate: async () => {
				throw new Error("boom");
			},
		}),
	).resolves.toBeUndefined();
	error.mockRestore();
});

/** The few Firestore functions `openFirestore` calls, recorded. */
function fakeSdk(options: { initializeThrows?: boolean } = {}) {
	const calls: string[] = [];
	const sdk = {
		persistentMultipleTabManager: () => "multi-tab",
		persistentLocalCache: (settings: { tabManager: string }) => ({
			kind: "persistent",
			...settings,
		}),
		initializeFirestore: (
			_app: string,
			settings: { localCache?: unknown },
			databaseId: string,
		) => {
			calls.push(`initialize:${databaseId}:${JSON.stringify(settings)}`);
			if (options.initializeThrows) throw new Error("already initialised");
			return "initialized";
		},
		getFirestore: (_app: string, databaseId: string) => {
			calls.push(`get:${databaseId}`);
			return "existing";
		},
	};
	return { sdk, calls };
}

test("Firestore opens with a persistent cache shared by every tab", () => {
	const { sdk, calls } = fakeSdk();

	expect(openFirestore(sdk, "app", "planu", true, true)).toBe("initialized");
	expect(calls).toEqual([
		'initialize:planu:{"localCache":{"kind":"persistent","tabManager":"multi-tab"}}',
	]);
});

test("Firestore stays in memory when the copy cannot be used", () => {
	const { sdk, calls } = fakeSdk();

	openFirestore(sdk, "app", "planu", false, true);

	expect(calls).toEqual(["initialize:planu:{}"]);
});

test("Firestore stays in memory without IndexedDB", () => {
	const { sdk, calls } = fakeSdk();

	openFirestore(sdk, "app", "planu", true, false);

	expect(calls).toEqual(["initialize:planu:{}"]);
});

test("an instance that already exists is used when it cannot be initialised again", () => {
	const { sdk, calls } = fakeSdk({ initializeThrows: true });

	expect(openFirestore(sdk, "app", "planu", true, true)).toBe("existing");
	expect(calls.at(-1)).toBe("get:planu");
});

// Nothing here may wait for the browser forever: signing out and starting up
// both sit behind these steps.
test("un borrado que nunca responde no deja esperando: se da por no hecho", async () => {
	vi.useFakeTimers();
	const idb = {
		databases: async () => [{ name: "firestore/[DEFAULT]/planu-app/main" }],
		deleteDatabase: () => ({}),
	} as unknown as IDBFactory;

	const result = wipeFirestoreDatabases(idb);
	await vi.advanceTimersByTimeAsync(10_000);

	await expect(result).resolves.toBe(false);
	vi.useRealTimers();
});

test("si el navegador no llega a listar las bases, se da por no verificado", async () => {
	vi.useFakeTimers();
	const idb = {
		databases: () => new Promise(() => {}),
		deleteDatabase: vi.fn(),
	} as unknown as IDBFactory;

	const result = wipeFirestoreDatabases(idb);
	await vi.advanceTimersByTimeAsync(10_000);

	await expect(result).resolves.toBe(false);
	vi.useRealTimers();
});

test("cerrar Firestore sin respuesta no impide borrar la copia ni quitar el dueño", async () => {
	vi.useFakeTimers();
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage, map } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });

	const done = clearLocalCache({
		terminate: () => new Promise(() => {}),
		idb,
		storage,
	});
	await vi.advanceTimersByTimeAsync(10_000);
	await done;

	expect(deleted).toEqual(["firestore/[DEFAULT]/planu-app/main"]);
	expect(map.has(CACHE_OWNER_KEY)).toBe(false);
	vi.useRealTimers();
});

test("si cerrar Firestore lanza al instante, la copia se borra igualmente", async () => {
	const { idb, deleted } = fakeIdb(["firestore/[DEFAULT]/planu-app/main"]);
	const { storage } = fakeStorage({ [CACHE_OWNER_KEY]: "uid-a" });

	await clearLocalCache({
		terminate: () => {
			throw new Error("closed already");
		},
		idb,
		storage,
	});

	expect(deleted).toEqual(["firestore/[DEFAULT]/planu-app/main"]);
});

test("signing out drops the kept event covers", async () => {
	await caches.open(COVER_CACHE);
	await clearLocalCache({
		idb: undefined,
		storage: fakeStorage().storage,
	});
	expect(await caches.keys()).not.toContain(COVER_CACHE);
});

test("clearing covers never throws when the Cache API refuses", async () => {
	const covers = {
		delete: async () => {
			throw new Error("denied");
		},
	} as unknown as CacheStorage;
	await expect(
		clearLocalCache({ idb: undefined, storage: fakeStorage().storage, covers }),
	).resolves.toBeUndefined();
});

test("another person signing in does not find the previous person's covers", async () => {
	await caches.open(COVER_CACHE);
	const { storage } = fakeStorage({ [CACHE_OWNER_KEY]: "old" });
	await prepareLocalCache("new", { idb: undefined, storage });
	expect(await caches.keys()).not.toContain(COVER_CACHE);
});

test("the same person keeps the covers", async () => {
	await caches.open(COVER_CACHE);
	const { storage } = fakeStorage({ [CACHE_OWNER_KEY]: "me" });
	await prepareLocalCache("me", { idb: undefined, storage });
	expect(await caches.keys()).toContain(COVER_CACHE);
	await caches.delete(COVER_CACHE);
});

test("signing out drops an image that was shared and never picked up", async () => {
	await caches.open(SHARE_CACHE);
	await clearLocalCache({ idb: undefined, storage: fakeStorage().storage });
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("another person signing in does not find the previous person's shared image", async () => {
	await caches.open(SHARE_CACHE);
	const { storage } = fakeStorage({ [CACHE_OWNER_KEY]: "old" });
	await prepareLocalCache("new", { idb: undefined, storage });
	expect(await caches.keys()).not.toContain(SHARE_CACHE);
});

test("the same person signing in keeps the image they just shared", async () => {
	await caches.open(SHARE_CACHE);
	const { storage } = fakeStorage({ [CACHE_OWNER_KEY]: "me" });
	await prepareLocalCache("me", { idb: undefined, storage });
	expect(await caches.keys()).toContain(SHARE_CACHE);
	await caches.delete(SHARE_CACHE);
});
