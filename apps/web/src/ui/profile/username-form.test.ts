import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { busyGuard } from "../../domain/busy-guard.js";

type UsernameClaim =
	| { kind: "ok"; username: string }
	| { kind: "taken" }
	| { kind: "daily-limit" };

type UsernamePort = {
	readUsername: () => Promise<string>;
	claimUsername: (username: string) => Promise<UsernameClaim>;
};

const MODULE = "./username-form.js";

/**
 * Carga el componente dentro de una aserción: si el módulo aún no existe (o
 * falla al cargarse), cada caso falla por aserción y el archivo mismo es el
 * que se carga. Nunca se importa estáticamente ni en un hook.
 */
async function loadForm(): Promise<void> {
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toBeDefined();
}

function fakePort(overrides: Partial<UsernamePort> = {}): UsernamePort {
	return {
		readUsername: vi.fn().mockResolvedValue("ana"),
		claimUsername: vi.fn().mockResolvedValue({ kind: "ok", username: "ana" }),
		...overrides,
	};
}

type Mountable = HTMLElement & {
	username?: UsernamePort;
	updateComplete: Promise<unknown>;
};

async function mount(port: UsernamePort = fakePort()): Promise<Mountable> {
	document.body.replaceChildren();
	vi.restoreAllMocks();
	await loadForm();
	const el = document.createElement("planu-username-form") as Mountable;
	Object.assign(el, { username: port });
	document.body.append(el);
	await el.updateComplete;
	await vi.waitFor(() => {
		if (usernameInput(el).value !== "ana") {
			throw new Error("username not loaded yet");
		}
	});
	return el;
}

function usernameInput(el: Mountable): HTMLElement & { value: string } {
	const input = el.querySelector("wa-input") as
		| (HTMLElement & { value: string })
		| null;
	if (!input) throw new Error("No username field");
	return input;
}

function formOf(el: Mountable): HTMLFormElement {
	const form = el.querySelector("form");
	if (!form) throw new Error("No form");
	return form as HTMLFormElement;
}

function errorOf(el: Mountable): Element | null {
	return el.querySelector('[role="alert"]');
}

function statusOf(el: Mountable): Element | null {
	return el.querySelector('[role="status"]');
}

function saveButton(el: Mountable): Element | null {
	return el.querySelector('wa-button, button[type="submit"]');
}

async function typeAndSubmit(el: Mountable, value: string): Promise<void> {
	usernameInput(el).value = value;
	usernameInput(el).dispatchEvent(new Event("input"));
	await el.updateComplete;
	formOf(el).requestSubmit();
	await el.updateComplete;
}

async function typeAndChange(el: Mountable, value: string): Promise<void> {
	usernameInput(el).value = value;
	usernameInput(el).dispatchEvent(new Event("input"));
	await el.updateComplete;
	usernameInput(el).dispatchEvent(new Event("change", { bubbles: true }));
	await el.updateComplete;
}

test("registra el formulario de nombre de usuario", async () => {
	await import(/* @vite-ignore */ MODULE).catch(() => undefined);
	expect(customElements.get("planu-username-form")).toBeDefined();
});

test("muestra el nombre de usuario actual en un campo etiquetado sin botón de guardar", async () => {
	const port = fakePort();
	const el = await mount(port);

	expect(port.readUsername).toHaveBeenCalledTimes(1);
	expect(usernameInput(el).value).toBe("ana");
	expect(saveButton(el)).toBeNull();
});

test.each<[string, string]>([
	["", "too-short"],
	["ab", "too-short"],
	["a".repeat(31), "too-long"],
	["ana@x", "invalid-characters"],
	["ana x", "invalid-characters"],
	[".ana", "leading-separator"],
	["ana.", "trailing-separator"],
	["an..a", "consecutive-separators"],
	["admin", "reserved-name"],
	["ADMIN", "reserved-name"],
])(
	"un nombre %s (%s) no es válido: se explica junto al campo y no se llama al puerto",
	async (value, _reason) => {
		const port = fakePort();
		const el = await mount(port);

		await typeAndSubmit(el, value);

		expect(port.claimUsername).not.toHaveBeenCalled();
		const error = errorOf(el);
		expect(error).not.toBeNull();
		expect((error?.textContent ?? "").trim()).not.toBe("");
		expect(usernameInput(el).value).toBe(value);
	},
);

