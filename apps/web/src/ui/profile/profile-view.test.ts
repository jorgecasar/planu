import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import xliff from "../../../xliff/es.xlf?raw";
import {
	type EventsStatus,
	eventsContext,
	eventsInterestContext,
	sessionContext,
	userContext,
} from "../../application/context.js";
import type { AccountDataPort } from "../../application/ports/account-data.js";
import type {
	SessionPort,
	SessionUser,
} from "../../application/ports/session.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import type { StoredEvent } from "../../domain/event.js";
import { SessionError } from "../../domain/session-error.js";
import { initLocale } from "../../i18n/localization.js";
import { DeletionGuard } from "../auth/deletion-guard.js";
import type { PlanuCalendarExport } from "../events/calendar-export.js";
import "./profile-view.js";
import type { PlanuProfileView } from "./profile-view.js";

function fakeSession(): SessionPort {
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
		updateDisplayName: vi.fn(),
	};
}

const UNVERIFIED: SessionUser = {
	uid: "u1",
	email: "ana@exmaple.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: false,
	provider: "password",
};

/**
 * The contexts are never provided here, so `@consume` leaves the fields
 * alone and the test can set them directly — the same values a provider
 * would hand down.
 */
async function mount(
	user: SessionUser,
	session: SessionPort = fakeSession(),
): Promise<PlanuProfileView> {
	const el = document.createElement("planu-profile-view");
	Object.assign(el, { user, session });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
	document.body.replaceChildren();
});

function buttons(el: PlanuProfileView): HTMLElement[] {
	return [...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? [])];
}

function button(el: PlanuProfileView, label: string): HTMLElement | undefined {
	return buttons(el).find((b) => b.textContent?.trim() === label);
}

async function openAndFill(el: PlanuProfileView, value: string) {
	button(el, "Wrong email? Change it")?.click();
	await el.updateComplete;
	await fillNewEmail(el, value);
}

/** Fills the new-email field of a form that is already open. */
async function fillNewEmail(el: PlanuProfileView, value: string) {
	const input = el.shadowRoot?.querySelector<HTMLInputElement>(
		'wa-input[type="email"]',
	);
	if (!input) throw new Error("No new-email field");
	input.value = value;
	input.dispatchEvent(new Event("input"));
	await el.updateComplete;
}

function statusText(el: PlanuProfileView): string {
	return (
		el.shadowRoot?.querySelector('[role="status"]')?.textContent?.trim() ?? ""
	);
}

async function submit(el: PlanuProfileView) {
	el.shadowRoot?.querySelector("form")?.requestSubmit();
	// Settled once there is an outcome on screen: the confirmation, or an
	// error. Waiting only for "Sending…" to vanish races the first render.
	await vi.waitFor(() => {
		if (!statusText(el) && !el.shadowRoot?.querySelector('[role="alert"]')) {
			throw new Error("no outcome yet");
		}
	});
	await el.updateComplete;
}

test("una cuenta sin verificar sigue teniendo 'Delete account' disponible (RGPD, art. 17)", async () => {
	const el = await mount(UNVERIFIED);

	const del = button(el, "Delete account");
	expect(del).toBeDefined();
	expect(del?.hasAttribute("disabled")).toBe(false);
});

test("una cuenta de contraseña sin verificar puede cambiar un email mal escrito", async () => {
	const el = await mount(UNVERIFIED);

	expect(button(el, "Wrong email? Change it")).toBeDefined();
});

test("una cuenta verificada no ve el aviso ni la opción de cambiar el email", async () => {
	const el = await mount({ ...UNVERIFIED, emailVerified: true });

	expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();
	expect(button(el, "Wrong email? Change it")).toBeUndefined();
	expect(button(el, "Delete account")).toBeDefined();
});

test("la vista de la cuenta incluye el formulario para elegir el nombre de usuario", async () => {
	const el = await mount({ ...UNVERIFIED, emailVerified: true });

	expect(el.shadowRoot?.querySelector("planu-username-form")).not.toBeNull();
});

test("el aviso dice que hay que confirmar el correo para empezar a usar planu y a qué dirección fue", async () => {
	const el = await mount(UNVERIFIED);

	const text = el.shadowRoot?.querySelector("wa-callout")?.textContent ?? "";
	expect(text).toContain("Confirm your email to start using planu.");
	expect(text).toContain(UNVERIFIED.email ?? "");
	expect(text).not.toContain("invite");
});

test("reenviar es la acción principal del aviso y comprobar no lo es", async () => {
	const el = await mount(UNVERIFIED);

	expect(button(el, "Resend email")?.getAttribute("variant")).toBe("brand");
	expect(button(el, "I have verified it")?.getAttribute("variant")).not.toBe(
		"brand",
	);
});

/** The resend button, whatever its label is at the moment. */
function resendButton(el: PlanuProfileView): HTMLElement | undefined {
	return buttons(el).find((b) => b.getAttribute("variant") === "brand");
}

function alertText(el: PlanuProfileView): string {
	return (
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent?.trim() ?? ""
	);
}

async function tick(el: PlanuProfileView, ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
	await el.updateComplete;
}

async function resend(el: PlanuProfileView) {
	resendButton(el)?.click();
	await vi.advanceTimersByTimeAsync(0);
	await el.updateComplete;
}

