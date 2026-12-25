import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "./app-shell.js";
import { ContextEvent, ContextProvider } from "@lit/context";
import axe from "axe-core";
import { userContext } from "../application/context.js";
import type { SessionUser } from "../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../application/ports/sharing.js";
import type { PlanuApp } from "./app-shell.js";
import {
	type DeletionGuard,
	deletionGuardContext,
} from "./auth/deletion-guard.js";

/**
 * Sets `user` directly, bypassing `@consume` — there is no
 * `<planu-firebase-provider>` in these tests to answer the context request,
 * so this is how a resolved session gets simulated. Mirrors the pattern
 * already used in `events/event-editor.test.ts` for private fields.
 * `@consume` itself calls `requestUpdate()` when the real context resolves;
 * a direct assignment doesn't, hence doing it here.
 */
function resolveSessionTo(
	el: PlanuApp,
	user: SessionUser | null | undefined,
): void {
	(el as unknown as { user: SessionUser | null | undefined }).user = user;
	el.requestUpdate();
}

/**
 * Mounted with no `<planu-firebase-provider>` ancestor, so `@consume`
 * requests never resolve: `user` stays `undefined`, exactly the "still
 * checking" state this file exists to bound. See
 * docs/spec-ci-e2e-reliability.md for why that state can otherwise last
 * forever against real production traffic.
 */
