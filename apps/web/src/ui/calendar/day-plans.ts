import "@awesome.me/webawesome/dist/components/button/button.js";
import { msg, str } from "@lit/localize";
import { html, nothing } from "lit";
import type { StoredEvent } from "../../domain/event.js";
import { eventPath } from "../auth/guard.js";
import { buildMonthGrid, dayKey } from "./month-grid.js";

/** The plans the grid marks on a day, by the grid's own rules. */
export function plansOn(
	events: readonly StoredEvent[],
	day: Date,
	locale: string,
): StoredEvent[] {
	const cells = buildMonthGrid(events, day, locale).weeks.flat();
	return cells.find((cell) => cell.key === dayKey(day))?.events ?? [];
}

/** Client-side navigation unless the click asks for a new tab or window. */
function follow(
	event: MouseEvent,
	path: string,
	navigate: (path: string) => void,
): void {
	const { button, metaKey, ctrlKey, shiftKey, altKey } = event;
	if (button !== 0 || metaKey || ctrlKey || shiftKey || altKey) return;
	event.preventDefault();
	navigate(path);
}

/** The chosen day: its plans as links, and creating one on it. */
export function renderDayPlans(
	plans: readonly StoredEvent[],
	day: Date,
	navigate: (path: string) => void,
	onCreate: () => void,
) {
	return html`<div class="day-plans wa-stack wa-gap-xs">
		${
			plans.length > 0
				? html`<ul class="wa-list-plain wa-stack wa-gap-2xs">
						${plans.map(
							(plan) => html`<li>
								<a
									href=${eventPath(plan.id)}
									@click=${(event: MouseEvent) =>
										follow(event, eventPath(plan.id), navigate)}
									>${plan.title}</a
								>
							</li>`,
						)}
					</ul>`
				: nothing
		}
		<wa-button variant="brand" @click=${onCreate}>
			${msg(str`Plan on day ${day.getDate()}`)}
		</wa-button>
	</div>`;
}
