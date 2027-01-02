import { css } from "lit";

// `section.editing` pads itself: the "New event" page already pads its own.
export const editorStyles = css`
	:host {
		display: block;
		max-inline-size: 40rem;
		margin-inline: auto;
	}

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

	[data-failed-urls],
	[data-time-zone] {
		overflow-wrap: anywhere;
	}
`;