test("un nombre ocupado se explica junto al campo y se conserva lo escrito", async () => {
	const port = fakePort({
		claimUsername: vi.fn().mockResolvedValue({ kind: "taken" }),
	});
	const el = await mount(port);

	await typeAndSubmit(el, "Anita");

	expect(port.claimUsername).toHaveBeenCalledTimes(1);
	expect(port.claimUsername).toHaveBeenCalledWith("Anita");
	expect(usernameInput(el).value).toBe("Anita");
	const error = errorOf(el);
	expect(error).not.toBeNull();
	expect((error?.textContent ?? "").trim()).toBe(
		"This username is already taken.",
	);
	expect(statusOf(el)).toBeNull();
	expect(saveButton(el)).toBeNull();
});

test("el tope diario se explica junto al campo y se conserva lo escrito", async () => {
	const port = fakePort({
		claimUsername: vi.fn().mockResolvedValue({ kind: "daily-limit" }),
	});
	const el = await mount(port);

	await typeAndSubmit(el, "Anita");

	expect(port.claimUsername).toHaveBeenCalledTimes(1);
	expect(usernameInput(el).value).toBe("Anita");
	const error = errorOf(el);
	expect(error).not.toBeNull();
	expect((error?.textContent ?? "").trim()).toBe(
		"You have reached the daily limit for changing your username.",
	);
	expect(statusOf(el)).toBeNull();
	expect(saveButton(el)).toBeNull();
});

test("el éxito se confirma y se muestra el nombre de usuario en minúsculas", async () => {
	const port = fakePort({
		claimUsername: vi.fn().mockResolvedValue({ kind: "ok", username: "anita" }),
	});
	const el = await mount(port);

	await typeAndSubmit(el, "Anita");

	expect(port.claimUsername).toHaveBeenCalledTimes(1);
	expect(port.claimUsername).toHaveBeenCalledWith("Anita");
	expect(usernameInput(el).value).toBe("anita");
	expect((statusOf(el)?.textContent ?? "").trim()).toBe("Username saved.");
	expect(errorOf(el)).toBeNull();
	expect(saveButton(el)).toBeNull();
});

test("salir del campo tras cambiarlo a un nombre válido lo guarda y confirma Username saved.", async () => {
	const port = fakePort({
		claimUsername: vi.fn().mockResolvedValue({ kind: "ok", username: "anita" }),
	});
	const el = await mount(port);

	await typeAndChange(el, "anita");

	await vi.waitFor(() => expect(port.claimUsername).toHaveBeenCalledTimes(1));
	expect(port.claimUsername).toHaveBeenCalledWith("anita");
	await el.updateComplete;
	expect(usernameInput(el).value).toBe("anita");
	expect((statusOf(el)?.textContent ?? "").trim()).toBe("Username saved.");
	expect(errorOf(el)).toBeNull();
});

test("salir del campo sin cambios nunca llama a claimUsername", async () => {
	const port = fakePort();
	const el = await mount(port);

	usernameInput(el).dispatchEvent(new Event("change", { bubbles: true }));
	await el.updateComplete;

	await typeAndChange(el, "ana");
	formOf(el).requestSubmit();
	await el.updateComplete;

	expect(port.claimUsername).not.toHaveBeenCalled();
	expect(statusOf(el)).toBeNull();
	expect(errorOf(el)).toBeNull();
});

test("salir del campo con un valor no válido nunca llama a claimUsername y muestra el error", async () => {
	const port = fakePort();
	const el = await mount(port);

	await typeAndChange(el, "ab");

	expect(port.claimUsername).not.toHaveBeenCalled();
	const error = errorOf(el);
	expect(error).not.toBeNull();
	expect((error?.textContent ?? "").trim()).not.toBe("");
	expect(statusOf(el)).toBeNull();
});

