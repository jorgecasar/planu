import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";

import { consume } from "@lit/context";
import { localized, msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { eventRepositoryContext } from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { StoredEvent } from "../../domain/event.js";
import type { EventKind } from "../../domain/event-plan.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

/**
 * The event with its answer. `update` clears the optional fields it does not
 * get, so the whole event travels; a `multiDay` one has no planned day
 * (ADR 0032), so its plan stays behind.
 */
function answered(event: StoredEvent, kind: EventKind): StoredEvent {
	if (kind === "window") return { ...event, kind };
	const { plannedAt, plannedDurationMin, ...rest } = event;
	return { ...rest, kind };
}

/**
 * Asks which kind an event saved without one is (ADR 0032, point 1). The page
 * decides who sees it; once the saved event comes back, it goes away.
 */
@localized()
@customElement("planu-kind-question")
export class PlanuKindQuestion extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			:host {
				display: block;
				margin-block-start: var(--wa-space-m);
			}

			fieldset {
				margin: 0;
				min-inline-size: 0;
			}
		`,
	];

	@property({ attribute: false }) event!: StoredEvent;

	@consume({ context: eventRepositoryContext, subscribe: true })
	private eventRepository: EventRepositoryPort | undefined;

	@state() private busy = false;
	@state() private failed = false;

	override willUpdate(changed: Map<string, unknown>): void {
		// A failure belongs to the event it happened on.
		const previous = changed.get("event") as StoredEvent | undefined;
		if (previous && previous.id !== this.event.id) this.failed = false;
	}

	override render() {
		return html`<fieldset class="wa-stack wa-gap-xs">
			<legend>${msg("What is this event like?")}</legend>
			<div class="wa-stack wa-gap-s">
				${this.#renderAnswer(
					"multiDay",
					msg("Lasts all those days"),
					msg(
						"It takes up every day from start to end, with no day to choose.",
					),
				)}
				${this.#renderAnswer(
					"window",
					msg("Any day in the period"),
					msg(
						"You go one of those days: you can choose which and add opening hours.",
					),
				)}
			</div>
			${
				this.failed
					? html`<wa-callout variant="danger" role="alert">
							${msg("Your answer could not be saved. Please try again.")}
						</wa-callout>`
					: nothing
			}
		</fieldset>`;
	}

	#renderAnswer(kind: EventKind, label: string, explanation: string) {
		const explanationId = `${kind}-explanation`;
		return html`<div class="wa-cluster wa-gap-xs">
			<wa-button
				data-kind=${kind}
				appearance="outlined"
				aria-describedby=${explanationId}
				?disabled=${this.busy}
				@click=${() => this.#save(kind)}
			>${label}</wa-button>
			<span id=${explanationId} class="wa-body-s wa-color-text-quiet"
				>${explanation}</span
			>
		</div>`;
	}

	async #save(kind: EventKind): Promise<void> {
		const { eventRepository, event } = this;
		if (!eventRepository || this.busy) return;
		this.busy = true;
		this.failed = false;
		try {
			await eventRepository.update(event.id, answered(event, kind));
		} catch {
			// Shown in place; the answers stay there to try again.
			this.failed = true;
		} finally {
			this.busy = false;
		}
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-kind-question": PlanuKindQuestion;
	}
}
