import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/select/select.js";
import { msg } from "@lit/localize";
import { css, html, LitElement } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
	appTheme,
	parseThemeChoice,
	type ThemeChoice,
} from "../../domain/theme-preference.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

/** Settings row: automatic, light or dark, applied as soon as it is chosen. */
@customElement("planu-theme-row")
export class PlanuThemeRow extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			:host {
				display: block;
				justify-self: stretch;
				padding-block: var(--wa-space-xs);
			}
		`,
	];

	@state() private choice: ThemeChoice = appTheme().get();

	override render() {
		return html`<wa-select
			name="theme"
			label=${msg("Theme")}
			.value=${this.choice}
			@change=${this.#onChange}
		>
			<wa-option value="auto">${msg("Automatic")}</wa-option>
			<wa-option value="light">${msg("Light")}</wa-option>
			<wa-option value="dark">${msg("Dark")}</wa-option>
		</wa-select>`;
	}

	#onChange(event: Event): void {
		const choice = parseThemeChoice((event.target as HTMLInputElement).value);
		this.choice = choice;
		appTheme().set(choice);
		// `public/theme.js` applies it; the detail works even if storage is blocked.
		window.dispatchEvent(new CustomEvent("planu-theme", { detail: choice }));
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-theme-row": PlanuThemeRow;
	}
}
