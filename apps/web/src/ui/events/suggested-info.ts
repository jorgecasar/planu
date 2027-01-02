import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";

import { consume } from "@lit/context";
import { localized, msg } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type SuggestedInfoPort,
	suggestedInfoContext,
} from "../../application/ports/suggested-info.js";
import { isHttpUrl } from "../../domain/linkify.js";
import type { SuggestedInfo } from "../../domain/suggested-info.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { cloudReachable } from "./ai-model-session.js";

/** Cached suggested information of a public event (ADR 0035); premium asks for it. */
@localized()
@customElement("planu-suggested-info")
export class PlanuSuggestedInfo extends LitElement {
	static override styles = [webAwesomeStyles];

	@property() eventId = "";
	@property() infoUrl = "";
	@property({ type: Boolean }) online = true;

	@consume({ context: suggestedInfoContext, subscribe: true })
	@state()
	private port: SuggestedInfoPort | undefined;

	@consume({ context: userContext, subscribe: true })
	@state()
	private user: SessionUser | null | undefined;

	@state() private info: SuggestedInfo | null = null;
	@state() private premium = false;
	@state() private busy = false;
	@state() private failed = false;

	/** Bumped per request: the late answer of a previous event is dropped. */
	#run = 0;

	protected override willUpdate(changed: Map<string, unknown>): void {
		if (["eventId", "infoUrl", "port"].some((key) => changed.has(key))) {
			this.info = null;
			void this.#refresh(false);
		}
		if (changed.has("user") || changed.has("port")) void this.#checkPremium();
	}

	async #checkPremium(): Promise<void> {
		const { user } = this;
		const premium = await cloudReachable(user, Boolean(this.port));
		if (user === this.user) this.premium = premium;
	}

	/** Reads the cache, asking the server to fill it first when `generate`. */
	async #refresh(generate: boolean): Promise<void> {
		const { port } = this;
		if (!port) return;
		const run = ++this.#run;
		this.busy = true;
		this.failed = false;
		try {
			if (generate) await port.requestGeneration(this.eventId);
			const info = await port.readCached(this.infoUrl);
			if (run !== this.#run) return;
			this.info = info;
			// A generation that leaves nothing to read did not work.
			this.failed = generate && !info;
		} catch {
			// The block shows the failure; the rest of the event page keeps working.
			if (run === this.#run) this.failed = true;
		}
		if (run === this.#run) this.busy = false;
	}

	override render() {
		if (!this.info && !this.premium && !this.failed && !this.busy) {
			return nothing;
		}
		return html`<section aria-labelledby="heading">
			<h3 id="heading">${msg("Suggested information")}</h3>
			<p role="status">
				${this.busy ? html`<wa-spinner aria-hidden="true"></wa-spinner> ${msg("Loading suggested information…")}` : nothing}
			</p>
			${this.#renderInfo()}
			${
				this.failed
					? html`<wa-callout variant="danger" role="alert">${msg("The suggested information is not available. Please try again.")}</wa-callout>`
					: nothing
			}
			${this.#renderButton()}
		</section>`;
	}

	#renderInfo() {
		const { info } = this;
		if (!info) return nothing;
		const sources = info.sources.map((s) => ({ label: s.title, url: s.url }));
		return html`${this.#renderLinks(info.links)}
		${sources.length > 0 ? html`<h4>${msg("Sources")}</h4>` : nothing}
		${this.#renderLinks(sources)}`;
	}

	/** Only http(s), even though the port already validates the entry. */
	#renderLinks(links: SuggestedInfo["links"]) {
		const safe = links.filter(({ url }) => isHttpUrl(url));
		if (safe.length === 0) return nothing;
		return html`<ul>
			${safe.map(
				({ label, url }) =>
					html`<li><a href=${url} target="_blank" rel="noopener noreferrer">${label}</a></li>`,
			)}
		</ul>`;
	}

	#renderButton() {
		if (!this.premium) return nothing;
		return html`<wa-button
			appearance="outlined"
			?loading=${this.busy}
			?disabled=${!this.online}
			@click=${() => (this.busy ? undefined : this.#refresh(true))}
		>
			${msg("Generate suggested information")}
		</wa-button>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-suggested-info": PlanuSuggestedInfo;
	}
}
