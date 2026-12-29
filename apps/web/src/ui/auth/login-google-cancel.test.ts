import { afterEach, expect, test, vi } from "vitest";
import type { SessionPort } from "../../application/ports/session.js";
import { SessionError } from "../../domain/session-error.js";
import "./login-view.js";
import type { PlanuLoginView } from "./login-view.js";

afterEach(() => {
	document.body.replaceChildren();
	window.history.replaceState({}, "", "/");
});

async function mountWith(session: Partial<SessionPort>) {
	const el = document.createElement("planu-login-view");
	Object.assign(el, { session });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function googleButton(el: PlanuLoginView): HTMLElement {
	return el.shadowRoot?.querySelector(".providers wa-button") as HTMLElement;
}

function errorAlert(el: PlanuLoginView): Element | null {
	return (
		el.shadowRoot?.querySelector(
			'wa-callout[variant="danger"][role="alert"]',
		) ?? null
	);
}

/** Lets rejected promise handlers and Lit re-renders finish. */
async function settle(el: PlanuLoginView): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
	await el.updateComplete;
}

test("closing or cancelling the Google sign-in window shows no error on the sign-in screen", async () => {
	const signInWithGoogle = vi
		.fn()
		.mockRejectedValue(new SessionError("popup-closed"));
	const el = await mountWith({ signInWithGoogle });

	googleButton(el).click();
	await settle(el);

	expect(signInWithGoogle).toHaveBeenCalledOnce();
	expect(errorAlert(el)).toBeNull();
	expect(googleButton(el).hasAttribute("disabled")).toBe(false);
});

test("closing or cancelling the Google sign-in window shows no error on the sign-up screen", async () => {
	window.history.replaceState({}, "", "/?mode=signup");
	const signInWithGoogle = vi
		.fn()
		.mockRejectedValue(new SessionError("popup-closed"));
	const el = await mountWith({ signInWithGoogle });

	googleButton(el).click();
	await settle(el);

	expect(
		el.shadowRoot?.querySelector("wa-tab-group")?.getAttribute("active"),
	).toBe("signup");
	expect(signInWithGoogle).toHaveBeenCalledOnce();
	expect(errorAlert(el)).toBeNull();
	expect(googleButton(el).hasAttribute("disabled")).toBe(false);
});

test("closing the Google sign-in window clears an earlier error without showing a new one", async () => {
	const signInWithGoogle = vi
		.fn()
		.mockRejectedValueOnce(new SessionError("network-error"))
		.mockRejectedValueOnce(new SessionError("popup-closed"));
	const el = await mountWith({ signInWithGoogle });

	googleButton(el).click();
	await vi.waitFor(() =>
		expect(errorAlert(el)?.textContent?.trim()).toBe(
			"Network error. Check your connection.",
		),
	);

	googleButton(el).click();
	await settle(el);

	expect(signInWithGoogle).toHaveBeenCalledTimes(2);
	expect(errorAlert(el)).toBeNull();
	expect(googleButton(el).hasAttribute("disabled")).toBe(false);
});

test("other Google sign-in errors are still shown", async () => {
	const signInWithGoogle = vi
		.fn()
		.mockRejectedValueOnce(new SessionError("popup-blocked"))
		.mockRejectedValueOnce(new SessionError("network-error"));
	const el = await mountWith({ signInWithGoogle });

	googleButton(el).click();
	await vi.waitFor(() =>
		expect(errorAlert(el)?.textContent?.trim()).toBe(
			"Your browser blocked the sign-in window.",
		),
	);
	expect(googleButton(el).hasAttribute("disabled")).toBe(false);

	googleButton(el).click();
	await vi.waitFor(() =>
		expect(errorAlert(el)?.textContent?.trim()).toBe(
			"Network error. Check your connection.",
		),
	);
	expect(googleButton(el).hasAttribute("disabled")).toBe(false);
});
