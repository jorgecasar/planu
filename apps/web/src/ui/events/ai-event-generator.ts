import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/divider/divider.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";

import "@awesome.me/webawesome/dist/components/progress-bar/progress-bar.js";

import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { imageStoreContext, userContext } from "../../application/context.js";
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
import {
	type ErrorReporterPort,
	errorReporterContext,
	noopErrorReporter,
} from "../../application/ports/error-reporter.js";
import type { ImageStorePort } from "../../application/ports/image-store.js";
import {
	type PageReaderPort,
	pageReaderContext,
} from "../../application/ports/page-reader.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	aiNeedsNetwork,
	checkAvailability,
	type ModelAvailability,
	needsDownload,
} from "../../domain/ai-availability.js";
import type { InferenceSourceName } from "../../domain/ai-policy.js";
import {
	progressHint,
	progressMessage,
	type WorkingOn,
} from "../../domain/ai-progress.js";
import { busyGuard } from "../../domain/busy-guard.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import type { PlanuEvent } from "../../domain/event.js";
import {
	extractEventFromLinks,
	type FailedPageRead,
	readPageWithRetry,
} from "../../domain/event-from-links.js";
import {
	completeHttpUrl,
	extractHttpUrls,
	isHttpUrl,
	isOnlyUrl,
	MAX_URL_LENGTH,
} from "../../domain/linkify.js";
import { utf8ByteLength } from "../../domain/utf8.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { aiEventGeneratorStyles } from "./ai-event-generator-styles.js";
import { explainFailure } from "./ai-failure.js";
import {
	type AiModelSession,
	createPortModelSession,
} from "./ai-model-session.js";
import { type GeneratorMode, modeTitle } from "./ai-modes.js";
import {
	type GenerateContent,
	type GeneratedAnalysis,
	type GeneratedEvent,
	generateEventFromImage,
	RESPONSE_LIST_SCHEMA,
} from "./generate-event.js";
import {
	generateEventFromText,
	MAX_TEXT_LENGTH,
} from "./generate-from-text.js";
import "./generated-events-review.js";

function addUsage(
	total: CloudAiUsage | undefined,
	next: CloudAiUsage,
): CloudAiUsage {
	if (!total) return next;
	return {
		model: next.model,
		promptTokenCount: total.promptTokenCount + next.promptTokenCount,
		candidatesTokenCount:
			total.candidatesTokenCount + next.candidatesTokenCount,
		totalTokenCount: total.totalTokenCount + next.totalTokenCount,
	};
}

/** What the generator hands off to the editor. */
export interface GeneratedDraft {
	event: Partial<PlanuEvent>;
	/** Where it was resolved: useful for the user and for watching the spend. */
	source: InferenceSourceName | undefined;
	/** Cloud generations only: tokens counted by the server (ADR 0021). */
	usage?: CloudAiUsage;
	/** Set when the poster couldn't be uploaded as the cover: the editor tells the user. */
	coverUploadFailed?: true;
	/** Links in the text whose page could not be read: the editor lists them. */
	failedUrls?: string[];
	/** Why each of them failed, in the same order as `failedUrls`. */
	failedPageReads?: FailedPageRead[];
}

/** One field of the draft, handed off as soon as it is known. */
export interface GeneratedField {
	field: keyof PlanuEvent;
	value: unknown;
}

/** What an input extracts: the event, plus the links it could not read. */
type Extracted = GeneratedAnalysis & {
	failedUrls?: string[];
	failedPageReads?: FailedPageRead[];
};

/**
 * Generates an event from the photo of a poster, pasted text or a link.
 *
 * Uses Firebase AI Logic in hybrid mode: if the browser ships built-in AI it
 * runs on the device —free, no network, and the image never leaves here—;
 * otherwise it falls back to Gemini in the cloud. Whatever it returns always
 * goes through the editor for the user to review: Gemini Nano often gets
 * dates wrong.
 *
 * The inputs share the model, the response schema and the cloud policy:
 * the only things that change are the prompt and, for the image, that the
 * poster gets uploaded as the cover. That's why the common path lives in
 * `#generate()` and each input only contributes how to extract and what to
 * say if the model can't make sense of anything.
 *
 * Embedded, not its own dialog: `new-event-page.ts` mounts it above the
 * editor. A fresh instance is created every time it's shown, so nothing here
 * needs to reset itself on reopening.
 */
