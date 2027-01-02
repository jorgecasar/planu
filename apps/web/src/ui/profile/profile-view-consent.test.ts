import { afterEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import { type ConsentStore, createConsentStore } from "../../domain/consent.js";
import "./profile-view.js";
import type { PlanuProfileView } from "./profile-view.js";

const memoryStorage = () => {
	const data = new Map<string, string>();
	return {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v),
		removeItem: (k: string) => void data.delete(k),
	};
};

const consentStore = (decision?: "granted" | "denied"): ConsentStore => {
	const store = createConsentStore(memoryStorage());
	if (decision) store.set(decision);
	return store;
};

const USER: SessionUser = {
	uid: "u1",
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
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
		updateDisplayName: vi.fn().mockResolvedValue(USER),
	};
}

async function mount(store: ConsentStore): Promise<PlanuProfileView> {
	const el = document.createElement("planu-profile-view") as PlanuProfileView;
	Object.assign(el, { user: USER, session: fakeSession(), consent: store });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

function checkbox(el: PlanuProfileView): HTMLElement {
	const found = el.shadowRoot?.querySelector<HTMLElement>("wa-checkbox");
	if (!found) throw new Error("No reports checkbox");
	return found;
}

function isChecked(el: PlanuProfileView): boolean {
	return Boolean((checkbox(el) as unknown as { checked: boolean }).checked);
}

async function tick(el: PlanuProfileView): Promise<void> {
	const cb = checkbox(el);
	const input = cb.shadowRoot?.querySelector<HTMLInputElement>(
		'input[type="checkbox"]',
	);
	if (!input) throw new Error("No checkbox input");
	input.click();
	await el.updateComplete;
}

function link(
	el: PlanuProfileView,
	text: string,
): HTMLAnchorElement | undefined {
	return [
		...(el.shadowRoot?.querySelectorAll<HTMLAnchorElement>("a") ?? []),
	].find((a) => a.textContent?.trim() === text);
}

function button(el: PlanuProfileView, label: string): HTMLElement | undefined {
	return [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	].find((b) => b.textContent?.trim() === label);
}

function shadowDescendants(el: PlanuProfileView): Node[] {
	const out: Node[] = [];
	const root = el.shadowRoot;
	if (!root) return out;
	const walk = (n: Node): void => {
		for (const child of n.childNodes) {
			out.push(child);
			walk(child);
		}
	};
	walk(root);
	return out;
}

function positionOf(el: PlanuProfileView) {
	const nodes = shadowDescendants(el);
	return (node: Node | null | undefined): number => {
		if (node === null || node === undefined) return -1;
		return nodes.indexOf(node);
	};
}

test('the "Error and usage reports" row exists with a checkbox', async () => {
	const el = await mount(consentStore("denied"));

	const text = el.shadowRoot?.textContent ?? "";
	expect(text).toContain("Error and usage reports");
	expect(checkbox(el)).not.toBeNull();
});

test("the checkbox is checked when the stored answer is granted", async () => {
	const el = await mount(consentStore("granted"));
	expect(isChecked(el)).toBe(true);
});

test("the checkbox is unchecked when the stored answer is denied", async () => {
	const el = await mount(consentStore("denied"));
	expect(isChecked(el)).toBe(false);
});

test("ticking the checkbox stores granted in the consent store", async () => {
	const store = consentStore("denied");
	const el = await mount(store);
	expect(isChecked(el)).toBe(false);

	await tick(el);
	expect(store.get()).toBe("granted");
	expect(isChecked(el)).toBe(true);
});

test("unticking the checkbox stores denied in the consent store", async () => {
	const store = consentStore("granted");
	const el = await mount(store);
	expect(isChecked(el)).toBe(true);

	await tick(el);
	expect(store.get()).toBe("denied");
	expect(isChecked(el)).toBe(false);
});

test("an answer given while the page is open updates the checkbox", async () => {
	const store = consentStore("denied");
	const el = await mount(store);
	expect(isChecked(el)).toBe(false);

	store.set("granted");
	await el.updateComplete;
	expect(isChecked(el)).toBe(true);
	expect(store.get()).toBe("granted");

	store.set("denied");
	await el.updateComplete;
	expect(isChecked(el)).toBe(false);
	expect(store.get()).toBe("denied");
});

test("order: notifications, reports row, download my data, privacy and terms; delete account separate at the end", async () => {
	const el = await mount(consentStore("granted"));
	const at = positionOf(el);

	const notifications = link(el, "Notifications");
	const reportsRow = checkbox(el);
	const download = el.shadowRoot?.querySelector("planu-export-data-button");
	const privacy = link(el, "Privacy");
	const terms = link(el, "Terms");
	const separator = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			"span[aria-hidden='true']",
		) ?? []),
	].find((s) => s.textContent?.trim() === "·");
	const deleteAccount = button(el, "Delete account");

	expect(notifications).not.toBeNull();
	expect(reportsRow).not.toBeNull();
	expect(download).not.toBeNull();
	expect(privacy).not.toBeNull();
	expect(terms).not.toBeNull();
	expect(separator).not.toBeNull();
	expect(deleteAccount).not.toBeNull();

	expect(privacy?.getAttribute("href")).toMatch(/\/privacy\.html$/);
	expect(terms?.getAttribute("href")).toMatch(/\/terms\.html$/);
	expect(separator?.getAttribute("aria-hidden")).toBe("true");

	expect(at(notifications)).toBeGreaterThanOrEqual(0);
	expect(at(reportsRow)).toBeGreaterThan(at(notifications));
	expect(at(download)).toBeGreaterThan(at(reportsRow));
	expect(at(privacy)).toBeGreaterThan(at(download));
	expect(at(separator)).toBeGreaterThan(at(privacy));
	expect(at(terms)).toBeGreaterThan(at(separator));
	expect(at(deleteAccount)).toBeGreaterThan(at(terms));
});
