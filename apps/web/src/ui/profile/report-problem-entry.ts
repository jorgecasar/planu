import { msg } from "@lit/localize";
import { html, nothing, type ReactiveControllerHost } from "lit";
import { loadDialog } from "../load-dialog.js";

const loadForm = loadDialog(() => import("./report-problem-form.js"));

/**
 * The button of «My account» and the form it opens, whose code is only
 * downloaded on the first click.
 */
export class ReportProblemEntry {
	#open = false;
	readonly #host: Pick<ReactiveControllerHost, "requestUpdate">;

	constructor(host: Pick<ReactiveControllerHost, "requestUpdate">) {
		this.#host = host;
	}

	render() {
		return html`<div class="pages">
			<wa-button id="report-problem" appearance="plain" @click=${this.#onOpen}>
				${msg("Report a problem or share an idea")}
			</wa-button>
			${
				this.#open
					? html`<planu-report-problem-form
							@report-closed=${this.#onClosed}
						></planu-report-problem-form>`
					: nothing
			}
		</div>`;
	}

	// Arrows, not methods: Lit calls listeners with the host as `this`.
	#onOpen = async (): Promise<void> => {
		if (!(await loadForm())) return;
		this.#open = true;
		this.#host.requestUpdate();
	};

	#onClosed = (): void => {
		this.#open = false;
		this.#host.requestUpdate();
	};
}
