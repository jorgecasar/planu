import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type {
	SessionPort,
	SessionUser,
} from "../../application/ports/session.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import { busyGuard } from "../../domain/busy-guard.js";
import "./display-name-form.js";

const USER = {
	uid: "u1",
	email: "ana@example.com",
	displayName: "Ana",
} as SessionUser;

afterEach(() => {
	document.body.replaceChildren();
});

async function mount(session: Partial<SessionPort>, sharing: object = {}) {
	const el = document.createElement("planu-display-name-form");
	Object.assign(el, { user: USER, session, sharing });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

async function submit(
	el: HTMLElementTagNameMap["planu-display-name-form"],
	name: string,
) {
	const input = el.querySelector<HTMLInputElement>("wa-input");
	if (!input) throw new Error("No display name field");
	input.value = name;
	input.dispatchEvent(new Event("input"));
	await el.updateComplete;
	el.querySelector("form")?.requestSubmit();
}

async function changeTo(
	el: HTMLElementTagNameMap["planu-display-name-form"],
	name: string,
) {
	const input = el.querySelector<HTMLInputElement>("wa-input");
	if (!input) throw new Error("No display name field");
	input.value = name;
	input.dispatchEvent(new Event("input"));
	await el.updateComplete;
	input.dispatchEvent(new Event("change", { bubbles: true }));
	await el.updateComplete;
}

test("renders no submit button", async () => {
	const el = await mount({});

	expect(
		el.querySelector(
			'wa-button[type="submit"], button[type="submit"], wa-button',
		),
	).toBeNull();
});

test("saves through both ports, announces it and fires display-name-updated", async () => {
	const renamed = { ...USER, displayName: "Ana Maria" };
	const updateDisplayName = vi.fn().mockResolvedValue(renamed);
	const publishDirectoryEntry = vi.fn().mockResolvedValue(undefined);
	const el = await mount({ updateDisplayName }, {
		publishDirectoryEntry,
	} as Partial<SharingPort>);
	const updated = vi.fn();
	el.addEventListener("display-name-updated", updated);

	await submit(el, "Ana Maria");

	await vi.waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
	expect(updateDisplayName).toHaveBeenCalledWith("Ana Maria");
	expect(publishDirectoryEntry).toHaveBeenCalledWith(renamed);
	const event: CustomEvent<SessionUser> = updated.mock.calls[0]?.[0];
	expect(event.detail).toBe(renamed);
	await el.updateComplete;
	expect(el.querySelector('[role="status"]')?.textContent?.trim()).toBe(
		"Saved.",
	);
});

test("saves on change when the value changed and is valid, confirming Saved. next to the field", async () => {
	const renamed = { ...USER, displayName: "Ana Maria" };
	const updateDisplayName = vi.fn().mockResolvedValue(renamed);
	const publishDirectoryEntry = vi.fn().mockResolvedValue(undefined);
	const el = await mount({ updateDisplayName }, {
		publishDirectoryEntry,
	} as Partial<SharingPort>);
	const updated = vi.fn();
	el.addEventListener("display-name-updated", updated);

	await changeTo(el, "Ana Maria");

	await vi.waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
	expect(updateDisplayName).toHaveBeenCalledWith("Ana Maria");
	expect(publishDirectoryEntry).toHaveBeenCalledWith(renamed);
	await el.updateComplete;
	expect(el.querySelector('[role="status"]')?.textContent?.trim()).toBe(
		"Saved.",
	);
});

test("does not save on change or submit when the value is unchanged", async () => {
	const updateDisplayName = vi.fn();
	const publishDirectoryEntry = vi.fn();
	const el = await mount({ updateDisplayName }, {
		publishDirectoryEntry,
	} as Partial<SharingPort>);

	const input = el.querySelector<HTMLInputElement>("wa-input");
	if (!input) throw new Error("No display name field");
	input.dispatchEvent(new Event("change", { bubbles: true }));
	await el.updateComplete;
	el.querySelector("form")?.requestSubmit();
	await el.updateComplete;

	expect(updateDisplayName).not.toHaveBeenCalled();
	expect(publishDirectoryEntry).not.toHaveBeenCalled();
	expect(el.querySelector('[role="status"]')?.textContent?.trim() ?? "").toBe(
		"",
	);
});

test("an empty name shows the validation message and calls nothing", async () => {
	const updateDisplayName = vi.fn();
	const el = await mount({ updateDisplayName });

	await submit(el, "   ");

	await vi.waitFor(() =>
		expect(
			el
				.querySelector('[role="alert"], [aria-live="assertive"]')
				?.textContent?.trim(),
		).not.toBe(""),
	);
	expect(updateDisplayName).not.toHaveBeenCalled();
});

test("does not save on change when the value is invalid and shows the error next to the field", async () => {
	const updateDisplayName = vi.fn();
	const el = await mount({ updateDisplayName });

	await changeTo(el, "   ");

	await vi.waitFor(() =>
		expect(
			el
				.querySelector('[role="alert"], [aria-live="assertive"]')
				?.textContent?.trim(),
		).not.toBe(""),
	);
	expect(updateDisplayName).not.toHaveBeenCalled();
	expect(el.querySelector('[role="status"]')?.textContent?.trim() ?? "").toBe(
		"",
	);
});

/** Types as a person does, so Enter and leaving the field fire real events. */
async function retype(el: Element, value: string) {
	const input = el.querySelector<HTMLInputElement>("wa-input");
	if (!input) throw new Error("No display name field");
	await userEvent.click(input);
	await userEvent.keyboard("{Control>}a{/Control}{Meta>}a{/Meta}");
	await userEvent.keyboard(value);
}

test("one press of Enter tries to save once, even when it fails", async () => {
	const updateDisplayName = vi.fn().mockRejectedValue(new Error("offline"));
	const el = await mount({ updateDisplayName });

	await retype(el, "Ana Maria");
	await userEvent.keyboard("{Enter}");

	await vi.waitFor(() => expect(updateDisplayName).toHaveBeenCalled());
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(updateDisplayName).toHaveBeenCalledTimes(1);
});

test("leaving the field again retries a save that failed", async () => {
	const updateDisplayName = vi.fn().mockRejectedValue(new Error("offline"));
	const el = await mount({ updateDisplayName });

	await retype(el, "Ana Maria");
	await userEvent.tab();
	await vi.waitFor(() => expect(updateDisplayName).toHaveBeenCalledTimes(1));
	await new Promise((resolve) => setTimeout(resolve, 50));

	const input = el.querySelector<HTMLInputElement>("wa-input");
	if (!input) throw new Error("No display name field");
	await userEvent.click(input);
	await userEvent.tab();

	await vi.waitFor(() => expect(updateDisplayName).toHaveBeenCalledTimes(2));
});

test("holds busyGuard while the display name has unsaved input and releases on save or disconnect", async () => {
	const renamed = { ...USER, displayName: "Ana Maria" };
	const el = await mount(
		{ updateDisplayName: vi.fn().mockResolvedValue(renamed) },
		{
			publishDirectoryEntry: vi.fn().mockResolvedValue(undefined),
		} as Partial<SharingPort>,
	);
	try {
		expect(busyGuard.isBusy()).toBe(false);

		const input = el.querySelector<HTMLInputElement>("wa-input");
		if (!input) throw new Error("No display name field");
		input.value = "Ana Maria";
		input.dispatchEvent(new Event("input"));
		await el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		el.querySelector("form")?.requestSubmit();
		await vi.waitFor(() => expect(busyGuard.isBusy()).toBe(false));

		input.value = "Ana Beatriz";
		input.dispatchEvent(new Event("input"));
		await el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		el.remove();
		expect(busyGuard.isBusy()).toBe(false);
	} finally {
		el.remove();
	}
});