test("tras reenviar, el botón se desactiva 60 s con la cuenta atrás visible y luego vuelve", async () => {
	const session = fakeSession();
	const el = await mount(UNVERIFIED, session);
	vi.useFakeTimers();

	await resend(el);
	expect(resendButton(el)?.hasAttribute("disabled")).toBe(true);
	expect(resendButton(el)?.textContent).toContain("Resend in 60 s");

	await tick(el, 1000);
	expect(resendButton(el)?.textContent).toContain("Resend in 59 s");

	await tick(el, 58_000);
	expect(resendButton(el)?.hasAttribute("disabled")).toBe(true);
	expect(resendButton(el)?.textContent).toContain("Resend in 1 s");

	await tick(el, 1000);
	expect(resendButton(el)?.hasAttribute("disabled")).toBe(false);
	expect(resendButton(el)?.textContent?.trim()).toBe("Resend email");

	await resend(el);
	expect(session.sendVerificationEmail).toHaveBeenCalledTimes(2);
});

test("si el proveedor limita el reenvío, el error se ve y el botón sigue disponible", async () => {
	const session = fakeSession();
	vi.mocked(session.sendVerificationEmail).mockRejectedValueOnce(
		new SessionError("too-many-requests"),
	);
	const el = await mount(UNVERIFIED, session);
	vi.useFakeTimers();

	await resend(el);
	expect(alertText(el)).toContain("Too many attempts");
	expect(resendButton(el)?.hasAttribute("disabled")).toBe(false);

	await resend(el);
	expect(alertText(el)).toBe("");
	expect(resendButton(el)?.hasAttribute("disabled")).toBe(true);
});

test("quitar el aviso del documento para la cuenta atrás", async () => {
	const el = await mount(UNVERIFIED);
	vi.useFakeTimers();
	await resend(el);
	expect(vi.getTimerCount()).toBeGreaterThan(0);

	el.remove();

	expect(vi.getTimerCount()).toBe(0);
});

test("una cuenta de Google no ofrece cambiar el email: su dirección es de Google", async () => {
	const el = await mount({ ...UNVERIFIED, provider: "google.com" });

	expect(button(el, "Wrong email? Change it")).toBeUndefined();
});

test("enviar el formulario pide el cambio por el puerto y confirma a qué dirección fue el enlace", async () => {
	const session = fakeSession();
	const el = await mount(UNVERIFIED, session);

	await openAndFill(el, "ana@example.com");
	await submit(el);

	expect(session.changeEmail).toHaveBeenCalledWith("ana@example.com");
	const status = el.shadowRoot?.querySelector('[role="status"]');
	expect(status?.textContent).toContain("ana@example.com");
	expect(el.shadowRoot?.querySelector('[role="alert"]')).toBeNull();
});

test("tras enviar, el foco va al botón que sustituye al formulario, no a la región viva", async () => {
	// Focusing a live region makes screen readers read its text twice.
	const el = await mount(UNVERIFIED, fakeSession());

	await openAndFill(el, "ana@example.com");
	await submit(el);

	const status = el.shadowRoot?.querySelector('[role="status"]');
	expect(status?.textContent).toContain("ana@example.com");
	expect(status?.hasAttribute("tabindex")).toBe(false);
	expect(el.shadowRoot?.activeElement).not.toBe(status);
	expect(el.shadowRoot?.activeElement).toBe(
		button(el, "Use a different email"),
	);
});

test("si el proveedor exige un inicio de sesión reciente, lo dice en vez de dar el enlace por enviado", async () => {
	const session = fakeSession();
	vi.mocked(session.changeEmail).mockRejectedValue(
		new SessionError("requires-recent-login"),
	);
	const el = await mount(UNVERIFIED, session);

	await openAndFill(el, "ana@example.com");
	await submit(el);

	const alert = el.shadowRoot?.querySelector('[role="alert"]');
	expect(alert?.textContent).toContain("sign in again");
	expect(statusText(el)).toBe("");
});

test("volver a escribir la misma dirección se rechaza sin llegar al puerto", async () => {
	// A malformed address never gets this far — `type="email"` plus
	// `required` stop the submit natively. Re-entering the current one is
	// what does get past the browser, and would only resend the same
	// unclickable link.
	const session = fakeSession();
	const el = await mount(UNVERIFIED, session);

	await openAndFill(el, "ANA@exmaple.com");
	await submit(el);

	expect(session.changeEmail).not.toHaveBeenCalled();
	const alert = el.shadowRoot?.querySelector('[role="alert"]');
	expect(alert?.textContent).toContain("That is already your email.");
});

test("el aviso tiene su región de estado desde el principio, vacía, para que el éxito se anuncie", async () => {
	// A live region inserted together with its text often isn't announced.
	const el = await mount(UNVERIFIED);

	expect(el.shadowRoot?.querySelector('[role="status"]')).not.toBeNull();
	expect(statusText(el)).toBe("");
});

test("abrir el formulario lleva el foco al campo del email nuevo", async () => {
	const el = await mount(UNVERIFIED);

	button(el, "Wrong email? Change it")?.click();
	await vi.waitFor(() => {
		if (!el.shadowRoot?.activeElement) throw new Error("nothing focused");
	});

	expect(el.shadowRoot?.activeElement?.matches('wa-input[type="email"]')).toBe(
		true,
	);
});

