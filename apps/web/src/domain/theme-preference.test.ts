import { afterEach, describe, expect, test } from "vitest";

type ThemeChoice = "auto" | "light" | "dark";

interface ThemeStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

interface ThemeStore {
	get(): ThemeChoice;
	set(choice: ThemeChoice): void;
}

interface ThemePreferenceModule {
	THEME_KEY: string;
	createThemeStore(storage: ThemeStorage | undefined): ThemeStore;
	appTheme(): ThemeStore;
}

function loadThemePreferenceModule(): Promise<ThemePreferenceModule> {
	const path = "./theme-preference.js";
	return import(/* @vite-ignore */ path).catch(
		() => ({}),
	) as Promise<ThemePreferenceModule>;
}

function fakeStorage(
	initial?: string,
	key = "planu-theme",
): ThemeStorage & { data: Map<string, string> } {
	const data = new Map<string, string>();
	if (initial !== undefined) data.set(key, initial);
	return {
		data,
		getItem: (k) => data.get(k) ?? null,
		setItem: (k, v) => void data.set(k, v),
		removeItem: (k) => void data.delete(k),
	};
}

afterEach(() => {
	localStorage.removeItem("planu-theme");
});

describe("theme preference store", () => {
	test('exports THEME_KEY as "planu-theme"', async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("THEME_KEY");
		const { THEME_KEY } = mod;

		expect(THEME_KEY).toBe("planu-theme");
	});

	test('empty storage defaults to "auto"', async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("createThemeStore");
		const { createThemeStore } = mod;

		const store = createThemeStore(fakeStorage());
		expect(store.get()).toBe("auto");
	});

	test('stores and reads back "light", "dark", and "auto" across store instances', async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("createThemeStore");
		const { createThemeStore, THEME_KEY } = mod;

		const storage = fakeStorage();
		const store = createThemeStore(storage);

		store.set("dark");
		expect(storage.data.get(THEME_KEY)).toBe("dark");
		expect(store.get()).toBe("dark");
		expect(createThemeStore(storage).get()).toBe("dark");

		store.set("light");
		expect(storage.data.get(THEME_KEY)).toBe("light");
		expect(store.get()).toBe("light");
		expect(createThemeStore(storage).get()).toBe("light");

		store.set("auto");
		expect(store.get()).toBe("auto");
		expect(createThemeStore(storage).get()).toBe("auto");
	});

	test.each(["", "system", "DARK", "Light", "null", "MARKER_UNKNOWN_THEME"])(
		'unknown stored value %j defaults to "auto"',
		async (raw) => {
			const mod = await loadThemePreferenceModule();
			expect(mod).toHaveProperty("createThemeStore");
			const { createThemeStore, THEME_KEY } = mod;

			const store = createThemeStore(fakeStorage(raw, THEME_KEY));
			expect(store.get()).toBe("auto");
		},
	);

	test("undefined storage keeps the choice in memory without throwing", async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("createThemeStore");
		const { createThemeStore } = mod;

		const store = createThemeStore(undefined);
		expect(store.get()).toBe("auto");
		expect(() => store.set("dark")).not.toThrow();
		expect(store.get()).toBe("dark");
		expect(() => store.set("light")).not.toThrow();
		expect(store.get()).toBe("light");
		expect(() => store.set("auto")).not.toThrow();
		expect(store.get()).toBe("auto");
	});

	test("storage that throws reads as auto and keeps writes in memory without throwing", async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("createThemeStore");
		const { createThemeStore } = mod;

		const broken: ThemeStorage = {
			getItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("quota");
			},
			removeItem: () => {
				throw new Error("denied");
			},
		};

		const store = createThemeStore(broken);
		expect(store.get()).toBe("auto");
		expect(() => store.set("dark")).not.toThrow();
		expect(store.get()).toBe("dark");
		expect(() => store.set("light")).not.toThrow();
		expect(store.get()).toBe("light");
	});

	test("a failed write overrides a stale persisted value in memory", async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("createThemeStore");
		const { createThemeStore } = mod;

		const readOnly: ThemeStorage = {
			getItem: () => "light",
			setItem: () => {
				throw new Error("quota");
			},
			removeItem: () => {
				throw new Error("denied");
			},
		};

		const store = createThemeStore(readOnly);
		expect(store.get()).toBe("light");
		expect(() => store.set("dark")).not.toThrow();
		expect(store.get()).toBe("dark");
	});

	test("once a write succeeds again, storage is updated for future reads", async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("createThemeStore");
		const { createThemeStore } = mod;

		const data = new Map<string, string>();
		let failWrites = true;
		const storage: ThemeStorage = {
			getItem: (k) => data.get(k) ?? null,
			setItem: (k, v) => {
				if (failWrites) throw new Error("quota");
				data.set(k, v);
			},
			removeItem: (k) => void data.delete(k),
		};

		const store = createThemeStore(storage);
		store.set("dark");
		expect(store.get()).toBe("dark");

		failWrites = false;
		store.set("light");
		expect(store.get()).toBe("light");
		expect(createThemeStore(storage).get()).toBe("light");
	});

	test("appTheme() returns a shared store backed by localStorage", async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("appTheme");
		const { appTheme, THEME_KEY } = mod;

		const first = appTheme();
		const second = appTheme();
		expect(first).toBe(second);

		first.set("dark");
		expect(localStorage.getItem(THEME_KEY)).toBe("dark");
		expect(second.get()).toBe("dark");

		first.set("auto");
		expect(second.get()).toBe("auto");
	});
});
