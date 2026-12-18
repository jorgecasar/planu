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