async function mount(): Promise<PlanuApp> {
	// The router resolves the current location as soon as the element
	// connects. Left at the test runner's own URL, it has no matching route
	// and rejects — harmless, but it fails the suite as an unhandled
	// rejection. `/app/login` is a real route and matches the "checking"
	// state under test regardless: the guard leaves it alone until `user`
	// resolves (see guard.test.ts).
	window.history.pushState({}, "", "/app/login");

	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

test("mientras se comprueba la sesión se ve el spinner, no un aviso", async () => {
	const el = await mount();

	expect(el.shadowRoot?.querySelector("wa-spinner")).not.toBeNull();
	expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();

	el.remove();
});

test("si la comprobación tarda demasiado, el spinner se sustituye por un aviso de recarga", async () => {
	vi.useFakeTimers();
	try {
		const el = await mount();
		expect(el.shadowRoot?.querySelector("wa-spinner")).not.toBeNull();

		vi.advanceTimersByTime(8000);
		await el.updateComplete;

		expect(el.shadowRoot?.querySelector("wa-spinner")).toBeNull();
		const callout = el.shadowRoot?.querySelector("wa-callout");
		expect(callout).not.toBeNull();
		expect(callout?.textContent).toContain("taking longer than expected");

		el.remove();
	} finally {
		vi.useRealTimers();
	}
});

test("justo antes del plazo, sigue siendo el spinner", async () => {
	vi.useFakeTimers();
	try {
		const el = await mount();

		vi.advanceTimersByTime(7999);
		await el.updateComplete;

		expect(el.shadowRoot?.querySelector("wa-spinner")).not.toBeNull();
		expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();

		el.remove();
	} finally {
		vi.useRealTimers();
	}
});

test("si la sesión se resuelve antes del plazo, el aviso nunca llega a aparecer", async () => {
	vi.useFakeTimers();
	try {
		const el = await mount();

		vi.advanceTimersByTime(300);
		resolveSessionTo(el, null);
		await el.updateComplete;
		expect(el.shadowRoot?.querySelector("wa-spinner")).toBeNull();

		// Well past what would have been the timeout, had it not been
		// cancelled when the session resolved.
		vi.advanceTimersByTime(8000);
		await el.updateComplete;

		expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();

		el.remove();
	} finally {
		vi.useRealTimers();
	}
});

test("tras resolverse una vez, una comprobación posterior arma un plazo nuevo, no el viejo", async () => {
	// The real component never re-enters `user === undefined` once resolved
	// (Firebase never re-emits "unknown"), but `#watchSessionCheck()` doesn't
	// know that, and its resolve branch is what a future change could rely
	// on if that ever stopped being true. Regression coverage: confirmed
	// missing by an independent review's mutation testing — deleting the
	// resolve branch's `#cancelSessionCheckTimeout = undefined` left every
	// *other* test in this file green, because the DOM looks identical
	// either way while the session stays resolved. Catching it needs the
	// old and new timers to have different deadlines, which is why the
	// timeline below staggers the transitions instead of resolving
	// immediately at t=0.
	vi.useFakeTimers();
	try {
		const el = await mount(); // t=0: first timer armed, would fire at t=8000

		vi.advanceTimersByTime(500); // t=500
		resolveSessionTo(el, null);
		await el.updateComplete; // real code cancels the t=8000 timer here

		vi.advanceTimersByTime(4000); // t=4500
		resolveSessionTo(el, undefined);
		await el.updateComplete; // real code arms a fresh timer, due at t=12500

		vi.advanceTimersByTime(3500); // t=8000: the *old* timer's deadline
		await el.updateComplete;
		// A correctly-reset timer isn't due for another 4500ms yet.
		expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();

		vi.advanceTimersByTime(4500); // t=12500: the *new* timer's deadline
		await el.updateComplete;
		expect(el.shadowRoot?.querySelector("wa-callout")).not.toBeNull();

		el.remove();
	} finally {
		vi.useRealTimers();
	}
});

test("si la sesión llega tarde, tras el aviso, la aplicación se recupera igualmente", async () => {
	// A late `onAuthStateChanged` isn't the same as one that never fires —
	// the timeout is a bound on the wait, not a verdict on the session.
	// Resolves to no session (not signed in) so the assertion isn't
	// entangled with the guard's own redirect-and-navigate flow, which is
	// covered separately in guard.test.ts.
	vi.useFakeTimers();
	try {
		const el = await mount();

		vi.advanceTimersByTime(8000);
		await el.updateComplete;
		expect(el.shadowRoot?.querySelector("wa-callout")).not.toBeNull();

		resolveSessionTo(el, null);
		await el.updateComplete;

		expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();
		expect(el.shadowRoot?.querySelector("planu-login-view")).not.toBeNull();

		el.remove();
	} finally {
		vi.useRealTimers();
	}
});

const someone: SessionUser = {
	uid: "u1",
	email: "a@example.com",
	displayName: null,
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

/** Signed in on the profile, with the shell's guard in hand. */
async function onProfileWithGuard() {
	window.history.pushState({}, "", "/app/profile");
	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	resolveSessionTo(el, someone);
	const view = await vi.waitFor(() => {
		const found = el.shadowRoot?.querySelector("planu-profile-view");
		if (!found) throw new Error("no profile view yet");
		return found;
	});
	// Asked from the view, as the real consumer does: a provider ignores
	// requests coming from its own host.
	let guard: DeletionGuard | undefined;
	view.dispatchEvent(
		new ContextEvent(deletionGuardContext, view, (value) => {
			guard = value;
		}),
	);
	if (!guard) throw new Error("the shell provides no deletion guard");
	return { el, guard };
}

function loginStatus(el: PlanuApp): string {
	const login = el.shadowRoot?.querySelector("planu-login-view");
	const region = login?.shadowRoot?.querySelector('[role="status"]');
	return region?.textContent ?? "";
}

test("si la sesión acaba durante el borrado, se espera a que termine para ir al acceso con el aviso", async () => {
	const { el, guard } = await onProfileWithGuard();
	guard.begin();

	resolveSessionTo(el, null);
	await el.updateComplete;
	expect(window.location.pathname).toBe("/app/profile");
	expect(el.shadowRoot?.querySelector("planu-profile-view")).not.toBeNull();

	guard.end("succeeded");
	await vi.waitFor(() => {
		expect(loginStatus(el)).toContain("Your account has been deleted.");
	});
	expect(window.location.pathname).toBe("/app/login");
	el.remove();
});

test("atrás, o un cambio de cuenta, durante el borrado no desmonta el perfil", async () => {
	// Preloaded so the route would be entered at once if nothing refused it.
	await import("./events/events-view.js");
	const { el, guard } = await onProfileWithGuard();
	const view = el.shadowRoot?.querySelector("planu-profile-view");
	guard.begin();

	// Back twice after signing in reaches the login entry: refused too.
	for (const path of ["/app", "/app/login"]) {
		window.history.pushState({}, "", path);
		window.dispatchEvent(new PopStateEvent("popstate"));
		resolveSessionTo(el, { ...someone, uid: "u2" });
		await new Promise((resolve) => setTimeout(resolve, 50));
		await el.updateComplete;

		expect(window.location.pathname).toBe("/app/profile");
		expect(view?.isConnected).toBe(true);
	}
	guard.end("failed");
	el.remove();
});

test("la misma cuenta con un objeto de sesión nuevo no desmonta la vista abierta (GH-373)", async () => {
	// The auth listener can report the same account again (a token refresh, a
	// verification re-read). Re-resolving the route for that swaps the view for
	// the spinner and back, which closes whatever the person had open.
	const { el } = await onProfileWithGuard();
	const view = el.shadowRoot?.querySelector("planu-profile-view");

	resolveSessionTo(el, { ...someone });
	await new Promise((resolve) => setTimeout(resolve, 50));
	await el.updateComplete;

	expect(view?.isConnected).toBe(true);
	expect(el.shadowRoot?.querySelector("planu-profile-view")).toBe(view);
	el.remove();
});

test("si el borrado falla porque se cerró la sesión, el acceso pide repetirlo", async () => {
	const { el, guard } = await onProfileWithGuard();
	guard.begin();
	resolveSessionTo(el, null);
	await el.updateComplete;

	guard.end("failed");

	await vi.waitFor(() => {
		expect(loginStatus(el)).toContain("delete it once more");
	});
	el.remove();
});

test("desmontar antes del plazo cancela el temporizador", async () => {
	// Regression coverage for `disconnectedCallback`'s cleanup — confirmed
	// missing by an independent review's mutation testing. Asserting that
	// advancing time afterward "doesn't throw" isn't enough: a stray
	// `setTimeout` firing against a detached element doesn't throw either,
	// it just silently flips state nobody will ever render. Reading the
	// field directly is what actually distinguishes "cancelled" from
	// "fired into the void".
	vi.useFakeTimers();
	try {
		const el = await mount();
		el.remove();

		vi.advanceTimersByTime(8000);

		expect(
			(el as unknown as { sessionCheckTimedOut: boolean }).sessionCheckTimedOut,
		).toBe(false);
	} finally {
		vi.useRealTimers();
	}
});

test("elegir Perfil en el menú de la cabecera navega al perfil", async () => {
	window.history.pushState({}, "", "/app");
	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	resolveSessionTo(el, someone);
	const dropdown = await vi.waitFor(() => {
		const found = el.shadowRoot?.querySelector("wa-dropdown");
		if (!found) throw new Error("no header yet");
		return found;
	});

	const item = el.shadowRoot?.querySelector(
		'wa-dropdown-item[value="profile"]',
	);
	dropdown.dispatchEvent(new CustomEvent("wa-select", { detail: { item } }));

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app/profile");
		expect(el.shadowRoot?.querySelector("planu-profile-view")).not.toBeNull();
	});
	el.remove();
});

