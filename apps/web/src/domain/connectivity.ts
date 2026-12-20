/**
 * Whether the browser says it has a network (ADR 0030). `navigator.onLine` is
 * only a hint: `true` can still mean no route to the server. It is good for
 * the opposite, because `false` is reliable, so the app uses it to stop
 * offering what cannot work, never to promise that something will.
 */
export interface ConnectivitySource {
	onLine: boolean;
	addEventListener(type: "online" | "offline", listener: () => void): void;
	removeEventListener(type: "online" | "offline", listener: () => void): void;
}

export interface Connectivity {
	online(): boolean;
	/** Calls `listener` on every change; returns the way to stop. */
	subscribe(listener: (online: boolean) => void): () => void;
}

/**
 * What backs the events up (issue #756). In an installed Android PWA the
 * browser may deliver no `offline` event and keep `navigator.onLine` at `true`
 * when airplane mode is switched on, so a light probe checks the network too.
 *
 * Cost: while the page is visible, one `HEAD` of a tiny same-origin file every
 * 10 s when the app believes it is online, every 5 s when it believes it is
 * offline (to notice the return) or after a failure (to confirm it), plus one on foreground, `online` and
 * Network Information `change`. Nothing is sent while the page is hidden.
 *
 * Hysteresis: the `offline` event alone declares offline (it is reliable);
 * the probe needs two failures in a row, so one lost request changes nothing.
 * The `online` event or one successful probe declares online.
 */
export interface ConnectivityProbe {
	fetch(url: string, init: RequestInit): Promise<unknown>;
	/** Same-origin file the service worker does not intercept. */
	url: string;
	document: {
		readonly visibilityState: string;
		addEventListener(type: "visibilitychange", listener: () => void): void;
		removeEventListener(type: "visibilitychange", listener: () => void): void;
	};
	/** `navigator.connection`, where the Network Information API exists. */
	connection?: {
		addEventListener(type: "change", listener: () => void): void;
		removeEventListener(type: "change", listener: () => void): void;
	};
	timers: {
		set(fn: () => void, ms: number): unknown;
		clear(handle: unknown): void;
	};
}

const PROBE_TIMEOUT_MS = 4000;
const ONLINE_INTERVAL_MS = 10_000;
const OFFLINE_INTERVAL_MS = 5000;
const FAILURES_TO_GO_OFFLINE = 2;

export function createConnectivity(
	source: ConnectivitySource | undefined,
	probe?: ConnectivityProbe,
): Connectivity {
	const listeners = new Set<(online: boolean) => void>();
	let stop: (() => void) | undefined;
	// Own state, only while someone listens (and so the events are tracked).
	let state = source?.onLine ?? true;

	function set(next: boolean): void {
		if (next === state) return;
		state = next;
		for (const listener of [...listeners]) listener(next);
	}

	function start(src: ConnectivitySource): () => void {
		state = src.onLine;
		let failures = 0;
		let timer: unknown;
		let inFlight = false;
		let stopped = false;

		const visible = () => probe?.document.visibilityState !== "hidden";
		const unschedule = () => {
			if (timer !== undefined) probe?.timers.clear(timer);
			timer = undefined;
		};
		const schedule = () => {
			unschedule();
			if (!probe || stopped || !visible()) return;
			timer = probe.timers.set(
				() => void check(),
				state && failures === 0 ? ONLINE_INTERVAL_MS : OFFLINE_INTERVAL_MS,
			);
		};
		async function reachable(p: ConnectivityProbe): Promise<boolean> {
			const controller = new AbortController();
			let timeout: unknown;
			const timedOut = new Promise<false>((resolve) => {
				timeout = p.timers.set(() => {
					controller.abort();
					resolve(false);
				}, PROBE_TIMEOUT_MS);
			});
			try {
				const request = p
					.fetch(p.url, {
						method: "HEAD",
						cache: "no-store",
						signal: controller.signal,
					})
					.then(
						() => true,
						() => false,
					);
				return await Promise.race([request, timedOut]);
			} finally {
				p.timers.clear(timeout);
			}
		}
		async function check(): Promise<void> {
			// Every probe goes through here, so the hidden-page rule lives here: the
			// `online` and `change` events can arrive while the page is in the
			// background, and a probe then is a request nobody is waiting for.
			if (!probe || inFlight || stopped || !visible()) return;
			unschedule();
			inFlight = true;
			try {
				if (await reachable(probe)) {
					failures = 0;
					set(true);
				} else if (++failures >= FAILURES_TO_GO_OFFLINE) {
					set(false);
				}
			} finally {
				inFlight = false;
				schedule();
			}
		}

		const onOnline = () => {
			failures = 0;
			set(true);
			void check();
		};
		const onOffline = () => {
			failures = 0;
			set(false);
			schedule();
		};
		const onChange = () => void check();
		const onVisibility = () => {
			if (visible()) void check();
			else unschedule();
		};

		src.addEventListener("online", onOnline);
		src.addEventListener("offline", onOffline);
		probe?.connection?.addEventListener("change", onChange);
		probe?.document.addEventListener("visibilitychange", onVisibility);
		schedule();

		return () => {
			stopped = true;
			unschedule();
			src.removeEventListener("online", onOnline);
			src.removeEventListener("offline", onOffline);
			probe?.connection?.removeEventListener("change", onChange);
			probe?.document.removeEventListener("visibilitychange", onVisibility);
		};
	}

	return {
		online: () => (stop ? state : (source?.onLine ?? true)),
		subscribe(listener) {
			if (!source) return () => {};
			listeners.add(listener);
			stop ??= start(source);
			return () => {
				listeners.delete(listener);
				if (listeners.size === 0) {
					stop?.();
					stop = undefined;
				}
			};
		},
	};
}

let shared: Connectivity | undefined;

/** Small static file (`public/health.txt`): never precached, so it goes to the network. */
export const PROBE_URL = "/health.txt";

/** The app-wide one, over the window: the only place that ties the real browser in. */
export function appConnectivity(): Connectivity {
	if (shared) return shared;
	if (typeof window === "undefined") {
		shared = createConnectivity(undefined);
		return shared;
	}
	const connection = (
		navigator as Navigator & {
			connection?: ConnectivityProbe["connection"];
		}
	).connection;
	shared = createConnectivity(
		{
			get onLine() {
				return navigator.onLine;
			},
			addEventListener: (t, l) => window.addEventListener(t, l),
			removeEventListener: (t, l) => window.removeEventListener(t, l),
		},
		{
			fetch: (url, init) => window.fetch(url, init),
			url: PROBE_URL,
			document,
			...(connection ? { connection } : {}),
			timers: {
				set: (fn, ms) => window.setTimeout(fn, ms),
				clear: (h) => window.clearTimeout(h as number),
			},
		},
	);
	return shared;
}
