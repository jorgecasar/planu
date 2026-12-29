import { expect, test } from "vitest";
import { DEFAULT_VIEW } from "../domain/view-mode.js";
import { readViewMode, writeViewMode } from "./view-preferences.js";

/** A fake `Storage`, to avoid stepping on the browser's `localStorage`. */
function fakeStorage(initial: Record<string, string> = {}): Storage {
	const data = new Map(Object.entries(initial));
	return {
		get length() {
			return data.size;
		},
		clear: () => data.clear(),
		getItem: (key: string) => data.get(key) ?? null,
		key: (index: number) => [...data.keys()][index] ?? null,
		removeItem: (key: string) => data.delete(key),
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
	} as Storage;
}

/** What a browser does with storage denied or the quota full. */
function hostileStorage(): Storage {
	return {
		get length(): number {
			throw new DOMException("denied", "SecurityError");
		},
		clear: () => {
			throw new DOMException("denied", "SecurityError");
		},
		getItem: () => {
			throw new DOMException("denied", "SecurityError");
		},
		key: () => {
			throw new DOMException("denied", "SecurityError");
		},
		removeItem: () => {
			throw new DOMException("denied", "SecurityError");
		},
		setItem: () => {
			throw new DOMException("quota", "QuotaExceededError");
		},
	} as unknown as Storage;
}

test("usa una clave con prefijo propio", () => {
	// The origin is shared with whatever gets deployed alongside: a bare
	// `view` key is a collision waiting to happen.
	const storage = fakeStorage();
	writeViewMode("calendar", storage);

	expect(storage.key(0)).toBe("planu.events.view");
});

test("la vista elegida se vuelve a leer", () => {
	// This is what makes it survive a reload: the view is read when the
	// component is constructed.
	const storage = fakeStorage();

	writeViewMode("calendar", storage);

	expect(readViewMode(storage)).toBe("calendar");
});

test("quien tenía agenda guardada ve las tarjetas", () => {
	const storage = fakeStorage({ "planu.events.view": "agenda" });

	expect(readViewMode(storage)).toBe(DEFAULT_VIEW);
});

test("sin nada guardado se ven las tarjetas", () => {
	expect(readViewMode(fakeStorage())).toBe(DEFAULT_VIEW);
});

test("una vista que no existe no deja la pantalla en blanco", () => {
	const storage = fakeStorage({ "planu.events.view": "kanban" });

	expect(readViewMode(storage)).toBe(DEFAULT_VIEW);
});

test("un almacenamiento denegado devuelve la vista por defecto sin lanzar", () => {
	expect(readViewMode(hostileStorage())).toBe(DEFAULT_VIEW);
	expect(() => writeViewMode("calendar", hostileStorage())).not.toThrow();
});

test("sin argumento la vista también sale del localStorage real", () => {
	// The other tests pass it a fake storage, so removing the
	// `?? localStorage` would leave the suite green while the view is never
	// actually remembered.
	localStorage.setItem("planu.events.view", "calendar");
	try {
		expect(readViewMode()).toBe("calendar");
	} finally {
		localStorage.removeItem("planu.events.view");
	}
});

test("sin argumento una preferencia guardada de agenda cae a tarjetas", () => {
	localStorage.setItem("planu.events.view", "agenda");
	try {
		expect(readViewMode()).toBe(DEFAULT_VIEW);
	} finally {
		localStorage.removeItem("planu.events.view");
	}
});