const menuOf = (el: PlanuApp) =>
	vi.waitFor(() => {
		const found = el.shadowRoot?.querySelector("wa-dropdown");
		if (!found) throw new Error("no header yet");
		return found;
	});

const identityLines = (menu: Element) =>
	[...menu.querySelectorAll(".identity :is(strong, span)")].map((line) =>
		line.textContent?.trim(),
	);

test("the menu shows name and email as text, not as an option", async () => {
	const el = await mountSignedIn("/app/profile", {
		...plainUser,
		displayName: "Ana",
	});
	const menu = await menuOf(el);

	expect(identityLines(menu)).toEqual(["Ana", "a@example.com"]);
	expect(menu.querySelector(".identity wa-avatar")).not.toBeNull();
	expect(menu.querySelector(".identity")?.closest("wa-dropdown-item")).toBe(
		null,
	);
	el.remove();
});

test("without a name the menu shows only the email", async () => {
	const el = await mountSignedIn("/app/profile", plainUser);

	expect(identityLines(await menuOf(el))).toEqual(["a@example.com"]);
	el.remove();
});

test("a name saved in the profile reaches the menu without a reload", async () => {
	const el = await mountSignedIn("/app/profile", plainUser);
	const menu = await menuOf(el);
	const view = await vi.waitFor(() => {
		const found = el.shadowRoot?.querySelector("planu-profile-view");
		if (!found) throw new Error("no profile view yet");
		return found;
	});

	view.dispatchEvent(
		new CustomEvent("display-name-updated", {
			detail: { ...plainUser, displayName: "Ana" },
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;

	expect(identityLines(menu)).toEqual(["Ana", "a@example.com"]);
	el.remove();
});

test("the open menu passes axe: its button has a name and the avatar inside is hidden", async () => {
	const el = await mountSignedIn("/app/profile", {
		...plainUser,
		displayName: "Ana",
	});
	const menu = await menuOf(el);
	const shown = new Promise((resolve) =>
		menu.addEventListener("wa-after-show", resolve, { once: true }),
	);
	menu.open = true;
	await shown;

	const { violations } = await axe.run(menu, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
	el.remove();
});

test("menu order: identity, Inbox, My account, Notifications, Admin, separator, Sign out, Privacy", async () => {
	const el = await mountSignedIn("/app/profile", adminUser);
	const menu = await menuOf(el);
	await vi.waitFor(() =>
		expect(menu.querySelector('[value="admin"]')).not.toBeNull(),
	);

	const entries = [...menu.children]
		.filter((child) => child.slot !== "trigger")
		.map((child) => child.getAttribute("value") ?? child.localName);
	expect(entries).toEqual([
		"div",
		"inbox",
		"profile",
		"notifications",
		"admin",
		"hr",
		"signout",
		"privacy",
	]);
	expect(menu.querySelector('[value="inbox"]')?.textContent).toContain("Inbox");
	expect(menu.querySelector('[value="profile"]')?.textContent).toBe(
		"My account",
	);
	expect(
		menu.querySelector('[value="notifications"]')?.textContent?.trim(),
	).toBe("Notifications");
	const privacy = menu.querySelector('[value="privacy"]');
	expect(privacy?.getAttribute("href")).toBe("/privacy.html");
	// A new tab: nothing unsaved is lost, so the leave guard has nothing to ask.
	expect(privacy?.getAttribute("target")).toBe("_blank");
	el.remove();
});

type Enter = (load: () => Promise<unknown>) => Promise<boolean>;

test("si el chunk de la ruta falla y ya se recargó, se muestra un aviso con botón de recarga y se limpia al navegar bien", async () => {
	const el = await mount();
	resolveSessionTo(el, { uid: "u1" } as SessionUser);
	// The stale-chunk guard already fired a moment ago: no second reload.
	window.sessionStorage.setItem("planu:stale-chunk-reload", String(Date.now()));
	const { enterPrivate } = el as unknown as { enterPrivate: Enter };

	await expect(
		enterPrivate.call(el, () => Promise.reject(new Error("chunk"))),
	).resolves.toBe(false);
	await el.updateComplete;

	const callout = el.shadowRoot?.querySelector("wa-callout");
	expect(callout?.getAttribute("variant")).toBe("danger");
	expect(callout?.getAttribute("role")).toBe("alert");
	expect(callout?.querySelector("wa-button")).not.toBeNull();

	await expect(enterPrivate.call(el, () => Promise.resolve())).resolves.toBe(
		true,
	);
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("wa-callout[variant=danger]")).toBeNull();

	el.remove();
});

const adminUser = {
	...someone,
	getIdTokenResult: async () => ({ claims: { admin: true } }),
} as SessionUser;

const plainUser = {
	...someone,
	getIdTokenResult: async () => ({ claims: { premium: true } }),
} as SessionUser;

async function mountSignedIn(path: string, user: SessionUser) {
	window.history.pushState({}, "", path);
	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	resolveSessionTo(el, user);
	return el;
}

test("el menú de la cabecera ofrece Admin sólo con el claim admin", async () => {
	const admin = await mountSignedIn("/app/profile", adminUser);
	await vi.waitFor(() =>
		expect(
			admin.shadowRoot?.querySelector('wa-dropdown-item[value="admin"]'),
		).not.toBeNull(),
	);
	admin.remove();

	const plain = await mountSignedIn("/app/profile", plainUser);
	await vi.waitFor(() =>
		expect(plain.shadowRoot?.querySelector("wa-dropdown")).not.toBeNull(),
	);
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(
		plain.shadowRoot?.querySelector('wa-dropdown-item[value="admin"]'),
	).toBeNull();
	plain.remove();
});

test("elegir Admin en el menú navega al panel", async () => {
	const el = await mountSignedIn("/app", adminUser);
	const item = await vi.waitFor(() => {
		const found = el.shadowRoot?.querySelector(
			'wa-dropdown-item[value="admin"]',
		);
		if (!found) throw new Error("no admin item yet");
		return found;
	});

	el.shadowRoot
		?.querySelector("wa-dropdown")
		?.dispatchEvent(new CustomEvent("wa-select", { detail: { item } }));

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app/admin");
		expect(el.shadowRoot?.querySelector("planu-admin-view")).not.toBeNull();
	});
	el.remove();
});

test("abrir /app/admin con el claim admin muestra el panel", async () => {
	const el = await mountSignedIn("/app/admin", adminUser);

	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("planu-admin-view")).not.toBeNull(),
	);
	el.remove();
});

