import "@awesome.me/webawesome/dist/components/button/button.js";
import { msg, str } from "@lit/localize";
import { html, type TemplateResult } from "lit";

function resultsLabel(count: number): string {
	if (count === 0) return msg("Remove filters");
	return count === 1 ? msg("See 1 plan") : msg(str`See ${count} plans`);
}

/**
 * The drawer's footer action: show the matching plans, or remove the filters
 * when there is none. One button for both, so it keeps the focus.
 */
export function renderResultsButton(
	count: number,
	actions: { show: () => void; clear: () => void },
): TemplateResult {
	return html`<wa-button
		slot="footer"
		class="results"
		variant="brand"
		@click=${count === 0 ? actions.clear : actions.show}
	>
		${resultsLabel(count)}
	</wa-button>`;
}
