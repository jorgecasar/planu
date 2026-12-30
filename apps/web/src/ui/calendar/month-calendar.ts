import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import { msg, str } from "@lit/localize";
import { html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	keyTarget,
	sameMonth,
	shiftMonth,
	startOfMonth,
} from "../../domain/grid-keyboard.js";
import { getLocale } from "../../i18n/localization.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import styles from "./month-calendar.css?inline";
import {
	buildMonthGrid,
	dayKey,
	firstDayOfWeek,
	type MonthCell,
} from "./month-grid.js";

/**
 * Month grid: a month, its complete weeks, and a mark on the days with plans.
 *
 * It receives events already filtered and only says what the person does:
 * `planu-day-selected` and `planu-month-changed`.
 *
 * **No calendar library**: CSS grid for the shape and `Intl.DateTimeFormat`
 * for the names. Spreading events across cells lives in `month-grid.ts`.
 *
 * The keyboard follows the APG `grid` pattern: arrows to move by days and
 * weeks, `Home` and `End` for the ends of the week, `Page Up` and `Page Down`
 * to change month, `Enter` or `Space` to choose the day, and **a single tab
 * stop** with roving focus —forty-two tabbable cells would take forty-two
 * keystrokes to cross—.
 */
@customElement("planu-month-calendar")
export class PlanuMonthCalendar extends LitElement {
	static override styles = [webAwesomeStyles, unsafeCSS(styles)];

	/** The events to spread across cells, already filtered by whoever mounts it. */
	@property({ attribute: false }) events: readonly StoredEvent[] = [];

	/** The visible month; navigating reassigns it. */
	@property({ attribute: false }) month: Date = startOfMonth(new Date());

	/** The chosen day, if any. */
	@property({ attribute: false }) selected: Date | undefined;

	/** What day today is. Passed as a parameter so tests don't depend on the clock. */
	@property({ attribute: false }) today: Date = new Date();

	/** Locale to use. Empty means whatever the interface is currently serving. */
	@property() locale = "";

	/** The day with roving focus. */
	@state() private focused: Date = new Date();

	/** What's announced when the month changes. Empty until the first change. */
	@state() private announcement = "";

	/**
	 * Focus is only returned to the grid when the keyboard itself moved it.
	 * Doing it on every render would steal it from the user every time a new
	 * event arrives through the property.
	 */
	#refocus = false;

	/**
	 * Reattaches the roving focus to the visible month.
	 *
	 * It's needed because the month can also change from the outside, and a
	 * focus pointing at another month would leave the grid without a single
	 * `tabindex="0"` cell: forty-two cells and not one tab stop, that is, a
	 * calendar outside the keyboard's reach.
	 *
	 * Today is preferred when it falls within range, which is the day the
	 * user expects to find when opening a calendar.
	 */
	override willUpdate(): void {
		if (this.#sameMonth(this.focused)) return;

		this.focused = this.#sameMonth(this.today)
			? new Date(this.today.getTime())
			: startOfMonth(this.month);
	}

	#sameMonth(date: Date): boolean {
		return sameMonth(date, this.month);
	}

