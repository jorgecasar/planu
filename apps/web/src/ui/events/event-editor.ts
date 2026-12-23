import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/divider/divider.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";

import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import {
	eventRepositoryContext,
	imageStoreContext,
	userContext,
} from "../../application/context.js";
import {
	type AiModelPort,
	aiModelContext,
} from "../../application/ports/ai-model.js";
import {
	type AnalyticsPort,
	analyticsContext,
	noopAnalytics,
} from "../../application/ports/analytics.js";
import {
	type CloudAiPort,
	type CloudAiUsage,
	cloudAiContext,
} from "../../application/ports/cloud-ai.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { ImageStorePort } from "../../application/ports/image-store.js";
import type { SessionUser } from "../../application/ports/session.js";
import { saveEvent } from "../../application/save-event.js";
import {
	aiNeedsNetwork,
	canOffer,
	checkAvailability,
	type ModelAvailability,
} from "../../domain/ai-availability.js";
import {
	describeCloudUsage,
	describeInferenceSource,
	type InferenceSourceName,
} from "../../domain/ai-policy.js";
import { busyGuard } from "../../domain/busy-guard.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import {
	type DateFields,
	followStart,
	fromDateFields,
	toDateFields,
} from "../../domain/date-fields.js";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import { writableEventSchema } from "../../domain/event-period.js";
import { getLocale } from "../../i18n/localization.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { loadDialog } from "../load-dialog.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import type { GeneratedDraft } from "./ai-event-generator.js";
import { cloudReachable } from "./ai-model-session.js";
import { CoverField, coverFieldStyles } from "./cover-field.js";
import { TagField, tagFieldStyles } from "./tag-field.js";
import { tagChipStyles } from "./tag-styles.js";
import { TagSuggestionController } from "./tag-suggestion-controller.js";

/**
 * The embedded AI block and its generation machinery (#798). It only shows
 * when creating with AI available, so it is not in the editor's chunk: it
 * starts loading as the form opens for a new event, alongside the
 * availability check, and stays hidden until its element is defined. A
 * failed load (offline before the service worker cached it, a stale deploy)
 * just leaves the block out: no reload, it would drop what was typed; the
 * next open tries again.
 */
const loadAiGenerator = loadDialog(
	() => import("./ai-event-generator.js"),
	() => {},
);

@customElement("planu-event-editor")
export class PlanuEventEditor extends LitElement {
	static override styles = [
		webAwesomeStyles,
		tagChipStyles,
		tagFieldStyles,
		coverFieldStyles,
		css`
		form {
			display: flex;
			flex-direction: column;
			gap: var(--wa-space-m);
		}

		.dates {
			display: flex;
			flex-wrap: wrap;
			gap: var(--wa-space-m);
		}

		.dates > * {
			flex: 1 1 10rem;
		}

		/* Still loading (see loadAiGenerator): no empty block, no lone divider. */
		planu-ai-event-generator:not(:defined),
		planu-ai-event-generator:not(:defined) + wa-divider {
			display: none;
		}
		`,
	];

	@property({ type: Boolean }) open = false;

	/** Present in edit mode. */
	@property({ attribute: false }) event: StoredEvent | undefined;

	/** Values proposed by the AI to prefill a new event. */
	@property({ attribute: false }) draft: Partial<PlanuEvent> | undefined;

	/**
	 * A picture shared to the app, to be read by the embedded AI block as if it
	 * had been picked there. Set by the view for the one open that received it.
	 */
	@property({ attribute: false }) sharedImage: File | undefined;

	/** Where the generation resolved, to tell the user about it. */
	@property({ attribute: false }) draftSource: InferenceSourceName | undefined;

	/**
	 * Tokens the server counted for a cloud generation; never set on device.
	 * Set here by the embedded AI block, or by the "New event" page that ran
	 * the generator itself, as `coverUploadFailed` is.
	 */
	@property({ attribute: false }) draftUsage: CloudAiUsage | undefined;
	@property({ type: Boolean }) coverUploadFailed = false;