test("abrir /app/admin sin el claim admin lleva al inicio y no carga el panel", async () => {
	const el = await mountSignedIn("/app/admin", plainUser);

	await vi.waitFor(() => expect(window.location.pathname).toBe("/app"));
	expect(el.shadowRoot?.querySelector("planu-admin-view")).toBeNull();
	el.remove();
});

test("/app/settings/notifications shows the settings page, linked from nowhere", async () => {
	const el = await mountSignedIn("/app/settings/notifications", plainUser);

	await vi.waitFor(() =>
		expect(
			el.shadowRoot?.querySelector("planu-notification-settings-view"),
		).not.toBeNull(),
	);
	expect(el.shadowRoot?.querySelector('[href*="/settings"]')).toBeNull();
	el.remove();
});

function titleLink(el: PlanuApp): HTMLAnchorElement | null {
	return el.shadowRoot?.querySelector<HTMLAnchorElement>("header h1 a") ?? null;
}

function backLink(el: PlanuApp): HTMLAnchorElement | null {
	return el.shadowRoot?.querySelector<HTMLAnchorElement>("a.back-link") ?? null;
}

test("el logo planu de la cabecera es un enlace a la lista de planes dentro del h1", async () => {
	const el = await mountSignedIn("/app/profile", someone);
	const link = await vi.waitFor(() => {
		const found = titleLink(el);
		if (!found) throw new Error("no title link yet");
		return found;
	});

	expect(link.getAttribute("href")).toBe("/app");
	const logo = link.querySelector("img");
	expect(logo?.getAttribute("src")).toBe("/logo.svg");
	expect(logo?.getAttribute("alt")).toBe("planu");
	expect(logo?.getAttribute("width")).toBe("40");
	expect(logo?.getAttribute("height")).toBe("40");
	el.remove();
});

test("pulsar el logo navega a la lista sin recargar la página", async () => {
	const el = await mountSignedIn("/app/profile", someone);
	const link = await vi.waitFor(() => {
		const found = titleLink(el);
		if (!found) throw new Error("no title link yet");
		return found;
	});

	const click = new MouseEvent("click", {
		bubbles: true,
		cancelable: true,
		button: 0,
	});
	link.dispatchEvent(click);

	expect(click.defaultPrevented).toBe(true);
	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app");
		expect(el.shadowRoot?.querySelector("planu-events-view")).not.toBeNull();
	});
	el.remove();
});

