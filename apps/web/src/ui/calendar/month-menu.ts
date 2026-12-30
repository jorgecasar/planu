import "@awesome.me/webawesome/dist/components/button/button.js";
import "./month-calendar.js";

import { html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { StoredEvent } from "../../domain/event.js";
import { toInputDate } from "../../domain/format-dates.js";
import { startOfMonth } from "../../domain/grid-keyboard.js";
import { getLocale } from "../../i18n/localization.js";
import { NEW_EVENT_PATH } from "../auth/guard.js";
import type { NavigateRequest } from "../navigation.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { plansOn, renderDayPlans } from "./day-plans.js";
import styles from "./month-menu.css?inline";

/**
 * The month beside the plans list: a button that opens it over the list, and
 * on desktop a month that is always there (see `month-menu.css`).
 */
@customElement("planu-month-menu")
export class PlanuMonthMenu extends LitElement {
	static override styles = [webAwesomeStyles, unsafeCSS(styles)];

	@property({ attribute: false }) events: readonly StoredEvent[] = [];

	@state() private open = false;
	@state() private month = startOfMonth(new Date());
	@state() private selected: Date | undefined;

	override render() {
		const locale = getLocale();
		const title = new Intl.DateTimeFormat(locale, {
			year: "numeric",
			month: "long",
		}).format(this.month);

		return html`
			<button
				type="button"
				class="toggle wa-outlined"
				aria-expanded=${this.open ? "true" : "false"}
				aria-controls="panel"
				@click=${this.#onToggle}
			>
				${title} <span aria-hidden="true">${this.open ? "▴" : "▾"}</span>
			</button>
			<div id="panel" class=${this.open ? "panel open" : "panel"}>
				<planu-month-calendar
					.events=${this.events}
					.month=${this.month}
					.selected=${this.selected}
					@planu-month-changed=${this.#onMonth}
					@planu-day-selected=${this.#onDay}
				></planu-month-calendar>
				${this.#renderSelected(locale)}
			</div>
		`;
	}

	#renderSelected(locale: string) {
		const day = this.selected;
		if (!day) return nothing;
		const create = `${NEW_EVENT_PATH}?mode=manual&date=${toInputDate(day)}`;
		return renderDayPlans(
			plansOn(this.events, day, locale),
			day,
			(path) => this.#navigate(path),
			() => this.#navigate(create),
		);
	}

	#onToggle(): void {
		this.open = !this.open;
	}

	/** A day of another month is no longer on screen. */
	#onMonth(event: CustomEvent<Date>): void {
		this.month = event.detail;
		this.selected = undefined;
	}

	#onDay(event: CustomEvent<Date>): void {
		this.selected = event.detail;
	}

	#navigate(path: string): void {
		this.dispatchEvent(
			new CustomEvent<NavigateRequest>("planu-navigate", {
				detail: { path },
				bubbles: true,
				composed: true,
			}),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-month-menu": PlanuMonthMenu;
	}
}
