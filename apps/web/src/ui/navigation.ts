/**
 * Event a page dispatches (`planu-navigate`) to ask the shell to change route.
 * Lives in its own module so pages can import it without importing `app-shell`,
 * which would close an import cycle (HU-865).
 */
export interface NavigateRequest {
	path: string;
	/** Replace the current entry, so Back does not return to it. */
	replace?: boolean;
}
