import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";

import { msg } from "@lit/localize";
import { css, html, nothing } from "lit";
import { hasPlannedTime } from "../../domain/build-ics.js";
import type { StoredEvent } from "../../domain/event.js";
import { HOME_PATH } from "../auth/guard.js";
import {
	canDelete,
	canEdit,
	canLeave,
	canManageMembers,
} from "../sharing/permissions.js";
import { downloadEventFile, openInGoogleCalendar } from "./calendar-export.js";

/**
 * The event page's actions (HU-1227): the everyday ones in a row under the
 * date and place, the rest behind the top bar's «⋯» menu.
 */
export interface EventPageActions {
	event: StoredEvent;
	uid: string;
	online: boolean;
	back: () => void;
	edit: () => void;
	repeat: () => void;
	share: () => void;
	leave: () => void;
	remove: () => void;
}

export const eventPageActionStyles = css`
	.top-bar {
		margin-block-end: var(--wa-space-s);
	}

	.actions {
		margin-block-start: var(--wa-space-m);
	}
`;

/** A modified click keeps the browser's own behaviour (new tab or window). */
function followInApp(click: MouseEvent, go: () => void): void {
	const { button, metaKey, ctrlKey, shiftKey, altKey } = click;
	if (button !== 0 || metaKey || ctrlKey || shiftKey || altKey) return;
	click.preventDefault();
	go();
}

function onSelect(select: Event, actions: EventPageActions): void {
	const { value } = (select as CustomEvent<{ item: { value: string } }>).detail
		.item;
	if (value === "repeat") actions.repeat();
	if (value === "ics") downloadEventFile(actions.event);
	if (value === "leave") actions.leave();
	if (value === "delete") actions.remove();
}

/** Nothing at all when no item applies: an empty menu is not offered. */
function renderMoreMenu(actions: EventPageActions) {
	const { event, uid, online } = actions;
	// Only a plan —a day and a time— goes to the calendar (ADR 0032).
	const ics = hasPlannedTime(event);
	const leave = canLeave(event, uid);
	const remove = canDelete(event, uid);
	if (!uid && !ics && !leave && !remove) return nothing;
	return html`<wa-dropdown
		placement="bottom-end"
		@wa-select=${(select: Event) => onSelect(select, actions)}
	>
		<wa-button slot="trigger" appearance="plain">
			<span aria-hidden="true">⋯</span>
			<span class="wa-visually-hidden">${msg("More actions")}</span>
		</wa-button>
		${
			// Whoever can see the plan can repeat it, a viewer too.
			uid
				? html`<wa-dropdown-item data-action="repeat" value="repeat">${msg("Repeat")}</wa-dropdown-item>`
				: nothing
		}
		${
			ics
				? html`<wa-dropdown-item data-action="ics" value="ics">${msg("Download .ics")}</wa-dropdown-item>`
				: nothing
		}
		${
			leave
				? html`<wa-dropdown-item data-action="leave" value="leave" variant="danger" ?disabled=${!online}>${msg("Leave")}</wa-dropdown-item>`
				: nothing
		}
		${
			remove
				? html`<wa-dropdown-item data-action="delete" value="delete" variant="danger" ?disabled=${!online}>${msg("Delete")}</wa-dropdown-item>`
				: nothing
		}
	</wa-dropdown>`;
}

export function renderTopBar(actions: EventPageActions) {
	return html`<div class="top-bar wa-split">
		<a href=${HOME_PATH} @click=${(click: MouseEvent) => followInApp(click, actions.back)}>
			<span aria-hidden="true">‹</span> ${msg("Plans")}
		</a>
		${renderMoreMenu(actions)}
	</div>`;
}

export function renderActionRow(actions: EventPageActions) {
	const { event, uid, online } = actions;
	return html`<div class="actions wa-cluster wa-gap-xs">
		${
			canEdit(event, uid)
				? html`<wa-button data-action="edit" variant="brand" @click=${actions.edit}>${msg("Edit")}</wa-button>`
				: nothing
		}
		${
			canManageMembers(event, uid)
				? html`<wa-button data-action="share" appearance="outlined" ?disabled=${!online} @click=${actions.share}>${msg("Share")}</wa-button>`
				: nothing
		}
		${
			hasPlannedTime(event)
				? html`<wa-button data-action="google" appearance="outlined" ?disabled=${!online} @click=${() => openInGoogleCalendar(event)}>${msg("To calendar")}</wa-button>`
				: nothing
		}
	</div>`;
}
