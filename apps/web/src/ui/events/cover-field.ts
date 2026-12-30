import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/progress-bar/progress-bar.js";
import { msg, str } from "@lit/localize";
import { css, html, nothing, type ReactiveControllerHost } from "lit";
import { createRef, ref } from "lit/directives/ref.js";
import { styleMap } from "lit/directives/style-map.js";
import type { ImageStorePort } from "../../application/ports/image-store.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	CENTERED_FOCUS,
	type CoverFocus,
	focusPosition,
} from "../../domain/cover-focus.js";

/** Matches the limit in storage.rules; checking it here gives a better message. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type Host = Pick<ReactiveControllerHost, "requestUpdate">;

export interface CoverFieldOptions {
	getImageStore: () => ImageStorePort | undefined;
	getUser: () => SessionUser | null | undefined;
	/** Title of the event, for the alt text of the preview. Optional. */
	getTitle?: () => string;
	/** `error` is the channel for the whole dialog, not only for the cover. */
	setError: (message: string) => void;
}

/**
 * The editor's cover image: its URL, focal point, the upload in flight and
 * its progress. A controller, like `TagField`: the form reads `imageUrl` and
 * `coverFocus` on save and the save button waits on `uploading`.
 */
export class CoverField {
	imageUrl = "";
	coverFocus: CoverFocus = { ...CENTERED_FOCUS };
	uploading = false;
	progress = 0;
	/** Polite announcement of the last removal, for screen readers. */
	status = "";
	/** The URL that failed to load; a different URL is tried again. */
	#failedUrl = "";

	readonly #fileInput = createRef<HTMLInputElement>();
	readonly #host: Host;
	readonly #options: CoverFieldOptions;

	constructor(host: Host, options: CoverFieldOptions) {
		this.#host = host;
		this.#options = options;
	}

	reset(imageUrl: string, coverFocus: CoverFocus = CENTERED_FOCUS): void {
		this.imageUrl = imageUrl;
		this.coverFocus = { ...coverFocus };
		this.progress = 0;
		this.#host.requestUpdate();
	}

	readonly onFile = async (domEvent: globalThis.Event): Promise<void> => {
		const input = domEvent.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;

		const { getImageStore, getUser, setError } = this.#options;
		const imageStore = getImageStore();
		const user = getUser();
		if (!imageStore || !user) return;

		// The rules would reject the file anyway, but with a permissions
		// error that explains nothing to the user.
		if (file.size >= MAX_IMAGE_BYTES) {
			setError(msg("Images must be smaller than 5 MB."));
			input.value = "";
			return;
		}

		setError("");
		this.uploading = true;
		this.progress = 0;
		this.#host.requestUpdate();
		try {
			this.imageUrl = await imageStore.upload(
				file,
				`events/${user.uid}`,
				(percent) => {
					this.progress = percent;
					this.#host.requestUpdate();
				},
			);
			// The old focal point belonged to the old photo.
			this.coverFocus = { ...CENTERED_FOCUS };
		} catch {
			// The user sees the failure and can try again.
			setError(msg("The image could not be uploaded. Please try again."));
		} finally {
			this.uploading = false;
			input.value = "";
			this.#host.requestUpdate();
		}
	};

	readonly remove = (): void => {
		this.imageUrl = "";
		this.coverFocus = { ...CENTERED_FOCUS };
		this.status = msg("Image removed");
		this.#host.requestUpdate();
		// The remove button disappears with the image; keep focus on the field.
		this.#fileInput.value?.focus();
	};

