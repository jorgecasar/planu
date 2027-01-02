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

async function waitUntil<T>(
	probe: () => T | null | undefined,
	timeoutMs = 200,
): Promise<T | null> {
	const deadline = Date.now() + timeoutMs;
	let value = probe();
	while (!value && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		value = probe();
	}
	return value ?? null;
}

test("elegir Mi cuenta en la navegación navega al perfil", async () => {
	window.history.pushState({}, "", "/app");
	const el = document.createElement("planu-app") as PlanuApp;
	document.body.append(el);
	try {
		resolveSessionTo(el, someone);
		await el.updateComplete;
		const link = await waitUntil(
			() =>
				el.shadowRoot?.querySelector<HTMLAnchorElement>(
					'nav a[href="/app/profile"]',
				),
			200,
		);
		expect(link).not.toBeNull();
		if (!link) return;

		link.click();

		await vi.waitFor(() => {
			expect(window.location.pathname).toBe("/app/profile");
			expect(el.shadowRoot?.querySelector("planu-profile-view")).not.toBeNull();
		});
	} finally {
		el.remove();
	}
});

const primaryNavOf = (el: PlanuApp) =>
	waitUntil(() => {
		const navs = [
			...(el.shadowRoot?.querySelectorAll<HTMLElement>("nav") ?? []),
		];
		return (
			navs.find((nav) => nav.querySelector('a[href="/app/profile"]')) ?? null
		);
	}, 200);

async function mountSignedInWithContext(path: string, user: SessionUser) {
	window.history.pushState({}, "", path);
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: user });
	document.body.append(host);
	const el = document.createElement("planu-app") as PlanuApp;
	host.append(el);
	await el.updateComplete;
	return { host, el };
}

test("the hamburger menu is gone and name and email live as text on My account", async () => {
	const { host, el } = await mountSignedInWithContext("/app/profile", {
		...plainUser,
		displayName: "Ana",
	});
	try {
		expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();

		const profile = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		const root = profile?.shadowRoot;
		expect(root?.querySelector("[data-signed-in-as]")?.textContent).toContain(
			"a@example.com",
		);
		const name = await waitUntil(
			() =>
				root?.querySelector<HTMLInputElement>('wa-input[name="displayName"]'),
			1000,
		);
		expect(name?.value).toBe("Ana");
	} finally {
		host.remove();
	}
});

test("without a name My account shows the email without a header menu", async () => {
	const { host, el } = await mountSignedInWithContext(
		"/app/profile",
		plainUser,
	);
	try {
		expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();

		const profile = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		expect(
			profile?.shadowRoot?.querySelector("[data-signed-in-as]")?.textContent,
		).toContain("a@example.com");
	} finally {
		host.remove();
	}
});

test("a name saved in the profile updates the shell session without a reload", async () => {
	const el = await mountSignedIn("/app/profile", plainUser);
	try {
		await el.updateComplete;
		expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		const view = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(view).not.toBeNull();
		if (!view) return;

		view.dispatchEvent(
			new CustomEvent("display-name-updated", {
				detail: { ...plainUser, displayName: "Ana" },
				bubbles: true,
				composed: true,
			}),
		);
		await el.updateComplete;

		expect(
			(el as unknown as { user: SessionUser | null | undefined }).user
				?.displayName,
		).toBe("Ana");
	} finally {
		el.remove();
	}
});

test("the navigation passes axe without a header dropdown menu", async () => {
	const el = await mountSignedIn("/app/profile", {
		...plainUser,
		displayName: "Ana",
	});
	try {
		await el.updateComplete;
		expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		if (!nav) return;

		const { violations } = await axe.run(nav, {
			runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
		});
		expect(violations.map(({ id }) => id)).toEqual([]);
	} finally {
		el.remove();
	}
});

