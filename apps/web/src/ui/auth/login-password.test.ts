import { afterEach, expect, test, vi } from "vitest";
import type { SessionPort } from "../../application/ports/session.js";
import "./login-view.js";
import type { PlanuLoginView } from "./login-view.js";

const MARKER_PASS = "MARKER_ENTRY_HU1208";

type Field = HTMLElement & {
	value: string;
	updateComplete: Promise<unknown>;
};

afterEach(() => {
	document.body.replaceChildren();
	window.history.replaceState({}, "", "/");
});

async function mountSignUp(session: Partial<SessionPort> = {}) {
	window.history.replaceState({}, "", "/?mode=signup");
	const el = document.createElement("planu-login-view") as PlanuLoginView;
	Object.assign(el, { session });
	document.body.append(el);
	await el.updateComplete;

	const root = el.shadowRoot as ShadowRoot;
	const form = root.querySelector(
		'wa-tab-panel[name="signup"] form',
	) as HTMLFormElement;
	const field = (name: string) => form.querySelector<Field>(`[name="${name}"]`);
	const fill = async (values: Record<string, string>) => {
		for (const [name, value] of Object.entries(values)) {
			const input = field(name);
			if (!input) throw new Error(`Missing field: ${name}`);
			input.value = value;
			await input.updateComplete;
		}
	};

	return { el, root, form, field, fill };
}

function nativeInput(field: Field): HTMLInputElement | null {
	return field.shadowRoot?.querySelector("input") ?? null;
}

/** Finds the password visibility toggle button inside the field. */
function passwordToggle(field: Field): HTMLElement | null {
	return (
		field.shadowRoot?.querySelector<HTMLElement>(
			'[part="password-toggle-button"]',
		) ?? field.querySelector<HTMLElement>("button, wa-button")
	);
}

test("sign-up form has no password confirmation field", async () => {
	const { form } = await mountSignUp();

	expect(form.querySelector('[name="confirmPassword"]')).toBeNull();
	const passwordFields = form.querySelectorAll('wa-input[type="password"]');
	expect(passwordFields).toHaveLength(1);
	expect(passwordFields[0]?.getAttribute("name")).toBe("password");
});

test("sign-up submits with only email and password", async () => {
	const signUp = vi.fn().mockResolvedValue(undefined);
	const { form, root, fill } = await mountSignUp({ signUp });
	await fill({ email: "a@example.com", password: MARKER_PASS });

	form.requestSubmit();

	await vi.waitFor(() => expect(signUp).toHaveBeenCalledOnce());
	expect(signUp).toHaveBeenCalledWith("a@example.com", MARKER_PASS);
	expect(root.querySelector('[role="alert"]')).toBeNull();
});

test("sign-up password starts hidden, can be shown, and can be hidden again", async () => {
	const { field } = await mountSignUp();
	const password = field("password");
	expect(password).not.toBeNull();
	if (!password) return;

	expect(nativeInput(password)?.type).toBe("password");

	const toggle = passwordToggle(password);
	expect(toggle).not.toBeNull();
	if (!toggle) return;

	toggle.click();
	await password.updateComplete;
	expect(nativeInput(password)?.type).toBe("text");

	toggle.click();
	await password.updateComplete;
	expect(nativeInput(password)?.type).toBe("password");
});

test("toggling sign-up password visibility preserves its value and does not submit", async () => {
	const signUp = vi.fn().mockResolvedValue(undefined);
	const { field, fill } = await mountSignUp({ signUp });
	await fill({ email: "a@example.com", password: MARKER_PASS });

	const password = field("password");
	expect(password).not.toBeNull();
	if (!password) return;

	const toggle = passwordToggle(password);
	expect(toggle).not.toBeNull();
	if (!toggle) return;

	toggle.click();
	await password.updateComplete;
	expect(nativeInput(password)?.type).toBe("text");
	expect(nativeInput(password)?.value).toBe(MARKER_PASS);
	expect(signUp).not.toHaveBeenCalled();

	toggle.click();
	await password.updateComplete;
	expect(nativeInput(password)?.type).toBe("password");
	expect(nativeInput(password)?.value).toBe(MARKER_PASS);
	expect(signUp).not.toHaveBeenCalled();
});

test("sign-up submits successfully while the password is shown", async () => {
	const signUp = vi.fn().mockResolvedValue(undefined);
	const { form, field, fill } = await mountSignUp({ signUp });
	await fill({ email: "a@example.com", password: MARKER_PASS });

	const password = field("password");
	expect(password).not.toBeNull();
	if (!password) return;

	const toggle = passwordToggle(password);
	expect(toggle).not.toBeNull();
	if (!toggle) return;

	toggle.click();
	await password.updateComplete;
	expect(nativeInput(password)?.type).toBe("text");

	form.requestSubmit();

	await vi.waitFor(() => expect(signUp).toHaveBeenCalledOnce());
	expect(signUp).toHaveBeenCalledWith("a@example.com", MARKER_PASS);
});
