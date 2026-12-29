import { html } from "lit";

/**
 * A collapsible part of the form. `open` only says how it starts: Lit
 * rewrites it when the answer changes, so what the person toggles stays.
 */
export function renderSection(
	section: string,
	label: unknown,
	open: boolean,
	content: unknown,
) {
	return html`<details data-field=${section} ?open=${open}>
		<summary>${label}</summary>
		${content}
	</details>`;
}

/** An error in a closed section would be invisible: opens the one holding it. */
export function revealSection(
	root: ParentNode,
	field: PropertyKey | undefined,
): void {
	// The cover and the link share a section.
	const name =
		field === "imageUrl" || field === "infoUrl" ? "extras" : String(field);
	const section = root.querySelector<HTMLDetailsElement>(
		`details[data-field="${name}"]`,
	);
	if (section) section.open = true;
}
