import { type BusyGuard, busyGuard } from "../../domain/busy-guard.js";

/** The slice of `Document` this uses, so tests hand it a fake. */
export interface PageLike {
	visibilityState: DocumentVisibilityState;
	addEventListener(type: "visibilitychange", listener: () => void): void;
}

const APPLIED_AT_KEY = "planu:update-applied-at";
const COOLDOWN_MS = 5 * 60 * 1000;

/** Set once the watchers are registered: hands them a newer `apply`. */
let replaceApply: ((apply: () => void) => void) | undefined;

/**
 * Applies the waiting version when it costs the person nothing: nothing half
 * done, and either the page is out of sight or they have just navigated inside
 * the app. Never just because it was called while the page is visible.
 */
export function applyWhenSafe(
	apply: () => void,
	guard: BusyGuard = busyGuard,
	doc: PageLike = document,
	page: Pick<EventTarget, "addEventListener"> = window,
): void {
	// One set of watchers per page life; a later version only swaps `apply`,
	// because the worker of the earlier one is gone.
	if (replaceApply) {
		replaceApply(apply);
		return;
	}
	let latest = apply;
	replaceApply = (next) => {
		latest = next;
	};
	let applied = false;
	const applyIfIdle = () => {
		if (applied || guard.isBusy() || !startCooldown()) return;
		applied = true;
		latest();
	};
	const applyIfHidden = () => {
		if (doc.visibilityState === "hidden") applyIfIdle();
	};
	doc.addEventListener("visibilitychange", applyIfHidden);
	page.addEventListener("planu-navigated", applyIfIdle);
	guard.onIdle(applyIfHidden);
	applyIfHidden();
}

/**
 * False if this tab applied an update moments ago: one that failed would
 * otherwise reload forever. Also false with storage blocked, where that cannot
 * be told; the next cold start brings the new version anyway.
 */
function startCooldown(): boolean {
	try {
		const last = Number(window.sessionStorage.getItem(APPLIED_AT_KEY));
		if (last && Date.now() - last < COOLDOWN_MS) return false;
		window.sessionStorage.setItem(APPLIED_AT_KEY, String(Date.now()));
		return true;
	} catch {
		return false;
	}
}

/** Lets tests start from a clean page. */
export function resetApplyWhenSafe(): void {
	replaceApply = undefined;
}
