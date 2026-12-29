import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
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
	isNextDayEnd,
	oneDayEndDate,
	toDateFields,
} from "../../domain/date-fields.js";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import type { FailedPageRead } from "../../domain/event-from-links.js";
import { writableEventSchema } from "../../domain/event-period.js";
import { spansSeveralDays } from "../../domain/event-plan.js";
import {
	type OpeningHours,
	shouldWarnOutsideHours,
} from "../../domain/opening-hours.js";
import {
	explainPageReason,
	type PageReadErrorReason,
} from "../../domain/page-read-error.js";
import { normalizeTags } from "../../domain/tags.js";
import { getLocale } from "../../i18n/localization.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { cloudReachable } from "./ai-model-session.js";
import { CoverField, coverFieldStyles } from "./cover-field.js";
import { type Hours, HoursField, hoursFieldStyles } from "./hours-field.js";
import {
	type How,
	howQuestionStyles,
	renderHowQuestion,
	selectHow,
} from "./how-question.js";
import { LeaveGuard } from "./leave-guard.js";
import { PinnedActions, pinnedActionsStyles } from "./pinned-actions.js";
import { PlanField } from "./plan-field.js";
import { TagField, tagFieldStyles } from "./tag-field.js";
import { TagSuggestionController } from "./tag-suggestion-controller.js";

@customElement("planu-event-editor")
export class PlanuEventEditor extends LitElement {
	static override styles = [
		webAwesomeStyles,
		tagFieldStyles,
		coverFieldStyles,
		pinnedActionsStyles,
		hoursFieldStyles,
		howQuestionStyles,
		css`
		:host {
			display: block;
			max-inline-size: 40rem;
			margin-inline: auto;
		}

		/* The "New event" page already pads and titles its own. */
		section.editing {
			padding: var(--wa-space-l);
		}

		h2 {
			margin-block: 0 var(--wa-space-m);
		}

		form {
			display: flex;
			flex-direction: column;
			gap: var(--wa-space-m);
		}

		fieldset {
			min-inline-size: 0;
			margin: 0;
		}

		[data-failed-urls] {
			overflow-wrap: anywhere;
		}

		.dates {
			display: flex;
			flex-wrap: wrap;
			gap: var(--wa-space-m);
			padding: 0;
			border: 0;
		}

		.dates > legend {
			padding: 0;
			margin-block-end: var(--wa-space-xs);
			font-size: var(--wa-font-size-s);
			color: var(--wa-color-text-quiet);
		}

		.dates > * {
			flex: 1 1 10rem;
			min-inline-size: 0;
		}

		.dates > wa-button {
			flex-basis: 100%;
		}
		`,
	];

	@property({ type: Boolean }) open = false;

	/** Present in edit mode. */
	@property({ attribute: false }) event: StoredEvent | undefined;

	/** Values proposed by the AI to prefill a new event. */
	@property({ attribute: false }) draft: Partial<PlanuEvent> | undefined;

	/** Where the generation resolved, to tell the user about it. */
	@property({ attribute: false }) draftSource: InferenceSourceName | undefined;

	/**
	 * Tokens the server counted for a cloud generation; never set on device.
	 * Set by the "New event" page, which ran the generator, as
	 * `coverUploadFailed` is.
	 */
	@property({ attribute: false }) draftUsage: CloudAiUsage | undefined;
	@property({ type: Boolean }) coverUploadFailed = false;

	/** Links whose page the generator could not read. */
	@property({ attribute: false }) failedUrls: readonly string[] = [];

	/** Why each of them failed, in the same order as `failedUrls`. May carry more fields than shown here; the editor only reads `url` and `reason`. */
	@property({ attribute: false })
	failedPageReads: readonly (FailedPageRead & {
		message?: string;
		cause?: unknown;
	})[] = [];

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

	/** When the place is open; unset means nothing to warn about (HU-1044). */
	@property({ attribute: false }) openingHours: OpeningHours | undefined;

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

	/** The answer to "What is it like?", once the person gives one. */
	@state() private chosenHow: How | undefined;

	/** Picking one day moved the end date: said under the question. */
	@state() private endMatched = false;

	private readonly planField = new PlanField(this, {
		onEdit: () => this.#onEdit(),
	});

