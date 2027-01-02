import type { ReactiveController, ReactiveControllerHost } from "lit";
import { busyGuard } from "../domain/busy-guard.js";

/** An element, or anything that only stands in for one (no lifecycle). */
export type BusyHost = Partial<
	Pick<ReactiveControllerHost, "addController"> & {
		readonly isConnected: boolean;
	}
>;

/** Holds the busy guard while its host has work a reload would lose. */
export class BusyHoldController implements ReactiveController {
	#release: (() => void) | undefined;

	readonly #host: BusyHost;

	constructor(host: BusyHost) {
		this.#host = host;
		host.addController?.(this);
	}

	set(working: boolean): void {
		// A save can settle after the element is gone: it must not hold again.
		if (working && this.#host.isConnected !== false) {
			this.#release ??= busyGuard.hold();
		} else this.hostDisconnected();
	}

	hostDisconnected(): void {
		this.#release?.();
		this.#release = undefined;
	}
}