test("pulsar el logo con una tecla modificadora conserva el comportamiento nativo", async () => {
	const el = await mountSignedIn("/app/profile", someone);
	const link = await vi.waitFor(() => {
		const found = titleLink(el);
		if (!found) throw new Error("no title link yet");
		return found;
	});

	const click = new MouseEvent("click", {
		bubbles: true,
		cancelable: true,
		button: 0,
		ctrlKey: true,
	});
	// On macOS Ctrl opens no tab: unstopped, the test page itself navigates.
	let prevented = true;
	link.addEventListener("click", (event) => {
		prevented = event.defaultPrevented;
		event.preventDefault();
	});
	link.dispatchEvent(click);

	expect(prevented).toBe(false);
	expect(window.location.pathname).toBe("/app/profile");
	el.remove();
});

test("el perfil y el panel de admin muestran el enlace Back to my plans, y la lista no", async () => {
	const profile = await mountSignedIn("/app/profile", someone);
	await vi.waitFor(() => expect(backLink(profile)).not.toBeNull());
	expect(backLink(profile)?.getAttribute("href")).toBe("/app");
	expect(backLink(profile)?.textContent).toContain("Back to my plans");
	profile.remove();

	const admin = await mountSignedIn("/app/admin", adminUser);
	await vi.waitFor(() => expect(backLink(admin)).not.toBeNull());
	admin.remove();

	const home = await mountSignedIn("/app", someone);
	await vi.waitFor(() =>
		expect(home.shadowRoot?.querySelector("planu-events-view")).not.toBeNull(),
	);
	expect(backLink(home)).toBeNull();
	home.remove();
});

test("pulsar Back to my plans vuelve a la lista y deja el foco en el contenido", async () => {
	const el = await mountSignedIn("/app/profile", someone);
	const link = await vi.waitFor(() => {
		const found = backLink(el);
		if (!found) throw new Error("no back link yet");
		return found;
	});

	link.dispatchEvent(
		new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
	);

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app");
		expect(el.shadowRoot?.querySelector("planu-events-view")).not.toBeNull();
	});
	expect(backLink(el)).toBeNull();
	expect(el.shadowRoot?.activeElement?.tagName).toBe("MAIN");
	el.remove();
});

test("con la sesión abierta, la aplicación lleva el aviso de falta de conexión", async () => {
	window.history.pushState({}, "", "/app/profile");
	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	resolveSessionTo(el, someone);

	await vi.waitFor(() => {
		expect(el.shadowRoot?.querySelector("planu-offline-notice")).not.toBeNull();
	});
	el.remove();
});

test("abrir /app/ (como hace el icono de la app instalada) enseña la lista, no solo la cabecera", async () => {
	window.history.pushState({}, "", "/app/");
	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	resolveSessionTo(el, someone);

	await vi.waitFor(() => {
		expect(el.shadowRoot?.querySelector("planu-events-view")).not.toBeNull();
	});
	expect(window.location.pathname).toBe("/app");
	el.remove();
});

test("abrir /app/events/new enseña la página de evento nuevo y conserva el modo", async () => {
	const el = await mountSignedIn("/app/events/new?mode=text", someone);

	// The page's chunk (editor and generator included) loads on first use.
	await vi.waitFor(
		() =>
			expect(
				el.shadowRoot?.querySelector("planu-new-event-page"),
			).not.toBeNull(),
		{ timeout: 5000 },
	);
	expect(window.location.pathname).toBe("/app/events/new");
	expect(window.location.search).toBe("?mode=text");
	expect(backLink(el)).not.toBeNull();
	el.remove();
});

test("abrir /app/events/new/ con barra final lleva a la canónica conservando query y hash", async () => {
	const el = await mountSignedIn("/app/events/new/?mode=image#x", someone);

	// The page's chunk (editor and generator included) loads on first use.
	await vi.waitFor(
		() =>
			expect(
				el.shadowRoot?.querySelector("planu-new-event-page"),
			).not.toBeNull(),
		{ timeout: 5000 },
	);
	expect(window.location.pathname).toBe("/app/events/new");
	expect(window.location.search).toBe("?mode=image");
	expect(window.location.hash).toBe("#x");
	el.remove();
});

test("abrir /app/events/:id/edit (con o sin barra final) carga la ruta de eventos", async () => {
	for (const path of ["/app/events/abc/edit", "/app/events/abc/edit/"]) {
		const el = await mountSignedIn(path, someone);
		await vi.waitFor(
			() =>
				expect(
					el.shadowRoot?.querySelector("planu-event-route"),
				).not.toBeNull(),
			{ timeout: 5000 },
		);
		expect(window.location.pathname).toBe("/app/events/abc/edit");
		expect(backLink(el)).not.toBeNull();
		el.remove();
	}
});

