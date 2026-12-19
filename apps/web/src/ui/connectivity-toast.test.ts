import { afterEach, expect, test } from "vitest";
import {
	type ConnectivitySource,
	createConnectivity,
} from "../domain/connectivity.js";
import type { PlanuConnectivityToast } from "./connectivity-toast.js";
import "./connectivity-toast.js";

function source(onLine: boolean) {
	const handlers: Record<string, Set<() => void>> = {
		online: new Set(),
		offline: new Set(),
	};
	const s: ConnectivitySource & { fire(next: boolean): void } = {
		onLine,
		addEventListener: (t, l) => void handlers[t]?.add(l),
		removeEventListener: (t, l) => void handlers[t]?.delete(l),
		fire(next) {
			s.onLine = next;
			for (const l of handlers[next ? "online" : "offline"] ?? []) l();
		},
	};
	return s;
}

const mounted: PlanuConnectivityToast[] = [];
async function mount(s: ReturnType<typeof source>, delays = {}) {
	const el = document.createElement(
		"planu-connectivity-toast",
	) as PlanuConnectivityToast;
	el.connectivity = createConnectivity(s);
	Object.assign(el, { offlineDelayMs: 20, visibleMs: 80 }, delays);
	document.body.append(el);
	mounted.push(el);
	await el.updateComplete;
	return el;
}
afterEach(() => {
	for (const el of mounted.splice(0)) el.remove();
});

const text = (el: PlanuConnectivityToast) =>
	el.shadowRoot?.querySelector("[role='status']")?.textContent?.trim() ?? "";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("la región de estado existe desde el principio y está vacía", async () => {
	const el = await mount(source(true));
	expect(el.shadowRoot?.querySelectorAll("[role='status']")).toHaveLength(1);
	expect(text(el)).toBe("");
});

test("arrancar sin conexión no lanza ningún toast (para eso está el aviso fijo)", async () => {
	const el = await mount(source(false));
	await wait(60);
	expect(text(el)).toBe("");
});

test("al perder la conexión avisa, y se va solo", async () => {
	const s = source(true);
	const el = await mount(s);

	s.fire(false);
	await wait(40);
	await el.updateComplete;
	expect(text(el)).toMatch(/offline/i);

	await wait(120);
	await el.updateComplete;
	expect(text(el)).toBe("");
});

test("al recuperar la conexión lo dice", async () => {
	const s = source(true);
	const el = await mount(s);
	s.fire(false);
	await wait(40);

	s.fire(true);
	await wait(5);
	await el.updateComplete;
	expect(text(el)).toMatch(/back online|restored/i);
});

test("un parpadeo de la red no enseña nada", async () => {
	const s = source(true);
	const el = await mount(s, { offlineDelayMs: 60 });

	s.fire(false);
	await wait(10);
	s.fire(true);
	await wait(100);
	await el.updateComplete;

	expect(text(el)).toBe("");
});

test("el botón cierra el aviso sin esperar", async () => {
	const s = source(true);
	const el = await mount(s, { visibleMs: 5000 });
	s.fire(false);
	await wait(40);
	await el.updateComplete;

	el.shadowRoot?.querySelector<HTMLButtonElement>("button")?.click();
	await el.updateComplete;

	expect(text(el)).toBe("");
});
