import "@awesome.me/webawesome/dist/components/callout/callout.js";

import { msg } from "@lit/localize";
import { html, nothing } from "lit";
import type { HoursWarning } from "../../domain/opening-hours.js";

/** Informs only: saving is never blocked (HU-1044). */
export function renderHoursWarning(warning: HoursWarning | undefined) {
	if (!warning) return nothing;
	return html`<wa-callout variant="warning" role="status">
		${
			warning === "closedDay"
				? msg("That day is closed. Choose another one.")
				: msg("Outside opening hours.")
		}
	</wa-callout>`;
}
