import type { LitElement } from "lit";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import { initLocale } from "../../i18n/localization.js";
import { signOutToLanding } from "../auth/landing-path.js";
import "./profile-view.js";
import type { PlanuProfileView } from "./profile-view.js";

type ThemeChoice = "auto" | "light" | "dark";

interface ThemePreferenceModule {
	THEME_KEY: string;
	appTheme(): { get(): ThemeChoice; set(choice: ThemeChoice): void };
}

function loadThemeRowModule(): Promise<{ loaded?: true }> {
	// A literal specifier resolves to the same module `profile-view` imports; an
	// ignored one would load it twice and define the element twice.
	return import("./theme-row.js")
		.then(() => ({ loaded: true as const }))
		.catch(() => ({}));
}

function loadThemePreferenceModule(): Promise<ThemePreferenceModule> {
	const path = "../../domain/theme-preference.js";
	return import(/* @vite-ignore */ path).catch(
		() => ({}),
	) as Promise<ThemePreferenceModule>;
}

const VERIFIED_USER: SessionUser = {
	uid: "MARKER_UID_HU1452_V",
	email: "marker-hu1452-v@example.invalid",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const UNVERIFIED_USER: SessionUser = {
	uid: "MARKER_UID_HU1452_U",
	email: "marker-hu1452-u@example.invalid",
	displayName: "Ana",
	photoURL: null,
	emailVerified: false,
	provider: "password",
};

function fakeSession() {
	return {
		signIn: vi.fn().mockResolvedValue(undefined),
		signUp: vi.fn().mockResolvedValue(undefined),
		signInWithGoogle: vi.fn().mockResolvedValue(undefined),
		signOut: vi.fn().mockResolvedValue(undefined),
		sendVerificationEmail: vi.fn().mockResolvedValue(undefined),
		sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined),
		refreshEmailVerification: vi.fn().mockResolvedValue(null),
		reauthenticate: vi.fn().mockResolvedValue(undefined),
		deleteAccount: vi.fn().mockResolvedValue(undefined),
		changeEmail: vi.fn().mockResolvedValue(undefined),
		updateDisplayName: vi.fn().mockResolvedValue(VERIFIED_USER),
	};
}