test("tras enviar, 'Use a different email' permite corregir otra errata", async () => {
	const session = fakeSession();
	const el = await mount(UNVERIFIED, session);
	await openAndFill(el, "ana@example.com");
	await submit(el);

	button(el, "Use a different email")?.click();
	await vi.waitFor(() => {
		if (!el.shadowRoot?.querySelector('wa-input[type="email"]')) {
			throw new Error("form not back");
		}
	});
	await el.updateComplete;

	expect(statusText(el)).toBe("");
	expect(el.shadowRoot?.activeElement?.matches('wa-input[type="email"]')).toBe(
		true,
	);

	await fillNewEmail(el, "ana@example.org");
	await submit(el);
	expect(session.changeEmail).toHaveBeenLastCalledWith("ana@example.org");
	expect(statusText(el)).toContain("ana@example.org");
});

test("si la cuenta resulta estar ya verificada, lo dice y no pide el cambio", async () => {
	const session = fakeSession();
	vi.mocked(session.refreshEmailVerification).mockResolvedValue({
		...UNVERIFIED,
		emailVerified: true,
	});
	const el = await mount(UNVERIFIED, session);

	await openAndFill(el, "ana@example.com");
	await submit(el);

	expect(session.changeEmail).not.toHaveBeenCalled();
	const alert = el.shadowRoot?.querySelector('[role="alert"]');
	expect(alert?.textContent).toContain("already verified");
});

test("cancelar devuelve el foco al botón que abrió el formulario", async () => {
	const el = await mount(UNVERIFIED);
	button(el, "Wrong email? Change it")?.click();
	await vi.waitFor(() => {
		if (!el.shadowRoot?.activeElement) throw new Error("nothing focused");
	});

	button(el, "Cancel")?.click();
	await vi.waitFor(() => {
		if (el.shadowRoot?.querySelector('wa-input[type="email"]')) {
			throw new Error("form still open");
		}
	});
	await el.updateComplete;

	expect(el.shadowRoot?.activeElement).toBe(
		button(el, "Wrong email? Change it"),
	);
});

/** Only what `#onCheck` calls; the rest of the port is never reached. */
function fakeSharing(
	publish: SharingPort["publishDirectoryEntry"],
): SharingPort {
	return {
		publishDirectoryEntry: publish,
	} as Partial<SharingPort> as SharingPort;
}

/** Presses "I have verified it" and waits for the `calls`-th publish to settle. */
async function check(el: PlanuProfileView, publish: unknown, calls: number) {
	button(el, "I have verified it")?.click();
	await vi.waitFor(() => {
		expect(publish).toHaveBeenCalledTimes(calls);
		if (button(el, "Checking…")) throw new Error("still checking");
	});
	await el.updateComplete;
}

async function mountVerifying(publish: SharingPort["publishDirectoryEntry"]) {
	const session = fakeSession();
	vi.mocked(session.refreshEmailVerification).mockResolvedValue({
		...UNVERIFIED,
		emailVerified: true,
	});
	const el = await mount(UNVERIFIED, session);
	Object.assign(el, { sharing: fakeSharing(publish) });
	await el.updateComplete;
	return el;
}

/** Fires `visibilitychange` the way the browser does when the tab changes. */
function setVisibility(state: DocumentVisibilityState) {
	vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
	document.dispatchEvent(new Event("visibilitychange"));
}

/** An unverified session whose refresh keeps answering "still unverified". */
async function mountWaiting(user: SessionUser = UNVERIFIED) {
	const session = fakeSession();
	vi.mocked(session.refreshEmailVerification).mockResolvedValue(UNVERIFIED);
	const el = await mount(user, session);
	Object.assign(el, { sharing: fakeSharing(vi.fn()) });
	vi.useFakeTimers();
	return { el, session };
}

test("al volver a la pestaña con el aviso visible se comprueba la verificación", async () => {
	const { session } = await mountWaiting();

	setVisibility("visible");
	await vi.advanceTimersByTimeAsync(0);

	expect(session.refreshEmailVerification).toHaveBeenCalledTimes(1);
});

test("al verificar en otra pestaña y volver, el aviso se va sin recargar", async () => {
	const publish = vi.fn().mockResolvedValue(undefined);
	const el = await mountVerifying(publish);

	setVisibility("visible");
	await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
	await el.updateComplete;

	expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();
});

test("al ocultar la pestaña no se comprueba nada", async () => {
	const { session } = await mountWaiting();

	setVisibility("hidden");
	await vi.advanceTimersByTimeAsync(0);

	expect(session.refreshEmailVerification).not.toHaveBeenCalled();
});

test("las comprobaciones al volver respetan 10 s entre sí y no hay sondeo", async () => {
	const { session } = await mountWaiting();

	setVisibility("visible");
	await vi.advanceTimersByTimeAsync(0);
	await vi.advanceTimersByTimeAsync(9_000);
	setVisibility("visible");
	await vi.advanceTimersByTimeAsync(0);
	expect(session.refreshEmailVerification).toHaveBeenCalledTimes(1);

	await vi.advanceTimersByTimeAsync(1_000);
	setVisibility("visible");
	await vi.advanceTimersByTimeAsync(0);
	expect(session.refreshEmailVerification).toHaveBeenCalledTimes(2);

	await vi.advanceTimersByTimeAsync(120_000);
	expect(session.refreshEmailVerification).toHaveBeenCalledTimes(2);
});

