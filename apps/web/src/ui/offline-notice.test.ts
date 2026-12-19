import { afterEach, expect, test } from "vitest";
import {
	type ConnectivitySource,
	createConnectivity,
} from "../domain/connectivity.js";
import type { PlanuOfflineNotice } from "./offline-notice.js";
import "./offline-notice.js";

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

const mounted: PlanuOfflineNotice[] = [];
async function mount(s: ReturnType<typeof source>) {
	const el = document.createElement(
		"planu-offline-notice",
	) as PlanuOfflineNotice;
	el.connectivity = createConnectivity(s);
	document.body.append(el);
	mounted.push(el);
	await el.updateComplete;
	return el;
}
afterEach(() => {
	for (const el of mounted.splice(0)) el.remove();
});

// Not a live region: the toast is the only one that announces (ADR 0031), so
// the same change is not read twice. The text is still there to be seen.
const status = (el: PlanuOfflineNotice) =>
	el.shadowRoot?.querySelector("[data-offline-state]");

test("con conexión no muestra nada, pero el contenedor existe y no es región viva", async () => {
	const el = await mount(source(true));
	expect(status(el)).not.toBeNull();
	expect(status(el)?.textContent?.trim()).toBe("");
	expect(el.shadowRoot?.querySelector("[role], [aria-live]")).toBeNull();
});

test("sin conexión lo dice y explica qué pasa con los cambios", async () => {
	const el = await mount(source(false));
	expect(status(el)?.textContent).toMatch(/offline/i);
	expect(status(el)?.textContent).toMatch(/changes/i);
});

test("al perder y recuperar la conexión el texto aparece y desaparece", async () => {
	const s = source(true);
	const el = await mount(s);

	s.fire(false);
	await el.updateComplete;
	expect(status(el)?.textContent?.trim()).not.toBe("");

	s.fire(true);
	await el.updateComplete;
	expect(status(el)?.textContent?.trim()).toBe("");
});