async function mountThemeRow(): Promise<LitElement> {
	const el = document.createElement("planu-theme-row") as LitElement;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

async function mountProfileView(user: SessionUser): Promise<PlanuProfileView> {
	const el = document.createElement("planu-profile-view") as PlanuProfileView;
	Object.assign(el, { user, session: fakeSession() });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

type ThemeControl = LitElement & { value?: string; label?: string };

function findControl(row: LitElement): ThemeControl | null {
	return (
		row.shadowRoot?.querySelector<ThemeControl>("wa-select, wa-radio-group") ??
		null
	);
}

function readLabel(row: LitElement, control: ThemeControl): string {
	const slotLabel = control
		.querySelector('[slot="label"]')
		?.textContent?.trim();
	const raw =
		control.getAttribute("label") ??
		control.label ??
		slotLabel ??
		control.getAttribute("aria-label") ??
		row.shadowRoot?.querySelector("label")?.textContent ??
		"";
	return raw.trim();
}

function readOptions(control: ThemeControl): Array<{
	value: string | null;
	text: string;
}> {
	return [...control.querySelectorAll<HTMLElement>("wa-option, wa-radio")].map(
		(opt) => ({
			value: opt.getAttribute("value"),
			text: opt.textContent?.trim() ?? "",
		}),
	);
}

async function selectTheme(
	row: LitElement,
	choice: ThemeChoice,
): Promise<void> {
	const root = row.shadowRoot;
	if (!root) throw new Error("planu-theme-row has no shadowRoot");

	const radio = root.querySelector<LitElement>(`wa-radio[value="${choice}"]`);
	if (radio) {
		radio.click();
		await radio.closest<LitElement>("wa-radio-group")?.updateComplete;
		await radio.updateComplete;
		await row.updateComplete;
		return;
	}

	const select = root.querySelector<LitElement & { value: string }>(
		"wa-select",
	);
	if (!select) {
		throw new Error("No wa-select or wa-radio-group found in planu-theme-row");
	}
	select.value = choice;
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await select.updateComplete;
	await row.updateComplete;
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
	localStorage.removeItem("planu-theme");
});

describe("planu-theme-row", () => {
	test('renders a labelled "Theme" control with "Automatic", "Light", "Dark", initial value "auto", and no Save button', async () => {
		const rowMod = await loadThemeRowModule();
		expect(rowMod).toHaveProperty("loaded", true);

		const row = await mountThemeRow();
		const control = findControl(row);
		expect(control).not.toBeNull();
		if (!control) return;

		expect(readLabel(row, control)).toBe("Theme");
		expect(readOptions(control)).toEqual([
			{ value: "auto", text: "Automatic" },
			{ value: "light", text: "Light" },
			{ value: "dark", text: "Dark" },
		]);
		expect(control.value).toBe("auto");

		const buttons = [
			...(row.shadowRoot?.querySelectorAll("button, wa-button") ?? []),
		].map((b) => b.textContent?.trim() ?? "");
		expect(buttons.some((text) => /save|guardar/i.test(text))).toBe(false);
	});

	test("reflects the choice already stored in localStorage", async () => {
		const rowMod = await loadThemeRowModule();
		expect(rowMod).toHaveProperty("loaded", true);
		localStorage.setItem("planu-theme", "dark");

		const row = await mountThemeRow();
		const control = findControl(row);
		expect(control).not.toBeNull();
		expect(control?.value).toBe("dark");
	});

	test('changing the option persists it and dispatches "planu-theme" on window immediately', async () => {
		const rowMod = await loadThemeRowModule();
		expect(rowMod).toHaveProperty("loaded", true);

		const received: unknown[] = [];
		const onTheme = (event: Event) => {
			received.push((event as CustomEvent).detail);
		};
		window.addEventListener("planu-theme", onTheme);

		try {
			const row = await mountThemeRow();
			const control = findControl(row);
			expect(control).not.toBeNull();
			if (!control) return;

			await selectTheme(row, "dark");
			expect(localStorage.getItem("planu-theme")).toBe("dark");
			expect(control.value).toBe("dark");
			expect(received.at(-1)).toBe("dark");

			await selectTheme(row, "light");
			expect(localStorage.getItem("planu-theme")).toBe("light");
			expect(control.value).toBe("light");
			expect(received.at(-1)).toBe("light");

			await selectTheme(row, "auto");
			expect(localStorage.getItem("planu-theme")).toBe("auto");
			expect(control.value).toBe("auto");
			expect(received.at(-1)).toBe("auto");
		} finally {
			window.removeEventListener("planu-theme", onTheme);
		}
	});

	test("works during the visit without throwing when storage is blocked", async () => {
		const rowMod = await loadThemeRowModule();
		expect(rowMod).toHaveProperty("loaded", true);
		const prefMod = await loadThemePreferenceModule();
		expect(prefMod).toHaveProperty("appTheme");
		const { appTheme } = prefMod;

		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("storage blocked");
		});
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("storage blocked");
		});

		const received: unknown[] = [];
		const onTheme = (event: Event) => {
			received.push((event as CustomEvent).detail);
		};
		window.addEventListener("planu-theme", onTheme);

		try {
			const row = await mountThemeRow();
			const control = findControl(row);
			expect(control).not.toBeNull();
			if (!control) return;

			expect(control.value).toBe("auto");

			await selectTheme(row, "dark");
			expect(control.value).toBe("dark");
			expect(received.at(-1)).toBe("dark");
		} finally {
			window.removeEventListener("planu-theme", onTheme);
			vi.restoreAllMocks();
			appTheme().set("auto");
			localStorage.removeItem("planu-theme");
		}
	});
});

describe("planu-profile-view theme integration", () => {
	test("renders <planu-theme-row> inside the settings list for both verified and unverified users", async () => {
		const verified = await mountProfileView(VERIFIED_USER);
		const verifiedRow = verified.shadowRoot?.querySelector(
			"ul[data-settings] > li planu-theme-row",
		);
		expect(verifiedRow).not.toBeNull();

		const unverified = await mountProfileView(UNVERIFIED_USER);
		const unverifiedRow = unverified.shadowRoot?.querySelector(
			"ul[data-settings] > li planu-theme-row",
		);
		expect(unverifiedRow).not.toBeNull();
	});

	test("signing out preserves the stored theme choice on the device", async () => {
		const mod = await loadThemePreferenceModule();
		expect(mod).toHaveProperty("appTheme");
		const { appTheme, THEME_KEY } = mod;

		appTheme().set("dark");
		await signOutToLanding(fakeSession(), "en", vi.fn());

		expect(localStorage.getItem(THEME_KEY)).toBe("dark");
		expect(appTheme().get()).toBe("dark");
	});
});

describe("planu-theme-row Spanish translations", () => {
	test('translates label and options to "Tema", "Automático", "Claro", "Oscuro" in Spanish', async () => {
		const rowMod = await loadThemeRowModule();
		expect(rowMod).toHaveProperty("loaded", true);

		vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
		expect(await initLocale()).toBe("es");

		const row = await mountThemeRow();
		const control = findControl(row);
		expect(control).not.toBeNull();
		if (!control) return;

		expect(readLabel(row, control)).toBe("Tema");
		expect(readOptions(control)).toEqual([
			{ value: "auto", text: "Automático" },
			{ value: "light", text: "Claro" },
			{ value: "dark", text: "Oscuro" },
		]);
	});
});