test("sin aviso visible no se comprueba al volver", async () => {
	const { session } = await mountWaiting({
		...UNVERIFIED,
		emailVerified: true,
	});

	setVisibility("visible");
	await vi.advanceTimersByTimeAsync(0);

	expect(session.refreshEmailVerification).not.toHaveBeenCalled();
});

test("quitada la vista, volver a la pestaña ya no comprueba", async () => {
	const { el, session } = await mountWaiting();

	el.remove();
	setVisibility("visible");
	await vi.advanceTimersByTimeAsync(0);

	expect(session.refreshEmailVerification).not.toHaveBeenCalled();
});

test("al comprobar la verificación, el aviso se va cuando el directorio se publica", async () => {
	const publish = vi.fn().mockResolvedValue(undefined);
	const el = await mountVerifying(publish);

	await check(el, publish, 1);

	expect(publish).toHaveBeenCalledWith({ ...UNVERIFIED, emailVerified: true });
	expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();
});

test("si publicar en el directorio falla, el aviso se queda para reintentar", async () => {
	const publish = vi
		.fn()
		.mockRejectedValueOnce(new Error("permission-denied"))
		.mockResolvedValueOnce(undefined);
	const el = await mountVerifying(publish);

	await check(el, publish, 1);
	expect(el.shadowRoot?.querySelector("wa-callout")).not.toBeNull();
	expect(button(el, "I have verified it")?.hasAttribute("disabled")).toBe(
		false,
	);

	await check(el, publish, 2);
	expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();
});

test("si la comprobación falla, avisa con role=alert y lo limpia al reintentar", async () => {
	const publish = vi
		.fn()
		.mockRejectedValueOnce(new Error("network"))
		.mockResolvedValueOnce(undefined);
	const el = await mountVerifying(publish);

	await check(el, publish, 1);
	expect(el.shadowRoot?.querySelector("[role=alert]")?.textContent).toContain(
		"Could not check right now",
	);

	await check(el, publish, 2);
	expect(el.shadowRoot?.querySelector("[role=alert]")).toBeNull();
});

test("si la comprobación del correo falla, avisa con role=alert", async () => {
	const session = fakeSession();
	vi.mocked(session.refreshEmailVerification).mockRejectedValue(
		new Error("network"),
	);
	const el = await mount(UNVERIFIED, session);
	Object.assign(el, { sharing: fakeSharing(vi.fn()) });
	await el.updateComplete;

	button(el, "I have verified it")?.click();
	await vi.waitFor(() => {
		expect(session.refreshEmailVerification).toHaveBeenCalledTimes(1);
	});
	await vi.waitFor(() => {
		expect(el.shadowRoot?.querySelector("[role=alert]")?.textContent).toContain(
			"Could not check right now",
		);
	});
});

test("si aún no está verificado, no muestra error", async () => {
	const session = fakeSession();
	vi.mocked(session.refreshEmailVerification).mockResolvedValue(UNVERIFIED);
	const el = await mount(UNVERIFIED, session);
	Object.assign(el, { sharing: fakeSharing(vi.fn()) });
	await el.updateComplete;

	button(el, "I have verified it")?.click();
	await vi.waitFor(() => {
		expect(session.refreshEmailVerification).toHaveBeenCalledTimes(1);
	});
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("[role=alert]")).toBeNull();
});

function fakeAccount(): AccountDataPort {
	return {
		listMemberEvents: vi.fn().mockResolvedValue([]),
		deleteOwnEvent: vi.fn().mockResolvedValue(undefined),
		leaveEvent: vi.fn().mockResolvedValue(undefined),
		deleteEventImage: vi.fn().mockResolvedValue(undefined),
		deleteAllEventImages: vi.fn().mockResolvedValue(undefined),
		deleteDirectoryEntries: vi.fn().mockResolvedValue(undefined),
		deleteReceivedInvitations: vi.fn().mockResolvedValue(undefined),
		deleteSentInvitations: vi.fn().mockResolvedValue(undefined),
	};
}

/** Never settles: keeps a step in flight for as long as the test needs. */
const pending = () => new Promise<never>(() => {});

async function mountDeletable(session: SessionPort = fakeSession()) {
	const el = await mount(UNVERIFIED, session);
	Object.assign(el, { account: fakeAccount() });
	await el.updateComplete;
	return el;
}

function deleteDialog(el: PlanuProfileView): HTMLElement & { open: boolean } {
	const dialog = el.shadowRoot?.querySelector<HTMLElement & { open: boolean }>(
		"wa-dialog",
	);
	if (!dialog) throw new Error("No delete dialog");
	return dialog;
}

function dialogButton(el: PlanuProfileView, label: string) {
	return [...deleteDialog(el).querySelectorAll<HTMLElement>("wa-button")].find(
		(b) => b.textContent?.trim() === label,
	);
}

/** Opens the delete dialog, types the email and presses its "Delete account". */
async function startDelete(el: PlanuProfileView) {
	button(el, "Delete account")?.click();
	await el.updateComplete;
	const input = deleteDialog(el).querySelector<HTMLInputElement>("wa-input");
	if (!input) throw new Error("No confirmation field");
	input.value = UNVERIFIED.email ?? "";
	input.dispatchEvent(new Event("input"));
	await el.updateComplete;
	dialogButton(el, "Delete account")?.click();
	await el.updateComplete;
}

