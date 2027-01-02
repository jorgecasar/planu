import "@awesome.me/webawesome/dist/components/button/button.js";
import "./month-calendar.js";

import { html, LitElement, type PropertyValues, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { StoredEvent } from "../../domain/event.js";
import { toInputDate } from "../../domain/format-dates.js";
import { sameMonth, startOfMonth } from "../../domain/grid-keyboard.js";
import { getLocale } from "../../i18n/localization.js";
import { NEW_EVENT_PATH } from "../auth/guard.js";
import type { NavigateRequest } from "../navigation.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import {
	dayHeading,
	ideaCount,
	ideasFor,
	plansOn,
	renderDayPlans,
} from "./day-plans.js";
import styles from "./month-menu.css?inline";
import { PanelLock } from "./panel-lock.js";

/** From here up the month is fixed beside the list (see `month-menu.css`). */
const DESKTOP_WIDTH = 1024;

/**
 * The month beside the plans list: below the desktop width a button that opens
 * it as a panel over the list, and on desktop a month that is always there.
 */
@customElement("planu-month-menu")
export class PlanuMonthMenu extends LitElement {
	static override styles = [webAwesomeStyles, unsafeCSS(styles)];

	@property({ attribute: false }) events: readonly StoredEvent[] = [];

	/** Passed as a parameter so tests don't depend on the clock. */
	@property({ attribute: false }) today: Date = new Date();

	/** Space-separated ids of what the open panel covers. */
	@property() controls = "";

	@state() private open = false;
	@state() private month = startOfMonth(new Date());
	@state() private selected: Date | undefined;
	@state() private announcement = "";

	readonly #lock = new PanelLock();

	override connectedCallback(): void {
		super.connectedCallback();
		window.addEventListener("resize", this.#onResize);
		window.addEventListener("keydown", this.#onKeydown);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		window.removeEventListener("resize", this.#onResize);
		window.removeEventListener("keydown", this.#onKeydown);
		// Another page is coming: its scroll is not this one's.
		this.#lock.release({ restoreScroll: false });
		this.open = false;
	}

	override willUpdate(changed: PropertyValues): void {
		if (!changed.has("today")) return;
		this.month = startOfMonth(this.today);
		this.selected = this.today;
	}

	override updated(): void {
		this.toggleAttribute("open", this.open);
	}

	override render() {
		const locale = getLocale();
		const title = new Intl.DateTimeFormat(locale, {
			year: "numeric",
			month: "long",
		}).format(this.month);
		const sameYear = this.month.getFullYear() === this.today.getFullYear();
		const short = new Intl.DateTimeFormat(locale, {
			year: sameYear ? undefined : "numeric",
			month: "short",
		}).format(this.month);

		return html`
			<button
				type="button"
				class="toggle wa-outlined"
				aria-expanded=${this.open ? "true" : "false"}
				aria-controls="panel"
				aria-label=${`${short}, ${title}`}
				@click=${this.#onToggle}
			>
				${short}&nbsp;<span class="arrow" aria-hidden="true"></span>
			</button>
			<div id="panel" class=${this.open ? "panel open" : "panel"}>
				<planu-month-calendar
					.events=${this.events}
					.month=${this.month}
					.selected=${this.selected}
					.today=${this.today}
					@planu-month-changed=${this.#onMonth}
					@planu-day-selected=${this.#onDay}
				></planu-month-calendar>
				${this.#renderSelected(locale)}
			</div>
			<div class="wa-visually-hidden" role="status">${this.announcement}</div>
		`;
	}

	#renderSelected(locale: string) {
		const day = this.selected;
		const date = day ? `&date=${toInputDate(day)}` : "";
		return renderDayPlans({
			day,
			plans: day ? plansOn(this.events, day, locale) : [],
			ideas: day ? ideasFor(this.events, day, this.today, locale) : [],
			locale,
			navigate: (path) => this.#navigate(path),
			onCreate: () => this.#navigate(`${NEW_EVENT_PATH}?mode=manual${date}`),
		});
	}

	#onToggle(): void {
		if (this.open) this.#close();
		else this.#open();
	}

	#open(): void {
		if (!this.selected && sameMonth(this.today, this.month)) {
			this.selected = this.today;
		}
		this.#lock.hold(this, this.controls);
		this.#placePanel();
		this.open = true;
	}

	#close(): void {
		this.open = false;
		this.#lock.release({ restoreScroll: true });
		this.renderRoot.querySelector<HTMLElement>(".toggle")?.focus();
	}

	/** The panel starts where the view does: right under the app header. */
	#placePanel(): void {
		const root = this.getRootNode();
		const top =
			root instanceof ShadowRoot ? root.host.getBoundingClientRect().top : 0;
		this.style.setProperty("--planu-panel-top", `${top}px`);
	}

	readonly #onResize = (): void => {
		if (!this.#lock.held) return;
		if (window.innerWidth < DESKTOP_WIDTH) {
			this.#placePanel();
			return;
		}
		this.#close();
		this.#focusMonth();
	};

	/**
	 * Desktop hides the toggle, so focus left on it (or already dropped by the
	 * browser) moves to the month. Focus anywhere else stays where it is.
	 */
	#focusMonth(): void {
		const { activeElement } = this.ownerDocument;
		const dropped = !activeElement || activeElement === document.body;
		const onToggle = this.shadowRoot?.activeElement?.matches(".toggle");
		if (!dropped && !onToggle) return;
		this.renderRoot
			.querySelector("planu-month-calendar")
			?.shadowRoot?.querySelector<HTMLElement>(
				'[role="gridcell"][tabindex="0"]',
			)
			?.focus();
	}

	readonly #onKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "Escape" || event.defaultPrevented || !this.open) return;
		event.preventDefault();
		this.#close();
	};

	/** A day of another month is no longer on screen. */
	#onMonth(event: CustomEvent<Date>): void {
		this.month = event.detail;
		this.selected = undefined;
	}

	#onDay(event: CustomEvent<Date>): void {
		const day = event.detail;
		const locale = getLocale();
		this.selected = day;
		const count = plansOn(this.events, day, locale).length;
		const ideas = ideasFor(this.events, day, this.today, locale).length;
		const heading = dayHeading(day, count, locale);
		this.announcement = ideas ? `${heading} · ${ideaCount(ideas)}` : heading;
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