test("abrir /app/events o /app/events/ lleva a la lista", async () => {
	for (const path of ["/app/events", "/app/events/"]) {
		const el = await mountSignedIn(path, someone);
		await vi.waitFor(() =>
			expect(el.shadowRoot?.querySelector("planu-events-view")).not.toBeNull(),
		);
		expect(window.location.pathname).toBe("/app");
		el.remove();
	}
});

test("una página que pide planu-navigate con replace vuelve a la lista sin apilar historial", async () => {
	const el = await mountSignedIn("/app/events/new", someone);
	const page = await vi.waitFor(
		() => {
			const found = el.shadowRoot?.querySelector("planu-new-event-page");
			if (!found) throw new Error("no page yet");
			return found;
		},
		{ timeout: 5000 },
	);
	const length = window.history.length;

	page.dispatchEvent(
		new CustomEvent("planu-navigate", {
			detail: { path: "/app", replace: true },
			bubbles: true,
			composed: true,
		}),
	);

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app");
		expect(el.shadowRoot?.querySelector("planu-events-view")).not.toBeNull();
	});
	expect(window.history.length).toBe(length);
	el.remove();
});

// ── GH-804 / HU-864: the inbox inside the header menu ──────────────────────

test("con sesión, la bandeja se reutiliza dentro del menú y su módulo se carga aparte", async () => {
	const el = await mountSignedIn("/app/profile", someone);

	await vi.waitFor(() => {
		// HU-864: no standalone inbox icon in the header; reused inside the menu.
		expect(
			el.shadowRoot?.querySelector("header > planu-inbox-link"),
		).toBeNull();
		const link = el.shadowRoot?.querySelector(
			"header wa-dropdown planu-inbox-link",
		);
		expect(link).not.toBeNull();
		expect(customElements.get("planu-inbox-link")).toBeDefined();
		// GH-848 / HU-864: «New plan» sits right before the menu.
		const dropdown = el.shadowRoot?.querySelector("header > wa-dropdown");
		expect(dropdown?.previousElementSibling?.localName).toBe(
			"planu-new-plan-link",
		);
		expect(customElements.get("planu-new-plan-link")).toBeDefined();
	});
	el.remove();
});

test("/app/inbox es una página privada: la bandeja", async () => {
	const el = await mountSignedIn("/app/inbox", someone);

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app/inbox");
		expect(el.shadowRoot?.querySelector("planu-inbox-page")).not.toBeNull();
	});
	el.remove();
});

test("/app/inbox?invite=<id> conserva el parámetro y enfoca esa invitación en la bandeja (HU-958)", async () => {
	const invites = [
		receivedInvite("MARKER_INV_OTHER"),
		receivedInvite("MARKER_INV_SHELL"),
	];
	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (list: ReceivedInvite[]) => void) => {
			next(invites);
			return () => {};
		},
	);
	const { host, el } = await mountWithSharing(
		"/app/inbox?invite=MARKER_INV_SHELL",
		plainUser,
		{ watchReceivedInvites } as unknown as SharingPort,
	);
	try {
		const page = await vi.waitFor(() => {
			const found = el.shadowRoot?.querySelector("planu-inbox-page");
			if (!found) throw new Error("no inbox page yet");
			return found;
		});

		expect(window.location.pathname).toBe("/app/inbox");
		expect(window.location.search).toBe("?invite=MARKER_INV_SHELL");
		await vi.waitFor(() => {
			const list = page.querySelector("planu-invitations-inbox");
			const target = list?.shadowRoot?.querySelector(
				'li[data-invite="MARKER_INV_SHELL"]',
			);
			const active = list?.shadowRoot?.activeElement;
			expect(target).not.toBeNull();
			expect(active).not.toBeNull();
			expect(target?.contains(active as Node)).toBe(true);
		});
	} finally {
		host.remove();
	}
});

const receivedInvite = (id: string) =>
	({
		id,
		eventId: `event-${id}`,
		eventTitle: id,
		inviteeUid: "u1",
		invitedByName: "Bea",
		role: "viewer",
	}) as ReceivedInvite;

function fakeSharing() {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			push = next;
			return () => {};
		},
	);
	return {
		port: { watchReceivedInvites } as unknown as SharingPort,
		watchReceivedInvites,
		push: (invites: ReceivedInvite[]) => push(invites),
	};
}

async function mountWithSharing(
	path: string,
	user: SessionUser,
	sharing: SharingPort,
) {
	window.history.pushState({}, "", path);
	const host = document.createElement("div");
	const users = new ContextProvider(host, {
		context: userContext,
		initialValue: user,
	});
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);
	const el = document.createElement("planu-app") as PlanuApp;
	host.append(el);
	await el.updateComplete;
	return { host, el, users };
}