	private readonly hoursField = new HoursField(this, {
		onEdit: () => this.#onEdit(),
	});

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
			// The section may have been closed while the image was uploading.
			if (message) this.#reveal("imageUrl");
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

	private readonly leaveGuard = new LeaveGuard(this, () => this.#dirty);

	/** The person has typed or picked something in this form. */
	#touched = false;

	#releaseBusy: (() => void) | undefined;

	/** Not private: nothing reads it, and `tsc` rejects an unread private. */
	readonly pinnedActions = new PinnedActions(this);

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
		// A sync of the same event from another device keeps what was typed.
		const before = changed.get("event") as StoredEvent | undefined;
		const otherEvent = changed.has("event") && before?.id !== this.event?.id;
		if (changed.has("open") || changed.has("draft") || otherEvent) {
			this.#touched = false;
			this.leaveGuard.arm();
			this.chosenHow = undefined;
			this.endMatched = false;
			this.planField.reset();
			this.hoursField.reset();
		}
		// On opening, the form starts from what's being edited or from what
		// the AI proposed. Without this the form would keep the previous
		// values.
		//
		// Also when the event or the draft changes with the form already
		// open. Today there's no path that triggers this —`editing` and
		// `draft` are only touched on open and on close— so it doesn't fix
		// any live bug; it closes off the trap where whichever appears first
		// reopens the editor with the previous event's tags and no warning.
		if (
			(changed.has("open") || changed.has("event") || changed.has("draft")) &&
			this.open
		) {
			this.coverField.reset(
				this.draft?.imageUrl ?? this.event?.imageUrl ?? "",
				this.draft?.coverFocus ?? this.event?.coverFocus,
			);
			this.tagField.reset(this.draft?.tags ?? this.event?.tags ?? []);
			this.error = "";
			// Counts as a close: a suggestion requested before reopening —for
			// the same event or for another— must not apply when it resolves.
			this.tagSuggestions.reset();
			void this.#refreshAiAvailability();
		}
	}

	/**
	 * The title takes the focus on open and when an AI draft arrives: the
	 * control that had it is gone or behind. Not on a new `event` alone, which
	 * a sync from another device also sends while the person is typing.
	 */
	override updated(changed: Map<string, unknown>): void {
		if (this.open && (changed.has("open") || changed.has("draft"))) {
			void this.#focusTitle();
		}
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
		if (!this.open) return nothing;
		const initial = { ...this.event, ...this.draft };
		const editing = this.event !== undefined;

		return html`
			<section
				class=${editing ? "editing" : ""}
				aria-label=${editing ? msg("Edit event") : msg("New event")}
			>
				${editing ? html`<h2>${msg("Edit event")}</h2>` : nothing}
				${
					this.draft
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
					this.coverUploadFailed && this.draft
						? html`<wa-callout variant="warning" data-cover-upload-failed role="status">
								${msg("The cover image couldn't be uploaded. The event is ready to review; you can add a cover by hand.")}
							</wa-callout>`
						: nothing
				}

				${this.#renderFailedUrls()}

				${this.#renderForm(initial)}
				${this.leaveGuard.render()}
			</section>
		`;
	}