/** Runs the delete into the reauthentication step, with the password typed. */
async function reachReauth(session: SessionPort, el: PlanuProfileView) {
	vi.mocked(session.refreshEmailVerification).mockResolvedValue(UNVERIFIED);
	vi.mocked(session.deleteAccount).mockRejectedValue(
		new SessionError("requires-recent-login"),
	);
	await startDelete(el);
	const password = await vi.waitFor(() => {
		const field = deleteDialog(el).querySelector<HTMLInputElement>(
			'wa-input[type="password"]',
		);
		if (!field) throw new Error("no reauth step yet");
		return field;
	});
	password.value = "secret";
	password.dispatchEvent(new Event("input"));
	await el.updateComplete;
	return password;
}

/**
 * Presses Escape the way Web Awesome hears it — its document listener, which
 * calls `requestClose` — not a synthetic `wa-hide`, which skips the check
 * that matters. Waits for the hide or pulse animation that starts to end,
 * and returns whether the `wa-hide` was cancelled.
 */
async function pressEscape(el: PlanuProfileView): Promise<boolean> {
	const dialog = deleteDialog(el);
	await vi.waitFor(() => expect(dialog.open).toBe(true));
	let prevented: boolean | undefined;
	dialog.addEventListener(
		"wa-hide",
		(event) => {
			prevented = event.defaultPrevented;
		},
		{ once: true },
	);
	document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
	const inner = dialog.shadowRoot?.querySelector("dialog");
	await vi.waitFor(() => {
		if (
			inner?.classList.contains("hide") ||
			inner?.classList.contains("pulse")
		) {
			throw new Error("still animating");
		}
	});
	await el.updateComplete;
	if (prevented === undefined) throw new Error("wa-hide never fired");
	return prevented;
}

test("Escape no cierra el diálogo con el borrado en curso", async () => {
	const session = fakeSession();
	vi.mocked(session.refreshEmailVerification).mockReturnValue(pending());
	const el = await mountDeletable(session);
	await startDelete(el);
	expect(dialogButton(el, "Deleting…")).toBeDefined();

	expect(await pressEscape(el)).toBe(true);

	expect(deleteDialog(el).open).toBe(true);
	expect(dialogButton(el, "Deleting…")).toBeDefined();
});

test("Escape no cierra el diálogo con la reautenticación en curso", async () => {
	const session = fakeSession();
	const el = await mountDeletable(session);
	await reachReauth(session, el);
	vi.mocked(session.reauthenticate).mockReturnValue(pending());
	dialogButton(el, "Confirm and delete")?.click();
	await el.updateComplete;
	expect(dialogButton(el, "Confirming…")).toBeDefined();

	expect(await pressEscape(el)).toBe(true);

	expect(deleteDialog(el).open).toBe(true);
	expect(dialogButton(el, "Confirming…")).toBeDefined();
});

test("sin nada en curso, Escape cierra el diálogo de borrar cuenta", async () => {
	const el = await mountDeletable();
	button(el, "Delete account")?.click();
	await el.updateComplete;

	expect(await pressEscape(el)).toBe(false);

	await vi.waitFor(() => expect(deleteDialog(el).open).toBe(false));
});

test("una reautenticación rechazada lo dice y deja reintentar o cancelar", async () => {
	const session = fakeSession();
	const el = await mountDeletable(session);
	const password = await reachReauth(session, el);
	vi.mocked(session.reauthenticate).mockRejectedValue(
		new SessionError("invalid-credential"),
	);

	dialogButton(el, "Confirm and delete")?.click();
	await vi.waitFor(() => {
		if (dialogButton(el, "Confirming…")) throw new Error("still confirming");
		expect(
			deleteDialog(el).querySelector('[role="alert"]')?.textContent?.trim(),
		).toBe("That did not work. Please try again.");
	});
	await el.updateComplete;

	expect(password.hasAttribute("disabled")).toBe(false);
	expect(dialogButton(el, "Cancel")?.hasAttribute("disabled")).toBe(false);
	expect(session.deleteAccount).toHaveBeenCalledTimes(1);
});

test("la contraseña habilita confirmar; mientras se reautentica no se puede cancelar", async () => {
	const session = fakeSession();
	const el = await mountDeletable(session);
	let finish = () => {};
	vi.mocked(session.reauthenticate).mockReturnValue(
		new Promise<void>((resolve) => {
			finish = resolve;
		}),
	);
	await reachReauth(session, el);
	const confirm = dialogButton(el, "Confirm and delete");
	expect(confirm?.hasAttribute("disabled")).toBe(false);

	confirm?.click();
	await el.updateComplete;
	expect(dialogButton(el, "Cancel")?.hasAttribute("disabled")).toBe(true);

	finish();
	await vi.waitFor(() =>
		expect(session.deleteAccount).toHaveBeenCalledTimes(2),
	);
	await vi.waitFor(() =>
		expect(dialogButton(el, "Confirming…")).toBeUndefined(),
	);
	expect(session.reauthenticate).toHaveBeenCalledWith("secret");
	expect(dialogButton(el, "Cancel")?.hasAttribute("disabled")).toBe(false);
});