test("navigation order: Plans, Inbox, My account; secondary items live on My account", async () => {
	const { host, el } = await mountSignedInWithContext(
		"/app/profile",
		adminUser,
	);
	try {
		expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		if (!nav) return;

		const links = [...nav.querySelectorAll<HTMLAnchorElement>("a[href]")];
		expect(links.map((a) => a.getAttribute("href"))).toEqual([
			"/app",
			"/app/inbox",
			"/app/profile",
		]);
		expect(links[0]?.textContent?.trim()).toContain("Plans");
		expect(links[1]?.textContent?.trim()).toContain("Inbox");
		expect(links[2]?.textContent?.trim()).toContain("My account");

		const profile = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		if (!profile) return;
		const adminLink = await waitUntil(
			() => profile.shadowRoot?.querySelector('[href="/app/admin"]'),
			300,
		);
		expect(adminLink).not.toBeNull();
		expect(
			profile.shadowRoot
				?.querySelector('[href="/app/settings/notifications"]')
				?.textContent?.trim(),
		).toBe("Notifications");
		const privacy = profile.shadowRoot?.querySelector(
			'a[href$="/privacy.html"]',
		);
		expect(privacy?.getAttribute("href")).toBe("/privacy.html");
		// A new tab: nothing unsaved is lost, so the leave guard has nothing to ask.
		expect(privacy?.getAttribute("target")).toBe("_blank");
	} finally {
		host.remove();
	}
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

test("Mi cuenta ofrece Admin sólo con el claim admin", async () => {
	const admin = await mountSignedInWithContext("/app/profile", adminUser);
	try {
		const profile = await waitUntil(
			() => admin.el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		const adminLink = await waitUntil(
			() => profile?.shadowRoot?.querySelector('[href="/app/admin"]'),
			300,
		);
		expect(adminLink).not.toBeNull();
	} finally {
		admin.host.remove();
	}

	const plain = await mountSignedInWithContext("/app/profile", plainUser);
	try {
		const profile = await waitUntil(
			() => plain.el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(
			profile?.shadowRoot?.querySelector('[href="/app/admin"]'),
		).toBeNull();
	} finally {
		plain.host.remove();
	}
});

test("elegir Admin en Mi cuenta navega al panel", async () => {
	const { host, el } = await mountSignedInWithContext(
		"/app/profile",
		adminUser,
	);
	try {
		const profile = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		const link = await waitUntil(
			() =>
				profile?.shadowRoot?.querySelector<HTMLElement>('[href="/app/admin"]'),
			300,
		);
		expect(link).not.toBeNull();
		if (!link) return;

		link.click();

		await vi.waitFor(() => {
			expect(window.location.pathname).toBe("/app/admin");
			expect(el.shadowRoot?.querySelector("planu-admin-view")).not.toBeNull();
		});
	} finally {
		host.remove();
	}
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

test("el perfil y el panel de admin muestran el enlace ‹ Planes, y la lista no", async () => {
	const profile = await mountSignedIn("/app/profile", someone);
	await vi.waitFor(() => expect(backLink(profile)).not.toBeNull());
	const link = backLink(profile);
	expect(link?.getAttribute("href")).toBe("/app");
	expect(link?.textContent).toContain("Plans");
	expect(link?.querySelector('[aria-hidden="true"]')?.textContent).toBe("‹");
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

test("pulsar ‹ Planes vuelve a la lista y deja el foco en el contenido", async () => {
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

// ── GH-804 / HU-864 / HU-1179: the inbox inside primary navigation ─────────

test("con sesión, la bandeja se reutiliza dentro del enlace de navegación y su módulo se carga aparte", async () => {
	const el = await mountSignedIn("/app/profile", someone);
	try {
		await el.updateComplete;
		expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();
		const link = await waitUntil(
			() =>
				el.shadowRoot?.querySelector(
					'nav a[href="/app/inbox"] planu-inbox-link',
				),
			500,
		);
		expect(link).not.toBeNull();
		expect(customElements.get("planu-inbox-link")).toBeDefined();
		expect(el.shadowRoot?.querySelector("planu-new-plan-link")).not.toBeNull();
		expect(customElements.get("planu-new-plan-link")).toBeDefined();
	} finally {
		el.remove();
	}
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

function headerStatus(el: PlanuApp): string {
	return (
		el.shadowRoot?.querySelector("[role='status']")?.textContent?.trim() ?? ""
	);
}

test("desaparece el menú de tres rayas y cada enlace de navegación mide al menos 44px", async () => {
	const el = await mountSignedIn("/app/profile", {
		...plainUser,
		displayName: "Ana",
	});
	try {
		await el.updateComplete;
		expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		if (!nav) return;

		const links = [...nav.querySelectorAll<HTMLAnchorElement>("a[href]")];
		expect(links).toHaveLength(3);
		for (const link of links) {
			const box = link.getBoundingClientRect();
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(44);
		}
	} finally {
		el.remove();
	}
});

test("elegir Bandeja en la navegación lleva a /app/inbox", async () => {
	const el = await mountSignedIn("/app/profile", plainUser);
	try {
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		if (!nav) return;
		const link = nav.querySelector<HTMLAnchorElement>('a[href="/app/inbox"]');
		expect(link).not.toBeNull();

		link?.click();

		await vi.waitFor(() => {
			expect(window.location.pathname).toBe("/app/inbox");
			expect(el.shadowRoot?.querySelector("planu-inbox-page")).not.toBeNull();
		});
	} finally {
		el.remove();
	}
});

test("con invitaciones pendientes el enlace de Bandeja muestra el contador y su nombre accesible lo dice; sin pendientes desaparecen", async () => {
	const sharing = fakeSharing();
	const { host, el } = await mountWithSharing(
		"/app/profile",
		{ ...plainUser, displayName: "Ana" },
		sharing.port,
	);
	try {
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		if (!nav) return;
		const inboxLink = nav.querySelector<HTMLAnchorElement>(
			'a[href="/app/inbox"]',
		) as HTMLAnchorElement;

		await vi.waitFor(() =>
			expect(sharing.watchReceivedInvites).toHaveBeenCalledWith(
				"u1",
				expect.any(Function),
			),
		);

		sharing.push([]);
		await el.updateComplete;
		expect(inboxLink.querySelector(".count")).toBeNull();
		expect(headerStatus(el)).toBe("");

		sharing.push([receivedInvite("a"), receivedInvite("b")]);
		await vi.waitFor(() => {
			expect(inboxLink.querySelector(".count")?.textContent?.trim()).toBe("2");
		});
		expect(inboxLink.querySelector(".count")?.getAttribute("aria-hidden")).toBe(
			"true",
		);
		expect(accessibleText(inboxLink)).toContain("Inbox");
		expect(accessibleText(inboxLink)).toContain("Pending invitations: 2");
		expect(headerStatus(el)).toBe("Pending invitations: 2");

		const header = el.shadowRoot?.querySelector("header") as HTMLElement;
		const { violations } = await axe.run(header, {
			runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
		});
		expect(violations.map(({ id }) => id)).toEqual([]);

		sharing.push([]);
		await vi.waitFor(() => {
			expect(inboxLink.querySelector(".count")).toBeNull();
		});
		expect(headerStatus(el)).toBe("No pending invitations");
	} finally {
		host.remove();
	}
});

test("una cuenta sin verificar no ve la bandeja en la navegación ni escucha invitaciones", async () => {
	const sharing = fakeSharing();
	const { host, el } = await mountWithSharing(
		"/app/profile",
		{ ...plainUser, displayName: "Ana", emailVerified: false },
		sharing.port,
	);
	try {
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		if (!nav) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
		await el.updateComplete;

		expect(nav.querySelector('a[href="/app/inbox"]')).toBeNull();
		expect(nav.querySelector('a[href="/app/profile"]')).not.toBeNull();
		expect(sharing.watchReceivedInvites).not.toHaveBeenCalled();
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
		const nav = await primaryNavOf(el);
		expect(nav).not.toBeNull();
		if (!nav) return;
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
	} finally {
		host.remove();
	}
});

// ── HU-953 / HU-1179: Notifications link in My account ──────────────────────

test("choosing Notifications in My account opens /app/settings/notifications", async () => {
	const { host, el } = await mountSignedInWithContext(
		"/app/profile",
		plainUser,
	);
	try {
		const profile = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		const link = await waitUntil(
			() =>
				profile?.shadowRoot?.querySelector<HTMLElement>(
					'[href="/app/settings/notifications"]',
				),
			200,
		);
		expect(link).not.toBeNull();
		if (!link) return;
		expect(link.textContent?.trim()).toBe("Notifications");

		link.click();

		await vi.waitFor(() => {
			expect(window.location.pathname).toBe("/app/settings/notifications");
			expect(
				el.shadowRoot?.querySelector("planu-notification-settings-view"),
			).not.toBeNull();
		});
	} finally {
		host.remove();
	}
});

test("the Notifications option in My account is reachable and activatable with the keyboard", async () => {
	const { host, el } = await mountSignedInWithContext(
		"/app/profile",
		plainUser,
	);
	try {
		const profile = await waitUntil(
			() => el.shadowRoot?.querySelector("planu-profile-view"),
			1000,
		);
		expect(profile).not.toBeNull();
		const link = await waitUntil(
			() =>
				profile?.shadowRoot?.querySelector<HTMLElement>(
					'[href="/app/settings/notifications"]',
				),
			200,
		);
		expect(link).not.toBeNull();
		if (!link) return;

		link.focus();
		await userEvent.keyboard("{Enter}");
		await vi.waitFor(() => {
			expect(window.location.pathname).toBe("/app/settings/notifications");
			expect(
				el.shadowRoot?.querySelector("planu-notification-settings-view"),
			).not.toBeNull();
		});
	} finally {
		host.remove();
	}
});
