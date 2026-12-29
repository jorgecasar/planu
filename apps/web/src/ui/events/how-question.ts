import "@awesome.me/webawesome/dist/components/radio/radio.js";
import "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";

import { msg } from "@lit/localize";
import { css, html, nothing } from "lit";
import type { EventKind } from "../../domain/event-plan.js";

/** The editor's three answers; `single` is stored as no `kind`. */
export type How = "single" | EventKind;

export const howQuestionStyles = css`
	wa-radio small {
		display: block;
	}
`;

/** One day can't span several: the answer then moves to `window`. */
export function selectHow(kind: How | undefined, spansDays: boolean): How {
	if (kind && kind !== "single") return kind;
	return spansDays ? "window" : "single";
}

function renderOption(value: How, title: string, example: string) {
	return html`<wa-radio value=${value}>
		${title}
		<small class="wa-color-text-quiet">${example}</small>
	</wa-radio>`;
}

export function renderHowQuestion(
	selected: How,
	endMatched: boolean,
	onChange: (event: Event) => void,
) {
	return html`<wa-radio-group
			name="kind"
			label=${msg("What is it like?")}
			.value=${selected}
			@change=${onChange}
		>
			${renderOption(
				"single",
				msg("One day"),
				msg("A dinner, an appointment, a concert"),
			)}
			${renderOption(
				"multiDay",
				msg("Several days in a row"),
				msg("I go to all of them: a trip, a festival"),
			)}
			${renderOption(
				"window",
				msg("I pick which day I go"),
				msg("Open for a while: an exhibition, a market"),
			)}
		</wa-radio-group>
		${
			endMatched && selected === "single"
				? html`<small role="status"
						>${msg("The end date is now the same as the start date.")}</small
					>`
				: nothing
		}`;
}