test("con Google, reautenticarse no pide contraseña", async () => {
	const session = fakeSession();
	const google: SessionUser = { ...UNVERIFIED, provider: "google.com" };
	vi.mocked(session.refreshEmailVerification).mockResolvedValue(google);
	vi.mocked(session.deleteAccount).mockRejectedValueOnce(
		new SessionError("requires-recent-login"),
	);
	const el = await mount(google, session);
	Object.assign(el, { account: fakeAccount() });
	await startDelete(el);
	const proceed = await vi.waitFor(() => {
		const found = dialogButton(el, "Continue with Google");
		if (!found) throw new Error("no reauth step yet");
		return found;
	});

	expect(
		deleteDialog(el).querySelector('wa-input[type="password"]'),
	).toBeNull();
	expect(proceed.hasAttribute("disabled")).toBe(false);
	proceed.click();
	await vi.waitFor(() =>
		expect(session.deleteAccount).toHaveBeenCalledTimes(2),
	);
	expect(session.reauthenticate).toHaveBeenCalledWith(undefined);
});

test("cancelar la reautenticación olvida la contraseña tecleada", async () => {
	const session = fakeSession();
	const el = await mountDeletable(session);
	await reachReauth(session, el);
	dialogButton(el, "Cancel")?.click();
	await el.updateComplete;

	await startDelete(el);
	const password = await vi.waitFor(() => {
		const field = deleteDialog(el).querySelector<HTMLInputElement>(
			'wa-input[type="password"]',
		);
		if (!field) throw new Error("no reauth step yet");
		return field;
	});
	expect(password.value).toBe("");
});

async function withGuard(session: SessionPort) {
	const deletionGuard = new DeletionGuard(window, () => true);
	const el = await mountDeletable(session);
	Object.assign(el, { deletionGuard });
	return { el, deletionGuard };
}

test("el borrado corre dentro del guardia del shell, que lo suelta al acabar", async () => {
	const session = fakeSession();
	vi.mocked(session.refreshEmailVerification).mockResolvedValue(UNVERIFIED);
	let finish!: () => void;
	vi.mocked(session.deleteAccount).mockReturnValue(
		new Promise((resolve) => (finish = resolve)),
	);
	const { el, deletionGuard } = await withGuard(session);

	await startDelete(el);
	await vi.waitFor(() => expect(deletionGuard.running).toBe(true));
	// The session ending mid-deletion doesn't blank the progress.
	Object.assign(el, { user: null });
	await el.updateComplete;
	expect(deleteDialog(el).querySelector("wa-progress-bar")).not.toBeNull();

	finish();
	await vi.waitFor(() => expect(deletionGuard.running).toBe(false));
	expect(deletionGuard.takeNotice()).toBe("account-deleted");
});

test("el guardia sigue armado durante la reautenticación y cancelarla lo suelta", async () => {
	const session = fakeSession();
	const { el, deletionGuard } = await withGuard(session);

	await reachReauth(session, el);
	expect(deletionGuard.running).toBe(true);

	dialogButton(el, "Cancel")?.click();
	await el.updateComplete;
	expect(deletionGuard.running).toBe(false);
});

test("si el tope soltó el guardia durante la reautenticación, el reintento lo rearma", async () => {
	const session = fakeSession();
	const { el, deletionGuard } = await withGuard(session);
	await reachReauth(session, el);
	deletionGuard.end("failed"); // what the cap does
	vi.mocked(session.deleteAccount).mockReturnValue(pending());

	dialogButton(el, "Confirm and delete")?.click();

	await vi.waitFor(() => expect(deletionGuard.running).toBe(true));
});

test("tras reautenticarse, el reintento correcto suelta el guardia", async () => {
	const session = fakeSession();
	const { el, deletionGuard } = await withGuard(session);
	await reachReauth(session, el);
	vi.mocked(session.deleteAccount).mockResolvedValue(undefined);

	dialogButton(el, "Confirm and delete")?.click();

	await vi.waitFor(() => expect(deletionGuard.running).toBe(false));
	expect(session.reauthenticate).toHaveBeenCalledWith("secret");
	expect(deletionGuard.takeNotice()).toBe("account-deleted");
});

test("sin red, «Delete account» se desactiva y lo explica", async () => {
	const el = document.createElement("planu-profile-view");
	Object.assign(el, {
		user: { ...UNVERIFIED, provider: "google.com", emailVerified: true },
		session: fakeSession(),
		connectivity: { online: () => false, subscribe: () => () => {} },
	});
	document.body.append(el);
	await el.updateComplete;

	expect(button(el, "Delete account")?.hasAttribute("disabled")).toBe(true);
	expect(el.shadowRoot?.querySelector("[data-offline]")?.textContent).toMatch(
		/connection/i,
	);
});

test("un email largo se parte en el móvil en vez de desbordar la tarjeta", async () => {
	const el = await mount({
		...UNVERIFIED,
		email:
			"una.direccion.muy.larga.sin.espacios.para.partir@subdominio.ejemplo.com",
	});
	el.style.inlineSize = "320px";
	el.style.display = "block";
	await el.updateComplete;

	const signedIn = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-signed-in-as]",
	);
	expect(signedIn).not.toBeNull();
	if (!signedIn) return;
	expect(signedIn.scrollWidth).toBeLessThanOrEqual(signedIn.clientWidth);
});