	#renderFailedUrls() {
		if (!this.draft) return nothing;
		const failed: { url: string; reason?: PageReadErrorReason }[] =
			this.failedPageReads.length > 0
				? [...this.failedPageReads]
				: this.failedUrls.map((url) => ({ url }));
		if (failed.length === 0) return nothing;
		return html`<wa-callout variant="warning" data-failed-urls role="status">
			${msg("Couldn't read these pages:")}
			${failed.map(
				({ url, reason }) => html`
					<br /><a href=${url} target="_blank" rel="noreferrer">${url}</a>
					${reason ? html` – ${explainPageReason(reason)}` : nothing}
				`,
			)}
		</wa-callout>`;
	}

	#onEdit(): void {
		this.#touched = true;
		this.leaveGuard.arm();
	}

	/** Tags and cover are compared: buttons change them without an `input`. */
	get #dirty(): boolean {
		if (!this.open || !this.user) return false;
		const { tags = [], imageUrl = "" } = { ...this.event, ...this.draft };
		return (
			this.#touched ||
			(this.draft !== undefined && !this.isSample) ||
			this.tagField.tags.join("\n") !== normalizeTags(tags).join("\n") ||
			this.coverField.imageUrl !== imageUrl
		);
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
		const how = this.#selectedHow(initial, live);
		return html`
			<form id="event-form" @submit=${this.#onSubmit} @invalid=${this.#onInvalid}
				@input=${this.#onEdit} @change=${this.#onEdit}>
					<wa-input
						name="title"
						label=${msg("Title")}
						required
						minlength="3"
						enterkeyhint="next"
						.value=${initial.title ?? ""}
					></wa-input>

					${this.#renderWhen(dates, live, how === "single")}
					${renderHowQuestion(how, this.endMatched, this.#onHowChange)}
					${this.#renderPlan(initial, live)}
					${this.#renderHours(initial, live)}
					${this.#renderHoursWarning(initial, live)}

					<wa-input
						name="location"
						label=${msg("Location")}
						enterkeyhint="next"
						.value=${initial.location ?? ""}
					></wa-input>

					${this.#renderSection(
						"description",
						msg("Description"),
						Boolean(initial.description),
						html`<wa-textarea
							name="description"
							label=${msg("Description")}
							.value=${initial.description ?? ""}
						></wa-textarea>`,
					)}
					${this.#renderSection(
						"infoUrl",
						msg("More information (link)"),
						Boolean(initial.infoUrl),
						html`<wa-input
							type="url"
							name="infoUrl"
							label=${msg("More information (link)")}
							placeholder="https://"
							enterkeyhint="next"
							.value=${initial.infoUrl ?? ""}
						></wa-input>`,
					)}
					${this.#renderPublic(initial.isPublic ?? false)}
					${this.#renderSection(
						"imageUrl",
						msg("Cover image"),
						Boolean(initial.imageUrl) ||
							(this.coverUploadFailed && this.draft !== undefined),
						this.coverField.render(),
					)}
					${this.#renderSection(
						"tags",
						msg("Tags"),
						Boolean(initial.tags?.length),
						this.tagField.render(this.knownTags, (full) =>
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
						),
					)}

					${
						// By the buttons, where the person is when saving fails.
						this.error
							? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
							: nothing
					}
					<div class="actions wa-cluster wa-justify-content-end">
						<wa-button appearance="outlined" data-cancel @click=${this.#close}>
							${msg("Cancel")}
						</wa-button>
						<wa-button
							variant="brand"
							type="submit"
							?disabled=${this.saving || this.coverField.uploading}
						>
							${this.saving ? msg("Saving…") : msg("Save event")}
						</wa-button>
					</div>
				</form>
		`;
	}

	/** Marks the event as open to the public; it grants no read access (ADR 0035). */
	#renderPublic(checked: boolean) {
		return html`<div class="wa-stack wa-gap-2xs">
			<label>
				<input
					type="checkbox"
					name="isPublic"
					aria-describedby="public-hint"
					.checked=${checked}
				/>
				${msg("Open to the public")}
			</label>
			<small id="public-hint" class="wa-font-size-s wa-color-text-quiet"
				>${msg("For events anyone can attend, like a concert. It stays private: only people with access can see it.")}</small
			>
		</div>`;
	}

	/** One day asks for no end date, so its groups need no legend. */
	#renderWhen(dates: DateFields, live: DateFields, oneDay: boolean) {
		return html`<fieldset class="wa-stack" @change=${this.#onDateChange}>
			<legend>${msg("When")}</legend>
			<fieldset class="dates">
				${oneDay ? nothing : html`<legend>${msg("Starts (optional)")}</legend>`}
				<wa-input
					type="date"
					name="startDate"
					label=${oneDay ? msg("Day") : msg("Start date")}
					max=${ifDefined((!oneDay && live.endDate) || undefined)}
					.value=${dates.startDate}
				></wa-input>
				<wa-input
					type="time"
					name="startTime"
					label=${oneDay ? msg("Starts") : msg("Start time")}
					.value=${dates.startTime}
				></wa-input>
				${oneDay ? nothing : this.#renderClear("start", msg("Clear start"), live)}
			</fieldset>
			<fieldset class="dates">
				${oneDay ? nothing : html`<legend>${msg("Ends (optional)")}</legend>`}
				${oneDay ? nothing : this.#renderEndDate(live)}
				${this.#renderEndTime(dates, live, oneDay)}
				${
					oneDay
						? this.#renderClearDay(live)
						: this.#renderClear("end", msg("Clear end"), live)
				}
			</fieldset>
		</fieldset>`;
	}

	/** Bound to `live`: the field is created again after "One day". */
	#renderEndDate(live: DateFields) {
		return html`<wa-input
			type="date"
			name="endDate"
			label=${msg("End date")}
			min=${ifDefined(live.startDate || undefined)}
			.value=${live.endDate}
		></wa-input>`;
	}

	#renderEndTime(dates: DateFields, live: DateFields, oneDay: boolean) {
		// Same day: the end can't come before the start. In "One day" an
		// earlier end means the next day instead.
		const sameDay = live.startDate !== "" && live.startDate === live.endDate;
		const min = (!oneDay && sameDay && live.startTime) || undefined;
		const nextDay = oneDay && isNextDayEnd(live);
		return html`<wa-input
			type="time"
			name="endTime"
			label=${oneDay ? msg("Ends") : msg("End time")}
			hint=${ifDefined(nextDay ? msg("Ends the next day.") : undefined)}
			min=${ifDefined(min)}
			enterkeyhint="done"
			.value=${dates.endTime}
		></wa-input>`;
	}

	#renderClearDay(live: DateFields) {
		if (!Object.values(live).join("")) return nothing;
		return html`<wa-button
			appearance="plain"
			@click=${() => this.#clear("start", "end")}
			>${msg("Clear date")}</wa-button
		>`;
	}

	#selectedHow(initial: Partial<PlanuEvent>, dates: DateFields): How {
		return selectHow(
			this.chosenHow ?? initial.kind,
			spansSeveralDays(fromDateFields(dates)),
		);
	}

	/** Only "I pick which day I go" has a planned day. */
	#renderPlan(initial: Partial<PlanuEvent>, live: DateFields) {
		if (this.#selectedHow(initial, live) !== "window") return nothing;
		return this.planField.render(initial, live);
	}

	/** ADR 0041: only a period event has shifts and closed days. */
	#renderHours(initial: Partial<PlanuEvent>, live: DateFields) {
		if (this.#selectedHow(initial, live) !== "window") return nothing;
		return this.#renderSection(
			"hours",
			msg("Opening hours"),
			Boolean(initial.shifts?.length || initial.closedDays?.length),
			this.hoursField.render(initial),
		);
	}

	/**
	 * A `multiDay` event drops its hours (ADR 0041). Without the fields on
	 * screen, the stored ones are carried so an edit doesn't delete them.
	 */
	#readHours(how: How): { hours: Hours } | { error: string } {
		if (how === "multiDay") return { hours: {} };
		const stored: Partial<PlanuEvent> = { ...this.event, ...this.draft };
		if (how === "window") return this.hoursField.read(stored);
		const { shifts, closedDays } = stored;
		return { hours: { shifts, closedDays } };
	}

	/**
	 * A saved event nobody answered for, still showing what it opened with,
	 * keeps its `kind`, set or not.
	 */
	#kindToSave(how: How): PlanuEvent["kind"] {
		if (how === "single") return undefined;
		const saved = this.event;
		const untouched =
			saved !== undefined &&
			this.chosenHow === undefined &&
			how === selectHow(saved.kind, spansSeveralDays(saved));
		return untouched ? saved.kind : how;
	}

	/** Without plan fields, an untouched one-day event keeps its stored plan. */
	#readPlan(how: How, data: FormData) {
		const untouched =
			this.chosenHow === undefined && Object.keys(this.typedDates).length === 0;
		const { plannedAt, plannedDurationMin } = this.event ?? {};
		if (how === "single" && untouched && plannedAt) {
			return { plannedAt, plannedDurationMin };
		}
		return this.planField.read(data);
	}

	/** Informs only: saving is never blocked (HU-1044). */
	#renderHoursWarning(initial: Partial<PlanuEvent>, live: DateFields) {
		const how = this.#selectedHow(initial, live);
		const planned =
			how === "window" ? this.planField.moment(initial) : undefined;
		// A period has no moment until the plan names one.
		const at = spansSeveralDays(fromDateFields(live))
			? planned
			: (planned ?? this.#startMoment(live));
		const event = { kind: how === "single" ? undefined : how };
		if (!at || !shouldWarnOutsideHours(event, this.openingHours, at)) {
			return nothing;
		}
		return html`<wa-callout variant="warning" data-outside-hours role="status">
			${msg("Outside opening hours.")}
		</wa-callout>`;
	}

	/** A single-day event is planned by its start, only once it has a time. */
	#startMoment(live: DateFields): Date | undefined {
		if (!live.startDate || !live.startTime) return undefined;
		return fromDateFields(live).startDate ?? undefined;
	}

	readonly #onHowChange = (domEvent: Event): void => {
		this.chosenHow = (domEvent.target as HTMLInputElement).value as How;
		this.endMatched = false;
		if (this.chosenHow === "single") this.#matchEndToStart();
		// Removed, not hidden: going back to `window` must not revive it.
		if (this.chosenHow !== "multiDay") return;
		this.planField.clear();
		this.hoursField.clear();
	};

	/** One day: a period of several ends on the day it starts. */
	#matchEndToStart(): void {
		const now = this.#currentDates();
		if (!spansSeveralDays(fromDateFields(now))) return;
		const endsBeforeStart = now.endTime !== "" && now.endTime < now.startTime;
		const next = {
			...now,
			endDate: now.startDate,
			endTime: endsBeforeStart ? now.startTime : now.endTime,
		};
		// Without an end time of its own, the end keeps following the start.
		this.#endIsAuto = !next.endTime;
		this.#writeDates(next);
		this.typedDates = next;
		this.endMatched = true;
	}

	/**
	 * Native date and time pickers can't always be emptied, on a phone above
	 * all. Offered only while there is something to clear, and for the end only
	 * without a start: a start alone can't be saved.
	 */
	#renderClear(edge: "start" | "end", label: string, live: DateFields) {
		if (!live[`${edge}Date`] && !live[`${edge}Time`]) return nothing;
		if (edge === "end" && (live.startDate || live.startTime)) return nothing;
		return html`<wa-button appearance="plain" @click=${() => this.#clear(edge)}
			>${label}</wa-button
		>`;
	}

	/**
	 * Empties one edge and leaves the other as it is; only a form with no dates
	 * left goes back to an automatic end.
	 */
	#clear(...edges: ("start" | "end")[]): void {
		const next = this.#currentDates();
		for (const edge of edges) {
			next[`${edge}Date`] = "";
			next[`${edge}Time`] = "";
		}
		this.#endIsAuto = !Object.values(next).join("");
		this.#writeDates(next);
		this.typedDates = next;
		this.endMatched = false;
		this.#onEdit();
		// The button goes away with the value: keep the focus in its group.
		this.renderRoot
			.querySelector<HTMLElement>(`[name="${edges[0]}Date"]`)
			?.focus();
	}

	/** What the four fields hold now. */
	#currentDates(): DateFields {
		return { ...this.#shownDates(), ...this.typedDates };
	}

	/** Lit won't rewrite a field whose bound value didn't change. */
	#writeDates(fields: DateFields): void {
		for (const [key, value] of Object.entries(fields)) {
			const input = this.renderRoot.querySelector<
				HTMLElement & { value?: string }
			>(`[name="${key}"]`);
			if (input && input.value !== value) input.value = value;
		}
	}

	/**
	 * A collapsible part of the form. `open` only says how it starts: Lit
	 * rewrites it when the answer changes, so what the person toggles stays.
	 */
	#renderSection(
		field: string,
		label: string,
		open: boolean,
		content: unknown,
	) {
		return html`<details data-field=${field} ?open=${open}>
			<summary>${label}</summary>
			${content}
		</details>`;
	}

	/** An error in a closed section would be invisible. */
	#reveal(field: PropertyKey | undefined): void {
		const section = this.renderRoot.querySelector<HTMLDetailsElement>(
			`details[data-field="${String(field)}"]`,
		);
		if (section) section.open = true;
	}

	/**
	 * The browser blocks the submit on its own, and says nothing about a field
	 * it cannot focus. `invalid` doesn't bubble, hence the capture.
	 */
	readonly #onInvalid = {
		capture: true,
		handleEvent: (domEvent: Event) => {
			const section = (domEvent.target as Element).closest("details");
			this.#reveal(section?.dataset["field"]);
		},
	};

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
		const now = this.#currentDates();
		if (!name || !(name in now)) return;
		const auto = this.#endIsAuto;
		const initial = { ...this.event, ...this.draft };
		const oneDay = this.#selectedHow(initial, now) === "single";
		let value = host.value ?? "";
		if (value && !oneDay) {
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
		this.endMatched = false;
		let next: DateFields = { ...now, [name]: value };
		if (name.startsWith("start")) next = followStart(next, auto);
		if (oneDay) next.endDate = this.#derivedEndDate(name, next);
		if (!name.startsWith("start"))
			this.#endIsAuto = !next.endDate && !next.endTime;
		// Moving the start, or making both dates the same day, can leave an
		// end time that is now earlier than the start: pull it up too.
		if (
			!oneDay &&
			name !== "endTime" &&
			next.startDate !== "" &&
			next.startDate === next.endDate &&
			next.startTime &&
			next.endTime &&
			next.endTime < next.startTime
		) {
			next.endTime = next.startTime;
		}
		this.#writeDates(next);
		this.typedDates = next;
	}

	/** Emptying the day takes the end date with it: it can't be seen. */
	#derivedEndDate(changed: keyof DateFields, next: DateFields): string {
		if (changed === "startDate" && !next.startDate) return "";
		return oneDayEndDate(next);
	}

	/** The period the form holds; "One day" has no end date field to read. */
	#readPeriod(how: How, text: (key: string) => string) {
		const fields: DateFields = {
			startDate: text("startDate"),
			startTime: text("startTime"),
			endDate: text("endDate"),
			endTime: text("endTime"),
		};
		if (how === "single") {
			const { endDate } = this.#currentDates();
			fields.endDate = oneDayEndDate({ ...fields, endDate });
		}
		return fromDateFields(fields);
	}

	/** A `wa-input` can only take the focus once it has rendered its own input. */
	async #focusTitle(): Promise<void> {
		const title = this.renderRoot.querySelector<
			HTMLElement & { updateComplete?: Promise<unknown> }
		>('[name="title"]');
		await title?.updateComplete;
		title?.focus();
	}

	#addAiSuggestedTag(tag: string): void {
		this.tagField.add(tag);
		// It doesn't disappear from winning one: if the AI proposed three,
		// accepting the first one shouldn't force repeating the save to get
		// to the second.
		this.tagSuggestions.accept(tag);
	}

	/** Pinned on a phone, Save can be pressed with its error out of sight. */
	async #onSubmit(domEvent: SubmitEvent): Promise<void> {
		await this.#save(domEvent);
		await this.updateComplete;
		const error = this.renderRoot.querySelector<
			HTMLElement & { updateComplete?: Promise<unknown> }
		>('[role="alert"]');
		await error?.updateComplete;
		error?.scrollIntoView({ block: "nearest" });
	}

	async #save(domEvent: SubmitEvent): Promise<void> {
		domEvent.preventDefault();

		const { eventRepository, user } = this;
		if (!eventRepository || !user) return;

		const data = new FormData(domEvent.target as HTMLFormElement);
		const text = (key: string) => String(data.get(key) ?? "").trim();
		const how = (text("kind") || "single") as How;
		const { startDate, endDate, allDay } = this.#readPeriod(how, text);
		const plan = this.#readPlan(how, data);
		if (!plan) {
			this.error = msg("Choose both a day and a time for your plan.");
			return;
		}

		const read = this.#readHours(how);
		if ("error" in read) {
			this.error = read.error;
			this.#reveal("hours");
			return;
		}

		const parsed = writableEventSchema().safeParse({
			...plan,
			...read.hours,
			title: text("title"),
			description: text("description"),
			location: text("location"),
			startDate,
			endDate,
			allDay,
			kind: this.#kindToSave(how),
			imageUrl: this.coverField.imageUrl,
			coverFocus: this.coverField.coverFocus,
			infoUrl: text("infoUrl"),
			userId: user.uid,
			tags: this.tagField.tags,
			isPublic: data.has("isPublic"),
		});

		if (!parsed.success) {
			this.error = parsed.error.issues[0]?.message ?? msg("Check the form.");
			this.#reveal(parsed.error.issues[0]?.path[0]);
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
			// The user sees the failure and can try again.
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
		this.dispatchEvent(new CustomEvent("planu-editor-close"));
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-editor": PlanuEventEditor;
	}
}
