/**
 * Theme chosen on this device. Pure: storage is injected. `public/theme.js`
 * reads the same key before the first paint.
 */

export type ThemeChoice = "auto" | "light" | "dark";

export const THEME_KEY = "planu-theme";

export interface ThemeStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export interface ThemeStore {
	get(): ThemeChoice;
	set(choice: ThemeChoice): void;
}

/** Anything that is not an explicit theme means following the system. */
export function parseThemeChoice(raw: unknown): ThemeChoice {
	return raw === "light" || raw === "dark" ? raw : "auto";
}

/**
 * `storage` may be `undefined` or throw (blocked storage, quota): the choice
 * then lives only in memory for this page.
 */
export function createThemeStore(
	storage: ThemeStorage | undefined,
): ThemeStore {
	let memory: ThemeChoice = "auto";
	// After a failed write, what storage still holds is stale.
	let unpersisted = false;

	return {
		get() {
			if (!storage || unpersisted) return memory;
			try {
				return parseThemeChoice(storage.getItem(THEME_KEY));
			} catch {
				// Unreadable storage: the in-memory choice is all there is.
				return memory;
			}
		},
		set(choice) {
			memory = choice;
			try {
				storage?.setItem(THEME_KEY, choice);
				unpersisted = false;
			} catch {
				// Not persisted: the in-memory choice overrides what storage holds.
				unpersisted = true;
			}
		},
	};
}

let shared: ThemeStore | undefined;

/** The app-wide store, backed by `localStorage`. Created on first use. */
export function appTheme(): ThemeStore {
	if (!shared) {
		let storage: ThemeStorage | undefined;
		try {
			// Merely reading `localStorage` can throw when storage is blocked.
			storage = localStorage;
		} catch {
			// Blocked storage: the choice lives in memory for this page.
			storage = undefined;
		}
		shared = createThemeStore(storage);
	}
	return shared;
}
