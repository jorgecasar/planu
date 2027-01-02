import type { ReactiveController, ReactiveControllerHost } from "lit";
import { busyGuard } from "../domain/busy-guard.js";

/** Holds the busy guard while its host has work a reload would lose. */
export class BusyHoldController implements ReactiveController {
	#release: (() => void) | undefined;

	constructor(host: ReactiveControllerHost) {
		host.addController(this);
	}

	set(working: boolean): void {
		if (working) this.#release ??= busyGuard.hold();
		else this.hostDisconnected();
	}

	hostDisconnected(): void {
		this.#release?.();
		this.#release = undefined;
	}
}
