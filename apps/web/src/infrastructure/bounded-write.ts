/**
 * Waits for a Firestore write without hanging the caller.
 *
 * Offline, Firestore settles the promise only when the server confirms, which
 * can be hours away. The change is already stored on the device and shown, and
 * it is sent when the connection returns (ADR 0030), so the caller must not
 * wait. A server that later refuses it has nobody left to tell, so the
 * rejection is dropped rather than left unhandled.
 *
 * `navigator.onLine` is not enough: with a network that is up but leads nowhere
 * it says yes and the server never answers. So even online the wait has a
 * limit; a refusal that comes sooner (rules) still reaches the caller.
 */
export async function boundedWrite(
	write: Promise<void>,
	online: () => boolean,
	graceMs: number,
): Promise<void> {
	write.catch(() => {});
	if (!online()) return;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			write,
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, graceMs);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}
