import type { ReactiveController, ReactiveControllerHost } from "lit";
import { appConnectivity, type Connectivity } from "../domain/connectivity.js";

/** Gives a component `online` and repaints it when that changes. */
export class ConnectivityController implements ReactiveController {
	#unsubscribe: (() => void) | undefined;
	online: boolean;

	constructor(
		private readonly host: ReactiveControllerHost,
		private readonly connectivity: () => Connectivity = appConnectivity,
	) {
		this.online = connectivity().online();
		host.addController(this);
	}

	hostConnected(): void {
		this.online = this.connectivity().online();
		this.#unsubscribe = this.connectivity().subscribe((online) => {
			this.online = online;
			this.host.requestUpdate();
		});
	}

	hostDisconnected(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
	}
}