	/**
	 * Never offer the embedded AI block: the "New event" page already asked
	 * how to create it, and "by hand" was the answer.
	 */
	@property({ type: Boolean }) withoutAi = false;

	/**
	 * Whether `draft` is T33's sample event and not something the AI
	 * proposed.
	 *
	 * Not inferred from `draftSource === undefined`: that value already
	 * meant "it was generated, but where isn't known" (see
	 * `describeInferenceSource`), and reusing it here would have made the
	 * sample announce itself as "Generated by AI", which is simply false.
	 */
	@property({ type: Boolean }) isSample = false;

	/**
	 * Whether the account has no events yet, so creating one now is its
	 * first (T31's `first_event_created`). Decided by the view from the
	 * listing it already holds, not by a count on every save (GH-94).
	 * Biased on purpose: while that listing is loading or errored this stays
	 * false, so no signal is sent rather than a false one.
	 */
	@property({ type: Boolean }) isFirstEvent = false;

	@consume({ context: aiModelContext, subscribe: true })
	private aiModel: AiModelPort | undefined;

	@consume({ context: cloudAiContext, subscribe: true })
	private cloudAi: CloudAiPort | undefined;

	@consume({ context: eventRepositoryContext, subscribe: true })
	private eventRepository: EventRepositoryPort | undefined;

