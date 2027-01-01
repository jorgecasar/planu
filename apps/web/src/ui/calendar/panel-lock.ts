/**
 * What the open month panel does to the page around it: the page stops
 * scrolling and what the panel covers is inert. `release` undoes both.
 */
export class PanelLock {
	#covered: HTMLElement[] = [];
	#overflow = "";
	#scrollY = 0;
	#held = false;

	get held(): boolean {
		return this.#held;
	}

	/** `ids` name what the panel covers, looked up beside the host. */
	hold(host: HTMLElement, ids: string): void {
		const root = host.getRootNode() as Document | ShadowRoot;
		this.#covered = ids
			.split(" ")
			.flatMap((id) => (id ? (root.getElementById(id) ?? []) : []));
		for (const element of this.#covered) element.inert = true;
		this.#scrollY = window.scrollY;
		// The app header is only on screen at the top of the page.
		window.scrollTo(0, 0);
		this.#overflow = document.documentElement.style.overflow;
		document.documentElement.style.overflow = "hidden";
		this.#held = true;
	}

	release({ restoreScroll }: { restoreScroll: boolean }): void {
		if (!this.#held) return;
		this.#held = false;
		for (const element of this.#covered) element.inert = false;
		this.#covered = [];
		document.documentElement.style.overflow = this.#overflow;
		if (restoreScroll) window.scrollTo(0, this.#scrollY);
	}
}
