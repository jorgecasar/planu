import { css, type ReactiveController, type ReactiveElement } from "lit";

/**
 * For the host's `styles`: its `.actions` stand apart from the form, and on a
 * phone they stay at the bottom.
 */
export const pinnedActionsStyles = css`
	.actions {
		padding: var(--wa-space-s);
		/* System colours keep the bar visible where no theme is loaded. */
		border-block-start: var(--wa-border-width-s, thin) solid
			var(--wa-color-surface-border, GrayText);
		background: var(--wa-color-surface-raised, Canvas);
	}

	@media (max-width: 40rem) {
		.actions {
			position: sticky;
			inset-block-end: 0;
			z-index: 1;
			padding-block-end: calc(var(--wa-space-s) + env(safe-area-inset-bottom));
		}
	}
`;

/** The height to reserve: none unless the media query above pins the bar. */
function pinnedHeight(bar: Element): string {
	if (getComputedStyle(bar).position !== "sticky") return "";
	return `${Math.ceil(bar.getBoundingClientRect().height)}px`;
}

function reserve(height: string): void {
	const { style } = document.documentElement;
	style.setProperty("--planu-bottom-bar", height);
	style.setProperty("scroll-padding-block-end", height);
}

/**
 * Keeps the pinned `.actions` from covering anything (#840): a focused field
 * scrolls clear of them, and what is fixed to the bottom edge adds
 * `--planu-bottom-bar` to its own offset.
 */
export class PinnedActions implements ReactiveController {
	#bar: Element | null = null;

	readonly #resize = new ResizeObserver(() => {
		if (this.#bar) reserve(pinnedHeight(this.#bar));
	});

	constructor(private readonly host: ReactiveElement) {
		host.addController(this);
	}

	/** Reconnected with the form still open, nothing updates the host. */
	hostConnected(): void {
		this.hostUpdated();
	}

	hostUpdated(): void {
		this.#watch(this.host.renderRoot.querySelector(".actions"));
	}

	hostDisconnected(): void {
		this.#watch(null);
	}

	#watch(bar: Element | null): void {
		if (bar === this.#bar) return;
		this.#resize.disconnect();
		this.#bar = bar;
		// The border box: pinning may change nothing but the padding.
		if (bar) this.#resize.observe(bar, { box: "border-box" });
		else reserve("");
	}
}