const VERIFIED: SessionUser = { ...UNVERIFIED, emailVerified: true };

function storedPlan(
	id: string,
	overrides: Partial<StoredEvent> = {},
): StoredEvent {
	return {
		id,
		title: `Plan ${id}`,
		description: "",
		location: "",
		startDate: new Date(2026, 6, 15, 18, 0),
		endDate: new Date(2026, 6, 15, 20, 0),
		imageUrl: "",
		userId: VERIFIED.uid,
		memberIds: [VERIFIED.uid],
		roles: {},
		allDay: false,
		isPublic: false,
		tags: [],
		createdAt: null,
		...overrides,
	};
}

/** Finds `<planu-calendar-export mode="agenda">` in `root` or any nested shadow root. */
function findCalendarExport(root: Element): PlanuCalendarExport | null {
	const shadow = root.shadowRoot;
	if (!shadow) return null;
	const direct = shadow.querySelector<PlanuCalendarExport>(
		'planu-calendar-export[mode="agenda"]',
	);
	if (direct) return direct;
	for (const child of shadow.querySelectorAll("*")) {
		const found = findCalendarExport(child);
		if (found) return found;
	}
	return null;
}

async function mountWithEvents(
	events: StoredEvent[],
	options: { status?: EventsStatus; user?: SessionUser } = {},
) {
	const setEventsInterest = vi.fn();
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: options.user ?? VERIFIED,
	});
	new ContextProvider(host, {
		context: sessionContext,
		initialValue: fakeSession(),
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: options.status ?? "ready", events },
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: setEventsInterest,
	});
	document.body.append(host);
	const el = document.createElement("planu-profile-view") as PlanuProfileView;
	host.append(el);
	await el.updateComplete;
	return { host, el, setEventsInterest };
}

test("Mi cuenta ofrece exportar el calendario en modo agenda con todos los planes", async () => {
	const own = storedPlan("own-1", { title: "MARKER_OWN_PLAN_HU1258" });
	const shared = storedPlan("shared-1", {
		title: "MARKER_SHARED_PLAN_HU1258",
		userId: "u2",
		memberIds: [VERIFIED.uid, "u2"],
		roles: { [VERIFIED.uid]: "viewer" },
	});
	const { el } = await mountWithEvents([own, shared]);

	const exporter = findCalendarExport(el);
	expect(exporter).not.toBeNull();
	await exporter?.updateComplete;

	expect(exporter?.mode).toBe("agenda");
	expect(exporter?.events.map((plan) => plan.id)).toEqual([
		"own-1",
		"shared-1",
	]);
	expect(
		exporter?.shadowRoot?.querySelector('wa-button[slot="trigger"]'),
	).toHaveProperty("disabled", false);

	const downloaded: { blob?: Blob; name?: string } = {};
	vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
		downloaded.blob = blob as Blob;
		return "blob:planu-profile-export";
	});
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
	vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
		this: HTMLAnchorElement,
	) {
		downloaded.name = this.download;
	});

	exporter?.shadowRoot
		?.querySelector("wa-dropdown")
		?.dispatchEvent(
			new CustomEvent("wa-select", { detail: { item: { value: "ics" } } }),
		);
	await exporter?.updateComplete;

	expect(downloaded.name).toBe("planu-agenda.ics");
	const content = (await downloaded.blob?.text()) ?? "";
	expect(content).toContain("MARKER_OWN_PLAN_HU1258");
	expect(content).toContain("MARKER_SHARED_PLAN_HU1258");
});

test("sin planes, Mi cuenta mantiene la exportación del calendario deshabilitada", async () => {
	const { el } = await mountWithEvents([]);

	const exporter = findCalendarExport(el);
	expect(exporter).not.toBeNull();
	await exporter?.updateComplete;

	expect(exporter?.events).toHaveLength(0);
	expect(
		exporter?.shadowRoot?.querySelector('wa-button[slot="trigger"]'),
	).toHaveProperty("disabled", true);
});

test("Mi cuenta pide la suscripción de planes al montarse y la suelta al salir", async () => {
	const { el, setEventsInterest } = await mountWithEvents([]);

	expect(setEventsInterest).toHaveBeenCalledWith(true);

	el.remove();
	expect(setEventsInterest).toHaveBeenLastCalledWith(false);
});

