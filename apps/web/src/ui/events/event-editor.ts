import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/divider/divider.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";

import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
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
	cloudAiContext,
} from "../../application/ports/cloud-ai.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { ImageStorePort } from "../../application/ports/image-store.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	aiNeedsNetwork,
	canOffer,
	checkAvailability,
	type ModelAvailability,
} from "../../domain/ai-availability.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import { inPlanZone } from "../../domain/event-time-zone.js";
import type { OpeningHours } from "../../domain/opening-hours.js";
import { planTimeZone } from "../../domain/shown-time-zone.js";
import { normalizeTags } from "../../domain/tags.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { cloudReachable } from "./ai-model-session.js";
import { CoverField, coverFieldStyles } from "./cover-field.js";
import {
	DraftEditorElement,
	renderDraftNotices,
	renderTagsWithSuggestions,
	resolveEditorAiAvailability,
} from "./event-editor-ai.js";
import { EditorDates, editorDatesStyles } from "./event-editor-dates.js";
import { EditorPlan } from "./event-editor-plan.js";
import {
	renderEditorActions,
	showFieldError,
	submitEventEditor,
} from "./event-editor-save.js";
import { editorStyles } from "./event-editor-styles.js";
import { renderExtrasSection } from "./extras-section.js";
import { renderSection, revealSection } from "./form-section.js";
import { hoursFieldStyles } from "./hours-field.js";
import {
	type How,
	howQuestionStyles,
	renderHowQuestion,
} from "./how-question.js";
import { LeaveGuard } from "./leave-guard.js";
import { PinnedActions, pinnedActionsStyles } from "./pinned-actions.js";
import { TagField, tagFieldStyles } from "./tag-field.js";
import { TagSuggestionController } from "./tag-suggestion-controller.js";

@customElement("planu-event-editor")
export class PlanuEventEditor extends DraftEditorElement {
	static override styles = [
		webAwesomeStyles,
		tagFieldStyles,
		coverFieldStyles,
		pinnedActionsStyles,
		hoursFieldStyles,
		howQuestionStyles,
		editorDatesStyles,
		editorStyles,
	];

	@property({ type: Boolean }) open = false;

	/** Present in edit mode. */
	@property({ attribute: false }) event: StoredEvent | undefined;

	/** The day a new plan opens on, when the person already chose it. */
	@property({ attribute: false }) day: Date | undefined;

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

