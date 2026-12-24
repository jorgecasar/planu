/** What a page asks for with `planu-navigate`: it knows no router. */
export interface NavigateRequest {
	path: string;
	/** Replace the current entry, so Back does not return to it. */
	replace?: boolean;
}
