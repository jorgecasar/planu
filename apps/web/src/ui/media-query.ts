import type { ReactiveController, ReactiveControllerHost } from "lit";

/** From this width the listing's filters sit in a fixed left rail (HU-978). */
export const RAIL_QUERY = "(min-width: 1024px)";

/** Re-renders its host when a media query starts or stops matching. */
export class MediaQueryController implements ReactiveController {
	readonly #host: ReactiveControllerHost;
	readonly #list: MediaQueryList;
	readonly #onChange = (): void => this.#host.requestUpdate();

	constructor(host: ReactiveControllerHost, query: string) {
		this.#host = host;
		this.#list = window.matchMedia(query);
		host.addController(this);
	}

	get matches(): boolean {
		return this.#list.matches;
	}

	hostConnected(): void {
		this.#list.addEventListener("change", this.#onChange);
		// It may have changed while the host was out of the document.
		this.#host.requestUpdate();
	}

	hostDisconnected(): void {
		this.#list.removeEventListener("change", this.#onChange);
	}
}
