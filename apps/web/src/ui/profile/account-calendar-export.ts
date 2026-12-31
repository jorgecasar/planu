import { consume } from "@lit/context";
import { html, LitElement } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
	type EventsSnapshot,
	eventsContext,
	eventsInterestContext,
	pendingEventDeletionContext,
} from "../../application/context.js";
import "../events/calendar-export.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

/** Every plan of the account as one `.ics`, whatever the list is filtering. */
@customElement("planu-account-calendar-export")
export class PlanuAccountCalendarExport extends LitElement {
	static override styles = [webAwesomeStyles];

	@consume({ context: eventsContext, subscribe: true })
	@state()
	private snapshot: EventsSnapshot | undefined;

	/** Plans being deleted are left out before the repository knows. */
	@consume({ context: pendingEventDeletionContext, subscribe: true })
	@state()
	private hiddenPlans: { isHidden(id: string): boolean } | undefined;

	@consume({ context: eventsInterestContext, subscribe: true })
	private setEventsInterest: ((interested: boolean) => void) | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		this.setEventsInterest?.(true);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.setEventsInterest?.(false);
	}

	override render() {
		const plans = (this.snapshot?.events ?? []).filter(
			(plan) => !this.hiddenPlans?.isHidden(plan.id),
		);
		return html`<planu-calendar-export
			mode="agenda"
			appearance="outlined"
			.events=${plans}
		></planu-calendar-export>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-account-calendar-export": PlanuAccountCalendarExport;
	}
}
