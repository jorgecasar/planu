import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/tag/tag.js";

import type WaTag from "@awesome.me/webawesome/dist/components/tag/tag.js";
import { msg, str } from "@lit/localize";
import { css, html, type ReactiveControllerHost } from "lit";
import { repeat } from "lit/directives/repeat.js";
import type { PlanuEvent } from "../../domain/event.js";
import { formatEventDates, toInputDate } from "../../domain/format-dates.js";
import {
	type OpeningHours,
	type Shift,
	shiftSchema,
} from "../../domain/opening-hours.js";
import { getLocale } from "../../i18n/localization.js";
import { formatWeekdays, openingSentence } from "./opening-hours-section.js";

/** The caps of ADR 0041, the same as the schema's and the rules'. */
const MAX_SHIFTS = 10;
const MAX_CLOSED_DAYS = 100;

/** Monday first, numbered as `Date.getDay()`. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];

export type Hours = Partial<Pick<PlanuEvent, "shifts" | "closedDays">>;

interface ShiftRow {
	id: number;
	startDate: string;
	endDate: string;
	weekdays: readonly number[];
	opens: string;
	closes: string;
}

interface ClosedDayRow {
	id: number;
	date: string;
}

interface Rows {
	shifts: readonly ShiftRow[];
	closedDays: readonly ClosedDayRow[];
}

type ShiftText = "startDate" | "endDate" | "opens" | "closes";

export const hoursFieldStyles = css`
	.dates > .weekdays {
		flex-basis: 100%;
		margin: 0;
		padding: 0;
		border: 0;
	}
`;

function toDate(day: string): Date {
	return new Date(`${day}T00:00:00`);
}

/** The closed days already written. */
function closedDaysOf({ closedDays }: Rows): Date[] {
	return closedDays.flatMap(({ date }) => (date ? [toDate(date)] : []));
}

function shiftError(field: PropertyKey | undefined): string {
	if (field === "weekdays") return msg("Choose at least one day of the week.");
	if (field === "endDate") return msg("It cannot end before it starts.");
	if (field === "closes") return msg("It must close after it opens.");
	return msg("Check the hours.");
}

function parseShift(row: ShiftRow): Shift | string {
	const { startDate, endDate, weekdays, opens, closes } = row;
	if (!startDate || !endDate || !opens || !closes) {
		return msg("Fill in dates and times.");
	}
	const parsed = shiftSchema.safeParse({
		startDate: toDate(startDate),
		endDate: toDate(endDate),
		weekdays: [...weekdays].sort((a, b) => a - b),
		opens,
		closes,
	});
	return parsed.success
		? parsed.data
		: shiftError(parsed.error.issues[0]?.path[0]);
}

/**
 * The shifts and closed days of a period event in the editor (HU-1043, ADR
 * 0041). The host decides when to render it.
 */
export class HoursField {
	/** What the person changed; unset while the event's hours show. */
	#typed: Rows | undefined;
	#shown: Rows | undefined;
	#source: Hours | undefined;
	#nextId = 0;
	/** Rows showing their fields; the rest read as a sentence or a tag. */
	readonly #editing = new Set<number>();

	constructor(
		private readonly host: ReactiveControllerHost & {
			renderRoot: ParentNode;
		},
		private readonly options: { onEdit: () => void },
	) {}

	reset(): void {
		this.#typed = undefined;
		this.#source = undefined;
	}

	clear(): void {
		this.#typed = { shifts: [], closedDays: [] };
		this.host.requestUpdate();
	}

	/** The hours the fields hold, or why they can't be saved. */
	read(initial: Hours): { hours: Hours } | { error: string } {
		const rows = this.#rows(initial);
		const shifts: Shift[] = [];
		for (const row of rows.shifts) {
			const shift = parseShift(row);
			if (typeof shift === "string") return { error: shift };
			shifts.push(shift);
		}
		const closedDays = closedDaysOf(rows);
		if (closedDays.length < rows.closedDays.length) {
			return { error: msg("Fill in the closed day.") };
		}
		return {
			hours: {
				shifts: shifts.length ? shifts : undefined,
				closedDays: closedDays.length ? closedDays : undefined,
			},
		};
	}

	/** The complete hours on screen, to warn while they are being written. */
	current(initial: Hours): OpeningHours {
		const rows = this.#rows(initial);
		const shifts = rows.shifts
			.map(parseShift)
			.filter((shift) => typeof shift !== "string");
		return { shifts, closedDays: closedDaysOf(rows) };
	}

