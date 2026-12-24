import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { userContext } from "../application/context.js";
import type { SessionUser } from "../application/ports/session.js";
import { appConnectivity, type Connectivity } from "../domain/connectivity.js";
import { isVerified, NEW_EVENT_PATH } from "./auth/guard.js";
import { ConnectivityController } from "./connectivity-controller.js";

/**
 * The way to a new event from every page (GH-848). Light DOM, like
 * `inbox-link.ts`. Offline it leads nowhere: a new event needs a connection.
 */
@customElement("planu-new-plan-link")
export class PlanuNewPlanLink extends LitElement {
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	@consume({ context: userContext, subscribe: true })
	@state()
	private user: SessionUser | null | undefined;

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	override render() {
		if (!this.user || !isVerified(this.user)) return nothing;
		const offline = !this.#network.online;
		const why = msg("Creating an event needs a connection.");

		return html`<style>
				planu-new-plan-link {
					margin-inline-start: auto;
				}
				planu-new-plan-link ~ planu-inbox-link {
					margin-inline-start: 0;
				}
				planu-new-plan-link a {
					display: inline-flex;
					align-items: center;
					justify-content: center;
					min-inline-size: 44px;
					min-block-size: 44px;
					gap: var(--wa-space-xs);
				}
				planu-new-plan-link a[aria-disabled] {
					opacity: 0.5;
					cursor: not-allowed;
				}
				@media (max-width: 40rem) {
					planu-new-plan-link .label {
						position: absolute;
						inline-size: 1px;
						block-size: 1px;
						overflow: hidden;
						clip-path: inset(50%);
						white-space: nowrap;
					}
				}
			</style>
			<a
				class="wa-button wa-brand"
				href=${ifDefined(offline ? undefined : NEW_EVENT_PATH)}
				role=${ifDefined(offline ? "link" : undefined)}
				aria-disabled=${ifDefined(offline ? "true" : undefined)}
				aria-describedby=${ifDefined(offline ? "new-plan-why" : undefined)}
				title=${ifDefined(offline ? why : undefined)}
			>
				<svg viewBox="0 0 24 24" width="1.25em" height="1.25em" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"></path></svg>
				<span class="label">${msg("New plan")}</span>
			</a>
			${
				offline
					? html`<span id="new-plan-why" class="wa-visually-hidden">${why}</span>`
					: nothing
			}`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-new-plan-link": PlanuNewPlanLink;
	}
}
