import {
	DEFAULT_VIEW,
	parseViewMode,
	type ViewMode,
} from "../domain/view-mode.js";

/**
 * Own prefix to avoid clashing with anything else on the same origin, and a
 * suffix with the view it belongs to.
 */
const VIEW_KEY = "planu.events.view";

/**
 * The view the user left set. What decides what is valid lives in
 * `domain/view-mode.ts`; all that's left here is access to storage.
 *
 * `storage` is optional and resolved **inside** the `try`, not as the
 * parameter's default value: naming `localStorage` can throw `SecurityError`
 * before reading anything, and a restrictive browser must lose the
 * preference, not the screen.
 */
export function readViewMode(storage?: Storage): ViewMode {
	try {
		return parseViewMode((storage ?? localStorage).getItem(VIEW_KEY));
	} catch {
		// Storage denied: use the default rather than break the view.
		return DEFAULT_VIEW;
	}
}

/** Saving the view is a convenience: if it fails, nothing is reported. */
export function writeViewMode(mode: ViewMode, storage?: Storage): void {
	try {
		(storage ?? localStorage).setItem(VIEW_KEY, mode);
	} catch {
		// Quota full or storage denied. The view keeps working.
	}
}
