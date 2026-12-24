import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import { msg } from "@lit/localize";
import { html, type ReactiveController, type ReactiveElement } from "lit";

/** The items of the header's menu that leave the page. */
const LEAVING_ITEMS = ["inbox", "profile", "admin", "signout"];

/** What is used of the Navigation API: TypeScript has no types for it. */
type NavigateEvent = Event & {
	currentTarget: { traverseTo(key: string): unknown };
	navigationType: string;
	destination: { key: string };
};

/** The link a plain click would follow within the app, away from this page. */
function leavingLink(event: MouseEvent): HTMLAnchorElement | undefined {
	const { metaKey, ctrlKey, shiftKey, altKey } = event;
	if (event.defaultPrevented || event.button !== 0) return undefined;
	if (metaKey || ctrlKey || shiftKey || altKey) return undefined;
	const path = event.composedPath();
	const link = path.find((node) => node instanceof HTMLAnchorElement);
	const { origin, pathname, search } = window.location;
	if (link?.origin !== origin || link.target) return undefined;
	const here = link.pathname === pathname && link.search === search;
	return here || link.hasAttribute("download") ? undefined : link;
}

/**
 * Asks before unsaved changes are lost (#839): stops links, Back and the
 * header's menu ahead of the router and the shell; "Leave" runs them again.
 */
export class LeaveGuard implements ReactiveController {
	#listening: AbortController | undefined;
	/** What was stopped, to run again on "Leave". */
	#pending: (() => void) | undefined;
	/** The person chose to leave: no more questions until `arm()`. */
	#released = false;
	/** The form's address: Back has already changed it at `popstate`. */
	#href = "";

	constructor(
		private readonly host: ReactiveElement,
		private readonly dirty: () => boolean,
	) {
		host.addController(this);
	}

	hostConnected(): void {
		this.#listening = new AbortController();
		const options = { capture: true, signal: this.#listening.signal };
		window.addEventListener("click", this.#onClick, options);
		window.addEventListener("wa-select", this.#onMenuSelect, options);
		window.addEventListener("beforeunload", this.#onBeforeUnload, options);
		// `popstate` only as a fallback: in Chromium the router gets it first.
		const { navigation } = window as { navigation?: EventTarget };
		if (navigation)
			navigation.addEventListener("navigate", this.#onNavigate, options);
		else window.addEventListener("popstate", this.#onPopState, options);
	}

	hostDisconnected(): void {
		this.#listening?.abort();
		this.#pending = undefined;
	}

	hostUpdated(): void {
		this.#href = window.location.href;
	}

	/** There is something new to lose: asks again, even after "Leave". */
	arm(): void {
		this.#released = false;
	}

	get #blocking(): boolean {
		return !this.#released && this.dirty();
	}

	#ask(event: Event, replay: () => void): void {
		event.stopImmediatePropagation();
		// Prevented, the menu would stay open under the dialog.
		if (event.type !== "wa-select") event.preventDefault();
		this.#pending = replay;
		this.host.requestUpdate();
	}

	readonly #onClick = (event: MouseEvent): void => {
		const link = leavingLink(event);
		if (link && this.#blocking) this.#ask(event, () => link.click());
	};

	/** Back and Forward, before they happen. */
	readonly #onNavigate = (event: Event): void => {
		const { currentTarget, navigationType, destination } =
			event as NavigateEvent;
		if (navigationType !== "traverse" || !event.cancelable) return;
		if (this.#blocking)
			this.#ask(event, () => currentTarget.traverseTo(destination.key));
	};

	readonly #onPopState = (event: Event): void => {
		if (!this.#blocking || window.location.href === this.#href) return;
		window.history.pushState({}, "", this.#href);
		this.#ask(event, () => window.history.back());
	};

	readonly #onMenuSelect = (event: Event): void => {
		const [menu] = event.composedPath();
		if (!(menu instanceof Element) || !menu.closest("header")) return;
		const { detail } = event as CustomEvent<{ item: { value: string } }>;
		if (!LEAVING_ITEMS.includes(detail.item.value) || !this.#blocking) return;
		const init = { detail, bubbles: true, composed: true };
		const again = new CustomEvent("wa-select", init);
		this.#ask(event, () => menu.dispatchEvent(again));
	};

	readonly #onBeforeUnload = (event: Event): void => {
		if (this.#blocking) event.preventDefault();
	};

	/** With `replay`, leaves. The click ends here: the router reads them all. */
	#answer(event: Event, replay?: () => void): void {
		event.stopPropagation();
		this.#pending = undefined;
		this.host.requestUpdate();
		if (replay) this.#released = true;
		replay?.();
	}

	render() {
		const stay = (event: Event) => this.#answer(event);
		const leave = (event: Event) => this.#answer(event, this.#pending);
		return html`<wa-dialog
			data-leave
			label=${msg("Leave without saving?")}
			?open=${this.#pending !== undefined}
			@wa-after-hide=${stay}
		>
			${msg("Your changes will be lost.")}
			<wa-button slot="footer" data-stay .autofocus=${true} appearance="outlined" @click=${stay}>${msg("Keep editing")}</wa-button>
			<wa-button slot="footer" data-leave variant="danger" @click=${leave}>${msg("Leave")}</wa-button>
		</wa-dialog>`;
	}
}
