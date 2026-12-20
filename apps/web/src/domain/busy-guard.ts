/**
 * Work the person has half done (an open editor, an analysis running): while
 * any is held, the app must not reload by itself to apply an update.
 */
export interface BusyGuard {
	/** Marks work in progress; the returned function releases it (once). */
	hold(): () => void;
	isBusy(): boolean;
	/** Calls back each time the last held work is released. */
	onIdle(listener: () => void): void;
}

export function createBusyGuard(): BusyGuard {
	let held = 0;
	const listeners: Array<() => void> = [];
	return {
		hold() {
			held += 1;
			let released = false;
			return () => {
				if (released) return;
				released = true;
				held -= 1;
				if (held === 0) for (const listener of listeners) listener();
			};
		},
		isBusy: () => held > 0,
		onIdle: (listener) => {
			listeners.push(listener);
		},
	};
}

/** The one the app shares: the screens hold it, the updater reads it. */
export const busyGuard: BusyGuard = createBusyGuard();
