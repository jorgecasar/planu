import { expect, test, vi } from "vitest";
import { type ConnectivitySource, createConnectivity } from "./connectivity.js";

function fakeSource(onLine: boolean) {
	const listeners = new Map<string, Set<() => void>>();
	const source: ConnectivitySource & { set(next: boolean): void } = {
		onLine,
		addEventListener(type, listener) {
			const set = listeners.get(type) ?? new Set();
			set.add(listener);
			listeners.set(type, set);
		},
		removeEventListener(type, listener) {
			listeners.get(type)?.delete(listener);
		},
		set(next) {
			source.onLine = next;
			for (const l of listeners.get(next ? "online" : "offline") ?? []) l();
		},
	};
	return {
		source,
		listenerCount: () => [...listeners.values()].flatMap((s) => [...s]).length,
	};
}

test("lee el estado inicial de la fuente", () => {
	expect(createConnectivity(fakeSource(true).source).online()).toBe(true);
	expect(createConnectivity(fakeSource(false).source).online()).toBe(false);
});

test("avisa al perder y al recuperar la conexión", () => {
	const { source } = fakeSource(true);
	const connectivity = createConnectivity(source);
	const seen = vi.fn();
	connectivity.subscribe(seen);

	source.set(false);
	source.set(true);

	expect(seen.mock.calls).toEqual([[false], [true]]);
});

test("al darse de baja deja de avisar y de escuchar la fuente", () => {
	const { source, listenerCount } = fakeSource(true);
	const connectivity = createConnectivity(source);
	const seen = vi.fn();
	const unsubscribe = connectivity.subscribe(seen);
	expect(listenerCount()).toBeGreaterThan(0);

	unsubscribe();
	source.set(false);

	expect(seen).not.toHaveBeenCalled();
	expect(listenerCount()).toBe(0);
});

test("sin fuente (sin navegador) se considera que hay conexión", () => {
	expect(createConnectivity(undefined).online()).toBe(true);
});

// Probe: the browser may never fire `offline` (airplane mode in an installed
// PWA, issue #756), so a light same-origin request backs the events up.
function probeRig(options: { onLine?: boolean; visible?: boolean } = {}) {
	const { source } = fakeSource(options.onLine ?? true);
	const docListeners = new Set<() => void>();
	const doc = {
		visibilityState: options.visible === false ? "hidden" : "visible",
		addEventListener: (_: "visibilitychange", l: () => void) =>
			docListeners.add(l),
		removeEventListener: (_: "visibilitychange", l: () => void) =>
			docListeners.delete(l),
	};
	const connListeners = new Set<() => void>();
	const connection = {
		addEventListener: (_: "change", l: () => void) => connListeners.add(l),
		removeEventListener: (_: "change", l: () => void) =>
			connListeners.delete(l),
	};
	const network = { up: true, calls: 0, hang: false };
	const fetchFn = vi.fn((_url: string, init: RequestInit) => {
		network.calls++;
		if (network.hang) {
			return new Promise<Response>((_, reject) => {
				init.signal?.addEventListener("abort", () =>
					reject(new Error("abort")),
				);
			});
		}
		return network.up
			? Promise.resolve(new Response(null, { status: 200 }))
			: Promise.reject(new TypeError("Failed to fetch"));
	});
	const connectivity = createConnectivity(source, {
		fetch: fetchFn,
		url: "/health.txt",
		document: doc,
		connection,
		timers: {
			set: (fn, ms) => setTimeout(fn, ms),
			clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
		},
	});
	const seen = vi.fn();
	const unsubscribe = connectivity.subscribe(seen);
	return {
		source,
		connectivity,
		seen,
		network,
		fetchFn,
		unsubscribe,
		doc,
		show(visible: boolean) {
			doc.visibilityState = visible ? "visible" : "hidden";
			for (const l of docListeners) l();
		},
		change() {
			for (const l of connListeners) l();
		},
		connListenerCount: () => connListeners.size,
		docListenerCount: () => docListeners.size,
	};
}

