import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";

import { consume } from "@lit/context";
import { localized, msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { userContext } from "../../application/context.js";
import {
	type EventAttendancePort,
	eventAttendanceContext,
} from "../../application/ports/event-attendance.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type PublicProfile,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	type EventAttendance,
	eventAttendanceInputSchema,
	MAX_GUESTS,
} from "../../domain/event-attendance.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { roleFor } from "../sharing/permissions.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

type Answer = EventAttendance["answer"];

interface Person {
	name: string;
	row: EventAttendance | undefined;
}

/** The owner and every invited member, each once. */
const peopleOf = ({ userId, memberIds }: StoredEvent): string[] => [
	...new Set(
		[userId, ...memberIds].filter((id): id is string => id !== undefined),
	),
];

const labelOf = ({ name, row }: Person): string =>
	row?.guests ? `${name} +${row.guests}` : name;

/** Who is coming to a shared plan, and the viewer's own answer (ADR 0047). */
@localized()
@customElement("planu-event-attendance")
export class PlanuEventAttendance extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			:host {
				display: block;
				margin-block-start: var(--wa-space-m);
			}
		`,
	];

	@property({ attribute: false }) event!: StoredEvent;

	/** Injected so tests can use their own; the app-wide one by default. */
	connectivity: Connectivity = appConnectivity();

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: eventAttendanceContext, subscribe: true })
	private port: EventAttendancePort | undefined;

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	/** `undefined` until the first answers arrive. */
	@state() private answers: EventAttendance[] | undefined;
	@state() private profiles: Map<string, PublicProfile> | undefined;
	@state() private loadFailed = false;
	/** The answer button whose save is under way. */
	@state() private saving: Answer | undefined;
	@state() private error: "save" | "guests" | undefined;
	/** Companions chosen before saying yes. */
	@state() private guests = 0;
	/** The chosen companions are not stored yet. */
	@state() private unsavedGuests = false;

	#busyHold = new BusyHoldController(this);
	#network = new ConnectivityController(this, () => this.connectivity);
	#unsubscribe: (() => void) | undefined;
	/** Plan and account being observed. */
	#observed = "";
	/** People whose names were last asked for. */
	#named = "";
	/** Only the latest request for names may be shown. */
	#namesRequest = 0;

	override connectedCallback(): void {
		super.connectedCallback();
		// Observes again after being moved in the page.
		this.requestUpdate();
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.#stopObserving();
	}

	/** With nobody else on the plan there is nobody to tell. */
	get #shown(): boolean {
		const { event, user } = this;
		if (!user || roleFor(event, user.uid) === null) return false;
		return peopleOf(event).length > 1;
	}

	protected override updated(): void {
		this.#busyHold.set(
			this.saving !== undefined || (this.unsavedGuests && this.#shown),
		);
		if (!this.#shown) {
			this.#stopObserving();
			return;
		}
		this.#observe();
		void this.#loadNames();
		void this.#exposePressed();
	}

	/** `wa-button` does not forward ARIA to the control that takes the focus. */
	async #exposePressed(): Promise<void> {
		const toggles = this.renderRoot.querySelectorAll("wa-button[data-pressed]");
		for (const host of toggles) {
			await (host as LitElement).updateComplete;
			const pressed = host.getAttribute("data-pressed");
			if (pressed === null) continue;
			host.shadowRoot
				?.querySelector('[part~="base"]')
				?.setAttribute("aria-pressed", pressed);
		}
	}

	#stopObserving(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
		this.#observed = "";
		// Names are asked for again, and a late reply is ignored.
		this.#named = "";
		this.#namesRequest++;
	}

	#observe(): void {
		const { port, event, user } = this;
		const key = `${event.id}/${user?.uid}`;
		if (!port || key === this.#observed) return;
		this.#stopObserving();
		this.#reset();
		this.#observed = key;
		this.#unsubscribe = port.observe(
			event.id,
			(answers) => this.#receive(answers),
			() => {
				this.loadFailed = true;
			},
		);
	}

	/** Nothing of one plan or account is shown for the next. */
	#reset(): void {
		this.answers = undefined;
		this.profiles = undefined;
		this.loadFailed = false;
		this.error = undefined;
		this.saving = undefined;
		this.guests = 0;
		this.unsavedGuests = false;
	}

	#receive(answers: EventAttendance[]): void {
		this.answers = answers;
		const mine = answers.find((row) => row.userId === this.user?.uid);
		if (mine?.answer !== "yes") return;
		this.guests = mine.guests;
		this.unsavedGuests = false;
	}

	async #loadNames(): Promise<void> {
		const { sharing, event } = this;
		const uids = peopleOf(event);
		const key = uids.join(",");
		if (!sharing || key === this.#named) return;
		this.#named = key;
		const request = ++this.#namesRequest;
		try {
			const profiles = await sharing.findProfiles(uids);
			if (request === this.#namesRequest) this.profiles = profiles;
		} catch {
			// Without names the lists would say nothing: the failure is shown.
			if (request === this.#namesRequest) this.loadFailed = true;
		}
	}

	override render() {
		if (!this.#shown) return nothing;
		if (this.loadFailed) {
			return html`<wa-callout variant="danger" role="alert">
				${msg("Could not load who is coming.")}
			</wa-callout>`;
		}
		const { answers, profiles } = this;
		if (!answers || !profiles) {
			return html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>`;
		}
		const mine = answers.find((row) => row.userId === this.user?.uid)?.answer;
		return html`<section class="wa-stack wa-gap-s">
			<h3 class="wa-heading-m">${msg("Who is coming")}</h3>
			${this.#renderChoice(mine)}
			${this.#renderError()}
			${this.#renderLists(answers, profiles)}
		</section>`;
	}

	#renderChoice(mine: Answer | undefined) {
		return html`<div class="wa-cluster wa-gap-s wa-align-items-end">
				${this.#renderButton("yes", msg("I'm going"), mine)}
				${this.#renderButton("no", msg("I'm not going"), mine)}
				<wa-input
					name="guests"
					type="number"
					min="0"
					max=${MAX_GUESTS}
					step="1"
					label=${msg("Companions")}
					.value=${live(String(this.guests))}
					?disabled=${
						!this.#network.online || this.saving !== undefined || mine === "no"
					}
					@change=${(e: Event) => this.#changeGuests(e, mine)}
				></wa-input>
			</div>
			${
				mine
					? html`<p class="wa-color-text-quiet">
							${msg("Press your answer again to remove it.")}
						</p>`
					: nothing
			}`;
	}

	#renderButton(answer: Answer, label: string, mine: Answer | undefined) {
		const chosen = mine === answer;
		const saving = this.saving === answer;
		const blocked = this.saving !== undefined && !saving;
		// The pressed button loads instead of being disabled: it keeps the focus.
		return html`<wa-button
			data-pressed=${chosen ? "true" : "false"}
			variant=${chosen ? "brand" : "neutral"}
			appearance=${chosen ? "accent" : "outlined"}
			?loading=${saving}
			?disabled=${!this.#network.online || blocked}
			@click=${() => this.#write(answer, chosen ? undefined : answer)}
		>${label}</wa-button>`;
	}

	#renderError() {
		if (!this.#network.online) {
			return html`<wa-callout variant="warning" role="status">
				${msg("You are offline: your answer cannot be saved.")}
			</wa-callout>`;
		}
		if (!this.error) return nothing;
		const text =
			this.error === "guests"
				? msg(str`Companions must be a number from 0 to ${MAX_GUESTS}.`)
				: msg("Your answer could not be saved. Try again.");
		return html`<wa-callout variant="danger" role="alert">${text}</wa-callout>`;
	}

	#renderLists(
		answers: EventAttendance[],
		profiles: Map<string, PublicProfile>,
	) {
		// Answers of people who left the plan stay stored: they are not counted.
		const people: Person[] = peopleOf(this.event).map((uid) => ({
			name: profiles.get(uid)?.displayName || msg("Unnamed person"),
			row: answers.find((row) => row.userId === uid),
		}));
		const going = people.filter((p) => p.row?.answer === "yes");
		const total = going.reduce((sum, p) => sum + 1 + (p.row?.guests ?? 0), 0);
		const notGoing = people.filter((p) => p.row?.answer === "no");
		const silent = people.filter((p) => !p.row);
		return html`
			${this.#renderGroup(msg("Going"), going)}
			${total > 0 ? html`<p>${msg(str`Total people: ${total}`)}</p>` : nothing}
			${this.#renderGroup(msg("Not going"), notGoing)}
			${this.#renderGroup(msg("No answer"), silent)}
		`;
	}

	#renderGroup(title: string, people: Person[]) {
		if (people.length === 0) return nothing;
		return html`<div>
			<h4 class="wa-heading-s">${title}</h4>
			<ul>
				${people.map((person) => html`<li>${labelOf(person)}</li>`)}
			</ul>
		</div>`;
	}

	/** Saved at once when already going; otherwise kept for the yes. */
	#changeGuests(e: Event, mine: Answer | undefined): void {
		const { value } = e.target as HTMLInputElement;
		const parsed = eventAttendanceInputSchema.safeParse({
			answer: "yes",
			guests: Number(value),
		});
		if (!parsed.success) {
			this.error = "guests";
			// The input goes back to the count in use.
			this.requestUpdate();
			return;
		}
		this.error = undefined;
		const guests = parsed.data.guests ?? 0;
		if (mine === "yes") void this.#write("yes", "yes", guests);
		else {
			this.guests = guests;
			this.unsavedGuests = guests > 0;
		}
	}

	/** No answer removes the stored one. The lists only show what is stored. */
	async #write(
		pressed: Answer,
		answer: Answer | undefined,
		guests = this.guests,
	): Promise<void> {
		const { port, event, user } = this;
		// An offline write would be queued and shown as if it had been saved.
		if (!port || !user || this.saving || !this.#network.online) {
			this.requestUpdate();
			return;
		}
		const observed = this.#observed;
		this.saving = pressed;
		this.error = undefined;
		try {
			if (answer) {
				const sent = answer === "yes" ? guests : 0;
				await port.save(event.id, user.uid, { answer, guests: sent });
				if (answer === "yes" && observed === this.#observed) {
					this.guests = guests;
				}
			} else {
				await port.delete(event.id, user.uid);
			}
			if (observed === this.#observed) this.unsavedGuests = false;
		} catch {
			// The person is told; the lists keep showing what is stored.
			if (observed === this.#observed) this.error = "save";
		} finally {
			if (observed === this.#observed) this.saving = undefined;
		}
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-attendance": PlanuEventAttendance;
	}
}
