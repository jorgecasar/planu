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

export function createConnectivity(
	source: ConnectivitySource | undefined,
): Connectivity {
	return {
		online: () => source?.onLine ?? true,
		subscribe(listener) {
			if (!source) return () => {};
			const onOnline = () => listener(true);
			const onOffline = () => listener(false);
			source.addEventListener("online", onOnline);
			source.addEventListener("offline", onOffline);
			return () => {
				source.removeEventListener("online", onOnline);
				source.removeEventListener("offline", onOffline);
			};
		},
	};
}

let shared: Connectivity | undefined;

/** The app-wide one, over the window. */
export function appConnectivity(): Connectivity {
	shared ??= createConnectivity(
		typeof window === "undefined"
			? undefined
			: {
					get onLine() {
						return navigator.onLine;
					},
					addEventListener: (t, l) => window.addEventListener(t, l),
					removeEventListener: (t, l) => window.removeEventListener(t, l),
				},
	);
	return shared;
}
