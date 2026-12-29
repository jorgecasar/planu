/**
 * Installing planu as an app, and reinstalling it when its manifest changes
 * (issue #781). Pure rules: the browser signals come from an infrastructure
 * adapter, the memory from `localStorage` through the same adapter.
 *
 * - `installed`: running as an installed app (`display-mode: standalone`, or
 *   `navigator.standalone` on iOS). Never invites.
 * - `installable`: the browser fired `beforeinstallprompt` and the event is kept.
 * - `ios-manual`: iOS outside standalone, which has no prompt: the steps of
 *   "Add to Home Screen" are all that can be offered.
 * - `not-installable`: anything else (desktop Firefox, already offered…).
 */
/** The parts of `window` that tell whether the app runs installed. */
export interface StandaloneWindow {
	matchMedia(query: string): { matches: boolean };
	navigator: {
		/** Also lets the real `window` type-check: `standalone` is not typed. */
		userAgent: string;
		/** iOS Safari only. */
		standalone?: boolean;
	};
}

export const isStandalone = (win: StandaloneWindow): boolean =>
	win.matchMedia("(display-mode: standalone)").matches ||
	win.navigator.standalone === true;

export type InstallState =
	"not-installable" | "installable" | "installed" | "ios-manual";

export type Platform = "android" | "ios" | "other";

export interface InstallSignals {
	standalone: boolean;
	ios: boolean;
	/** A `beforeinstallprompt` event is kept and not used yet. */
	promptReady: boolean;
}

/** What the app remembers between visits. Every field is optional. */
export interface InstallMemory {
	/** When the invitation was last closed. */
	dismissedAt?: number;
	/** Installed from here once: never invite again. */
	installed?: boolean;
	/** Manifest version the installed app saw first (standalone only). */
	seen?: number;
	/** Since when the served version differs from `seen`. */
	since?: number;
	/** When the reinstall notice was last closed. */
	reinstallDismissedAt?: number;
}

/** What the toast shows: an invitation (with the iOS steps or a button) or
 * the reinstall notice. */
export type InstallOffer = "invite" | "ios-steps" | "reinstall";

/**
 * What the UI needs (adapter in `infrastructure/install/`): the rules below
 * applied to the browser and the memory, so the toast only renders.
 */
export interface InstallPort {
	/** What to offer now, if anything. */
	offer(): InstallOffer | undefined;
	platform(): Platform;
	/** Calls back when the offer may have changed (event kept, app installed). */
	subscribe(listener: () => void): () => void;
	/** Opens the browser's dialog (single-use event); a refusal snoozes. */
	prompt(): Promise<"accepted" | "dismissed" | "unavailable">;
	/** Closed by the person: quiet for `INSTALL_SNOOZE_MS`. */
	dismiss(offer: InstallOffer): void;
	/** The person reinstalled: the served manifest is the one installed. */
	reinstalled(): void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A closed invitation or reinstall notice stays quiet this long. */
export const INSTALL_SNOOZE_MS = 14 * DAY_MS;

/** The served manifest must differ this long before asking to reinstall:
 * Chrome on Android updates the app by itself within a day or so. */
export const REINSTALL_GRACE_MS = 3 * DAY_MS;

/**
 * planu's own manifest version: `planu_manifest_version` in
 * `public/manifest.webmanifest` (browsers ignore unknown members) holds the
 * same number, and an arch test keeps both equal. Raise it when a change of
 * the manifest needs a reinstall (share_target, scope, id…).
 */
export const MANIFEST_VERSION = 1;

export function installState(signals: InstallSignals): InstallState {
	if (signals.standalone) return "installed";
	if (signals.promptReady) return "installable";
	return signals.ios ? "ios-manual" : "not-installable";
}

/** iPadOS presents itself as a Mac: the touch screen gives it away. */
export function platformOf(userAgent: string, maxTouchPoints = 0): Platform {
	if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
	if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "ios";
	return /Android/.test(userAgent) ? "android" : "other";
}

const quietSince = (at: number | undefined, now: number) =>
	at !== undefined && now - at < INSTALL_SNOOZE_MS;

export function shouldInvite(
	state: InstallState,
	memory: InstallMemory,
	now: number,
): boolean {
	if (state !== "installable" && state !== "ios-manual") return false;
	return !memory.installed && !quietSince(memory.dismissedAt, now);
}

/** The rules together: never an invitation in the installed app. */
export function currentOffer(
	state: InstallState,
	memory: InstallMemory,
	served: number,
	now: number,
): InstallOffer | undefined {
	if (state === "installed")
		return reinstallDue(memory, served, now) ? "reinstall" : undefined;
	if (!shouldInvite(state, memory, now)) return undefined;
	return state === "ios-manual" ? "ios-steps" : "invite";
}

/** Records the first version seen and since when the served one differs. */
export function trackManifest(
	memory: InstallMemory,
	served: number,
	now: number,
): InstallMemory {
	const { since, ...rest } = memory;
	if (memory.seen === undefined) return { ...rest, seen: served };
	if (memory.seen === served) return rest;
	return { ...rest, since: since ?? now };
}

export function reinstallDue(
	memory: InstallMemory,
	served: number,
	now: number,
): boolean {
	if (memory.seen === undefined || memory.seen === served) return false;
	if (memory.since === undefined || now - memory.since < REINSTALL_GRACE_MS)
		return false;
	return !quietSince(memory.reinstallDismissedAt, now);
}

/** Just installed (or reinstalled): it carries the served manifest. */
export function afterInstall(
	memory: InstallMemory,
	served: number,
): InstallMemory {
	return { ...reinstalled(memory, served), installed: true };
}

/** Reinstalled by hand: the served version is the one installed now. */
export function reinstalled(
	memory: InstallMemory,
	served: number,
): InstallMemory {
	const { since: _since, reinstallDismissedAt: _closed, ...rest } = memory;
	return { ...rest, seen: served };
}

const NUMBER_FIELDS = [
	"dismissedAt",
	"seen",
	"since",
	"reinstallDismissedAt",
] as const;

/** Anything unreadable is dropped: a bad value costs a reminder, not the app. */
export function parseInstallMemory(raw: string | null): InstallMemory {
	let data: unknown;
	try {
		data = JSON.parse(raw ?? "{}");
	} catch {
		// Corrupt memory is dropped: it only drives reminders.
		return {};
	}
	if (typeof data !== "object" || data === null || Array.isArray(data))
		return {};
	const record = data as Record<string, unknown>;
	const memory: InstallMemory = {};
	for (const key of NUMBER_FIELDS) {
		const value = record[key];
		if (typeof value === "number" && Number.isFinite(value))
			memory[key] = value;
	}
	if (record["installed"] === true) memory.installed = true;
	return memory;
}

export const serializeInstallMemory = (memory: InstallMemory): string =>
	JSON.stringify(memory);
