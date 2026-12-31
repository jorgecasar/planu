import "@awesome.me/webawesome/dist/components/radio/radio.js";
import "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";

import { msg } from "@lit/localize";
import { css, html, nothing } from "lit";
import type { EventKind } from "../../domain/event-plan.js";
import { renderSection } from "./form-section.js";

/** The editor's three answers; `single` is stored as no `kind`. */
export type How = "single" | EventKind;

export const howQuestionStyles = css`
	summary .wa-color-text-link {
		margin-inline-start: auto;
		padding-inline: var(--wa-space-s);
	}
`;

/** One day can't span several: the answer then moves to `window`. */
export function selectHow(kind: How | undefined, spansDays: boolean): How {
	if (kind && kind !== "single") return kind;
	return spansDays ? "window" : "single";
}

/** Built per call: `msg()` must not freeze the language on import. */
function optionTitle(how: How): string {
	return {
		single: msg("One day"),
		multiDay: msg("Several days in a row"),
		window: msg("I pick which day I go"),
	}[how];
}

function renderOption(value: How, example: string) {
	return html`<wa-radio value=${value}>
		${optionTitle(value)}
		<div class="wa-caption-s">${example}</div>
	</wa-radio>`;
}

/** When editing, the question folds into its answer. */
export function renderHowFolded(selected: How, question: unknown) {
	return renderSection(
		"kind",
		html`<span class="wa-cluster wa-gap-2xs">
				<span class="wa-color-text-quiet">${msg("What is it like?")}</span>
				${optionTitle(selected)}
			</span>
			<span class="wa-color-text-link">${msg("Change")}</span>`,
		false,
		question,
	);
}

export function renderHowQuestion(
	selected: How,
	endMatched: boolean,
	onChange: (event: Event) => void,
	saved: object | undefined,
) {
	const question = html`<wa-radio-group
			name="kind"
			label=${msg("What is it like?")}
			.value=${selected}
			@change=${onChange}
		>
			${renderOption("single", msg("A dinner, an appointment, a concert"))}
			${renderOption("multiDay", msg("I go to all of them: a trip, a festival"))}
			${renderOption("window", msg("Open for a while: an exhibition, a market"))}
		</wa-radio-group>
		${
			endMatched && selected === "single"
				? html`<small role="status"
						>${msg("The end date is now the same as the start date.")}</small
					>`
				: nothing
		}`;
	// A saved plan already has its answer.
	return saved ? renderHowFolded(selected, question) : question;
}
