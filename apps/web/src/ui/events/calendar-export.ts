import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import { msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	buildIcs,
	type CalendarEvent,
	ICS_MIME_TYPE,
	icsFileName,
	isExportable,
} from "../../domain/build-ics.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import { googleCalendarUrl } from "../../domain/google-calendar-url.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { downloadTextFile } from "../download-file.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

/** How long the notice stays on screen before it dismisses itself. */
const WARNING_MS = 8000;

/**
 * One event as an `.ics` download, for the card's own menu (GH-188). The
 * card only offers it for dated events, so there is nothing to warn about.
 */
export function downloadEventFile(event: CalendarEvent): void {
	downloadTextFile(
		buildIcs([event], { now: new Date() }),
		icsFileName(event.title),
		ICS_MIME_TYPE,
	);
}

/** Google Calendar's template for one event; `false` when it has no dates. */
export function openInGoogleCalendar(event: CalendarEvent): boolean {
	const url = googleCalendarUrl(event);
	if (!url) return false;
	// `noopener`: the Google tab must not be able to touch ours.
	window.open(url, "_blank", "noopener");
	return true;
}

/**
 * Exports events to the user's calendar: a downloadable `.ics` and, when
 * there's a single event, a link to the Google Calendar template.
 *
 * The same component serves both the card and the agenda because the only
 * difference is how many events it receives. Google Calendar only appears
 * with one: its template doesn't support more, and offering it for the
 * whole agenda would promise something it can't deliver.
 */