test("probe: one failed probe is not enough to go offline, two in a row are", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.network.up = false;

	await vi.advanceTimersByTimeAsync(10_000);
	expect(rig.connectivity.online()).toBe(true);
	await vi.advanceTimersByTimeAsync(5_000);

	expect(rig.connectivity.online()).toBe(false);
	expect(rig.seen.mock.calls).toEqual([[false]]);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: a success between failures resets the count", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.network.up = false;
	await vi.advanceTimersByTimeAsync(10_000); // failure 1
	rig.network.up = true;
	await vi.advanceTimersByTimeAsync(5_000); // success: count back to 0
	rig.network.up = false;
	await vi.advanceTimersByTimeAsync(10_000); // failure 1 again

	expect(rig.connectivity.online()).toBe(true);
	expect(rig.seen).not.toHaveBeenCalled();
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: while offline it probes every 5 s and recovers on the first success", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.network.up = false;
	await vi.advanceTimersByTimeAsync(15_000);
	expect(rig.connectivity.online()).toBe(false);
	const before = rig.network.calls;

	await vi.advanceTimersByTimeAsync(5_000);
	expect(rig.network.calls).toBe(before + 1);
	rig.network.up = true;
	await vi.advanceTimersByTimeAsync(5_000);

	expect(rig.connectivity.online()).toBe(true);
	expect(rig.seen.mock.calls).toEqual([[false], [true]]);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: the offline event is enough by itself, without waiting for probes", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.source.set(false);

	expect(rig.connectivity.online()).toBe(false);
	expect(rig.seen.mock.calls).toEqual([[false]]);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: the online event declares online and probes right away", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.source.set(false);
	rig.network.up = false;
	const before = rig.network.calls;

	rig.source.set(true);
	await vi.advanceTimersByTimeAsync(0);

	expect(rig.seen.mock.calls[1]).toEqual([true]);
	expect(rig.network.calls).toBe(before + 1);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: a Network Information change event triggers a probe", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	const before = rig.network.calls;

	rig.change();
	await vi.advanceTimersByTimeAsync(0);

	expect(rig.network.calls).toBe(before + 1);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: it does not probe while the page is hidden, and probes on return", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.show(false);
	const before = rig.network.calls;

	await vi.advanceTimersByTimeAsync(60_000);
	expect(rig.network.calls).toBe(before);

	rig.show(true);
	await vi.advanceTimersByTimeAsync(0);
	expect(rig.network.calls).toBe(before + 1);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: the online and connection-change events do not probe a hidden page either", async () => {
	vi.useFakeTimers();
	const rig = probeRig({ onLine: false });
	rig.show(false);
	const before = rig.network.calls;

	rig.source.set(true);
	rig.change();
	await vi.advanceTimersByTimeAsync(60_000);

	expect(rig.network.calls).toBe(before);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: a request that hangs is cut after 4 s and counts as a failure", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.network.hang = true;

	await vi.advanceTimersByTimeAsync(10_000 + 4_000);
	expect(rig.connectivity.online()).toBe(true);
	await vi.advanceTimersByTimeAsync(10_000 + 4_000);

	expect(rig.connectivity.online()).toBe(false);
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: it uses a cheap uncached HEAD request", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	await vi.advanceTimersByTimeAsync(10_000);

	const [url, init] = rig.fetchFn.mock.calls[0] ?? [];
	expect(url).toBe("/health.txt");
	expect(init).toMatchObject({ method: "HEAD", cache: "no-store" });
	rig.unsubscribe();
	vi.useRealTimers();
});

test("probe: unsubscribing stops the timers and every listener", async () => {
	vi.useFakeTimers();
	const rig = probeRig();
	rig.unsubscribe();
	const before = rig.network.calls;

	await vi.advanceTimersByTimeAsync(60_000);

	expect(rig.network.calls).toBe(before);
	expect(rig.connListenerCount()).toBe(0);
	expect(rig.docListenerCount()).toBe(0);
	vi.useRealTimers();
});