	render(initial: Hours) {
		const { shifts, closedDays } = this.#rows(initial);
		void this.#nameTags();
		return html`<div class="wa-stack">
			${repeat(
				shifts,
				(row) => row.id,
				(row, index) =>
					this.#editing.has(row.id)
						? this.#renderShift(row, index)
						: this.#renderSummary(row),
			)}
			<wa-button
				appearance="outlined"
				data-add-shift
				?disabled=${shifts.length >= MAX_SHIFTS}
				@click=${this.#addShift}
				>${msg("Add hours")}</wa-button
			>
			<div class="wa-cluster">
				${repeat(
					closedDays,
					(row) => row.id,
					(row) =>
						this.#editing.has(row.id)
							? this.#renderClosedDay(row)
							: this.#renderClosedTag(row),
				)}
			</div>
			<wa-button
				appearance="outlined"
				data-add-closed-day
				?disabled=${closedDays.length >= MAX_CLOSED_DAYS}
				@click=${this.#addClosedDay}
				>${msg("Add closed day")}</wa-button
			>
		</div>`;
	}

	/** Rows of the event, kept while it is the same so their ids are stable. */
	#rows(initial: Hours): Rows {
		if (this.#typed) return this.#typed;
		const same =
			this.#source?.shifts === initial.shifts &&
			this.#source?.closedDays === initial.closedDays;
		if (!this.#shown || !this.#source || !same) {
			this.#source = initial;
			this.#shown = this.#toRows(initial);
		}
		return this.#shown;
	}