/** Text a screen reader reads inside `root`, skipping `<style>` and `aria-hidden="true"`. */
function accessibleText(root: Node): string {
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.trim();
			if (text) parts.push(text);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		if (el.tagName === "STYLE" || el.getAttribute("aria-hidden") === "true") {
			return;
		}
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Visible text inside `root`, skipping `<style>`, `aria-hidden="true"` and `.wa-visually-hidden`. */
function visibleText(root: Node): string {
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.trim();
			if (text) parts.push(text);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		if (
			el.tagName === "STYLE" ||
			el.getAttribute("aria-hidden") === "true" ||
			el.classList.contains("wa-visually-hidden")
		) {
			return;
		}
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").trim();
}

/** Visible indicator elements inside the trigger button (excluding SVG icon, style and sr-only text). */
function triggerMarks(trigger: Element): Element[] {
	return [...trigger.querySelectorAll("*")].filter((child) => {
		if (
			child.tagName === "STYLE" ||
			child.closest("svg") ||
			child.classList.contains("wa-visually-hidden")
		) {
			return false;
		}
		const box = child.getBoundingClientRect();
		return box.width > 0 && box.height > 0;
	});
}

function menuTrigger(el: PlanuApp): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(
			'header wa-dropdown [slot="trigger"]',
		) ?? null
	);
}

function headerStatus(el: PlanuApp): string {
	return (
		el.shadowRoot?.querySelector("[role='status']")?.textContent?.trim() ?? ""
	);
}

test("el botón del menú muestra el icono de tres rayas en lugar del avatar y mide al menos 44px", async () => {
	const el = await mountSignedIn("/app/profile", {
		...plainUser,
		displayName: "Ana",
	});
	const trigger = await vi.waitFor(() => {
		const found = menuTrigger(el);
		if (!found) throw new Error("no menu trigger yet");
		return found;
	});
	await (trigger as HTMLElement & { updateComplete?: Promise<unknown> })
		.updateComplete;

	expect(trigger.querySelector("wa-avatar")).toBeNull();
	const icon = trigger.querySelector("svg");
	expect(icon).not.toBeNull();
	expect(icon?.getAttribute("aria-hidden")).toBe("true");
	expect(visibleText(trigger)).toBe("");
	expect(accessibleText(trigger)).toBe("Menu");
	expect(triggerMarks(trigger)).toHaveLength(0);
	expect(
		el.shadowRoot?.querySelector('header a[href="/app/inbox"]'),
	).toBeNull();

	const target = trigger.shadowRoot?.querySelector("button") ?? trigger;
	const box = target.getBoundingClientRect();
	expect(box.width).toBeGreaterThanOrEqual(44);
	expect(box.height).toBeGreaterThanOrEqual(44);
	el.remove();
});

test("elegir Bandeja de entrada en el menú navega a /app/inbox", async () => {
	const el = await mountSignedIn("/app/profile", plainUser);
	const menu = await menuOf(el);
	const item = menu.querySelector('wa-dropdown-item[value="inbox"]');
	expect(item).not.toBeNull();

	menu.dispatchEvent(new CustomEvent("wa-select", { detail: { item } }));

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app/inbox");
		expect(el.shadowRoot?.querySelector("planu-inbox-page")).not.toBeNull();
	});
	el.remove();
});

test("con invitaciones pendientes el botón lleva marca y su nombre accesible lo dice; sin pendientes desaparecen", async () => {
	const sharing = fakeSharing();
	const { host, el } = await mountWithSharing(
		"/app/profile",
		{ ...plainUser, displayName: "Ana" },
		sharing.port,
	);
	try {
		const menu = await menuOf(el);
		const trigger = menuTrigger(el) as HTMLElement;
		const inboxItem = menu.querySelector(
			'wa-dropdown-item[value="inbox"]',
		) as HTMLElement;

		await vi.waitFor(() =>
			expect(sharing.watchReceivedInvites).toHaveBeenCalledWith(
				"u1",
				expect.any(Function),
			),
		);

		sharing.push([]);
		await el.updateComplete;
		expect(triggerMarks(trigger)).toHaveLength(0);
		expect(accessibleText(trigger)).toBe("Menu");
		expect(inboxItem.querySelector(".count")).toBeNull();
		expect(headerStatus(el)).toBe("");

		sharing.push([receivedInvite("a"), receivedInvite("b")]);
		await vi.waitFor(() => {
			expect(triggerMarks(trigger)).toHaveLength(1);
		});
		expect(triggerMarks(trigger)[0]?.getAttribute("aria-hidden")).toBe("true");
		expect(accessibleText(trigger)).toContain("Menu");
		expect(accessibleText(trigger)).toContain("Pending invitations: 2");
		expect(inboxItem.querySelector(".count")?.textContent?.trim()).toBe("2");
		expect(inboxItem.querySelector(".count")?.getAttribute("aria-hidden")).toBe(
			"true",
		);
		expect(accessibleText(inboxItem)).toContain("Inbox");
		expect(accessibleText(inboxItem)).toContain("Pending invitations: 2");
		expect(
			el.shadowRoot?.querySelector("wa-dropdown [role='status']"),
		).toBeNull();
		expect(headerStatus(el)).toBe("Pending invitations: 2");

		const shown = new Promise((resolve) =>
			menu.addEventListener("wa-after-show", resolve, { once: true }),
		);
		menu.open = true;
		await shown;
		const header = el.shadowRoot?.querySelector("header") as HTMLElement;
		const { violations } = await axe.run(header, {
			runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
		});
		expect(violations.map(({ id }) => id)).toEqual([]);

		sharing.push([]);
		await vi.waitFor(() => {
			expect(triggerMarks(trigger)).toHaveLength(0);
		});
		expect(accessibleText(trigger)).toBe("Menu");
		expect(inboxItem.querySelector(".count")).toBeNull();
		expect(headerStatus(el)).toBe("No pending invitations");
	} finally {
		host.remove();
	}
});

