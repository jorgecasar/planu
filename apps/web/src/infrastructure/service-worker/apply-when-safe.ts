import { type BusyGuard, busyGuard } from "../../domain/busy-guard.js";

/** The slice of `Document` this uses, so tests hand it a fake. */
export interface PageLike {
	visibilityState: DocumentVisibilityState;
	addEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Applies the waiting version once the page is out of sight and nothing is
 * half done (an open editor, a pending picture, an analysis): the update then
 * costs nothing, and the next opening is already the new version. It tries when
 * the page hides, when the last held work ends, and right away.
 */
export function applyWhenSafe(
	apply: () => void,
	guard: BusyGuard = busyGuard,
	doc: PageLike = document,
): void {
	// One apply per page life: a second version arriving later only repeats the
	// notice, and the watchers below are registered once.
	if (watching) return;
	watching = true;
	let applied = false;
	const applyIfSafe = () => {
		if (applied || doc.visibilityState !== "hidden" || guard.isBusy()) return;
		applied = true;
		apply();
	};
	doc.addEventListener("visibilitychange", applyIfSafe);
	guard.onIdle(applyIfSafe);
	applyIfSafe();
}

let watching = false;

/** Lets tests start from a clean page. */
export function resetApplyWhenSafe(): void {
	watching = false;
}
