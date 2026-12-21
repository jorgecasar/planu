import type { InstallPort } from "../../domain/install-state.js";

let early: Event | undefined;
let port: Promise<InstallPort> | undefined;

/**
 * Chromium may fire `beforeinstallprompt` before the lazy install code loads
 * (#781): this tiny listener, attached at startup, keeps it until then.
 */
export function catchInstallPrompt(target: EventTarget): void {
	target.addEventListener("beforeinstallprompt", (event) => {
		event.preventDefault();
		early = event;
	});
}

/** The event caught so far, if any. */
export const earlyInstallPrompt = (): Event | undefined => early;

/** The port over the window, built once and only when first asked for. */
export function loadInstallPort(): Promise<InstallPort> {
	port ??= import("./install-source.js").then((module) =>
		module.createInstallSource(window, early),
	);
	return port;
}
