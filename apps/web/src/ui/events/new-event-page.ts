import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import "./event-editor.js";

import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	type EventsSnapshot,
	eventsContext,
	eventsInterestContext,
	userContext,
} from "../../application/context.js";
import {
	type CloudAiPort,
	type CloudAiUsage,
	cloudAiContext,
} from "../../application/ports/cloud-ai.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	aiNeedsNetwork,
	canOffer,
	checkAvailability,
	type ModelAvailability,
} from "../../domain/ai-availability.js";
import type { InferenceSourceName } from "../../domain/ai-policy.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import { parseInputDate } from "../../domain/date-fields.js";
import type { PlanuEvent } from "../../domain/event.js";
import type { FailedPageRead } from "../../domain/event-from-links.js";
import { classifyPasteInput } from "../../domain/linkify.js";
import { sampleEventDraft } from "../../domain/sample-event.js";
import { collectTags } from "../../domain/tags.js";
import { HOME_PATH, NEW_EVENT_PATH } from "../auth/guard.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { loadDialog } from "../load-dialog.js";
import type { NavigateRequest } from "../navigation.js";
import { claimShared } from "../shared-image-inbox.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import type { GeneratedDraft, GeneratedField } from "./ai-event-generator.js";
import { cloudReachable } from "./ai-model-session.js";
import { AI_MODES, type AiMode } from "./ai-modes.js";

/**
 * The ways to create an event, as the `mode` query parameter spells them:
 * the AI ones (`AI_MODES`), then by hand;
 * `sample` is the empty listing's example, not offered here.
 */
export type NewEventMode = AiMode | "manual" | "sample";

const MODES: readonly NewEventMode[] = [...AI_MODES, "manual", "sample"];

/** Only the AI modes show it: not in the editor's chunk (#798). */
const loadAiGenerator = loadDialog(() => import("./ai-event-generator.js"));

const isAiMode = (mode: NewEventMode | undefined): mode is AiMode =>
	AI_MODES.some((known) => known === mode);

/** The mode the address asks for; `undefined` (the options) otherwise. */
export function parseNewEventMode(search: string): NewEventMode | undefined {
	const mode = new URLSearchParams(search).get("mode");
	return MODES.find((known) => known === mode);
}

/**
 * "New plan" as a page of its own (`/app/events/new`, #761): first one field
 * for a link or a text, a poster photo or by hand, then the chosen one. The mode
 * lives in the address (`?mode=`), so Back returns to the options and a link
 * can open one directly. The editor opens from here once there is something
 * to review, or straight away to write it by hand.
 */