	/** Names the event when it has a title; the generic text otherwise. */
	#alt(): string {
		const title = this.#options.getTitle?.().trim();
		return title
			? msg(str`Cover image of “${title}”`)
			: msg("Cover image preview");
	}

	#renderPreview() {
		const url = this.imageUrl;
		if (!url) return nothing;
		// Offline the image fails: a neutral block, not the browser's
		// broken-image icon (as on the event card).
		if (url === this.#failedUrl) {
			return html`<div class="cover-placeholder" aria-hidden="true"></div>`;
		}
		return html`<img
			src=${url}
			alt=${this.#alt()}
			decoding="async"
			@error=${() => {
				this.#failedUrl = url;
				this.#host.requestUpdate();
			}}
		/>`;
	}

	#setFocus(axis: keyof CoverFocus, domEvent: globalThis.Event): void {
		const percent = Number((domEvent.target as HTMLInputElement).value);
		this.coverFocus = { ...this.coverFocus, [axis]: percent / 100 };
		this.#host.requestUpdate();
	}

	/** Native range inputs: keyboard and touch come for free. */
	#renderFocusSlider(axis: keyof CoverFocus, label: string) {
		return html`<label class="focus-axis">
			${label}
			<input
				type="range"
				min="0"
				max="100"
				step="1"
				.value=${String(Math.round(this.coverFocus[axis] * 100))}
				@input=${(event: globalThis.Event) => this.#setFocus(axis, event)}
			/>
		</label>`;
	}

	/** How the listing crops the photo, and the controls that move the crop. */
	#renderFocus() {
		const url = this.imageUrl;
		if (!url || url === this.#failedUrl) return nothing;
		return html`<fieldset class="focus">
			<legend>${msg("Preview in the list")}</legend>
			<img
				class="cover-crop"
				src=${url}
				alt=""
				decoding="async"
				style=${styleMap({ objectPosition: focusPosition(this.coverFocus) })}
			/>
			${this.#renderFocusSlider("x", msg("Horizontal framing"))}
			${this.#renderFocusSlider("y", msg("Vertical framing"))}
		</fieldset>`;
	}

	/** Its markup goes in the host's shadow root, styled by `coverFieldStyles`. */
	render() {
		return html`
			<div class="cover">
				<label for="cover">${msg("Cover image")}</label>
				${this.#renderPreview()}
				${this.#renderFocus()}
				<input
					id="cover"
					${ref(this.#fileInput)}
					type="file"
					accept="image/png, image/jpeg, image/webp, image/gif, image/avif"
					?disabled=${this.uploading}
					@change=${this.onFile}
				/>
				${
					this.uploading
						? html`<wa-progress-bar value=${this.progress}></wa-progress-bar>`
						: nothing
				}
				<div class="wa-visually-hidden" role="status">${this.status}</div>
				${
					this.imageUrl
						? html`<wa-button
								type="button"
								appearance="plain"
								@click=${this.remove}
							>
								${msg("Remove image")}
							</wa-button>`
						: nothing
				}
			</div>
		`;
	}
}

/**
 * The preview shows the whole image, never cropped: it keeps its natural aspect
 * ratio and is bounded by the viewport so it cannot push the dialog off screen,
 * letterboxed on a neutral backdrop. `.cover-crop` is the same cut as the card
 * in the listing; `.cover-placeholder` stands in for a preview that cannot be
 * loaded (offline).
 */
export const coverFieldStyles = css`
	.cover {
		display: flex;
		flex-direction: column;
		gap: var(--wa-space-xs);
	}

	img {
		display: block;
		box-sizing: border-box;
		inline-size: 100%;
		block-size: auto;
		max-block-size: min(50dvh, 24rem);
		object-fit: contain;
		object-position: center;
		background: var(--wa-color-neutral-fill-quiet);
		border-radius: var(--wa-border-radius-m);
	}

	.focus {
		display: flex;
		flex-direction: column;
		gap: var(--wa-space-xs);
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: none;
	}

	img.cover-crop {
		aspect-ratio: 16 / 9;
		max-block-size: none;
		object-fit: cover;
	}

	.focus-axis input {
		display: block;
		inline-size: 100%;
		min-block-size: 2.75rem;
	}

	.cover-placeholder {
		inline-size: 100%;
		aspect-ratio: 16 / 9;
		background: var(--wa-color-neutral-fill-quiet);
		border-radius: var(--wa-border-radius-m);
	}
`;