	override render() {
		const locale = this.locale || getLocale();
		const grid = buildMonthGrid(this.events, this.month, locale, this.today);
		const focusKey = dayKey(this.focused);

		return html`
			<div class="toolbar">
				<p class="title" id="month-title">${grid.title}</p>

				<div class="nav">
					${this.#renderStep(-1, "‹", msg("Previous month"))}
					<wa-button
						appearance="outlined"
						size="s"
						@click=${() => this.#focus(new Date(this.today.getTime()))}
					>${msg("Today")}</wa-button>
					${this.#renderStep(1, "›", msg("Next month"))}
				</div>
			</div>

			<div
				class="grid"
				role="grid"
				aria-labelledby="month-title"
				@keydown=${this.#onKeydown}
			>
				<div class="row" role="row">
					${grid.weekdays.map(
						(weekday) => html`
							<span role="columnheader">
								<span class="wa-visually-hidden">${weekday.long}</span>
								<span aria-hidden="true">${weekday.short}</span>
							</span>
						`,
					)}
				</div>

				${grid.weeks.map(
					(week) => html`
						<div class="row" role="row">
							${week.map((cell) => this.#renderCell(cell, focusKey))}
						</div>
					`,
				)}
			</div>

			<div class="wa-visually-hidden" role="status">${this.announcement}</div>
		`;
	}

	#renderStep(delta: 1 | -1, arrow: string, label: string) {
		return html`<wa-button
			appearance="plain"
			size="s"
			@click=${() => this.#focus(shiftMonth(this.focused, this.month, delta))}
		>
			<span aria-hidden="true">${arrow}</span>
			<span class="wa-visually-hidden">${label}</span>
		</wa-button>`;
	}

	/**
	 * A cell.
	 *
	 * The full date goes as the first content, hidden from view, not as
	 * `aria-label`: the label would cover the count of plans.
	 */
	#renderCell(cell: MonthCell<StoredEvent>, focusKey: number) {
		const count = cell.events.length;
		const selected = !!this.selected && dayKey(this.selected) === cell.key;
		return html`
			<div
				role="gridcell"
				class=${cell.inMonth ? "" : "outside"}
				tabindex=${cell.key === focusKey ? "0" : "-1"}
				aria-current=${cell.isToday ? "date" : "false"}
				aria-selected=${selected ? "true" : "false"}
				data-key=${cell.key}
				@click=${() => this.#onCellClick(cell)}
			>
				<span class="wa-visually-hidden">${cell.label}</span>
				${
					cell.isToday
						? html`<wa-badge class="day" variant="brand" pill aria-hidden="true"
								>${cell.day}</wa-badge
							>`
						: html`<span class="day" aria-hidden="true">${cell.day}</span>`
				}
				${
					count > 0
						? html`<span class="mark" aria-hidden="true"></span>
								<span class="wa-visually-hidden">${this.#planCount(count)}</span>`
						: nothing
				}
			</div>
		`;
	}

	/** Two forms: the whole sentence changes between singular and plural. */
	#planCount(count: number): string {
		return count === 1 ? msg("1 plan") : msg(str`${count} plans`);
	}

	/**
	 * Clicking a cell moves the tab stop there.
	 *
	 * And if that cell was filler from another month, the **actual focus**
	 * also needs to be returned. The template doesn't carry keys, so Lit
	 * reuses nodes by position: when the new month repaints, the node the
	 * user just clicked stays focused but now holds a different day. Clicking
	 * July 1 from June, the `tabindex="0"` went to July 1 but the focus
	 * stayed on the node, which now held July 29: the next arrow key jumped
	 * twenty-seven days, leaving a screen reader on a cell it had said
	 * nothing about.
	 *
	 * The reattachment goes here and not inside `#focus()` because the
	 * toolbar buttons also go through there, and those shouldn't steal the
	 * focus.
	 */
	#onCellClick(cell: MonthCell<StoredEvent>): void {
		this.#refocus ||= !this.#sameMonth(cell.date);
		this.#focus(cell.date);
		this.#emit("planu-day-selected", cell.date);
	}

	override updated(): void {
		if (!this.#refocus) return;
		this.#refocus = false;

		this.renderRoot
			.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]')
			?.focus();
	}

	/** Where the focus lands is decided in `grid-keyboard.ts`; here it's moved. */
	#onKeydown(domEvent: KeyboardEvent): void {
		if (domEvent.key === "Enter" || domEvent.key === " ") {
			domEvent.preventDefault();
			this.#emit("planu-day-selected", this.focused);
			return;
		}
		const first = firstDayOfWeek(this.locale || getLocale());
		const target = keyTarget(domEvent, this.focused, this.month, first);
		if (!target) return;
		this.#focus(target);

		// Only after having recognized the key: the arrows scroll the page and
		// `Page Down` skips it entirely, and both things happening at once is
		// disorienting.
		domEvent.preventDefault();
		this.#refocus = true;
	}

	/** Moves the focus to a day, changing the month and announcing it if needed. */
	#focus(date: Date): void {
		const changed = !this.#sameMonth(date);
		this.focused = date;
		if (!changed) return;

		this.month = startOfMonth(date);
		this.#emit("planu-month-changed", this.month);

		// The month lives in a separate `role="status"` and not in the visible
		// title: marking the title as a live region would also announce it on
		// the first paint, when nobody has changed anything.
		const title = new Intl.DateTimeFormat(this.locale || getLocale(), {
			year: "numeric",
			month: "long",
		}).format(this.month);
		this.announcement = msg(str`Showing ${title}`);
	}

	#emit(type: string, detail: Date): void {
		this.dispatchEvent(new CustomEvent<Date>(type, { detail }));
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-month-calendar": PlanuMonthCalendar;
	}
}
