/**
 * Every element under `root` that matches `selector`, in document order,
 * looking inside open shadow roots too. `querySelectorAll` stops at the first
 * shadow boundary, and the event cards sit two or three of them deep.
 */
export function deepQueryAll<T extends Element = Element>(
	root: ParentNode,
	selector: string,
): T[] {
	const found: T[] = [];
	const visit = (node: ParentNode): void => {
		for (const child of node.children) {
			if (child.matches(selector)) found.push(child as T);
			if (child.shadowRoot) visit(child.shadowRoot);
			visit(child);
		}
	};
	visit(root);
	return found;
}