@customElement("planu-calendar-export")
export class PlanuCalendarExport extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: inline-block;
			max-inline-size: 100%;
		}

		/* A long label wraps instead of overflowing a narrow row. */
		wa-button[slot="trigger"] {
			max-inline-size: 100%;
		}

		wa-button[slot="trigger"]::part(button) {
			block-size: auto;
			min-block-size: var(--wa-form-control-height);
			max-inline-size: 100%;
		}

		wa-button[slot="trigger"]::part(label) {
			white-space: normal;
		}

		/*
		 * Fixed, and therefore out of the flow of whoever places us.
		 *
		 * The notice lives inside the component but can't depend on where it
		 * sits: the toolbar is a flex row with justify-content:
		 * space-between, so an in-flow notice would slip in as a column
		 * between the dropdown and the new-event button; and the card footer
		 * is another flex row. Anchoring it to the viewport takes it out of
		 * both and out of any overflow clipping.
		 */
		wa-callout {
			position: fixed;
			z-index: 10;
			inset-block-end: var(--wa-space-l);
			inset-inline-start: var(--wa-space-l);
			max-inline-size: min(28rem, calc(100vw - 2 * var(--wa-space-l)));
		}

		/* On a phone «New event» is fixed to the bottom edge (events-view):
		   sit above it instead of covering it for eight seconds. */
		@media (max-width: 40rem) {
			wa-callout {
				inset-block-end: calc(var(--wa-space-l) + 4rem);
			}
		}
	`,
	];

	/** What gets exported. In the agenda these are all the account's plans. */
	@property({ attribute: false }) events: readonly CalendarEvent[] = [];

	/**
	 * What's being exported, and **it's declared, not inferred**.
	 *
	 * The first version inferred it from `events.length === 1`, and with
	 * that the agenda toolbar would turn into a single-event exporter as
	 * soon as a filter left just one card visible: the label changed, it
	 * offered Google Calendar, and the file got named after the event
	 * instead of `planu-agenda.ics`. The component lives in two places with
	 * two different roles; inferring the role from the data confuses them.
	 */
	@property({ type: String }) mode: "event" | "agenda" = "event";

	/**
	 * The trigger's look. `plain` fits a card footer; in the listing's
	 * toolbar, beside an outlined select and a brand button, plain grey text
	 * read as a disabled control.
	 */
	@property() appearance: "plain" | "outlined" = "plain";

	/** File name used when exporting the agenda. */
	@property({ attribute: false }) agendaFileName = "planu-agenda.ics";

	@state() private warning = "";

	#warningTimer: ReturnType<typeof setTimeout> | undefined;

	get #exportable(): CalendarEvent[] {
		return this.events.filter(isExportable);
	}

	/**
	 * The single event, only in `event` mode. In the agenda it's always
	 * `undefined`, even if the filter has left just one card.
	 */
	get #single(): CalendarEvent | undefined {
		if (this.mode !== "event") return undefined;
		return this.events.length === 1 ? this.events[0] : undefined;
	}

	/** A notice anchored to the viewport that didn't dismiss itself would cover the interface. */
	#warn(message: string): void {
		this.warning = message;
		clearTimeout(this.#warningTimer);
		if (message === "") return;
		this.#warningTimer = setTimeout(() => {
			this.warning = "";
		}, WARNING_MS);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		clearTimeout(this.#warningTimer);
	}

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	override render() {
		const single = this.#single;
		// With no events there's nothing to export and the dropdown gets
		// disabled: a menu that can only answer "there's nothing" is worse
		// than a disabled button.
		const empty = this.events.length === 0;

		return html`
			<wa-dropdown @wa-select=${this.#onSelect}>
				<wa-button
					slot="trigger"
					appearance=${this.appearance}
					?disabled=${empty}
					.withCaret=${true}
				>
					${single ? msg("Add to calendar") : msg("Export calendar")}
				</wa-button>
				<wa-dropdown-item value="ics">
					${msg("Download .ics file")}
				</wa-dropdown-item>
				${
					single
						? html`<wa-dropdown-item
								value="google"
								?disabled=${!this.#network.online}
							>
								${
									this.#network.online
										? msg("Add to Google Calendar")
										: msg("Add to Google Calendar (needs a connection)")
								}
							</wa-dropdown-item>`
						: nothing
				}
			</wa-dropdown>

			${
				this.warning
					? html`<wa-callout variant="warning" role="alert">
							${this.warning}
						</wa-callout>`
					: nothing
			}
		`;
	}

	#onSelect(domEvent: Event): void {
		const value = (domEvent as CustomEvent<{ item: { value: string } }>).detail
			.item.value;
		if (value === "google") this.#openGoogle();
		else this.#download();
	}

	/**
	 * What to say when no file comes out.
	 *
	 * With an empty agenda —a search with no results— saying "none of these
	 * events have dates" would be false: it's not that they're missing
	 * dates, it's that there are no events.
	 */
	#nothingToExport(): string {
		if (this.events.length === 0) return msg("There are no plans to export.");
		return this.#single
			? msg(
					"This plan has no dates yet, so there is nothing to add to a calendar.",
				)
			: msg("None of these plans have dates, so there is nothing to export.");
	}

	/**
	 * An event with no dates doesn't produce a file: it warns instead.
	 *
	 * Exporting it would give a `VEVENT` with no `DTSTART`, which some
	 * clients reject entirely; and a file that won't open is worse than a
	 * warning, because the user doesn't know who to blame.
	 */
	#download(): void {
		const exportable = this.#exportable;
		if (exportable.length === 0) {
			this.#warn(this.#nothingToExport());
			return;
		}

		// Partial: what can be exported gets exported, and it says what got left out.
		this.#warn(
			exportable.length < this.events.length
				? msg("The plans without dates were left out of the file.")
				: "",
		);

		const name = this.#single
			? icsFileName(this.#single.title)
			: this.agendaFileName;
		downloadTextFile(
			buildIcs(exportable, { now: new Date() }),
			name,
			ICS_MIME_TYPE,
		);
	}

	#openGoogle(): void {
		const single = this.#single;
		if (!single || !openInGoogleCalendar(single)) {
			this.#warn(this.#nothingToExport());
			return;
		}
		this.#warn("");
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-calendar-export": PlanuCalendarExport;
	}
}
