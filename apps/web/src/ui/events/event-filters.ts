import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import "@awesome.me/webawesome/dist/components/checkbox-group/checkbox-group.js";
import "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import "@awesome.me/webawesome/dist/components/drawer/drawer.js";
import "@awesome.me/webawesome/dist/components/radio/radio.js";
import { msg, str } from "@lit/localize";
import { html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";
import { type DateRangePreset, rangeFor } from "../../domain/date-ranges.js";
import {
	countDrawerFilters,
	type DateRange,
	type OwnershipFilter,
} from "../../domain/filter-events.js";
import { MediaQueryController, RAIL_QUERY } from "../media-query.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import styles from "./event-filters.css?inline";
import { renderResultsButton } from "./results-button.js";

export interface FiltersChange extends DateRange {
	searchTerm: string;
	ownership: OwnershipFilter;
	/** Combined with AND downstream: an event must carry all of them. */
	tags: string[];
}

/**
 * Reads the value from the native input that raised the event.
 *
 * `event.target.value` will not do: listening on the `wa-input` host, the
 * target arrives retargeted to the `wa-input` itself, whose `value` has not yet
 * synced with the inner input. The result is reading the previous value —
 * empty on the first keystroke — and filtering nothing.
 */
function readValue(event: globalThis.Event): string {
	const source = event.composedPath()[0] as HTMLInputElement | undefined;
	return source?.value ?? "";
}

/** On phones «Filters» shows an icon, so the header row fits (HU-1457). */
const COMPACT_QUERY = "(max-width: 40rem)";

/** A preset, or the dates typed by hand («Choose dates»). */
type When = DateRangePreset | "custom";

/** Text search, date range, and which inbox to show. */
/**
 * What the person typed, kept while the page lives: creating or editing an
 * event is a page of its own (#761), so the listing is rebuilt on the way back
 * and would lose its filters. Per person: another account starts clean.
 */
let remembered:
	| {
			ownerId: string;
			searchTerm: string;
			when: When | undefined;
			from: string;
			fromTime: string;
			to: string;
			toTime: string;
			ownership: OwnershipFilter;
			tags: string[];
	  }
	| undefined;

@customElement("planu-event-filters")
export class PlanuEventFilters extends LitElement {
	static override styles = [webAwesomeStyles, unsafeCSS(styles)];

	readonly #rail = new MediaQueryController(this, RAIL_QUERY);
	readonly #compact = new MediaQueryController(this, COMPACT_QUERY);

	@state() private drawerOpen = false;

	@state() private searchTerm = "";
	/** Unset until the person picks one: no date filter. */
	@state() private when: When | undefined;
	@state() private from = "";
	@state() private fromTime = "";
	@state() private to = "";
	@state() private toTime = "";
	@state() private ownership: OwnershipFilter = "all";
	@state() private tags: string[] = [];

	/** Whose filters these are, so they are kept for that person only. */
	@property({ attribute: false }) ownerId: string | undefined;

	/** Plans the current filters leave; unset until the list has loaded. */
	@property({ attribute: false }) matchCount: number | undefined;

	#restored = false;

	override willUpdate(): void {
		// The rail has no drawer: going back below it must not reopen one.
		if (this.#rail.matches) this.drawerOpen = false;
		if (this.#restored || !this.ownerId) return;
		this.#restored = true;
		const back = remembered?.ownerId === this.ownerId ? remembered : undefined;
		if (!back) return;
		this.searchTerm = back.searchTerm;
		this.when = back.when;
		this.from = back.from;
		this.fromTime = back.fromTime;
		this.to = back.to;
		this.toTime = back.toTime;
		this.ownership = back.ownership;
		this.tags = [...back.tags];
		// The view hears the restored filters like any other change.
		void this.updateComplete.then(() => this.#emit());
	}

	/** The tags the user already uses. Empty means no tag filter is offered. */
	@property({ attribute: false }) availableTags: readonly string[] = [];

	/** Puts the keyboard focus in the search field. */
	focusSearch(): void {
		this.renderRoot
			.querySelector<HTMLElement>('wa-input[type="search"]')
			?.focus();
	}

	override render() {
		return this.#rail.matches ? this.#renderRail() : this.#renderToolbar();
	}

	#renderRail() {
		// The search sits apart, over the list (HU-1000); DOM order follows the
		// columns: rail first.
		return html`
			<aside aria-label=${msg("Filters")}>
				${this.#renderPanel("vertical")}
				${this.#filtered ? this.#renderClear() : nothing}
			</aside>
			<form role="search" @submit=${this.#onSubmit}>
				${this.#renderSearch()}
			</form>
		`;
	}

	#renderToolbar() {
		const count = countDrawerFilters({
			ownership: this.ownership,
			preset: this.#preset,
			from: this.from,
			to: this.to,
			tags: this.tags,
		});

		// Clear sits outside the drawer, so a lone search stays clearable, and
		// outside the search field, so it never covers what is typed (HU-1399).
		return html`
			<form class="toolbar" role="search" @submit=${this.#onSubmit}>
				${this.#renderSearch()}

				<wa-drawer
					label=${msg("Filters")}
					.open=${this.drawerOpen}
					@wa-after-hide=${this.#onDrawerHidden}
				>
					${this.#renderPanel("horizontal")}
					${this.#renderResults()}
				</wa-drawer>

				${this.#renderToggle(count)}
				${this.#filtered ? this.#renderClear() : nothing}
			</form>
		`;
	}

	/** Compact: the text stays as the name; an icon and the count are seen. */
	#renderToggle(count: number) {
		const label = count > 0 ? msg(str`Filters (${count})`) : msg("Filters");
		const compact = this.#compact.matches;
		const icon = html`<svg viewBox="0 0 24 24" width="1.25em" height="1.25em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M4 6h16M7 12h10M10 18h4"></path></svg>`;
		return html`<wa-button
			class="filters-toggle"
			appearance="outlined"
			aria-label=${ifDefined(compact ? label : undefined)}
			@click=${this.#openDrawer}
		>
			${compact ? icon : nothing}
			<span class=${compact ? "wa-visually-hidden" : ""}>${label}</span>
			${compact && count > 0 ? html`<span class="filters-count" aria-hidden="true" data-count=${count}></span>` : nothing}
		</wa-button>`;
	}

	get #filtered(): boolean {
		return (
			this.searchTerm !== "" ||
			this.#preset !== undefined ||
			this.from !== "" ||
			this.to !== "" ||
			this.ownership !== "all" ||
			this.tags.length > 0
		);
	}

	get #preset(): DateRangePreset | undefined {
		return this.when === "custom" ? undefined : this.when;
	}

	#renderSearch() {
		return html`<wa-input
			type="search"
			name="search"
			autocomplete="off"
			placeholder=${msg("Search plans")}
			enterkeyhint="search"
			.value=${this.searchTerm}
			@input=${this.#onSearch}
		><span slot="label" class="wa-visually-hidden">${msg("Search")}</span></wa-input>`;
	}

	#renderClear() {
		return html`<wa-button
			class="clear"
			appearance="plain"
			@click=${this.#clear}
		>
			${msg("Clear filters")}
		</wa-button>`;
	}

	/**
	 * Ownership, dates and tags: the drawer or rail body.
	 */
	#renderPanel(orientation: "horizontal" | "vertical") {
		return html`<div class="drawer-body">
			<wa-radio-group
				label=${msg("Show")}
				orientation=${orientation}
				.value=${this.ownership}
				@change=${this.#onOwnership}
			>
				<wa-radio appearance="button" value="all">${msg("All")}</wa-radio>
				<wa-radio appearance="button" value="mine">${msg("Mine")}</wa-radio>
				<wa-radio appearance="button" value="shared">
					${msg("Shared with me")}
				</wa-radio>
			</wa-radio-group>

			${this.#renderWhen()}
			${this.when === "custom" ? this.#renderDates() : nothing}
			${this.#renderTags()}		</div>`;
	}

	/** Toggle buttons: a second radio group would pose as another «Show». */
	#renderWhen() {
		const options: [When, string][] = [
			["weekend", msg("This weekend")],
			["month", msg("This month")],
			["custom", msg("Choose dates")],
		];
		return html`<div class="wa-stack wa-gap-2xs" role="group" aria-label=${msg("When")}>
			${options.map(
				([value, label]) => html`<button
					type="button"
					class=${this.when === value ? "wa-brand" : "wa-outlined"}
					aria-pressed=${this.when === value}
					@click=${() => this.#pickWhen(value)}
				>${label}</button>`,
			)}
		</div>`;
	}

	#renderDates() {
		return html`<div class="date-time-group">
				<wa-input
					type="date"
					name="from"
					autocomplete="off"
					label=${msg("From")}
					max=${ifDefined(this.to || undefined)}
					.value=${this.from}
					@change=${this.#onFrom}></wa-input>

				<wa-input
					type="time"
					name="fromTime"
					autocomplete="off"
					label=${msg("From time")}
					.value=${this.fromTime}
					@change=${this.#onFromTime}></wa-input>
			</div>

			<div class="date-time-group">
				<wa-input
					type="date"
					name="to"
					autocomplete="off"
					label=${msg("To")}
					min=${ifDefined(this.from || undefined)}
					.value=${this.to}
					@change=${this.#onTo}></wa-input>

				<wa-input
					type="time"
					name="toTime"
					autocomplete="off"
					label=${msg("To time")}
					.value=${this.toTime}
					@change=${this.#onToTime}></wa-input>
			</div>`;
	}

	#openDrawer(): void {
		this.drawerOpen = true;
	}

	#renderResults() {
		if (this.matchCount === undefined) return nothing;
		return renderResultsButton(this.matchCount, {
			show: this.#closeDrawer,
			clear: this.#reset,
		});
	}

	readonly #closeDrawer = (): void => {
		this.drawerOpen = false;
	};

	/** Escape, the close button and the backdrop close it from inside; the
	 * state follows, or the next «Filters» click would set `open` to the value
	 * it already has. The target check ignores nested `wa-after-hide`. */
	#onDrawerHidden(event: globalThis.Event): void {
		if (event.target !== event.currentTarget) return;
		this.drawerOpen = false;
	}

	/**
	 * Tags are offered as checkboxes and not as toggle buttons.
	 *
	 * A button that's sometimes "pressed" requires `aria-pressed` and
	 * explaining to the user that they accumulate; a checkbox already means
	 * that, and the group gives it an accessible name without inventing
	 * anything. They combine with **AND**, and the group's text says so,
	 * because that isn't what people expect by default.
	 *
	 * Two details that aren't style, they're correctness:
	 *
	 * `.checked` with `live()` and not `?checked`. In `wa-checkbox` the
	 * **attribute** `checked` maps to `defaultChecked`, so `?checked` writes
	 * the initial value and not the current one — and as soon as the user
	 * clicks once, the component ignores the initial value forever. With
	 * that, "Clear filters" unfiltered the listing and left the checkboxes
	 * painted as checked. And `live()` on top of `.checked` because Lit
	 * compares against the last thing *it* painted, not against what the
	 * user left in the DOM.
	 *
	 * `repeat()` keyed by tag. `availableTags` comes from the events and
	 * reorders itself when one is created. With a key, Lit **moves** each
	 * tag's node instead of rewriting whatever's at that position, and
	 * whoever is navigating by keyboard stays on the checkbox they had
	 * focused instead of ending up on a different tag. Everything else
	 * —the checked state and the label— gets reapplied by `live()` and the
	 * *bindings* even without a key: an earlier comment blamed the key for
	 * a labeling bug that nobody has managed to reproduce. What does break
	 * without it is covered by the test "reordering doesn't move the focus
	 * of someone navigating by keyboard".
	 *
	 * The available ones **plus the selected ones** get painted. Editing
	 * an event can leave the last tag being filtered by unused:
	 * `availableTags` loses it, its checkbox disappears from the DOM and
	 * the filter stays active and invisible, with an empty listing and
	 * nothing checked to explain it. It's painted instead of pruning
	 * `this.tags` because pruning changes the filter without the user
	 * asking for it —and silently widens the result—; showing it checked
	 * leaves the decision where it was, one click away from being undone.
	 */
	#renderTags() {
		const shown = [...new Set([...this.availableTags, ...this.tags])];
		if (shown.length === 0) return nothing;

		return html`<wa-checkbox-group
			label=${msg("Tags")}
			hint=${msg("A plan must have all the tags you pick.")}
			orientation="horizontal"
		>
			${repeat(
				shown,
				(tag) => tag,
				(tag) => html`<wa-checkbox
					name="tag"
					value=${tag}
					.checked=${live(this.tags.includes(tag))}
					@change=${() => this.#toggleTag(tag)}
				>${tag}</wa-checkbox>`,
			)}
		</wa-checkbox-group>`;
	}

	#toggleTag(tag: string): void {
		this.tags = this.tags.includes(tag)
			? this.tags.filter((each) => each !== tag)
			: [...this.tags, tag];
		this.#emit();
	}

	/** The form never navigates: filtering is live. */
	#onSubmit(event: SubmitEvent): void {
		event.preventDefault();
	}

	#onSearch(event: globalThis.Event): void {
		this.searchTerm = readValue(event);
		this.#emit();
	}

	/**
	 * The picker blocks dates past the other end, but a typed date can still
	 * land outside the range: it is pulled back to the other end's day.
	 */
	#onFrom(event: globalThis.Event): void {
		const value = readValue(event);
		this.from = value && this.to && value > this.to ? this.to : value;
		this.#emit();
	}

	#onFromTime(event: globalThis.Event): void {
		this.fromTime = readValue(event);
		this.#emit();
	}

	#onTo(event: globalThis.Event): void {
		const value = readValue(event);
		this.to = value && this.from && value < this.from ? this.from : value;
		this.#emit();
	}

	#onToTime(event: globalThis.Event): void {
		this.toTime = readValue(event);
		this.#emit();
	}

	/**
	 * Re-emitting on an unchanged value locks the interface up. Rendering
	 * reassigns `.value` on the radio group, the group answers with `change`,
	 * this handler emits, the listing re-renders, and round it goes.
	 */
	#onOwnership(event: globalThis.Event): void {
		const group = event.target as HTMLElement & { value?: string };
		const chosen = (group.value ?? "all") as OwnershipFilter;
		if (chosen === this.ownership) return;

		this.ownership = chosen;
		this.#emit();
	}

	/** Pressing the pressed option again removes the date filter. */
	#pickWhen(chosen: When): void {
		if (this.when === chosen) this.#clearWhen();
		else this.when = chosen;
		this.#emit();
	}

	#clearWhen(): void {
		this.when = undefined;
		this.from = "";
		this.fromTime = "";
		this.to = "";
		this.toTime = "";
	}

	#clear(): void {
		this.#reset();
		// The button leaves the DOM now: without this, focus falls to the body
		// and a keyboard user is thrown back to the top of the page.
		this.shadowRoot
			?.querySelector<HTMLElement>("wa-input[type=search]")
			?.focus();
	}

	readonly #reset = (): void => {
		this.searchTerm = "";
		this.#clearWhen();
		this.ownership = "all";
		this.tags = [];
		this.#emit();
	};

	/**
	 * An empty time means the whole day. A single date without a time also
	 * supplies the other end, so that day is covered in full; with a time, the
	 * range stays open. A time without its date is ignored.
	 *
	 * "to" rounds to the end of its minute: a "to" of 20:00 still catches
	 * something that happened at 20:00:30.
	 */
	#dateRange(): DateRange {
		// Worked out on every emit, so a restored preset follows today.
		const preset = this.#preset;
		if (preset) return rangeFor(preset, new Date());

		const { from, fromTime, to, toTime } = this;
		const start = from || (!toTime && to);
		const end = to || (!fromTime && from);
		return {
			// An empty date input is "", which as a Date would be invalid.
			from: start
				? new Date(`${start}T${(from && fromTime) || "00:00"}`)
				: null,
			to: end ? new Date(`${end}T${(to && toTime) || "23:59"}:59`) : null,
		};
	}

	#emit(): void {
		if (this.ownerId) {
			remembered = {
				ownerId: this.ownerId,
				searchTerm: this.searchTerm,
				when: this.when,
				from: this.from,
				fromTime: this.fromTime,
				to: this.to,
				toTime: this.toTime,
				ownership: this.ownership,
				tags: [...this.tags],
			};
		}
		this.dispatchEvent(
			new CustomEvent<FiltersChange>("planu-filters-change", {
				detail: {
					searchTerm: this.searchTerm,
					ownership: this.ownership,
					...this.#dateRange(),
					tags: [...this.tags],
				},
				bubbles: true,
				composed: true,
			}),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-filters": PlanuEventFilters;
	}
}