	#toRows({ shifts = [], closedDays = [] }: Hours): Rows {
		return {
			shifts: shifts.map((shift) => ({
				...shift,
				id: this.#nextId++,
				startDate: toInputDate(shift.startDate),
				endDate: toInputDate(shift.endDate),
			})),
			closedDays: closedDays.map((day) => ({
				id: this.#nextId++,
				date: toInputDate(day),
			})),
		};
	}

	#renderSummary(row: ShiftRow) {
		const startDate = toDate(row.startDate);
		const endDate = toDate(row.endDate);
		const shift = { ...row, startDate, endDate };
		return html`<div class="wa-cluster" data-shift=${row.id}>
			<span>${openingSentence(shift, getLocale())}</span>
			<wa-button
				appearance="plain"
				@click=${() => this.#toggleEditing(row.id, `[data-shift="${row.id}"] wa-input`)}
				>${msg("Change")}</wa-button
			>
		</div>`;
	}

	#renderShift(row: ShiftRow, index: number) {
		const input = (
			key: ShiftText,
			type: "date" | "time",
			name: string,
			label: string,
		) => {
			const onType = (event: Event) => {
				const { value } = event.target as HTMLInputElement;
				this.#patch(row.id, { [key]: value ?? "" });
			};
			return html`<wa-input
				type=${type}
				name=${name}
				label=${label}
				.value=${row[key]}
				@input=${onType}
				@change=${onType}
			></wa-input>`;
		};
		return html`<fieldset class="dates" data-shift=${row.id}>
			<legend>${msg(str`Hours ${index + 1}`)}</legend>
			${input("startDate", "date", "shiftStartDate", msg("First day"))}
			${input("endDate", "date", "shiftEndDate", msg("Last day"))}
			${this.#renderWeekdays(row)}
			${input("opens", "time", "shiftOpens", msg("Opening time"))}
			${input("closes", "time", "shiftCloses", msg("Closing time"))}
			<wa-button
				appearance="plain"
				@click=${() => this.#remove(row.id, "[data-add-shift]")}
				>${msg("Remove hours")}</wa-button
			>
		</fieldset>`;
	}

	#renderWeekdays(row: ShiftRow) {
		const onToggle = (day: number) => (event: Event) => {
			const { checked } = event.target as HTMLInputElement;
			const others = row.weekdays.filter((other) => other !== day);
			this.#patch(row.id, { weekdays: checked ? [...others, day] : others });
		};
		return html`<fieldset class="weekdays">
			<legend>${msg("Days of the week")}</legend>
			<div class="wa-cluster">
				${WEEKDAYS.map(
					(day) => html`<label>
						<input
							type="checkbox"
							value=${day}
							.checked=${row.weekdays.includes(day)}
							@change=${onToggle(day)}
						/>
						${formatWeekdays([day], getLocale())}
					</label>`,
				)}
			</div>
		</fieldset>`;
	}

	#renderClosedTag(row: ClosedDayRow) {
		const day = toDate(row.date);
		return html`<wa-tag
			.withRemove=${true}
			data-closed-day
			@wa-remove=${() => this.#remove(row.id, "[data-add-closed-day]")}
			>${formatEventDates(day, day, true, getLocale())}</wa-tag
		>`;
	}

	#renderClosedDay(row: ClosedDayRow) {
		const onType = (event: Event) => {
			const { value } = event.target as HTMLInputElement;
			this.#patch(row.id, { date: value ?? "" });
		};
		return html`<div class="wa-cluster wa-align-items-end" data-closed-day>
			<wa-input
				type="date"
				name="closedDay"
				label=${msg("Closed on")}
				.value=${row.date}
				@input=${onType}
				@change=${onType}
			></wa-input>
			<wa-button
				appearance="outlined"
				?disabled=${!row.date}
				@click=${() => this.#toggleEditing(row.id, "[data-add-closed-day]")}
				>${msg("Add")}</wa-button
			>
			<wa-button
				appearance="plain"
				@click=${() => this.#remove(row.id, "[data-add-closed-day]")}
				>${msg("Cancel")}</wa-button
			>
		</div>`;
	}

	#update(change: (rows: Rows) => Partial<Rows>): void {
		const rows = this.#typed ?? this.#shown ?? { shifts: [], closedDays: [] };
		this.#typed = { ...rows, ...change(rows) };
		this.host.requestUpdate();
	}

	/** Ids are unique across both lists: only the row's own list changes. */
	#patch(id: number, patch: Partial<ShiftRow & ClosedDayRow>): void {
		const apply = <Row extends { id: number }>(row: Row): Row =>
			row.id === id ? { ...row, ...patch } : row;
		this.#update(({ shifts, closedDays }) => ({
			shifts: shifts.map(apply),
			closedDays: closedDays.map(apply),
		}));
	}

	#toggleEditing(id: number, focus: string): void {
		if (!this.#editing.delete(id)) this.#editing.add(id);
		this.host.requestUpdate();
		void this.#focus(focus);
	}

	/** Complete rows read as sentences again: one thing is edited at a time. */
	#foldShifts(): void {
		for (const row of (this.#typed ?? this.#shown)?.shifts ?? []) {
			if (typeof parseShift(row) !== "string") this.#editing.delete(row.id);
		}
	}

	/**
	 * `wa-tag` names every remove button just "Remove" and offers no way to
	 * change it: name each one after its day.
	 */
	async #nameTags(): Promise<void> {
		await this.host.updateComplete;
		const tags = this.host.renderRoot.querySelectorAll<WaTag>("wa-tag");
		for (const tag of tags) {
			await tag.updateComplete;
			const button = tag.shadowRoot?.querySelector("wa-button");
			const name = msg(str`Remove ${tag.textContent}`);
			button?.setAttribute("aria-label", name);
			button?.querySelector("wa-icon")?.setAttribute("label", name);
		}
	}

	readonly #addShift = (): void => {
		const id = this.#nextId++;
		const empty = { startDate: "", endDate: "", opens: "", closes: "" };
		this.#editing.add(id);
		this.#update(({ shifts }) => ({
			shifts: [...shifts, { ...empty, id, weekdays: [] }],
		}));
		this.options.onEdit();
	};

	readonly #addClosedDay = (): void => {
		this.#foldShifts();
		const id = this.#nextId++;
		this.#editing.add(id);
		this.#update(({ closedDays }) => ({
			closedDays: [...closedDays, { id, date: "" }],
		}));
		this.options.onEdit();
	};

	/** The button goes away with its row: keep the focus in the section. */
	#remove(id: number, focus: string): void {
		this.#update(({ shifts, closedDays }) => ({
			shifts: shifts.filter((row) => row.id !== id),
			closedDays: closedDays.filter((row) => row.id !== id),
		}));
		this.options.onEdit();
		void this.#focus(focus);
	}

	async #focus(selector: string): Promise<void> {
		await this.host.updateComplete;
		this.host.renderRoot.querySelector<HTMLElement>(selector)?.focus();
	}
}
