import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/input/input.js";

import { msg, str } from "@lit/localize";
import { css, html, type ReactiveControllerHost } from "lit";
import { repeat } from "lit/directives/repeat.js";
import type { PlanuEvent } from "../../domain/event.js";
import { toInputDate } from "../../domain/format-dates.js";
import { type Shift, shiftSchema } from "../../domain/opening-hours.js";
import { getLocale } from "../../i18n/localization.js";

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

/** 1 January 2023 was a Sunday, day 0. */
function weekdayName(day: number): string {
	return new Intl.DateTimeFormat(getLocale(), { weekday: "short" }).format(
		new Date(2023, 0, 1 + day),
	);
}

function shiftError(field: PropertyKey | undefined): string {
	if (field === "weekdays") return msg("Choose at least one day of the week.");
	if (field === "endDate") return msg("A shift cannot end before it starts.");
	if (field === "closes") return msg("A shift must close after it opens.");
	return msg("Check the shifts.");
}

function parseShift(row: ShiftRow): Shift | string {
	const { startDate, endDate, weekdays, opens, closes } = row;
	if (!startDate || !endDate || !opens || !closes) {
		return msg("Fill in every date and time of each shift.");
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
		if (rows.closedDays.some(({ date }) => !date)) {
			return { error: msg("Fill in or remove the empty closed day.") };
		}
		const closedDays = rows.closedDays.map(({ date }) => toDate(date));
		return {
			hours: {
				shifts: shifts.length ? shifts : undefined,
				closedDays: closedDays.length ? closedDays : undefined,
			},
		};
	}

	render(initial: Hours) {
		const { shifts, closedDays } = this.#rows(initial);
		return html`<div class="wa-stack">
			${repeat(
				shifts,
				(row) => row.id,
				(row, index) => this.#renderShift(row, index),
			)}
			<wa-button
				appearance="outlined"
				data-add-shift
				?disabled=${shifts.length >= MAX_SHIFTS}
				@click=${this.#addShift}
				>${msg("Add shift")}</wa-button
			>
			${repeat(
				closedDays,
				(row) => row.id,
				(row) => this.#renderClosedDay(row),
			)}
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

	#renderShift(row: ShiftRow, index: number) {
		const input = (
			key: ShiftText,
			type: "date" | "time",
			name: string,
			label: string,
		) => {
			const onType = (event: Event) => {
				const { value } = event.target as HTMLInputElement;
				this.#patchShift(row.id, { [key]: value ?? "" });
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
		return html`<fieldset class="dates" data-shift>
			<legend>${msg(str`Shift ${index + 1}`)}</legend>
			${input("startDate", "date", "shiftStartDate", msg("First day"))}
			${input("endDate", "date", "shiftEndDate", msg("Last day"))}
			${this.#renderWeekdays(row)}
			${input("opens", "time", "shiftOpens", msg("Opening time"))}
			${input("closes", "time", "shiftCloses", msg("Closing time"))}
			<wa-button
				appearance="plain"
				data-remove-shift
				@click=${() => this.#removeShift(row.id)}
				>${msg("Remove shift")}</wa-button
			>
		</fieldset>`;
	}

	#renderWeekdays(row: ShiftRow) {
		const onToggle = (day: number) => (event: Event) =>
			this.#toggleDay(row.id, day, (event.target as HTMLInputElement).checked);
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
						${weekdayName(day)}
					</label>`,
				)}
			</div>
		</fieldset>`;
	}

	#renderClosedDay(row: ClosedDayRow) {
		const onType = (event: Event) => {
			const { value } = event.target as HTMLInputElement;
			this.#setClosedDay(row.id, value ?? "");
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
				appearance="plain"
				data-remove-closed-day
				@click=${() => this.#removeClosedDay(row.id)}
				>${msg("Remove closed day")}</wa-button
			>
		</div>`;
	}

	#update(change: (rows: Rows) => Partial<Rows>): void {
		const rows = this.#typed ?? this.#shown ?? { shifts: [], closedDays: [] };
		this.#typed = { ...rows, ...change(rows) };
		this.host.requestUpdate();
	}

	#patchShift(id: number, patch: Partial<ShiftRow>): void {
		this.#update(({ shifts }) => ({
			shifts: shifts.map((row) => (row.id === id ? { ...row, ...patch } : row)),
		}));
	}

	#toggleDay(id: number, day: number, checked: boolean): void {
		this.#update(({ shifts }) => ({
			shifts: shifts.map((row) => {
				if (row.id !== id) return row;
				const others = row.weekdays.filter((other) => other !== day);
				return { ...row, weekdays: checked ? [...others, day] : others };
			}),
		}));
	}

	#setClosedDay(id: number, date: string): void {
		this.#update(({ closedDays }) => ({
			closedDays: closedDays.map((row) => (row.id === id ? { id, date } : row)),
		}));
	}

	readonly #addShift = (): void => {
		const empty = { startDate: "", endDate: "", opens: "", closes: "" };
		this.#update(({ shifts }) => ({
			shifts: [...shifts, { ...empty, id: this.#nextId++, weekdays: [] }],
		}));
		this.options.onEdit();
	};

	readonly #addClosedDay = (): void => {
		this.#update(({ closedDays }) => ({
			closedDays: [...closedDays, { id: this.#nextId++, date: "" }],
		}));
		this.options.onEdit();
	};

	#removeShift(id: number): void {
		this.#update(({ shifts }) => ({
			shifts: shifts.filter((row) => row.id !== id),
		}));
		void this.#afterRemoval("[data-add-shift]");
	}

	#removeClosedDay(id: number): void {
		this.#update(({ closedDays }) => ({
			closedDays: closedDays.filter((row) => row.id !== id),
		}));
		void this.#afterRemoval("[data-add-closed-day]");
	}

	/** The button goes away with its row: keep the focus in the section. */
	async #afterRemoval(selector: string): Promise<void> {
		this.options.onEdit();
		await this.host.updateComplete;
		this.host.renderRoot.querySelector<HTMLElement>(selector)?.focus();
	}
}