@customElement("planu-new-event-page")
export class PlanuNewEventPage extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			:host {
				display: block;
				max-inline-size: 40rem;
				margin-inline: auto;
				padding: var(--wa-space-l);
			}

			h2 {
				margin-block: 0 var(--wa-space-m);
			}
		`,
	];

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: cloudAiContext, subscribe: true })
	private cloudAi: CloudAiPort | undefined;

	@consume({ context: eventsContext, subscribe: true })
	private eventsSnapshot: EventsSnapshot | undefined;

	/** See `events-view.ts`: the subscription opens only while someone looks. */
	@consume({ context: eventsInterestContext, subscribe: true })
	private setEventsInterest: ((interested: boolean) => void) | undefined;

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	@state() private mode: NewEventMode | undefined;
	/** `undefined` while it is being checked. */
	@state() private aiAvailable: boolean | undefined;
	/** Rendered only once defined: it reads what was shared as it connects. */
	@state() private generatorReady = false;
	@state() private localAvailability: ModelAvailability | undefined;
	/** The day `?date=` asks to plan on. */
	@state() private day: Date | undefined;
	@state() private draft: Partial<PlanuEvent> | undefined;
	/** `null` outside the AI modes and the sample: nothing generated the draft. */
	@state() private draftSource: InferenceSourceName | null | undefined;
	@state() private draftUsage: CloudAiUsage | undefined;
	@state() private coverUploadFailed = false;
	@state() private failedUrls: readonly string[] = [];
	@state() private failedPageReads: readonly FailedPageRead[] = [];

	/**
	 * What was shared to the app (Web Share Target, #764), for the generator
	 * to show: never analysed by itself, the person confirms. While it is
	 * being read the generator waits, so it mounts with it.
	 */
	@state() private sharedImage: File | undefined;
	/** What the generator starts with: shared to the app or pasted here. */
	@state() private generatorText: string | undefined;
	@state() private autoAnalyze = false;
	@state() private readingShare = false;
	@state() private pasted = "";

	#busyHold = new BusyHoldController(this);

	readonly #onPopState = (): void => {
		this.#readMode();
	};

	override connectedCallback(): void {
		super.connectedCallback();
		this.#readMode();
		const checked = this.#refreshAiAvailability();
		const shared = claimShared();
		if (shared) {
			this.readingShare = true;
			void this.#receive(shared, checked);
		}
		window.addEventListener("popstate", this.#onPopState);
		this.setEventsInterest?.(true);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		window.removeEventListener("popstate", this.#onPopState);
		this.setEventsInterest?.(false);
	}

	#readMode(): void {
		this.mode = parseNewEventMode(window.location.search);
		this.day = parseInputDate(
			new URLSearchParams(window.location.search).get("date"),
		);
		if (isAiMode(this.mode)) {
			void loadAiGenerator().then((ready) => {
				this.generatorReady = ready;
			});
		}
		this.draft = this.mode === "sample" ? sampleEventDraft() : undefined;
		this.draftSource = this.mode && this.mode !== "manual" ? undefined : null;
		this.draftUsage = undefined;
		this.coverUploadFailed = false;
		this.failedUrls = [];
		this.failedPageReads = [];
		this.sharedImage = undefined;
		this.generatorText = undefined;
		this.autoAnalyze = false;
	}

	/** The shared item decides the mode: the address only guessed it. */
	async #receive(
		shared: Promise<File | string | null>,
		checked: Promise<void>,
	): Promise<void> {
		const item = await shared;
		await checked;
		this.readingShare = false;
		if (!item || !this.isConnected) return;
		if (typeof item !== "string") {
			if (this.mode !== "image") this.#choose("image", true);
			this.sharedImage = item;
			return;
		}
		const input = classifyPasteInput(item);
		// No AI to read it: the editor opens with it, under the reason.
		const mode = this.#aiOffered
			? input.kind === "link"
				? "link"
				: "text"
			: undefined;
		this.#choose(mode, true);
		this.generatorText = input.kind === "link" ? input.url : item;
		if (!mode) this.draft = { description: this.generatorText };
	}

	/** A lone link pasted as text: same field value, now as a link. */
	#onLinkPasted(domEvent: CustomEvent<string>): void {
		this.#choose("link", true);
		this.generatorText = domEvent.detail;
	}

	/** «Fill it in for me»: the value itself says which generator reads it. */
	#fill(): void {
		const input = classifyPasteInput(this.pasted);
		if (input.kind === "empty") return;
		this.#choose(input.kind);
		this.generatorText = input.kind === "link" ? input.url : input.text;
		this.autoAnalyze = true;
	}

	/** Text waiting in the field would be lost by an automatic reload. */
	override willUpdate(): void {
		this.#busyHold.set(this.mode === undefined && this.pasted.trim() !== "");
	}

	/** Same check as the listing's: a button that always fails is worse than none. */
	async #refreshAiAvailability(): Promise<void> {
		const local = await checkAvailability();
		const available =
			canOffer(local) ||
			(await cloudReachable(this.user, this.cloudAi !== undefined));
		if (!this.isConnected) return;
		this.localAvailability = local;
		this.aiAvailable = available;
	}

	/** Offline, the AI is offered only when its model is already on the device. */
	get #aiOffered(): boolean {
		return (
			!!this.aiAvailable &&
			!aiNeedsNetwork(this.#network.online, this.localAvailability)
		);
	}

	/** Without a mode, the options. */
	#choose(mode?: NewEventMode, replace = false): void {
		const url = mode ? `${NEW_EVENT_PATH}?mode=${mode}` : NEW_EVENT_PATH;
		if (replace) window.history.replaceState(null, "", url);
		else window.history.pushState(null, "", url);
		// Choosing from the options keeps what the editor already holds there.
		const kept = this.mode ? undefined : this.draft;
		this.#readMode();
		this.draft ??= kept;
	}

	override render() {
		const all = this.eventsSnapshot?.events ?? [];
		return html`
			<h2>${msg("New plan")}</h2>
			${this.mode === undefined ? this.#renderOptions() : nothing}
			${
				isAiMode(this.mode)
					? html`<wa-button
							data-change-option
							appearance="plain"
							href=${NEW_EVENT_PATH}
							@click=${this.#changeOption}
						>
							${msg("Change option")}
						</wa-button>`
					: nothing
			}
			${
				isAiMode(this.mode) && !this.readingShare && this.generatorReady
					? html`<planu-ai-event-generator
							.mode=${this.mode}
							.initialImage=${this.sharedImage}
							.initialText=${this.generatorText}
							.autoAnalyze=${this.autoAnalyze}
							@planu-event-field=${this.#onField}
							@planu-event-generated=${this.#onGenerated}
							@planu-generator-link=${this.#onLinkPasted}
							@planu-generator-dismiss=${() => this.#choose("manual", true)}
						></planu-ai-event-generator>`
					: nothing
			}
			<planu-event-editor
				.knownTags=${collectTags(all)}
				.open=${this.mode === "manual" || this.draft !== undefined}
				.day=${this.day}
				.draft=${this.draft}
				.draftSource=${this.draftSource}
				.draftUsage=${this.draftUsage}
				?coverUploadFailed=${this.coverUploadFailed}
				.failedUrls=${this.failedUrls}
				.failedPageReads=${this.failedPageReads}
				?isSample=${this.mode === "sample"}
				?isFirstEvent=${this.eventsSnapshot?.status === "ready" && all.length === 0}
				@planu-editor-close=${this.#onEditorClose}
			></planu-event-editor>
		`;
	}

	/**
	 * Writing it by hand needs no check and comes first: what the check brings
	 * appears below, so nothing already on screen moves.
	 */
	#renderOptions() {
		const checking = this.aiAvailable === undefined;
		const offered = this.#aiOffered;
		// The live region stays mounted, so what it receives is announced.
		return html`<div class="wa-stack wa-gap-m">
			${this.#renderManual(checking || offered)}
			<div class="wa-stack wa-gap-m" aria-live="polite">
				${checking ? this.#renderChecking() : this.#renderAiChoices(offered)}
			</div>
		</div>`;
	}

	#renderManual(secondary: boolean) {
		return html`<wa-button
			data-mode="manual"
			variant=${secondary ? "neutral" : "brand"}
			appearance=${secondary ? "outlined" : "accent"}
			@click=${() => this.#choose("manual")}
		>
			${msg("I'll write it myself")}
		</wa-button>`;
	}

	/** The text says it all: the spinner's own label would be read too. */
	#renderChecking() {
		return html`<p>
			<wa-spinner aria-hidden="true"></wa-spinner>
			${msg("Checking whether the AI is available…")}
		</p>`;
	}

	#renderAiChoices(offered: boolean) {
		// Available but not offered only happens without a network.
		if (!offered) {
			return html`<p data-ai-unavailable>${
				this.aiAvailable
					? msg(
							"You are offline and the AI needs a connection. You can write the plan yourself.",
						)
					: msg(
							"The AI is not available in this browser or device. You can write the plan yourself.",
						)
			}</p>`;
		}
		return html`<wa-textarea
				label=${msg("Paste a link or a text")}
				rows="4"
				.value=${this.pasted}
				@input=${this.#onPaste}
			></wa-textarea>
			<wa-button
				data-fill
				variant="brand"
				?disabled=${this.pasted.trim() === ""}
				@click=${this.#fill}
			>
				${msg("Fill it in for me")}
			</wa-button>
			<wa-button
				data-mode="image"
				variant="brand"
				appearance="outlined"
				@click=${() => this.#choose("image")}
			>
				${msg("Upload a photo of a poster")}
			</wa-button>`;
	}

	#onPaste(event: Event): void {
		this.pasted = (event.target as HTMLTextAreaElement).value;
	}

	/** Back to the options, like the browser's; a link, for `LeaveGuard` to ask. */
	#changeOption(event: MouseEvent): void {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
			return;
		event.preventDefault();
		this.#choose();
	}

	/** A field the AI already knows: the form fills in before the full draft. */
	#onField(domEvent: Event): void {
		const { field, value } = (domEvent as CustomEvent<GeneratedField>).detail;
		this.draft = { ...this.draft, [field]: value };
	}

	#onGenerated(domEvent: Event): void {
		const {
			event,
			source,
			usage,
			coverUploadFailed,
			failedUrls,
			failedPageReads,
		} = (domEvent as CustomEvent<GeneratedDraft>).detail;
		this.draft = event;
		this.draftSource = source;
		this.draftUsage = usage;
		this.coverUploadFailed = coverUploadFailed === true;
		this.failedUrls = failedUrls ?? [];
		this.failedPageReads = failedPageReads ?? [];
	}

	/** Saved or cancelled, the page is done: back to the list, not to here. */
	#onEditorClose(): void {
		this.dispatchEvent(
			new CustomEvent<NavigateRequest>("planu-navigate", {
				detail: { path: HOME_PATH, replace: true },
				bubbles: true,
				composed: true,
			}),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-new-event-page": PlanuNewEventPage;
	}
}
