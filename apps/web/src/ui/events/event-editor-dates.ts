import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/input/input.js";

import { msg, str } from "@lit/localize";
import { css, html, nothing, type ReactiveControllerHost } from "lit";
import { ifDefined } from "lit/directives/if-defined.js";
import {
	changeDateField,
	clearEdges,
	type DateFields,
	endOnStartDay,
	followStart,
	fromDateFields,
	isNextDayEnd,
	oneDayEndDate,
	toDateFields,
} from "../../domain/date-fields.js";
import type { PlanuEvent } from "../../domain/event.js";
import type { How } from "./how-question.js";

export const editorDatesStyles = css`
	.dates {
		display: flex;
		flex-wrap: wrap;
		gap: var(--wa-space-m);
		padding: 0;
		border: 0;
	}

	.dates > legend {
		padding: 0;
		margin-block-end: var(--wa-space-xs);
		font-size: var(--wa-font-size-s);
		color: var(--wa-color-text-quiet);
	}

	.dates > * {
		flex: 1 1 10rem;
		min-inline-size: 0;
	}

	.dates > :is(wa-button, wa-callout, details, small) {
		flex-basis: 100%;
	}
`;

type DateSource = Partial<
	Pick<PlanuEvent, "startDate" | "endDate" | "allDay">
> & { day?: Date | undefined };

/**
 * The dates the form opens with. An event with only a start — saved
 * before HU-786 — opens with its default end, so saving completes it.
 */
export function shownDates(source: DateSource): DateFields {
	const initial = { startDate: source.day, ...source };
	return followStart(toDateFields(initial), !initial.endDate);
}

/**
 * An end time only exists with an end date (it is read from it), so "no end
 * date" is the same test the inputs use later: `!endDate && !endTime`.
 */
export function initialEndIsAuto(source: { endDate?: unknown }): boolean {
	return !source.endDate;
}

/**
 * Changing the start fills or drags an automatic end (`followStart`);
 * writing the end makes it the person's, unless they empty it.
 */
export function applyEditorDateChange(
	current: DateFields,
	name: keyof DateFields,
	value: string,
	options: { endIsAuto: boolean; oneDay: boolean },
) {
	const result = changeDateField(current, name, value, options);
	return { ...result, corrected: result.value !== value };
}

/** The period the form holds; "One day" has no end date field to read. */
export function readEditorPeriod(
	how: How,
	text: (key: string) => string,
	current: DateFields,
) {
	const fields: DateFields = {
		startDate: text("startDate"),
		startTime: text("startTime"),
		endDate: text("endDate"),
		endTime: text("endTime"),
	};
	if (how === "single") {
		fields.endDate = oneDayEndDate({ ...fields, endDate: current.endDate });
	}
	return fromDateFields(fields);
}

interface EditorDatesOptions {
	/** What the form opens from: the day, the event and the draft. */
	getSource: () => DateSource;
	/** Whether the period the fields hold is a "One day" plan. */
	isOneDay: (now: DateFields) => boolean;
	onEdit: () => void;
}

/** The date range of the editor: what was typed, and how the end follows. */
export class EditorDates {
	/**
	 * What the user has typed in the four date/time fields so far. It only
	 * feeds the `min`/`max` limits: the fields keep their own `.value`,
	 * read on submit, so a draft or AI-generated value is never overwritten.
	 */
	typed: Partial<DateFields> = {};

	/** Picking one day moved the end date: said under the question. */
	endMatched = false;

	/** A typed end was pulled back to the start: said under the end fields. */
	#endCorrected = false;

	/**
	 * Whether the end is empty or still the default `followStart` put there
	 * (HU-786), so it keeps following the start. An end the person writes,
	 * or one the event or the draft already brought, is theirs.
	 */
	#endIsAuto = true;

	constructor(
		private readonly host: ReactiveControllerHost & { renderRoot: ParentNode },
		private readonly options: EditorDatesOptions,
	) {}

	/** A new form starts from its own dates, not from the previous one's. */
	restart(source: { endDate?: unknown }): void {
		this.typed = {};
		this.#endIsAuto = initialEndIsAuto(source);
	}

	clearNotices(): void {
		this.endMatched = false;
		this.#endCorrected = false;
	}

	shown(): DateFields {
		return shownDates(this.options.getSource());
	}

	/** What the four fields hold now. */
	current(): DateFields {
		return { ...this.shown(), ...this.typed };
	}

	/** One day: a period of several ends on the day it starts. */
	matchEndToStart(): void {
		const next = endOnStartDay(this.current());
		if (!next) return;
		// Without an end time of its own, the end keeps following the start.
		this.#endIsAuto = !next.endTime;
		this.#commit(next);
		this.endMatched = true;
		this.#endCorrected = false;
	}

