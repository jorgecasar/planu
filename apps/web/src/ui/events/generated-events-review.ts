import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";

import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	eventRepositoryContext,
	userContext,
} from "../../application/context.js";
import {
	type CreateEventsResult,
	createEvents,
} from "../../application/create-events.js";
import {
	type AnalyticsPort,
	analyticsContext,
	noopAnalytics,
} from "../../application/ports/analytics.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import { formatEventDates } from "../../domain/format-dates.js";
import type { GeneratedEvent } from "../../domain/generated-event.js";
import { HOME_PATH } from "../auth/guard.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import type { NavigateRequest } from "../navigation.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

/**
 * The events one analysis found when there are several (HU-784): the person
 * keeps the ones they want, creates them in one go and reads what happened.
 * A single event never comes here; it goes through the editor as always.
 */
@customElement("planu-generated-events-review")
export class PlanuGeneratedEventsReview extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			.when {
				display: block;
				color: var(--wa-color-text-quiet);
			}
		`,
	];

	@consume({ context: eventRepositoryContext, subscribe: true })
	private eventRepository: EventRepositoryPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: analyticsContext, subscribe: true })
	private analytics: AnalyticsPort = noopAnalytics;

	@property({ attribute: false }) events: readonly GeneratedEvent[] = [];

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	/** Indexes of the events left out; every event starts chosen. */
	@state() private leftOut: ReadonlySet<number> = new Set();
	@state() private saving = false;
	@state() private error = "";
	@state() private result: CreateEventsResult | undefined;

	get #chosen(): GeneratedEvent[] {
		return this.events.filter((_, index) => !this.leftOut.has(index));
	}

	#busyHold = new BusyHoldController(this);

	/** What an analysis found is lost on reload until it is created. */
	protected override updated(): void {
		this.#busyHold.set(this.saving || (!this.result && this.events.length > 0));
	}

	override render() {
		return this.result ? this.#renderResult(this.result) : this.#renderList();
	}

	#renderList() {
		const count = this.#chosen.length;
		return html`<div class="wa-stack">
			<p>
				${msg(str`${this.events.length} plans were found. Keep the ones you want to create.`)}
			</p>
			${
				this.error
					? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
					: nothing
			}
			<ul class="wa-list-plain wa-stack">
				${this.events.map((event, index) => this.#renderItem(event, index))}
			</ul>
			<wa-button
				type="button"
				variant="brand"
				?loading=${this.saving}
				?disabled=${count === 0 || this.saving}
				@click=${this.#create}
			>
				${msg(str`Create ${count} plans`)}
			</wa-button>
		</div>`;
	}

	#renderItem(event: GeneratedEvent, index: number) {
		// Native: only a click changes it, so `.checked` never goes stale, and a
		// `wa-checkbox` here would grow the shell's preload map (chunk budget).
		return html`<li>
			<label>
				<input
					type="checkbox"
					.checked=${!this.leftOut.has(index)}
					?disabled=${this.saving}
					@change=${() => this.#toggle(index)}
				/>
				${event.title}
				<span class="when">
					${formatEventDates(event.startDate, event.endDate, event.allDay)}
				</span>
			</label>
		</li>`;
	}

	#renderResult({ created, failed }: CreateEventsResult) {
		const leftOut = this.leftOut.size;
		return html`<div class="wa-stack" role="status">
			<wa-callout variant=${failed.length > 0 ? "warning" : "success"}>
				<p>${msg(str`${created.length} plans created.`)}</p>
				${titles(created)}
				${
					failed.length > 0
						? html`<p>${msg(str`${failed.length} could not be created:`)}</p>
								${titles(failed)}`
						: nothing
				}
				${leftOut > 0 ? html`<p>${msg(str`${leftOut} left out.`)}</p>` : nothing}
			</wa-callout>
			<wa-button type="button" variant="brand" @click=${this.#done}>
				${msg("Go to my plans")}
			</wa-button>
		</div>`;
	}

	#toggle(index: number): void {
		const next = new Set(this.leftOut);
		if (!next.delete(index)) next.add(index);
		this.leftOut = next;
	}

	async #create(): Promise<void> {
		const { eventRepository, user } = this;
		if (!eventRepository || !user || this.saving) return;
		// Creating needs the server, as in the editor: say so before trying.
		if (!this.connectivity.online()) {
			this.error = msg("You are offline. New plans need a connection.");
			return;
		}
		this.error = "";
		this.saving = true;
		try {
			this.result = await createEvents(eventRepository, this.analytics, {
				events: this.#chosen,
				ownerUid: user.uid,
				isFirstEvent: () => false,
			});
		} finally {
			this.saving = false;
		}
	}

	/** Done, like saving in the editor: back to the list, not to here. */
	#done(): void {
		this.dispatchEvent(
			new CustomEvent<NavigateRequest>("planu-navigate", {
				detail: { path: HOME_PATH, replace: true },
				bubbles: true,
				composed: true,
			}),
		);
	}
}

function titles(list: string[]) {
	return html`<ul>
		${list.map((title) => html`<li>${title}</li>`)}
	</ul>`;
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-generated-events-review": PlanuGeneratedEventsReview;
	}
}