test("una cuenta sin verificar sigue viendo avatar, nombre y correo en el menú, pero no la bandeja", async () => {
	const sharing = fakeSharing();
	const { host, el } = await mountWithSharing(
		"/app/profile",
		{ ...plainUser, displayName: "Ana", emailVerified: false },
		sharing.port,
	);
	try {
		const menu = await menuOf(el);
		const trigger = menuTrigger(el) as HTMLElement;
		await new Promise((resolve) => setTimeout(resolve, 50));
		await el.updateComplete;

		expect(identityLines(menu)).toEqual(["Ana", "a@example.com"]);
		expect(menu.querySelector(".identity wa-avatar")).not.toBeNull();
		expect(menu.querySelector('wa-dropdown-item[value="inbox"]')).toBeNull();
		expect(sharing.watchReceivedInvites).not.toHaveBeenCalled();
		expect(triggerMarks(trigger)).toHaveLength(0);
		expect(accessibleText(trigger)).toBe("Menu");
	} finally {
		host.remove();
	}
});

test("al cambiar de cuenta no queda rastro de las invitaciones de la anterior", async () => {
	const sharing = fakeSharing();
	const { host, el, users } = await mountWithSharing(
		"/app/profile",
		plainUser,
		sharing.port,
	);
	try {
		await menuOf(el);
		await vi.waitFor(() =>
			expect(sharing.watchReceivedInvites).toHaveBeenCalled(),
		);
		sharing.push([receivedInvite("a")]);
		await vi.waitFor(() =>
			expect(headerStatus(el)).toBe("Pending invitations: 1"),
		);

		// Muted: the link clears itself too, the shell must not depend on that.
		const link = el.shadowRoot?.querySelector("planu-inbox-link") as Element;
		link.dispatchEvent = () => true;
		users.setValue({ ...plainUser, uid: "u2", emailVerified: false });

		await vi.waitFor(() => expect(headerStatus(el)).toBe(""));
		const trigger = menuTrigger(el) as HTMLElement;
		expect(accessibleText(trigger)).toBe("Menu");
		expect(triggerMarks(trigger)).toHaveLength(0);
	} finally {
		host.remove();
	}
});

// ── HU-953: Notifications link in the header menu ───────────────────────────

test("choosing Notifications in the header menu opens /app/settings/notifications", async () => {
	const el = await mountSignedIn("/app/profile", plainUser);
	try {
		const menu = await menuOf(el);
		const item = menu.querySelector('wa-dropdown-item[value="notifications"]');
		expect(item).not.toBeNull();
		expect(item?.textContent?.trim()).toBe("Notifications");

		menu.dispatchEvent(new CustomEvent("wa-select", { detail: { item } }));

		await vi.waitFor(() => {
			expect(window.location.pathname).toBe("/app/settings/notifications");
			expect(
				el.shadowRoot?.querySelector("planu-notification-settings-view"),
			).not.toBeNull();
		});
	} finally {
		el.remove();
	}
});

test("the Notifications option in the header menu is reachable and activatable with the keyboard", async () => {
	const el = await mountSignedIn("/app/profile", plainUser);
	try {
		const menu = await menuOf(el);
		const trigger = menuTrigger(el) as HTMLElement;
		await (trigger as HTMLElement & { updateComplete?: Promise<unknown> })
			.updateComplete;

		const shown = new Promise((resolve) =>
			menu.addEventListener("wa-after-show", resolve, { once: true }),
		);
		trigger.focus();
		await userEvent.keyboard("{Enter}");
		await shown;
		expect(menu.open).toBe(true);

		const item = menu.querySelector<HTMLElement>(
			'wa-dropdown-item[value="notifications"]',
		);
		expect(item).not.toBeNull();
		expect(item?.getAttribute("role")).toBe("menuitem");

		const maxSteps = menu.querySelectorAll("wa-dropdown-item").length + 1;
		for (let step = 0; step < maxSteps; step++) {
			if (el.shadowRoot?.activeElement === item) break;
			await userEvent.keyboard("{ArrowDown}");
		}
		expect(el.shadowRoot?.activeElement).toBe(item);

		await userEvent.keyboard("{Enter}");
		await vi.waitFor(() => {
			expect(window.location.pathname).toBe("/app/settings/notifications");
			expect(
				el.shadowRoot?.querySelector("planu-notification-settings-view"),
			).not.toBeNull();
		});
	} finally {
		el.remove();
	}
});
