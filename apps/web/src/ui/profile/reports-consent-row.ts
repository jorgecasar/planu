import "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import { msg } from "@lit/localize";
import {
	html,
	type ReactiveController,
	type ReactiveControllerHost,
} from "lit";
import type { ConsentStore } from "../../domain/consent.js";

/**
 * The "send error and usage reports" row: shows the stored answer, follows it
 * when it changes elsewhere (the banner) and stores a new one.
 */
export class ReportsConsentRow implements ReactiveController {
	#unsubscribe: (() => void) | undefined;

	constructor(
		private readonly host: ReactiveControllerHost,
		private readonly consent: () => ConsentStore,
	) {
		host.addController(this);
	}

	hostConnected(): void {
		this.#unsubscribe = this.consent().subscribe(() => {
			this.host.requestUpdate();
		});
	}

	hostDisconnected(): void {
		this.#unsubscribe?.();
	}

	render() {
		return html`<wa-checkbox
			.checked=${this.consent().get() === "granted"}
			@change=${(event: Event) => {
				const { checked } = event.target as HTMLInputElement;
				this.consent().set(checked ? "granted" : "denied");
			}}
		>
			${msg("Error and usage reports")}
		</wa-checkbox>`;
	}
}
