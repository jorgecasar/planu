import { type BusyGuard, busyGuard } from "../../domain/busy-guard.js";
import {
	afterInstall,
	currentOffer,
	type InstallMemory,
	type InstallPort,
	type InstallState,
	installState,
	MANIFEST_VERSION,
	parseInstallMemory,
	platformOf,
	reinstalled,
	serializeInstallMemory,
	trackManifest,
} from "../../domain/install-state.js";
import { isStandalone } from "./standalone.js";

/** Chromium's event: not in the DOM typings. Single-use. */
interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<unknown>;
	readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** The parts of `window` the adapter reads, so tests need no browser APIs. */
export interface InstallWindow {
	matchMedia(query: string): { matches: boolean };
	navigator: {
		userAgent: string;
		maxTouchPoints?: number;
		/** iOS Safari only. */
		standalone?: boolean;
	};
	addEventListener(type: string, listener: (event: Event) => void): void;
	/** A getter that throws where storage is denied. */
	readonly localStorage: Pick<Storage, "getItem" | "setItem">;
}

const KEY = "planu.install";

/**
 * The browser side of `InstallPort` (issue #781): installed mode from
 * `display-mode: standalone` or `navigator.standalone`, the kept
 * `beforeinstallprompt` (its default mini-infobar prevented), `appinstalled`,
 * and the memory in `localStorage`, under the rules of `domain/install-state`.
 * `early` is the event caught before this module loaded; `served` the
 * manifest version of this build. In the installed app it records, on
 * creation, the version seen first and since when the served one differs.
 * Nothing is offered while `guard` holds work (an editor, an analysis): the
 * listeners hear again when it is released.
 */
export function createInstallSource(
	win: InstallWindow,
	early?: Event,
	served: number = MANIFEST_VERSION,
	now: () => number = Date.now,
	guard: BusyGuard = busyGuard,
): InstallPort & { state(): InstallState } {
	const listeners = new Set<() => void>();
	const notify = () => {
		for (const listener of [...listeners]) listener();
	};
	let deferred = early as BeforeInstallPromptEvent | undefined;
	const platform = platformOf(
		win.navigator.userAgent,
		win.navigator.maxTouchPoints,
	);

	const read = (): InstallMemory => {
		try {
			return parseInstallMemory(win.localStorage.getItem(KEY));
		} catch {
			// Blocked storage: behave as if nothing was remembered.
			return {};
		}
	};
	const write = (memory: InstallMemory) => {
		try {
			win.localStorage.setItem(KEY, serializeInstallMemory(memory));
		} catch {
			// A reminder may come back sooner; nothing else is lost.
		}
	};

	win.addEventListener("beforeinstallprompt", (event) => {
		event.preventDefault();
		deferred = event as BeforeInstallPromptEvent;
		notify();
	});
	win.addEventListener("appinstalled", () => {
		deferred = undefined;
		write(afterInstall(read(), served));
		notify();
	});

	const state = () =>
		installState({
			standalone: isStandalone(win),
			ios: platform === "ios",
			promptReady: deferred !== undefined,
		});
	const remember = (field: "dismissedAt" | "reinstallDismissedAt") =>
		write({ ...read(), [field]: now() });

	guard.onIdle(notify);
	if (state() === "installed") write(trackManifest(read(), served, now()));

	return {
		state,
		offer: () =>
			guard.isBusy() ? undefined : currentOffer(state(), read(), served, now()),
		platform: () => platform,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		async prompt() {
			const event = deferred;
			if (!event) return "unavailable";
			deferred = undefined;
			notify();
			await event.prompt();
			const { outcome } = await event.userChoice;
			if (outcome === "dismissed") remember("dismissedAt");
			return outcome;
		},
		dismiss: (offer) =>
			remember(offer === "reinstall" ? "reinstallDismissedAt" : "dismissedAt"),
		reinstalled: () => write(reinstalled(read(), served)),
	};
}
