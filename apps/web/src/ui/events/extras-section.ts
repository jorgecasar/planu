import "@awesome.me/webawesome/dist/components/input/input.js";
import { msg } from "@lit/localize";
import { html } from "lit";
import type { PlanuEvent } from "../../domain/event.js";
import { renderSection } from "./form-section.js";

/** Marks the event as open to the public; it grants no read access (ADR 0035). */
function renderPublic(checked: boolean) {
	return html`<div class="wa-stack wa-gap-2xs">
		<label>
			<input
				type="checkbox"
				name="isPublic"
				aria-describedby="public-hint"
				.checked=${checked}
			/>
			${msg("It is a public event")}
		</label>
		<small id="public-hint" class="wa-font-size-s wa-color-text-quiet"
			>${msg("For example, a concert. Planu will be able to suggest information. Your plan stays private: only the people you choose can see it.")}</small
		>
	</div>`;
}

/**
 * Image, link and "open to the public": rarely used, so they share one
 * collapsible that starts open only when there is something in it.
 */
export function renderExtrasSection(
	initial: Partial<PlanuEvent>,
	coverUploadFailed: boolean,
	cover: unknown,
) {
	const filled = Boolean(
		initial.imageUrl || initial.infoUrl || initial.isPublic,
	);
	return renderSection(
		"extras",
		html`+ ${msg("Image, link and open to anyone")}`,
		filled || coverUploadFailed,
		html`<div class="wa-stack">
			${cover}
			<wa-input
				type="url"
				name="infoUrl"
				label=${msg("More information (link)")}
				placeholder="https://"
				enterkeyhint="next"
				.value=${initial.infoUrl ?? ""}
			></wa-input>
			${renderPublic(initial.isPublic ?? false)}
		</div>`,
	);
}