test("una reclamación rechazada muestra un error genérico y nunca se queda ocupada", async () => {
	const port = fakePort({
		claimUsername: vi.fn().mockRejectedValue(new Error("boom")),
	});
	const el = await mount(port);

	await typeAndSubmit(el, "Anita");

	await vi.waitFor(() => {
		const error = errorOf(el);
		if (!(error?.textContent ?? "").trim()) {
			throw new Error("no error yet");
		}
	});

	expect((errorOf(el)?.textContent ?? "").trim()).toBe(
		"Something went wrong. Please try again.",
	);
	expect(usernameInput(el).value).toBe("Anita");
	expect(saveButton(el)).toBeNull();
	expect(port.claimUsername).toHaveBeenCalledTimes(1);
});

/** Types as a person does, so Enter and leaving the field fire real events. */
async function retype(el: Mountable, value: string): Promise<void> {
	await userEvent.click(usernameInput(el));
	await userEvent.keyboard("{Control>}a{/Control}{Meta>}a{/Meta}");
	await userEvent.keyboard(value);
}

test("one press of Enter tries to save once, even when it fails", async () => {
	const claimUsername = vi.fn().mockRejectedValue(new Error("offline"));
	const el = await mount(fakePort({ claimUsername }));

	await retype(el, "anita");
	await userEvent.keyboard("{Enter}");

	await vi.waitFor(() => expect(errorOf(el)).not.toBeNull());
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(claimUsername).toHaveBeenCalledTimes(1);
});

test("leaving the field again retries a save that failed", async () => {
	const claimUsername = vi.fn().mockRejectedValue(new Error("offline"));
	const el = await mount(fakePort({ claimUsername }));

	await retype(el, "anita");
	await userEvent.tab();
	await vi.waitFor(() => expect(claimUsername).toHaveBeenCalledTimes(1));
	await vi.waitFor(() => expect(errorOf(el)).not.toBeNull());

	await userEvent.click(usernameInput(el));
	await userEvent.tab();

	await vi.waitFor(() => expect(claimUsername).toHaveBeenCalledTimes(2));
});

test("retrying with Enter is not repeated on the way out of the same visit", async () => {
	const claimUsername = vi.fn().mockRejectedValue(new Error("offline"));
	const el = await mount(fakePort({ claimUsername }));

	await retype(el, "anita");
	await userEvent.tab();
	await vi.waitFor(() => expect(errorOf(el)).not.toBeNull());
	await userEvent.click(usernameInput(el));
	await userEvent.keyboard("{Enter}");
	await vi.waitFor(() => expect(claimUsername).toHaveBeenCalledTimes(2));
	await vi.waitFor(() => expect(errorOf(el)).not.toBeNull());
	await userEvent.tab();
	await new Promise((resolve) => setTimeout(resolve, 100));

	expect(claimUsername).toHaveBeenCalledTimes(2);
});

test("leaving the field again does not repeat a refused username", async () => {
	const claimUsername = vi.fn().mockResolvedValue({ kind: "taken" });
	const el = await mount(fakePort({ claimUsername }));

	await retype(el, "anita");
	await userEvent.tab();
	await vi.waitFor(() => expect(errorOf(el)).not.toBeNull());
	await userEvent.click(usernameInput(el));
	await userEvent.tab();
	await new Promise((resolve) => setTimeout(resolve, 100));

	expect(claimUsername).toHaveBeenCalledTimes(1);
});

test("holds busyGuard while the username has unsaved input and releases on save or disconnect", async () => {
	const port = fakePort({
		claimUsername: vi.fn().mockResolvedValue({ kind: "ok", username: "anita" }),
	});
	const el = await mount(port);
	try {
		expect(busyGuard.isBusy()).toBe(false);

		usernameInput(el).value = "anita";
		usernameInput(el).dispatchEvent(new Event("input"));
		await el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		formOf(el).requestSubmit();
		await vi.waitFor(() => expect(busyGuard.isBusy()).toBe(false));

		usernameInput(el).value = "otra_ana";
		usernameInput(el).dispatchEvent(new Event("input"));
		await el.updateComplete;
		expect(busyGuard.isBusy()).toBe(true);

		el.remove();
		expect(busyGuard.isBusy()).toBe(false);
	} finally {
		el.remove();
	}
});
