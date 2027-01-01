import { css } from "lit";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { accessRowStyles } from "./access-rows.js";

export const shareDialogStyles = [
	webAwesomeStyles,
	css`
		/* Never wider than the screen, even without the theme's spacing tokens,
		   which Web Awesome's own cap relies on. */
		wa-dialog {
			--width: min(31rem, 100%);
		}

		form {
			display: grid;
			/* One column, so the role help spans the whole form. */
			grid-template-columns: minmax(0, 1fr);
			gap: var(--wa-space-s);
			margin-block-end: var(--wa-space-l);
		}

		form > wa-button {
			justify-self: start;
		}

		/* Keeps a whole role name readable ("Lector", never "Lect"). */
		wa-select[name="role"] {
			min-inline-size: 9rem;
		}

		.share-link {
			margin-block-end: var(--wa-space-l);
		}

		h3 {
			margin: 0 0 var(--wa-space-s);
			font-size: var(--wa-font-size-m);
		}

		/* native.css zeroes a paragraph's margins; the gap to the list above and
		   to what follows is spelled out here. */
		.empty {
			margin-block: var(--wa-space-m);
			color: var(--wa-color-text-normal);
		}

		.live {
			margin-block-end: var(--wa-space-m);
		}

		.live:empty {
			margin: 0;
		}

		.handoff {
			margin-block-end: var(--wa-space-l);
		}

		.link-value,
		.offer-email {
			min-inline-size: 0;
			overflow-wrap: anywhere;
		}
	`,
	accessRowStyles,
];