test("arriba muestra el correo con el que se ha entrado, sin repetir el nombre como dato aparte", async () => {
	const el = await mount(VERIFIED);
	const root = el.shadowRoot;

	const signedIn = root?.querySelector<HTMLElement>("[data-signed-in-as]");
	const identity = root?.querySelector<HTMLElement>("section[data-identity]");
	expect(signedIn).not.toBeNull();
	expect(signedIn?.textContent).toContain(VERIFIED.email ?? "");
	expect(root?.querySelector("dl")).toBeNull();
	expect(
		[...(root?.querySelectorAll("dt") ?? [])].find(
			(dt) => dt.textContent?.trim() === "Name",
		),
	).toBeUndefined();
	if (signedIn && identity) {
		expect(
			signedIn.compareDocumentPosition(identity) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	}
});

test("«Cómo te verán los demás» agrupa Nombre y Nombre de usuario sin botones de guardar", async () => {
	const el = await mount(VERIFIED);
	const identity = el.shadowRoot?.querySelector<HTMLElement>(
		"section[data-identity]",
	);

	expect(identity).not.toBeNull();
	if (!identity) return;

	const heading = identity.querySelector("h2, h3, h4");
	expect(heading?.textContent?.trim()).toBe("How others will see you");
	expect(identity.querySelector("planu-display-name-form")).not.toBeNull();
	expect(identity.querySelector("planu-username-form")).not.toBeNull();
	expect(
		identity.querySelector('wa-button[type="submit"], button[type="submit"]'),
	).toBeNull();
});

test("avisos, informes, exportar calendario, descargar datos y privacidad y términos forman una lista uniforme", async () => {
	const el = await mount(VERIFIED);
	const list =
		el.shadowRoot?.querySelector<HTMLUListElement>("ul[data-settings]");

	expect(list).not.toBeNull();
	if (!list) return;

	const items = [...list.querySelectorAll<HTMLLIElement>(":scope > li")];
	const notifications = items.find((li) =>
		li.querySelector('a[href="/app/settings/notifications"]'),
	);
	const reports = items.find((li) => li.querySelector("wa-checkbox"));
	const calendar = items.find((li) =>
		li.querySelector("planu-account-calendar-export"),
	);
	const exportData = items.find((li) =>
		li.querySelector("planu-export-data-button"),
	);
	const legal = items.find(
		(li) =>
			li.querySelector('a[href$="/privacy.html"]') &&
			li.querySelector('a[href$="/terms.html"]'),
	);

	expect(notifications).toBeDefined();
	expect(reports).toBeDefined();
	expect(calendar).toBeDefined();
	expect(exportData).toBeDefined();
	expect(legal).toBeDefined();
	expect(
		new Set([notifications, reports, calendar, exportData, legal]).size,
	).toBe(5);

	const order = [notifications, reports, calendar, exportData, legal].map(
		(item) => (item ? items.indexOf(item) : -1),
	);
	expect(order[0]).toBeLessThan(order[1] ?? -1);
	expect(order[1]).toBeLessThan(order[2] ?? -1);
	expect(order[2]).toBeLessThan(order[3] ?? -1);
	expect(order[3]).toBeLessThan(order[4] ?? -1);
});

test("cerrar sesión y borrar la cuenta quedan al final y todo lo disponible hoy se mantiene", async () => {
	const el = await mount(VERIFIED);
	el.isAdmin = true;
	await el.updateComplete;
	const root = el.shadowRoot;

	const settings = root?.querySelector<HTMLElement>("ul[data-settings]");
	const signOut = button(el, "Sign out");
	const deleteAccountBtn = button(el, "Delete account");

	expect(settings).not.toBeNull();
	expect(root?.querySelector("planu-display-name-form")).not.toBeNull();
	expect(root?.querySelector("planu-username-form")).not.toBeNull();
	expect(
		root?.querySelector('a[href="/app/settings/notifications"]'),
	).not.toBeNull();
	expect(root?.querySelector('a[href="/app/admin"]')).not.toBeNull();
	expect(root?.querySelector("wa-checkbox")).not.toBeNull();
	expect(root?.querySelector("planu-account-calendar-export")).not.toBeNull();
	expect(root?.querySelector("planu-export-data-button")).not.toBeNull();
	expect(root?.querySelector('a[href^="mailto:"]')).not.toBeNull();
	expect(root?.querySelector('a[href$="/privacy.html"]')).not.toBeNull();
	expect(root?.querySelector('a[href$="/terms.html"]')).not.toBeNull();
	expect(signOut).toBeDefined();
	expect(deleteAccountBtn).toBeDefined();

	if (!settings || !signOut || !deleteAccountBtn) return;
	expect(settings.contains(signOut)).toBe(false);
	expect(settings.contains(deleteAccountBtn)).toBe(false);
	expect(
		settings.compareDocumentPosition(signOut) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
	expect(
		signOut.compareDocumentPosition(deleteAccountBtn) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

test("los textos nuevos de Mi cuenta van con msg(), están traducidos al español y usan «plan»", async () => {
	const en = await mount(VERIFIED);
	const enHeading =
		en.shadowRoot
			?.querySelector(
				"section[data-identity] h2, section[data-identity] h3, section[data-identity] h4",
			)
			?.textContent?.trim() ?? "";
	const enSignedIn =
		en.shadowRoot?.querySelector("[data-signed-in-as]")?.textContent?.trim() ??
		"";
	expect(enHeading).toBe("How others will see you");
	expect(enSignedIn).toContain(VERIFIED.email ?? "");

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");

	const es = await mount(VERIFIED);
	const esHeading =
		es.shadowRoot
			?.querySelector(
				"section[data-identity] h2, section[data-identity] h3, section[data-identity] h4",
			)
			?.textContent?.trim() ?? "";
	const esSignedIn =
		es.shadowRoot?.querySelector("[data-signed-in-as]")?.textContent?.trim() ??
		"";

	expect(esHeading).not.toBe("");
	expect(esHeading).not.toBe(enHeading);
	expect(esSignedIn).toContain(VERIFIED.email ?? "");
	expect(esSignedIn).not.toBe(enSignedIn);
	expect(xliff).toContain("<source>How others will see you</source>");
	expect(es.shadowRoot?.textContent ?? "").not.toMatch(/\beventos?\b/i);
});
