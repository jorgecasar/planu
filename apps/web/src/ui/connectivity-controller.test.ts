import { LitElement } from "lit";
import { expect, test } from "vitest";
import {
	type ConnectivitySource,
	createConnectivity,
} from "../domain/connectivity.js";
import { ConnectivityController } from "./connectivity-controller.js";

class Host extends LitElement {
	source: ConnectivitySource & { fire(next: boolean): void };
	controller: ConnectivityController;
	constructor() {
		super();
		const handlers: Record<string, Set<() => void>> = {
			online: new Set(),
			offline: new Set(),
		};
		this.source = {
			onLine: true,
			addEventListener: (t, l) => void handlers[t]?.add(l),
			removeEventListener: (t, l) => void handlers[t]?.delete(l),
			fire: (next) => {
				this.source.onLine = next;
				for (const l of handlers[next ? "online" : "offline"] ?? []) l();
			},
		};
		const connectivity = createConnectivity(this.source);
		this.controller = new ConnectivityController(this, () => connectivity);
	}
}
customElements.define("test-connectivity-host", Host);

test("expone el estado y repinta el host al cambiar", async () => {
	const host = document.createElement("test-connectivity-host") as Host;
	document.body.append(host);
	await host.updateComplete;
	expect(host.controller.online).toBe(true);

	host.source.fire(false);
	await host.updateComplete;
	expect(host.controller.online).toBe(false);
	host.remove();
});

test("al desmontar el host deja de escuchar", async () => {
	const host = document.createElement("test-connectivity-host") as Host;
	document.body.append(host);
	await host.updateComplete;
	host.remove();

	host.source.fire(false);

	expect(host.controller.online).toBe(true);
	expect(host.isUpdatePending).toBe(false);
});
