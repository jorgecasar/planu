import type { Plugin } from "vite";

/**
 * Turns on the WebMCP origin trial (ADR 0039) by adding its token to app.html.
 * The token comes from the build environment; without one, no tag is added.
 * The landing (index.html) offers no tools, so it gets none.
 */
export function originTrialMeta(token?: string): Plugin {
	const content = token?.trim();
	return {
		name: "planu-origin-trial",
		transformIndexHtml(_html, { path }) {
			if (!content || path !== "/app.html") return [];
			return [
				{
					tag: "meta",
					attrs: { "http-equiv": "origin-trial", content },
					injectTo: "head",
				},
			];
		},
	};
}
