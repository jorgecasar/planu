import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import type WaTagInput from "@awesome.me/webawesome/dist/components/tag-input/tag-input.js";
import "@awesome.me/webawesome/dist/components/tag-input/tag-input.js";
import { msg, str } from "@lit/localize";
import {
	css,
	html,
	nothing,
	type ReactiveControllerHost,
	type TemplateResult,
} from "lit";
// `guard`: an array is reassigned on every render, which would undo a tag the
// component has added and not yet reported.
import { guard } from "lit/directives/guard.js";
import { live } from "lit/directives/live.js";
import {
	addTag,
	MAX_TAG_LENGTH,
	MAX_TAGS,
	normalizeTags,
	suggestTags,
} from "../../domain/tags.js";
import { renderTagList } from "./tag-list.js";

type Host = Pick<ReactiveControllerHost, "requestUpdate">;

/** `error` is the channel for the whole dialog, not only for tags. */
export interface TagFieldOptions {
	getError: () => string;
	setError: (message: string) => void;
}

/**
 * The editor's tags field: the ones added and what's being typed. A
 * controller rather than an element, so its markup stays in the editor's
 * shadow root, where the editor's styles and its tests already reach it.
 */
export class TagField {
	/** Tags already added to this event, always normalized. */
	tags: string[] = [];

	/** What's currently being typed in the tag field. */
	draft = "";

	readonly #host: Host;
	readonly #options: TagFieldOptions;

	constructor(host: Host, options: TagFieldOptions) {
		this.#host = host;
		this.#options = options;
	}

	reset(tags: readonly string[]): void {
		this.tags = normalizeTags(tags);
		this.draft = "";
		this.#host.requestUpdate();
	}

	/** Typing, adding and removing all fire `input` on the component. */
	readonly onInput = (domEvent: globalThis.Event): void => {
		this.draft = (domEvent.currentTarget as WaTagInput).inputValue;
		this.#host.requestUpdate();
	};

	/** The component adds and removes; this keeps the list normalized. */
	readonly onChange = (domEvent: globalThis.Event): void => {
		this.tags = normalizeTags((domEvent.currentTarget as WaTagInput).value);
		this.#host.requestUpdate();
	};

	/**
	 * Vetoes what `addTag()` wouldn't add: the component has no length limit
	 * and compares duplicates case-sensitively.
	 */
	readonly onCreate = (
		domEvent: globalThis.Event & { detail: { inputValue: string } },
	): void => {
		const { getError, setError } = this.#options;
		const result = addTag(this.tags, domEvent.detail.inputValue);
		if (result.kind === "added") {
			if (getError() === lengthError()) setError("");
			return;
		}
		domEvent.preventDefault();
		if (result.kind === "too-long") {
			setError(lengthError());
		} else {
			(domEvent.currentTarget as WaTagInput).inputValue = "";
			this.draft = "";
			if (getError() === lengthError()) setError("");
			this.#host.requestUpdate();
		}
	};

	/**
	 * With an empty text box the component submits the form on Enter, so a
	 * repeated Enter would save the event. Only the text box: Enter on a tag's
	 * remove button must still click it.
	 */
	readonly onKey = (domEvent: KeyboardEvent): void => {
		if (
			domEvent.key === "Enter" &&
			domEvent.composedPath()[0] instanceof HTMLInputElement
		) {
			domEvent.preventDefault();
		}
	};

	/** The rules live in `addTag()`; this only maps its outcome to the UI. */
	add(raw: string): void {
		const { getError, setError } = this.#options;
		const result = addTag(this.tags, raw);
		if (result.kind === "empty") return;
		if (result.kind === "too-long") {
			setError(lengthError());
			return;
		}
		this.draft = "";
		this.#host.requestUpdate();
		if (result.kind === "unchanged") return;
		this.tags = result.tags;
		if (getError() === lengthError()) setError("");
	}

	/**
	 * Tags field: the ones added, what's being typed, and the suggestions.
	 *
	 * The suggestions are buttons and not a `datalist`: the component renders
	 * its `input` inside the shadow DOM, so a `<datalist>` from outside
	 * can't reach it. Buttons work with keyboard and screen reader without
	 * having to build a combobox by hand.
	 *
	 * The empty delimiter is on purpose: a tag may carry a comma, only Enter
	 * adds it.
	 *
	 * `ai` paints the AI part at the end, told whether the field is full.
	 */
	render(knownTags: readonly string[], ai: (full: boolean) => TemplateResult) {
		const { tags, draft } = this;
		const suggestions = suggestTags(knownTags, draft, tags);
		const full = tags.length >= MAX_TAGS;

		return html`
			<div class="tags">
				<wa-tag-input
					id="tag"
					label=${msg("Tags")}
					hint=${msg(str`Press Enter to add. Up to ${MAX_TAGS}.`)}
					delimiter=""
					.maxTags=${MAX_TAGS}
					enterkeyhint="enter"
					.value=${guard([tags], () => tags)}
					.inputValue=${live(draft)}
					@input=${this.onInput}
					@change=${this.onChange}
					@wa-create=${this.onCreate}
					@keydown=${this.onKey}
				></wa-tag-input>

				${
					full
						? nothing
						: renderTagList(
								"suggestions",
								msg("Suggested tags"),
								suggestions,
								(tag) => html`
									<wa-button
										type="button"
										size="s"
										appearance="outlined"
										@click=${() => this.add(tag)}
									>${tag}</wa-button>
								`,
							)
				}

				${ai(full)}
			</div>
		`;
	}
}

/**
 * For the host's `styles`: the markup lives in the host's shadow root. The
 * tag input's label is for screen readers only: the section's summary already
 * says "Tags".
 *
 * Kept here, not in the CSS, where comments ship with the bundle: the tag's
 * text is the plain colour because the default neutral is below AA and a part
 * can't take the per-tag hue; its remove button is a finger-sized target
 * (WCAG 2.5.5).
 */
export const tagFieldStyles = css`
	.tags {
		display: flex;
		flex-direction: column;
		gap: var(--wa-space-xs);
	}

	.tags ul {
		display: flex;
		flex-wrap: wrap;
		gap: var(--wa-space-2xs);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	wa-tag-input::part(form-control-label) {
		position: absolute;
		clip-path: inset(50%);
	}

	wa-tag-input::part(tag) {
		block-size: auto;
		color: var(--wa-color-text-normal);
	}

	wa-tag-input::part(tag__remove-button__button) {
		min-inline-size: 2.75rem;
		min-block-size: 2.75rem;
	}
`;

/**
 * The length warning, in a single place.
 *
 * It's set and cleared by comparing it, because `error` is the channel
 * for the whole dialog: clearing it blindly when adding a tag would
 * also erase "The image could not be uploaded", and the user would lose
 * a warning about something they hadn't done anything to resolve.
 */
function lengthError(): string {
	return msg(str`A tag must be ${MAX_TAG_LENGTH} characters or fewer.`);
}