@customElement("planu-ai-event-generator")
export class PlanuAiEventGenerator extends LitElement {
	static override styles = [webAwesomeStyles, aiEventGeneratorStyles];

	@consume({ context: aiModelContext, subscribe: true })
	private aiModel: AiModelPort | undefined;

	@consume({ context: cloudAiContext, subscribe: true })
	private cloudAi: CloudAiPort | undefined;

	@consume({ context: imageStoreContext, subscribe: true })
	private imageStore: ImageStorePort | undefined;

	@consume({ context: pageReaderContext, subscribe: true })
	private pageReader: PageReaderPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: errorReporterContext, subscribe: true })
	private errorReporter: ErrorReporterPort = noopErrorReporter;

	@consume({ context: analyticsContext, subscribe: true })
	private analytics: AnalyticsPort = noopAnalytics;

	@state() private preview = "";
	@state() private text = "";
	@state() private workingOn: WorkingOn = "image";
	/** An analysis is running, from «Analyze» to the draft: locks the inputs. */
	@state() private running = false;
	/** The model is being asked right now. */
	@state() private busy = false;
	@state() private preparing = false;
	@state() private uploading = false;
	@state() private downloading = false;

	/**
	 * Whether this session resolves without leaving the device. Today always
	 * true, because of the lock in `ai-policy.ts`; it's queried instead of
	 * assumed so the notice doesn't lie the day the cloud path opens up.
	 *
	 * Starts as `false` for the same reason: the progress block already paints
	 * during preparation, before the policy has resolved, and promising
	 * privacy in that window would be asserting something that isn't known
	 * yet.
	 */
	@state() private onDevice = false;
	@state() private progress = 0;
	@state() private error = "";

	@state() private availability: ModelAvailability | undefined;

	/** A picture shown and waiting for «Analyze» (`image` mode only). */
	@state() private pendingImage: File | undefined;

	/** Several events from one analysis, waiting for review (HU-784). */
	@state() private found: GeneratedEvent[] | undefined;

	@property({ attribute: false }) mode: GeneratorMode = "both";

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	/**
	 * A picture that already arrived (shared to the app from another one):
	 * read as soon as the model is ready, exactly as if it had been picked
	 * with the button. Read once, on mount; a new one means a new element.
	 */
	@property({ attribute: false })
	initialImage: File | undefined;

	/**
	 * A text or link that already arrived (shared to the app, #764): written
	 * into its field on mount and never analysed by itself. The person reviews it
	 * and asks for the analysis, offline included (the notice explains).
	 */
	@property({ attribute: false })
	initialText: string | undefined;

	/**
	 * One per component instance: rebuilding it on every open would repeat the
	 * model download.
	 */
	#modelSession: AiModelSession | undefined;

	/**
	 * Set when this element is disconnected. Anything still in flight checks
	 * it before taking effect: without this, removing this element from the
	 * DOM didn't cancel anything, and a late-arriving generation would upload
	 * the image and reach a parent that's no longer listening. A single
	 * boolean is enough — unlike the tag-suggestion session in
	 * `event-editor.ts`, this element is never reused across generations: a
	 * fresh instance mounts every time it's shown, so there's no "still
	 * connected but for a different generation" case to tell apart.
	 */
	#disposed = false;

	/**
	 * Bumped by every generation and by «Cancel»: a generation whose number
	 * is no longer current drops whatever it was about to hand off.
	 */
	#generation = 0;

	override connectedCallback(): void {
		super.connectedCallback();
		this.text ||= this.initialText ?? "";
		// Mounting is already clear intent: Chrome recommends preparing the
		// model here rather than on clicking generate, so the download
		// happens while the user picks the photo instead of after.
		void this.#warmUp().then(() => this.#useInitialImage());
	}

	/**
	 * Takes the shared picture. Offline with a model that needs the network it
	 * is only shown: nothing is sent, and the offline notice says why.
	 */
	async #useInitialImage(): Promise<void> {
		const file = this.initialImage;
		if (!file || this.#disposed || !this.aiModel) return;
		this.initialImage = undefined;
		this.#showPreview(file);
		if (this.mode === "image") {
			this.pendingImage = file;
			return;
		}
		if (aiNeedsNetwork(this.#network.online, this.availability)) return;
		await this.#fromImage(file);
	}

	#releaseBusy: (() => void) | undefined;

	/** A picture waiting, text typed or an analysis running: do not reload. */
	override willUpdate(): void {
		const working =
			this.running || this.preview !== "" || this.text.trim() !== "";
		if (working && !this.#releaseBusy) this.#releaseBusy = busyGuard.hold();
		if (!working && this.#releaseBusy) {
			this.#releaseBusy();
			this.#releaseBusy = undefined;
		}
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.#releaseBusy?.();
		this.#releaseBusy = undefined;
		this.#disposed = true;
		this.#revokePreview();
	}

	/** Prepares the model in the background. Errors wait until generation. */
	async #warmUp(): Promise<void> {
		this.availability = await checkAvailability();
		if (!this.aiModel) return;

		this.preparing = true;
		try {
			await this.#session().warmUp((percent) => {
				this.downloading = true;
				this.progress = percent;
			});
			this.downloading = false;
		} catch {
			// Deliberately silent: the user hasn't asked for anything yet. If it
			// genuinely fails, they'll find out when they try to generate, with
			// its own message. The session already heals itself: the next
			// attempt rebuilds it.
		} finally {
			this.preparing = false;
		}
	}

	override render() {
		if (this.found) {
			return html`<fieldset>
				<legend>${modeTitle(this.mode)}</legend>
				<planu-generated-events-review
					.events=${this.found}
					.connectivity=${this.connectivity}
				></planu-generated-events-review>
			</fieldset>`;
		}
		// Offline, only what is already on the device keeps working.
		const noNetwork = aiNeedsNetwork(this.#network.online, this.availability);
		return html`
			<fieldset>
				<legend>${modeTitle(this.mode)}</legend>
				<p>
					${
						// Each mode speaks only of its own input; the embedded block offers both.
						this.mode === "both"
							? msg(
									"Choose a poster or flyer, or paste a text, and the details will be filled in for you.",
								)
							: nothing
					}
					${msg("Nothing is saved until you review it.")}
				</p>

				${
					noNetwork
						? html`<wa-callout variant="neutral" data-offline>
								${msg("You are offline. The AI needs a connection to download its model or to run in the cloud. You can still create the event by hand.")}
							</wa-callout>`
						: nothing
				}

				${
					this.error
						? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
						: nothing
				}

				${
					// Warn beforehand, not after: the download can take minutes and
					// an unexplained wait looks like it has frozen.
					needsDownload(this.availability)
						? html`<wa-callout variant="neutral">
								${msg("The first time, your browser downloads the AI model. It can take a few minutes and only happens once.")}
							</wa-callout>`
						: nothing
				}

				${
					this.mode === "both" || this.mode === "image"
						? this.#renderImage(noNetwork)
						: nothing
				}

				${this.mode === "both" ? html`<wa-divider></wa-divider>` : nothing}

				${
					this.mode === "both" || this.mode === "text"
						? this.#renderText(noNetwork)
						: nothing
				}

				${this.mode === "link" ? this.#renderLink(noNetwork) : nothing}

				<!-- A single place for the status, and the text is decided by the
				     input that triggered it. It used to live inside the image
				     block, so generating from text would announce that a photo
				     was being read. -->
				${this.#renderWorking()}

				<wa-button type="button" appearance="outlined" @click=${this.#dismiss}>
					${msg("Write it by hand")}
				</wa-button>
			</fieldset>
		`;
	}

	#renderImage(noNetwork: boolean) {
		const pending = this.pendingImage !== undefined;
		return html`<div class="drop">
					<label for="ai-image">${msg("Choose a photo or screenshot of the poster or flyer")}</label>
					${this.preview ? html`<img src=${this.preview} alt=${msg("Cover image preview")} />` : nothing}
					<input
						id="ai-image"
						type="file"
						accept="image/png, image/jpeg"
						?hidden=${pending}
						?disabled=${this.running || noNetwork}
						@change=${this.#onFile}
					/>
					${
						pending
							? html`<div class="confirm">
									<wa-button
										type="button"
										variant="brand"
										?disabled=${this.running || noNetwork}
										@click=${this.#onAnalyze}
									>
										${msg("Analyze")}
									</wa-button>
									<wa-button
										type="button"
										appearance="outlined"
										?disabled=${this.running}
										@click=${this.#onChangeImage}
									>
										${msg("Choose another")}
									</wa-button>
								</div>`
							: nothing
					}
				</div>`;
	}

	#renderText(noNetwork: boolean) {
		return html`<div class="paste">
					<!-- No \`maxlength\`, and it's not an oversight: the native
					     attribute **trims the paste** without saying anything, which
					     is exactly the silent truncation this limit exists to
					     prevent. Whoever pastes too much sees it written out and
					     decides what to remove. -->
					<wa-textarea
						label=${msg("Paste the text of an invitation, email, message or announcement")}
						hint=${
							this.#tooLong
								? msg(
										"That text is too long. Leave just the part that describes the event.",
									)
								: ""
						}
						rows="4"
						.withCount=${true}
						?disabled=${this.running}
						.value=${this.text}
						@input=${this.#onText}
					></wa-textarea>
					<p class="count" ?data-over=${this.#tooLong}>
						${
							// Web Awesome's native counter counts down from
							// `maxlength`, which is no longer there; this one says
							// the same thing and can also go past the limit.
							msg(str`${this.text.trim().length} / ${MAX_TEXT_LENGTH}`)
						}
					</p>
					<wa-button
						type="button"
						variant="brand"
						?disabled=${this.running || noNetwork || this.text.trim() === "" || this.#tooLong}
						@click=${this.#onGenerateText}
					>
						${msg("Analyze")}
					</wa-button>
				</div>`;
	}

	#renderLink(noNetwork: boolean) {
		return html`<div class="paste">
					<wa-input
						type="url"
						label=${msg("Link to the event page")}
						hint=${
							this.text.trim() !== "" && !this.#readableUrl
								? msg(
										"That link can't be read. Use a web address such as https://example.com/event.",
									)
								: ""
						}
						?disabled=${this.running}
						.value=${this.text}
						@input=${this.#onUrl}
					></wa-input>
					<wa-button
						type="button"
						variant="brand"
						?disabled=${this.running || noNetwork || !this.#readableUrl}
						@click=${this.#onAnalyzeLink}
					>
						${msg("Analyze")}
					</wa-button>
				</div>`;
	}

	#renderWorking() {
		return html`${
			this.running || this.downloading || this.preparing
				? html`<div class="working" aria-busy=${this.busy}>
								<wa-spinner></wa-spinner>
								<div>
									<p class="what">
										${progressMessage({
											preparing: this.preparing,
											downloading: this.downloading,
											uploading: this.uploading,
											on: this.workingOn,
										})}
									</p>
									<p class="why">
										${progressHint({
											downloading: this.downloading,
											uploading: this.uploading,
											// A link is sent to be read: no on-device promise.
											onDevice: this.onDevice && this.workingOn !== "link",
										})}
									</p>
								</div>
								${
									this.running
										? html`<wa-button type="button" appearance="outlined" @click=${this.#cancel}>
												${msg("Cancel")}
											</wa-button>`
										: nothing
								}
							</div>`
				: nothing
		}
				${
					this.uploading || this.downloading
						? html`<wa-progress-bar value=${this.progress}></wa-progress-bar>`
						: nothing
				}`;
	}

	/** The session with the model, on-device only; see `ai-model-session.ts`. */
	#session(): AiModelSession {
		this.#modelSession ??= createPortModelSession({
			getAiModel: () => this.aiModel,
			getUser: () => this.user,
			request: {
				inputs: ["text", "image"],
				responseConstraint: RESPONSE_LIST_SCHEMA,
			},
			// What's promised to the user while they wait comes from here, not
			// from an assumption written into the template.
			onRoute: (route) => {
				this.onDevice = route === "on_device";
			},
			getCloudAi: () => this.cloudAi,
		});
		return this.#modelSession;
	}

	#revokePreview(): void {
		if (this.preview.startsWith("blob:")) URL.revokeObjectURL(this.preview);
	}

	async #onFile(domEvent: globalThis.Event): Promise<void> {
		const input = domEvent.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || !this.aiModel) return;

		this.#showPreview(file);
		if (this.mode === "image") {
			// Only a preview: the person confirms with «Analyze».
			this.pendingImage = file;
			input.value = "";
			return;
		}

		try {
			await this.#fromImage(file);
		} finally {
			// Without this, picking the same photo twice doesn't trigger
			// `change`, and the second attempt would look like it does
			// nothing.
			input.value = "";
		}
	}

	async #onAnalyze(): Promise<void> {
		const file = this.pendingImage;
		if (!file || !this.aiModel) return;
		await this.#fromImage(file);
	}

	#onChangeImage(): void {
		this.shadowRoot?.querySelector<HTMLInputElement>("#ai-image")?.click();
	}

	#showPreview(file: File): void {
		this.#revokePreview();
		this.preview = URL.createObjectURL(file);
	}

	/** The image path, the same for a picked file and a shared one. */
	async #fromImage(file: File): Promise<void> {
		await this.#generate({
			on: "image",
			extract: (generate) => generateEventFromImage(generate, file),
			// The poster the event was extracted from is its natural cover.
			cover: file,
			unreadable: msg(
				"No event could be found in that photo. Try a sharper one, or create the event by hand.",
			),
		});
	}

	/** Whether the pasted text exceeds the limit. `generate-from-text.ts` checks it again. */
	get #tooLong(): boolean {
		return this.text.trim().length > MAX_TEXT_LENGTH;
	}

	#onText(domEvent: globalThis.Event): void {
		const value = this.#valueOf(domEvent);
		const link =
			this.mode === "text" &&
			this.#arrivedAtOnce(domEvent, value) &&
			isOnlyUrl(value);
		this.text = link ? value.trim() : value;
		if (link) this.#offerLinkMode();
	}

	#onUrl(domEvent: globalThis.Event): void {
		this.text = this.#valueOf(domEvent);
	}

	#valueOf(domEvent: globalThis.Event): string {
		const source = domEvent.composedPath()[0] as HTMLInputElement | undefined;
		return source?.value ?? "";
	}

	/** Pasted or dropped, not typed: typing a link must not switch halfway. */
	#arrivedAtOnce(domEvent: globalThis.Event, value: string): boolean {
		const { inputType } = domEvent as InputEvent;
		if (inputType?.startsWith("insertFrom")) return true;
		return value.length - this.text.length > 1;
	}

	/** The page owns the mode: it switches to «From a link» keeping this URL. */
	#offerLinkMode(): void {
		this.error = "";
		this.dispatchEvent(
			new CustomEvent<string>("planu-generator-link", {
				detail: this.text,
				bubbles: true,
				composed: true,
			}),
		);
	}

	/** The link to read, `https://` added if missing; `undefined` if it can't be. */
	get #readableUrl(): string | undefined {
		const url = completeHttpUrl(this.text);
		return isHttpUrl(url) && utf8ByteLength(url) <= MAX_URL_LENGTH
			? url
			: undefined;
	}

	async #onAnalyzeLink(): Promise<void> {
		const { aiModel, pageReader } = this;
		const url = this.#readableUrl;
		if (!aiModel || !pageReader || !url) return;

		await this.#generate({
			on: "link",
			extract: (generate) => this.#fromLink(pageReader, generate, url),
			unreadable: msg(
				"No event could be found on that page. Paste its text instead, or create the event by hand.",
			),
		});
	}

	/** Reads first, retrying once on timeout: if the page cannot be read, the model is never called. */
	async #fromLink(
		pageReader: PageReaderPort,
		generate: GenerateContent,
		url: string,
	): Promise<GeneratedAnalysis> {
		const page = await readPageWithRetry(url, (u) => pageReader.read(u));
		// Left meanwhile: `#generate` drops this quietly, and nothing is spent.
		if (this.#disposed) throw new Error("Generator removed.");
		const {
			failedUrls: _,
			failedPageReads: __,
			...event
		} = await extractEventFromLinks({
			text: url,
			urls: [url],
			today: new Date(),
			readPage: async () => page,
			generate,
		});
		return event;
	}

	async #onGenerateText(): Promise<void> {
		const { aiModel, pageReader, text } = this;
		if (!aiModel || this.#tooLong) return;
		const urls = extractHttpUrls(text);
		if (urls.length > 0 && !pageReader) return;

		await this.#generate({
			// Links are sent away to be read, so no on-device promise for them.
			on: urls.length > 0 ? "link" : "text",
			extract: (generate) =>
				pageReader && urls.length > 0
					? this.#fromTextWithLinks(pageReader, generate, text, urls)
					: generateEventFromText(generate, text),
			unreadable: msg(
				"No event could be found in that text. Add the date and the place, or create the event by hand.",
			),
		});
	}

	/** A page that cannot be read does not stop the rest: it is reported. */
	async #fromTextWithLinks(
		pageReader: PageReaderPort,
		generate: GenerateContent,
		text: string,
		urls: string[],
	): Promise<Extracted> {
		return extractEventFromLinks({
			text,
			urls,
			today: new Date(),
			readPage: (url) => pageReader.read(url),
			generate: async (parts) => {
				// Left while the pages were read: nothing is spent on the model.
				if (this.#disposed) throw new Error("Generator removed.");
				return generate(parts);
			},
		});
	}

	/**
	 * The common path for both inputs: prepares the model, extracts, and hands
	 * the draft off to the editor.
	 *
	 * No failure here leaves the user without a way out: they stay with the
	 * reason written out and manual entry still intact behind it.
	 */
	async #generate({
		on,
		extract,
		cover,
		unreadable,
	}: {
		on: WorkingOn;
		extract: (generate: GenerateContent) => Promise<Extracted>;
		cover?: File;
		unreadable: string;
	}): Promise<void> {
		this.error = "";
		this.workingOn = on;
		this.running = true;
		const generation = ++this.#generation;
		const stale = () => this.#disposed || generation !== this.#generation;

		try {
			// The model has already been preparing since this element mounted;
			// this just waits for it to finish if it hasn't already.
			await this.#warmUp();
			const session = this.#session();

			let source: InferenceSourceName | undefined;
			let usage: CloudAiUsage | undefined;
			const { failedUrls, failedPageReads, events, ...generated } =
				await extract(async (parts) => {
					// A cancelled generation must not mark the next one as busy.
					if (!stale()) this.busy = true;
					const response = await session.generate(parts);
					source = response.source;
					// Every call that reached the cloud was paid for: they add up.
					if (response.usage) usage = addUsage(usage, response.usage);
					return response.text;
				});

			// If this element was removed or cancelled while the model was
			// thinking, stop here: the image doesn't get uploaded and nothing
			// reaches a parent that's no longer listening.
			if (stale()) return;
			// Several events: reviewed here and created together, without the
			// editor or a cover (HU-784). One keeps today's flow below.
			if (events) {
				this.found = events;
				this.analytics.trackAiUsed({ fromImage: on === "image" });
				return;
			}
			// The form fills in now; the cover upload still takes a while.
			this.#emitFields(generated);

			// The cover is uploaded after generating, not before, so as not to
			// leave the images of attempts that don't lead anywhere in
			// Storage.
			const imageUrl = cover ? await this.#uploadCover(cover) : "";
			const coverUploadFailed = Boolean(cover) && imageUrl === "";

			// Again, because uploading the cover takes a while: without this,
			// disconnecting during the upload would let it finish and reach a
			// parent that's no longer listening.
			if (stale()) return;

			this.#emit({
				event: imageUrl ? { ...generated, imageUrl } : generated,
				source,
				...(usage ? { usage } : {}),
				...(coverUploadFailed ? { coverUploadFailed: true as const } : {}),
				...(failedUrls?.length ? { failedUrls } : {}),
				...(failedPageReads?.length ? { failedPageReads } : {}),
			});
			this.analytics.trackAiUsed({ fromImage: on === "image" });
		} catch (cause) {
			if (stale()) return;
			// The person sees a friendly message; the owner reads the real one
			// here. Sentry is gated by consent, so the console is the sure channel.
			console.error("AI generation failed", cause);
			this.error = explainFailure({
				cause,
				unreadable,
				modelReady: this.availability === "available",
			});
		} finally {
			// Only whoever turned the lights on turns them off. Without this
			// guard, a generation that resolved after this element was already
			// removed would touch state nobody will ever read again.
			if (!stale()) this.#setIdle();
		}
	}

	#setIdle(): void {
		this.running = false;
		this.busy = false;
		this.preparing = false;
		this.downloading = false;
	}

	/**
	 * Uploads the poster as the cover. Returns an empty string if it can't.
	 *
	 * A failure here doesn't invalidate what the AI just extracted: losing
	 * the event data is worse than being left without an image, so the
	 * editor opens anyway and the user can add it by hand.
	 */
	async #uploadCover(file: File): Promise<string> {
		const { imageStore, user } = this;
		if (!imageStore || !user) return "";

		this.uploading = true;
		this.progress = 0;
		try {
			return await imageStore.upload(file, `events/${user.uid}`, (percent) => {
				this.progress = percent;
			});
		} catch (cause) {
			// The user is told by the editor (`coverUploadFailed`); the owner
			// reads the real reason here.
			console.error("AI cover upload failed", cause);
			this.errorReporter.report(cause, "ai-cover-upload");
			return "";
		} finally {
			this.uploading = false;
		}
	}

	#emit(draft: GeneratedDraft): void {
		this.dispatchEvent(
			new CustomEvent<GeneratedDraft>("planu-event-generated", {
				detail: draft,
				bubbles: true,
				composed: true,
			}),
		);
	}

	/** One event per field the model filled, ahead of the full draft. */
	#emitFields(generated: Partial<PlanuEvent>): void {
		for (const [field, value] of Object.entries(generated)) {
			if (value === undefined) continue;
			this.dispatchEvent(
				new CustomEvent<GeneratedField>("planu-event-field", {
					detail: { field: field as keyof PlanuEvent, value },
					bubbles: true,
					composed: true,
				}),
			);
		}
	}

	/** «Cancel»: the running generation is dropped and nothing reaches the editor. */
	#cancel(): void {
		this.#generation++;
		this.#setIdle();
		this.uploading = false;
		this.dispatchEvent(
			new CustomEvent("planu-generator-cancel", {
				bubbles: true,
				composed: true,
			}),
		);
	}

	/** "Write it by hand": the block goes away without generating anything. */
	#dismiss(): void {
		this.dispatchEvent(
			new CustomEvent("planu-generator-dismiss", {
				bubbles: true,
				composed: true,
			}),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-ai-event-generator": PlanuAiEventGenerator;
	}
}