	/** One day asks for no end date, so its groups need no legend. */
	/** `zone` is the plan's, named where its hours are edited. */
	render(oneDay: boolean, zone?: string) {
		const dates = this.shown();
		const live = this.current();
		return html`<fieldset class="wa-stack" @change=${this.#onChange}
			aria-describedby=${ifDefined(zone && "plan-time-zone")}>
			<legend>${msg("When")}</legend>
			${
				zone
					? html`<small id="plan-time-zone" data-time-zone class="wa-font-size-s wa-color-text-quiet">${msg(str`Time zone: ${zone}`)}</small>`
					: nothing
			}
			<fieldset class="dates">
				${oneDay ? nothing : html`<legend>${msg("Starts (optional)")}</legend>`}
				<wa-input
					type="date"
					name="startDate"
					label=${oneDay ? msg("Day") : msg("Start date")}
					max=${ifDefined((!oneDay && live.endDate) || undefined)}
					.value=${dates.startDate}
				></wa-input>
				<wa-input
					type="time"
					name="startTime"
					label=${oneDay ? msg("Starts") : msg("Start time")}
					.value=${dates.startTime}
				></wa-input>
				${oneDay ? nothing : this.#renderClear("start", msg("Clear start"), live)}
			</fieldset>
			<fieldset class="dates">
				${oneDay ? nothing : html`<legend>${msg("Ends (optional)")}</legend>`}
				${oneDay ? nothing : this.#renderEndDate(live)}
				${this.#renderEndTime(dates, live, oneDay)}
				${
					oneDay
						? this.#renderClearDay(live)
						: this.#renderClear("end", msg("Clear end"), live)
				}
				${this.#renderEndCorrected()}
			</fieldset>
		</fieldset>`;
	}

	/** Bound to `live`: the field is created again after "One day". */
	#renderEndDate(live: DateFields) {
		return html`<wa-input
			type="date"
			name="endDate"
			label=${msg("End date")}
			min=${ifDefined(live.startDate || undefined)}
			.value=${live.endDate}
		></wa-input>`;
	}

	#renderEndTime(dates: DateFields, live: DateFields, oneDay: boolean) {
		// Same day: the end can't come before the start. In "One day" an
		// earlier end means the next day instead.
		const sameDay = live.startDate !== "" && live.startDate === live.endDate;
		const min = (!oneDay && sameDay && live.startTime) || undefined;
		const nextDay = oneDay && isNextDayEnd(live);
		return html`<wa-input
			type="time"
			name="endTime"
			label=${oneDay ? msg("Ends") : msg("End time")}
			hint=${ifDefined(nextDay ? msg("Ends the next day.") : undefined)}
			min=${ifDefined(min)}
			enterkeyhint="done"
			.value=${dates.endTime}
		></wa-input>`;
	}

	#renderEndCorrected() {
		if (!this.#endCorrected) return nothing;
		return html`<small role="status" data-end-corrected
			>${msg("The end was adjusted so it does not come before the start.")}</small
		>`;
	}

	#renderClearDay(live: DateFields) {
		if (!Object.values(live).join("")) return nothing;
		return html`<wa-button
			appearance="plain"
			@click=${() => this.#clear("start", "end")}
			>${msg("Clear date")}</wa-button
		>`;
	}

	/**
	 * Native date and time pickers can't always be emptied, on a phone above
	 * all. Offered only while there is something to clear, and for the end only
	 * without a start: a start alone can't be saved.
	 */
	#renderClear(edge: "start" | "end", label: string, live: DateFields) {
		if (!live[`${edge}Date`] && !live[`${edge}Time`]) return nothing;
		if (edge === "end" && (live.startDate || live.startTime)) return nothing;
		return html`<wa-button appearance="plain" @click=${() => this.#clear(edge)}
			>${label}</wa-button
		>`;
	}

	/**
	 * Empties one edge and leaves the other as it is; only a form with no dates
	 * left goes back to an automatic end.
	 */
	#clear(...edges: ("start" | "end")[]): void {
		const next = clearEdges(this.current(), edges);
		this.#endIsAuto = !Object.values(next).join("");
		this.#commit(next);
		this.clearNotices();
		this.options.onEdit();
		// The button goes away with the value: keep the focus in its group.
		this.host.renderRoot
			.querySelector<HTMLElement>(`[name="${edges[0]}Date"]`)
			?.focus();
	}

	/** Lit won't rewrite a field whose bound value didn't change. */
	#commit(fields: DateFields): void {
		for (const [key, value] of Object.entries(fields)) {
			const input = this.host.renderRoot.querySelector<
				HTMLElement & { value?: string }
			>(`[name="${key}"]`);
			if (input && input.value !== value) input.value = value;
		}
		this.typed = fields;
		this.host.requestUpdate();
	}

	/**
	 * Tracks the date/time fields so the pickers can block impossible
	 * ranges. The picker already greys out dates past the other end, but a
	 * typed value can still land outside: it is pulled back to the limit.
	 */
	readonly #onChange = (domEvent: Event): void => {
		const target = domEvent.target as HTMLElement & {
			name?: string;
			value?: string;
		};
		const name = target.name as keyof DateFields | undefined;
		const now = this.current();
		if (!name || !(name in now)) return;
		const { value, next, endIsAuto, corrected } = applyEditorDateChange(
			now,
			name,
			target.value ?? "",
			{ endIsAuto: this.#endIsAuto, oneDay: this.options.isOneDay(now) },
		);
		if (corrected) target.value = value;
		this.#endCorrected = corrected && name.startsWith("end");
		this.endMatched = false;
		this.#endIsAuto = endIsAuto;
		this.#commit(next);
	};
}