	@consume({ context: imageStoreContext, subscribe: true })
	private imageStore: ImageStorePort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: analyticsContext, subscribe: true })
	private analytics: AnalyticsPort = noopAnalytics;

	/**
	 * What the user has typed in the four date/time fields so far. It only
	 * feeds the `min`/`max` limits: the fields keep their own `.value`,
	 * read on submit, so a draft or AI-generated value is never overwritten.
	 */
	@state() private typedDates: Partial<DateFields> = {};

	/**
	 * Whether the end is empty or still the default `followStart` put there
	 * (HU-786), so it keeps following the start. An end the person writes,
	 * or one the event or the draft already brought, is theirs.
	 */
	#endIsAuto = true;

	@state() private saving = false;

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();
	@state() private error = "";

	private readonly tagField = new TagField(this, {
		getError: () => this.error,
		setError: (message) => {
			this.error = message;
		},
	});

	private readonly coverField = new CoverField(this, {
		getImageStore: () => this.imageStore,
		getUser: () => this.user,
		getTitle: () => this.#fieldValue("title") || this.event?.title || "",
		setError: (message) => {
			this.error = message;
		},
	});

	/** The ones the user already uses in other events, for autocomplete. */
	@property({ attribute: false }) knownTags: readonly string[] = [];

	/** "Suggest tags with AI" (T24). Not `#private` so tests can seed it. */
	private readonly tagSuggestions = new TagSuggestionController(this, {
		getAiModel: () => this.aiModel,
		getUser: () => this.user,
	});

	/**
	 * Whether it's worth showing the button. Same as `aiAvailable` in
	 * `events-view.ts`: a button that would always fail is worse than a
	 * button that isn't there, so it isn't offered with `unavailable` or
	 * without the browser API.
	 */
	@state() private aiAvailable = false;

	/** What the device itself says; offline, only `available` keeps working. */
	@state() private localAvailability: ModelAvailability | undefined;

	#network = new ConnectivityController(this, () => this.connectivity);

	/**
	 * Whether "Write it by hand" was clicked on the embedded AI block for the
	 * event currently being created. Reset on every open (see
	 * `willUpdate()`): the point is to let this one attempt drop back to the
	 * empty form, not to remember the choice across a whole session.
	 */
	@state() private aiBlockDismissed = false;

	#releaseBusy: (() => void) | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		// Reconnected with the form still open: it holds the update back again.
		if (this.open && !this.#releaseBusy) this.#releaseBusy = busyGuard.hold();
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.#releaseBusy?.();
		this.#releaseBusy = undefined;
	}

	override willUpdate(changed: Map<string, unknown>): void {
		// An open form holds an update back: it would reload under the person.
		if (changed.has("open")) {
			if (this.open && !this.#releaseBusy) this.#releaseBusy = busyGuard.hold();
			if (!this.open && this.#releaseBusy) {
				this.#releaseBusy();
				this.#releaseBusy = undefined;
			}
		}
		// A new form (reopened, other event, new draft) starts from its own
		// dates, not from what was typed into the previous one.
		if (changed.has("open") || changed.has("event") || changed.has("draft")) {
			this.typedDates = {};
			// An end time only exists with an end date (it is read from it), so
			// "no end date" is the same test the inputs use later: `!endDate &&
			// !endTime`.
			this.#endIsAuto = !{ ...this.event, ...this.draft }.endDate;
		}
		// On opening, the form starts from what's being edited or from what
		// the AI proposed. Without this the dialog would keep the previous
		// values.
		//
		// Also when the event or the draft changes with the dialog already
		// open. Today there's no path that triggers this —`editing` and
		// `draft` are only touched on open and on close— so it doesn't fix
		// any live bug; it closes off the trap where whichever appears first
		// reopens the editor with the previous event's tags and no warning.
		if (
			(changed.has("open") || changed.has("event") || changed.has("draft")) &&
			this.open
		) {
			this.coverField.reset(this.draft?.imageUrl ?? this.event?.imageUrl ?? "");
			this.tagField.reset(this.draft?.tags ?? this.event?.tags ?? []);
			this.error = "";
			this.aiBlockDismissed = false;
			// Counts as a close: a suggestion requested before reopening —for
			// the same event or for another— must not apply when it resolves.
			this.tagSuggestions.reset();
			if (!this.withoutAi && this.event === undefined && !this.draft) {
				void loadAiGenerator();
			}
			void this.#refreshAiAvailability();
		}
	}

	/**
	 * Whether to offer the embedded "fill in with AI" block: only when
	 * creating (never editing), only before anything's been generated or
	 * written by hand —a `draft` already means there's something to review,
	 * whether it came from a real generation or from T33's sample event—,
	 * only with AI available, and not after an explicit "Write it by hand".
	 */
	get #showAiBlock(): boolean {
		return (
			!this.withoutAi &&
			this.event === undefined &&
			this.draft === undefined &&
			this.aiAvailable &&
			!this.aiBlockDismissed
		);
	}

	/**
	 * Whether it's worth offering the button. Checked on every open, not
	 * just once: the model's state can change between one open and the
	 * next —a download that finishes, for example—.
	 */
	async #refreshAiAvailability(): Promise<void> {
		this.localAvailability = await checkAvailability();
		this.aiAvailable =
			canOffer(this.localAvailability) ||
			(await cloudReachable(this.user, this.cloudAi !== undefined));
	}

	override render() {
		const initial = { ...this.event, ...this.draft };
		const editing = this.event !== undefined;

		return html`
			<wa-dialog
				label=${editing ? msg("Edit event") : msg("New event")}
				.open=${this.open}
				@wa-hide=${this.#close}
			>
				${
					this.error
						? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
						: nothing
				}

				${
					this.draft && this.open
						? html`<wa-callout variant="neutral">
								${
									this.isSample
										? msg(
												"This is a sample event. Change anything you like, then save it.",
											)
										: html`${describeInferenceSource(this.draftSource)}.
											${msg("Review the details before saving.")}`
								}
								${
									this.draftSource === "in_cloud" && this.draftUsage
										? html`<small data-ai-usage role="status"
												>${describeCloudUsage(this.draftUsage, getLocale())}</small
											>`
										: nothing
								}
							</wa-callout>`
						: nothing
				}

				${
					this.coverUploadFailed && this.draft && this.open
						? html`<wa-callout variant="warning" data-cover-upload-failed role="status">
								${msg("The cover image couldn't be uploaded. The event is ready to review; you can add a cover by hand.")}
							</wa-callout>`
						: nothing
				}

				${this.open ? this.#renderForm(initial) : nothing}

				<wa-button slot="footer" appearance="outlined" @click=${this.#close}>
					${msg("Cancel")}
				</wa-button>
				<wa-button
					slot="footer"
					variant="brand"
					type="submit"
					form="event-form"
					?disabled=${this.saving || this.coverField.uploading}
				>
					${this.saving ? msg("Saving…") : msg("Save event")}
				</wa-button>
			</wa-dialog>
		`;
	}

	/**
	 * The form is created anew on every open.
	 *
	 * Lit only rewrites a property when it changes relative to what it
	 * committed, and it has no idea what the user is typing. Keeping the
	 * form in the DOM, reopening the editor would show the previous
	 * event's values.
	 */
	#renderForm(initial: Partial<PlanuEvent>) {
		const dates = this.#shownDates();
		const live = { ...dates, ...this.typedDates };
		// Same day: the end can't come before the start. Only when both
		// times exist, otherwise the event is all-day and times don't apply.
		const sameDay = live.startDate !== "" && live.startDate === live.endDate;
		return html`
			<form id="event-form" @submit=${this.#onSubmit}>
					${
						this.#showAiBlock
							? html`
									<planu-ai-event-generator
										.initialImage=${this.sharedImage}
										@planu-event-generated=${this.#onAiGenerated}
										@planu-generator-dismiss=${this.#onAiDismiss}
									></planu-ai-event-generator>
									<wa-divider></wa-divider>
								`
							: nothing
					}
					${this.coverField.render()}

					<wa-input
						name="title"
						label=${msg("Title")}
						required
						minlength="3"
						enterkeyhint="next"
						.value=${initial.title ?? ""}
					></wa-input>

					<wa-textarea
						name="description"
						label=${msg("Description")}
						.value=${initial.description ?? ""}
					></wa-textarea>

					<wa-input
						name="location"
						label=${msg("Location")}
						enterkeyhint="next"
						.value=${initial.location ?? ""}
					></wa-input>

					<wa-input
						type="url"
						name="infoUrl"
						label=${msg("More information (link)")}
						placeholder="https://"
						enterkeyhint="next"
						.value=${initial.infoUrl ?? ""}
					></wa-input>

					${this.tagField.render(this.knownTags, (full) =>
						this.tagSuggestions.render({
							available: this.aiAvailable,
							full,
							offline: aiNeedsNetwork(
								this.#network.online,
								this.localAvailability,
							),
							onSuggest: () => void this.#onSuggestTags(),
							onAccept: (tag) => this.#addAiSuggestedTag(tag),
						}),
					)}

					<div class="dates" @change=${this.#onDateChange}>
						<wa-input
							type="date"
							name="startDate"
							label=${msg("Start date")}
							max=${ifDefined(live.endDate || undefined)}
							.value=${dates.startDate}
						></wa-input>
						<wa-input
							type="time"
							name="startTime"
							label=${msg("Start time")}
							.value=${dates.startTime}
						></wa-input>
						<wa-input
							type="date"
							name="endDate"
							label=${msg("End date")}
							min=${ifDefined(live.startDate || undefined)}
							.value=${dates.endDate}
						></wa-input>
						<wa-input
							type="time"
							name="endTime"
							label=${msg("End time")}
							min=${ifDefined((sameDay && live.startTime) || undefined)}
							enterkeyhint="done"
							.value=${dates.endTime}
						></wa-input>
					</div>
				</form>
		`;
	}

	/**
	 * The dates the form opens with. An event with only a start — saved
	 * before HU-786 — opens with its default end, so saving completes it.
	 */
	#shownDates(): DateFields {
		const initial = { ...this.event, ...this.draft };
		return followStart(toDateFields(initial), !initial.endDate);
	}

	/**
	 * Tracks the date/time fields so the pickers can block impossible
	 * ranges. The picker already greys out dates past the other end, but a
	 * typed value can still land outside: it is pulled back to the limit.
	 *
	 * Changing the start fills or drags an automatic end (`followStart`);
	 * writing the end makes it the person's, unless they empty it.
	 */
	#onDateChange(domEvent: Event): void {
		const host = domEvent.target as HTMLElement & {
			name?: string;
			value?: string;
		};
		const name = host.name as keyof DateFields | undefined;
		if (!name || !(name in this.#dateFieldNames)) return;
		const now: DateFields = { ...this.#shownDates(), ...this.typedDates };
		const auto = this.#endIsAuto;
		let value = host.value ?? "";
		if (value) {
			if (name === "endDate" && now.startDate && value < now.startDate)
				value = now.startDate;
			// An automatic end moves with the start instead of holding it back.
			if (name === "startDate" && !auto && now.endDate && value > now.endDate)
				value = now.endDate;
			if (
				name === "endTime" &&
				now.startTime &&
				now.startDate !== "" &&
				now.startDate === now.endDate &&
				value < now.startTime
			)
				value = now.startTime;
		}
		if (host.value !== value) host.value = value;
		let next: DateFields = { ...now, [name]: value };
		if (name.startsWith("start")) next = followStart(next, auto);
		else this.#endIsAuto = !next.endDate && !next.endTime;
		// Moving the start, or making both dates the same day, can leave an
		// end time that is now earlier than the start: pull it up too.
		if (
			name !== "endTime" &&
			next.startDate !== "" &&
			next.startDate === next.endDate &&
			next.startTime &&
			next.endTime &&
			next.endTime < next.startTime
		) {
			next.endTime = next.startTime;
		}
		for (const key of ["endDate", "endTime"] as const) {
			const input = this.renderRoot.querySelector<
				HTMLElement & { value?: string }
			>(`[name="${key}"]`);
			if (input && input.value !== next[key]) input.value = next[key];
		}
		this.typedDates = next;
	}

	readonly #dateFieldNames = {
		startDate: true,
		startTime: true,
		endDate: true,
		endTime: true,
	};

	/**
	 * The AI block generated something: it's handed off exactly like a
	 * `draft` set from outside always was —`#showAiBlock` hides the block on
	 * its own once `draft` stops being `undefined`, no separate signal to
	 * close it is needed.
	 */
	async #onAiGenerated(domEvent: Event): Promise<void> {
		const { event, source, usage, coverUploadFailed } = (
			domEvent as CustomEvent<GeneratedDraft>
		).detail;
		this.draft = event;
		this.draftSource = source;
		this.draftUsage = usage;
		this.coverUploadFailed = coverUploadFailed === true;
		await this.#focusTitle();
	}

	/** "Write it by hand": the block goes away without anything generated. */
	async #onAiDismiss(): Promise<void> {
		this.aiBlockDismissed = true;
		await this.#focusTitle();
	}

	/**
	 * Moves focus to the title field. Called after the AI block disappears
	 * —generated or dismissed—, because the control that had focus just left
	 * the DOM with it: without this, focus falls back to `<body>`, a real
	 * keyboard-navigation regression that static axe analysis alone doesn't
	 * catch.
	 */
	async #focusTitle(): Promise<void> {
		await this.updateComplete;
		this.shadowRoot
			?.querySelector<HTMLElement & { focus: () => void }>('[name="title"]')
			?.focus();
	}

	#addAiSuggestedTag(tag: string): void {
		this.tagField.add(tag);
		// It doesn't disappear from winning one: if the AI proposed three,
		// accepting the first one shouldn't force repeating the save to get
		// to the second.
		this.tagSuggestions.accept(tag);
	}

	async #onSubmit(domEvent: SubmitEvent): Promise<void> {
		domEvent.preventDefault();

		const { eventRepository, user } = this;
		if (!eventRepository || !user) return;

		const data = new FormData(domEvent.target as HTMLFormElement);
		const text = (key: string) => String(data.get(key) ?? "").trim();
		const { startDate, endDate, allDay } = fromDateFields({
			startDate: text("startDate"),
			startTime: text("startTime"),
			endDate: text("endDate"),
			endTime: text("endTime"),
		});

		const parsed = writableEventSchema().safeParse({
			title: text("title"),
			description: text("description"),
			location: text("location"),
			startDate,
			endDate,
			allDay,
			imageUrl: this.coverField.imageUrl,
			infoUrl: text("infoUrl"),
			userId: user.uid,
			tags: this.tagField.tags,
		});

		if (!parsed.success) {
			this.error = parsed.error.issues[0]?.message ?? msg("Check the form.");
			return;
		}

		// Creating needs the server (a transaction); editing is stored on the
		// device and syncs later. Say so before trying, not after a failure.
		if (this.event === undefined && !this.connectivity.online()) {
			this.error = msg(
				"You are offline. A new event needs a connection; you can still edit the ones you have.",
			);
			return;
		}

		this.saving = true;
		try {
			await saveEvent(eventRepository, this.analytics, {
				values: parsed.data,
				ownerUid: user.uid,
				editingId: this.event?.id,
				isFirstEvent: () => this.isFirstEvent,
			});
			this.#close();
		} catch {
			this.error = msg("The event could not be saved. Please try again.");
		} finally {
			this.saving = false;
		}
	}

	/**
	 * Reads a form field exactly as it's written right now, without
	 * waiting for submission. The form is uncontrolled —it's read with
	 * `FormData` on save—, so the button needs its own path to the DOM to
	 * know what's written at this instant.
	 */
	#fieldValue(name: string): string {
		const field = this.shadowRoot?.querySelector<
			HTMLElement & { value?: string }
		>(`[name="${name}"]`);
		return (field?.value ?? "").trim();
	}

	/**
	 * Asks the AI for up to three tags with whatever is written right now.
	 * It's an explicit button and not something automatic on typing
	 * —Title, description and location aren't wired to reactive state, so
	 * firing this on every keystroke would have also required a
	 * `debounce` with cancellation of the previous call— and it doesn't
	 * depend on saving either: it can be requested, ignored and saved
	 * without any, just like before this button existed.
	 */
	#onSuggestTags(): Promise<void> {
		return this.tagSuggestions.suggest(() => ({
			title: this.#fieldValue("title"),
			description: this.#fieldValue("description"),
			location: this.#fieldValue("location"),
			knownTags: this.knownTags,
			chosenTags: this.tagField.tags,
		}));
	}

	#close(): void {
		// Closing invalidates any suggestion that was still thinking.
		this.tagSuggestions.invalidate();
		this.open = false;
		// This instance is never unmounted, and the parent's own binding on
		// `.draft`/`.draftSource` only ever changes when it goes from one
		// concrete value to another — going from `undefined` to `undefined`
		// (the common case: the parent's state was never set in the first
		// place) never re-invokes the property setter, because lit-html's
		// dirty-check compares against the *expression's* last committed
		// value, not against this element's actual current property. Since
		// `#onAiGenerated` writes `this.draft` directly (bypassing that
		// binding), a generated draft would otherwise survive forever across
		// "New event" openings once written — clearing it here, on our own
		// close, is what guarantees a blank form next time regardless of what
		// the parent's binding does.
		this.draft = undefined;
		this.draftSource = undefined;
		this.draftUsage = undefined;
		this.coverUploadFailed = false;
		this.dispatchEvent(new CustomEvent("planu-editor-close"));
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-editor": PlanuEventEditor;
	}
}
