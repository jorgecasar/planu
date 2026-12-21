import { expect, test, vi } from "vitest";
import { createBusyGuard } from "../../domain/busy-guard.js";
import {
	MANIFEST_VERSION,
	parseInstallMemory,
} from "../../domain/install-state.js";
import { createInstallSource, type InstallWindow } from "./install-source.js";

/** A window-like object with only what the adapter reads. */
function fakeWindow(
	options: {
		standalone?: boolean;
		iosStandalone?: boolean;
		userAgent?: string;
		storage?: "ok" | "denied";
	} = {},
) {
	const listeners: Record<string, Array<(event: Event) => void>> = {};
	const store = new Map<string, string>();
	const win: InstallWindow & {
		fire(type: string, event?: Event): void;
		store: Map<string, string>;
	} = {
		matchMedia: (query) => ({
			matches: query === "(display-mode: standalone)" && !!options.standalone,
		}),
		navigator: {
			userAgent: options.userAgent ?? "Mozilla/5.0 (Linux; Android 14)",
			maxTouchPoints: 5,
			...(options.iosStandalone ? { standalone: true } : {}),
		},
		addEventListener: (type, listener) => {
			listeners[type] = [...(listeners[type] ?? []), listener];
		},
		get localStorage() {
			if (options.storage === "denied") throw new Error("SecurityError");
			return {
				getItem: (key: string) => store.get(key) ?? null,
				setItem: (key: string, value: string) => void store.set(key, value),
			};
		},
		fire(type, event = new Event(type)) {
			for (const listener of listeners[type] ?? []) listener(event);
		},
		store,
	};
	return win;
}

const memory = (win: ReturnType<typeof fakeWindow>) =>
	parseInstallMemory(win.store.get("planu.install") ?? null);

const DAY = 24 * 60 * 60 * 1000;

function promptEvent(outcome: "accepted" | "dismissed") {
	const event = new Event("beforeinstallprompt", { cancelable: true });
	return Object.assign(event, {
		prompt: vi.fn(async () => {}),
		userChoice: Promise.resolve({ outcome, platform: "web" }),
	});
}

test("en standalone está instalada; también con navigator.standalone de iOS", () => {
	expect(createInstallSource(fakeWindow({ standalone: true })).state()).toBe(
		"installed",
	);
	const ios = fakeWindow({
		iosStandalone: true,
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
	});
	expect(createInstallSource(ios).state()).toBe("installed");
});

test("en iOS fuera de standalone ofrece los pasos a mano", () => {
	const ios = fakeWindow({
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
	});
	const source = createInstallSource(ios);
	expect(source.state()).toBe("ios-manual");
	expect(source.platform()).toBe("ios");
});

test("guarda beforeinstallprompt, evita la barra del navegador y avisa", () => {
	const win = fakeWindow();
	const source = createInstallSource(win);
	const listener = vi.fn();
	source.subscribe(listener);
	expect(source.state()).toBe("not-installable");

	const event = promptEvent("accepted");
	win.fire("beforeinstallprompt", event);

	expect(event.defaultPrevented).toBe(true);
	expect(source.state()).toBe("installable");
	expect(listener).toHaveBeenCalled();
});

test("toma el evento que llegó antes de cargar el módulo", () => {
	const early = promptEvent("dismissed");
	const source = createInstallSource(fakeWindow(), early);
	expect(source.state()).toBe("installable");
});

test("prompt() abre el diálogo una sola vez y devuelve la elección", async () => {
	const win = fakeWindow();
	const source = createInstallSource(win);
	const event = promptEvent("dismissed");
	win.fire("beforeinstallprompt", event);

	await expect(source.prompt()).resolves.toBe("dismissed");
	expect(event.prompt).toHaveBeenCalledTimes(1);
	// Single-use: the browser will not open it again with the same event.
	expect(source.state()).toBe("not-installable");
	await expect(source.prompt()).resolves.toBe("unavailable");
});

test("appinstalled suelta el evento y recuerda la instalación y la versión", () => {
	const win = fakeWindow();
	const source = createInstallSource(win);
	const listener = vi.fn();
	source.subscribe(listener);
	win.fire("beforeinstallprompt", promptEvent("accepted"));
	listener.mockClear();

	win.fire("appinstalled");

	expect(source.state()).toBe("not-installable");
	expect(memory(win)).toEqual({ installed: true, seen: MANIFEST_VERSION });
	expect(listener).toHaveBeenCalled();
});

test("invita con botón cuando hay evento y calla 14 días si se cierra", () => {
	const win = fakeWindow();
	let now = 100 * DAY;
	const source = createInstallSource(
		win,
		promptEvent("accepted"),
		3,
		() => now,
	);
	expect(source.offer()).toBe("invite");
	source.dismiss("invite");
	expect(memory(win).dismissedAt).toBe(now);
	expect(source.offer()).toBeUndefined();
	now += 14 * DAY;
	expect(source.offer()).toBe("invite");
});

test("en iOS la oferta son los pasos a mano", () => {
	const ios = fakeWindow({
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
	});
	expect(createInstallSource(ios).offer()).toBe("ios-steps");
});

test("rechazado el diálogo, calla 14 días", async () => {
	const win = fakeWindow();
	const source = createInstallSource(win, promptEvent("dismissed"), 3, () => 7);
	await source.prompt();
	expect(memory(win).dismissedAt).toBe(7);
});

test("la app instalada apunta la versión y avisa de reinstalar a los 3 días", () => {
	const win = fakeWindow({ standalone: true });
	let now = 100 * DAY;
	createInstallSource(win, undefined, 2, () => now);
	expect(memory(win)).toEqual({ seen: 2 });

	// A later build serves version 3: from now on it counts.
	const source = createInstallSource(win, undefined, 3, () => now);
	expect(memory(win)).toEqual({ seen: 2, since: now });
	expect(source.offer()).toBeUndefined();
	now += 3 * DAY;
	expect(source.offer()).toBe("reinstall");

	source.dismiss("reinstall");
	expect(source.offer()).toBeUndefined();
	source.reinstalled();
	expect(memory(win)).toEqual({ seen: 3 });
});

test("con un editor o un análisis en marcha no ofrece nada y avisa al acabar", () => {
	const guard = createBusyGuard();
	const release = guard.hold();
	const source = createInstallSource(
		fakeWindow(),
		promptEvent("accepted"),
		1,
		Date.now,
		guard,
	);
	const listener = vi.fn();
	source.subscribe(listener);
	expect(source.offer()).toBeUndefined();
	release();
	expect(listener).toHaveBeenCalled();
	expect(source.offer()).toBe("invite");
});

test("en standalone nunca invita, aunque llegue el evento", () => {
	const win = fakeWindow({ standalone: true });
	const source = createInstallSource(win, promptEvent("accepted"), 1);
	expect(source.offer()).toBeUndefined();
});

test("sin almacenamiento no rompe y sigue ofreciendo", () => {
	const source = createInstallSource(
		fakeWindow({ storage: "denied", standalone: true }),
	);
	expect(() => source.dismiss("invite")).not.toThrow();
	expect(source.offer()).toBeUndefined();
	const browser = createInstallSource(
		fakeWindow({ storage: "denied" }),
		promptEvent("accepted"),
	);
	expect(browser.offer()).toBe("invite");
});

test("dejar de escuchar deja de avisar", () => {
	const win = fakeWindow();
	const source = createInstallSource(win);
	const listener = vi.fn();
	source.subscribe(listener)();
	win.fire("beforeinstallprompt", promptEvent("accepted"));
	expect(listener).not.toHaveBeenCalled();
});