	private readonly dates = new EditorDates(this, {
		getSource: () => ({ day: this.day, ...this.#initial() }),
		isOneDay: (now) => this.plan.selected(this.#initial(), now) === "single",
		onEdit: () => this.#onEdit(),
	});

	private readonly plan = new EditorPlan(this, {
		getOpeningHours: () => this.openingHours,
		onEdit: () => this.#onEdit(),
	});

	@state() private saving = false;

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();
	@state() private error = "";

	private readonly tagField = new TagField(this, {
		getError: () => this.error,
		setError: (message) => this.#fail(message),
	});

	private readonly coverField = new CoverField(this, {
		getImageStore: () => this.imageStore,
		getUser: () => this.user,
		getTitle: () => this.#fieldValue("title") || this.event?.title || "",
		setError: (message) => {
			this.#fail(message);
			// The section may have been closed while the image was uploading.
			if (message) revealSection(this.renderRoot, "imageUrl");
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

	#busyHold = new BusyHoldController(this);

	/** Not private: nothing reads it, and `tsc` rejects an unread private. */
	readonly pinnedActions = new PinnedActions(this);

	override connectedCallback(): void {
		super.connectedCallback();
		// Reconnected with the form still open: it holds the update back again.
		this.#busyHold.set(this.open);
	}

	override willUpdate(changed: Map<string, unknown>): void {
		// An open form holds an update back: it would reload under the person.
		if (changed.has("open")) this.#busyHold.set(this.open);
		// A new form (reopened, other event, new draft) starts from its own
		// dates, not from what was typed into the previous one.
		if (changed.has("open") || changed.has("event") || changed.has("draft")) {
			this.dates.restart(this.#initial());
		}
		// A sync of the same event from another device keeps what was typed.
		const before = changed.get("event") as StoredEvent | undefined;
		const otherEvent = changed.has("event") && before?.id !== this.event?.id;
		if (changed.has("open") || changed.has("draft") || otherEvent) {
			this.#touched = false;
			this.leaveGuard.arm();
			this.dates.clearNotices();
			this.plan.reset();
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
			this.#fail("");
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
		const { aiAvailable } = await resolveEditorAiAvailability({
			checkAvailability,
			canOffer,
			cloudReachable,
			user: this.user,
			hasCloudAi: this.cloudAi !== undefined,
			onLocal: (availability) => {
				this.localAvailability = availability;
			},
		});
		this.aiAvailable = aiAvailable;
	}

	override render() {
		if (!this.open) return nothing;
		const initial = this.#initial();
		const editing = this.event !== undefined;

		return html`
			<section
				class=${editing ? "editing" : ""}
				aria-label=${editing ? msg("Edit plan") : msg("New plan")}
			>
				${editing ? html`<h2>${msg("Edit plan")}</h2>` : nothing}
				${renderDraftNotices(this)}

				${this.#renderForm(initial)}
				${this.leaveGuard.render()}
			</section>
		`;
	}

	/** What the form opens with: the hours are the ones of the plan's zone. */
	#initial(): Partial<PlanuEvent> {
		return { ...(this.event && inPlanZone(this.event)), ...this.draft };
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
			// A sample or a copy can be had again: only edits to it are lost.
			(this.draft && !this.isSample && !this.copy) ||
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
		const live = this.dates.current();
		const how = this.plan.selected(initial, live);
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

					${renderHowQuestion(how, this.dates.endMatched, this.#onHowChange, this.event && inPlanZone(this.event))}
					${this.dates.render(how === "single", this.event && planTimeZone(this.event))}
					${this.plan.render(initial, live, how)}
					${this.plan.renderStartWarning(initial, live, how)}

					<wa-input
						name="location"
						label=${msg("Location")}
						enterkeyhint="next"
						.value=${initial.location ?? ""}
					></wa-input>

					<wa-textarea
						name="description"
						label=${msg("Description")}
						.value=${initial.description ?? ""}
					></wa-textarea>
					${renderSection(
						"tags",
						html`+ ${msg("Tags")}`,
						Boolean(initial.tags?.length),
						renderTagsWithSuggestions({
							tagField: this.tagField,
							suggestions: this.tagSuggestions,
							knownTags: this.knownTags,
							available: this.aiAvailable,
							offline: aiNeedsNetwork(
								this.#network.online,
								this.localAvailability,
							),
							readField: (name) => this.#fieldValue(name),
						}),
					)}
					${renderExtrasSection(
						initial,
						this.coverUploadFailed && this.draft !== undefined,
						this.coverField.render(),
					)}

					${renderEditorActions({
						error: this.error,
						saving: this.saving,
						uploading: this.coverField.uploading,
						onCancel: this.#close,
					})}
				</form>
		`;
	}

	#fail(message: string, field?: PropertyKey): void {
		this.error = showFieldError(this.renderRoot, message, field);
	}

	readonly #onHowChange = (domEvent: Event): void => {
		const how = (domEvent.target as HTMLInputElement).value as How;
		this.plan.choose(how);
		this.dates.endMatched = false;
		if (how === "single") this.dates.matchEndToStart();
		this.requestUpdate();
	};

	/**
	 * The browser blocks the submit on its own, and says nothing about a field
	 * it cannot focus. `invalid` doesn't bubble, hence the capture.
	 */
	readonly #onInvalid = {
		capture: true,
		handleEvent: (domEvent: Event) => {
			const section = (domEvent.target as Element).closest("details");
			revealSection(this.renderRoot, section?.dataset["field"]);
		},
	};

	/** A `wa-input` can only take the focus once it has rendered its own input. */
	async #focusTitle(): Promise<void> {
		const title = this.renderRoot.querySelector<
			HTMLElement & { updateComplete?: Promise<unknown> }
		>('[name="title"]');
		await title?.updateComplete;
		title?.focus();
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

		const form = domEvent.target as HTMLFormElement;
		const kind = String(new FormData(form).get("kind") ?? "").trim();
		const result = await submitEventEditor({
			form,
			eventRepository,
			user,
			analytics: this.analytics,
			event: this.event,
			draft: this.draft,
			isFirstEvent: this.isFirstEvent,
			connectivity: this.connectivity,
			how: (kind || "single") as How,
			currentDates: this.dates.current(),
			hoursField: this.plan.hoursField,
			coverField: this.coverField,
			tagField: this.tagField,
			chosenHow: this.plan.chosenHow,
			typedDates: this.dates.typed,
			onSaving: () => {
				this.saving = true;
			},
		});
		if (result.ok) this.#close();
		else this.#fail(result.message, result.field);
		this.saving = false;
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
