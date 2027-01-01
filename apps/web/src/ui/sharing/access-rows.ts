import "@awesome.me/webawesome/dist/components/avatar/avatar.js";
import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/divider/divider.js";
import "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import { msg, str } from "@lit/localize";
import { css, html, nothing } from "lit";
import type { SessionUser } from "../../application/ports/session.js";
import type { EventRole } from "../../domain/event.js";
import type { Person } from "./access-list.js";

// Plain templates, like `CoverField.render()`: they take the dialog's styles.

/** The same words wherever a role is chosen or shown. */
export function roleName(role: EventRole | undefined): string {
	return role === "editor" ? msg("Can edit") : msg("Can view");
}

/** You, first and unchangeable. Seeing yourself listed makes the list read. */
export function renderOwner(user: SessionUser) {
	return html`
		<li>
			<wa-avatar
				image=${user.photoURL ?? ""}
				label=""
				aria-hidden="true"
			></wa-avatar>
			<span class="identity">
				<span class="name">${user.displayName || msg("You")}</span>
				<span class="detail">${user.email ?? ""}</span>
			</span>
			<span class="trailing">
				<span class="owner-role">${msg("Owner")}</span>
			</span>
		</li>
	`;
}

/**
 * One person, with everything you can do to them behind a single control.
 *
 * Role and removal live in the same menu rather than a select plus a button:
 * the button carried the person's name to be distinguishable, which made
 * every row a wall of repeated text.
 */
export function renderPerson(
	person: Person,
	busy: boolean,
	onAction: (person: Person, domEvent: Event) => void,
	confirming?: { onConfirm: () => void; onCancel: () => void },
) {
	return html`
		<li>
			<wa-avatar
				image=${person.photoURL}
				label=""
				aria-hidden="true"
			></wa-avatar>
			<span class="identity">
				<span class="name">${person.name}</span>
				${
					// Only what the trailing control cannot say. Repeating the role
					// here made every row say it twice.
					//
					// The address goes on the rows that have not accepted yet, which
					// is exactly when the name is least useful: someone who has never
					// signed in has no published profile, so the row would read
					// "Guest" and identify nobody.
					person.pending
						? html`<span class="detail">${person.email}</span>`
						: nothing
				}
			</span>

			<span class="trailing">
				${
					// The state is a badge and not a line of text: it keeps every row
					// the same height, and it says the same thing about anyone —
					// there is no grammatical gender to get wrong.
					person.pending
						? html`<wa-badge variant="neutral">${msg("Pending")}</wa-badge>`
						: nothing
				}
			<wa-dropdown
				@wa-select=${(domEvent: Event) => onAction(person, domEvent)}
			>
				<wa-button
					slot="trigger"
					appearance="plain"
					.withCaret=${true}
					?disabled=${busy}
				>
					<span class="wa-visually-hidden">
						${msg(str`Access for ${person.name}`)}
					</span>
					${roleName(person.role)}
				</wa-button>

				<wa-dropdown-item
					type="checkbox"
					value="viewer"
					?checked=${person.role === "viewer"}
				>
					${roleName("viewer")}
				</wa-dropdown-item>
				<wa-dropdown-item
					type="checkbox"
					value="editor"
					?checked=${person.role === "editor"}
				>
					${roleName("editor")}
				</wa-dropdown-item>
				<wa-divider></wa-divider>
				<wa-dropdown-item value="remove" variant="danger">
					${person.pending ? msg("Cancel invitation") : msg("Remove access")}
				</wa-dropdown-item>
			</wa-dropdown>
			</span>
			${
				// In the row itself, not a dialog over a dialog: the question stays
				// next to the person it is about.
				confirming
					? html`<div class="confirm">
							<span>${msg(str`Remove ${person.name} from this plan? They are not notified.`)}</span>
							<wa-button
								data-action="cancel-remove"
								size="s"
								appearance="outlined"
								@click=${confirming.onCancel}
							>
								${msg("Cancel")}
							</wa-button>
							<wa-button
								data-action="confirm-remove"
								size="s"
								variant="danger"
								@click=${confirming.onConfirm}
							>
								${msg("Remove")}
							</wa-button>
						</div>`
					: nothing
			}
		</li>
	`;
}

/** The rows' rules, for the shadow root they render into. */
export const accessRowStyles = css`
	ul {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--wa-space-s);
		padding-block: var(--wa-space-xs);
		flex-wrap: wrap;
	}

	/* Takes its own line under the person it asks about. */
	.confirm {
		display: flex;
		flex: 1 0 100%;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--wa-space-s);
	}

	/* The avatar is a flex item too, and without this it is the first thing
	   to give when the row runs out of room: a circle squeezed horizontally
	   turns into an oval and reads as broken. */
	wa-avatar {
		flex: 0 0 auto;
	}

	/* Takes the slack so the trailing control stays put, and the zero minimum
	   size lets it shrink: without that, a long name pushes the control off
	   the edge instead of ellipsing. */
	.identity {
		flex: 1 1 auto;
		min-inline-size: 0;
	}

	.name {
		display: block;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	/* The theme's quiet text token measures 4.33:1 on this surface, under the
	   4.5:1 AA asks for text this size — axe fails it. The hierarchy here
	   comes from the smaller size instead of from washing out the colour. */
	.detail {
		display: block;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: var(--wa-font-size-s);
		color: var(--wa-color-text-normal);
	}

	/* Keeps every row the same shape: whatever the state, the trailing
	   control sits at the same place and never wraps under the name. */
	.trailing {
		display: flex;
		flex: 0 0 auto;
		align-items: center;
		gap: var(--wa-space-xs);
	}

	/* Not a control: the owner's role cannot be changed by anyone. */
	.owner-role {
		color: var(--wa-color-text-normal);
		font-size: var(--wa-font-size-s);
		white-space: nowrap;
	}
`;
