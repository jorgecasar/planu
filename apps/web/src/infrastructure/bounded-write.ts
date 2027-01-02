/** Told what became of a write after the caller stopped waiting for it. */
export interface BoundedWriteObserver {
	onLateRejection?: (error: unknown) => void;
	onLateSuccess?: () => void;
}

/**
 * Waits for a Firestore write without hanging the caller.
 *
 * Offline, Firestore settles the promise only when the server confirms, which
 * can be hours away. The change is already stored on the device and shown, and
 * it is sent when the connection returns (ADR 0030), so the caller must not
 * wait. What the server says after that goes to `observer` (HU-1550), never to
 * an unhandled rejection.
 *
 * `navigator.onLine` is not enough: with a network that is up but leads nowhere
 * it says yes and the server never answers. So even online the wait has a
 * limit; a refusal that comes sooner (rules) still reaches the caller.
 */
export async function boundedWrite(
	write: Promise<void>,
	online: () => boolean,
	graceMs: number,
	observer: BoundedWriteObserver = {},
): Promise<void> {
	let late = false;
	write.then(
		() => {
			if (late) observer.onLateSuccess?.();
		},
		(error: unknown) => {
			if (late) observer.onLateRejection?.(error);
		},
	);
	if (!online()) {
		late = true;
		return;
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			write,
			new Promise<void>((resolve) => {
				timer = setTimeout(() => {
					late = true;
					resolve();
				}, graceMs);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}
