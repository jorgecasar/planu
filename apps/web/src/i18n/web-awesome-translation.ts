import type { Translation } from "@awesome.me/webawesome/dist/utilities/localize.js";

/** Web Awesome's `registerTranslation`. Handed in, not imported: this module
 * rides in `app-shell`'s lazy chunk (#795), and importing Web Awesome's
 * localize module from there made Rollup split it out of the shared Web
 * Awesome code into a chunk of its own, which every view then imports. */
export type RegisterTranslation = (translation: Translation) => void;

/**
 * Web Awesome ships its own strings («Close», «0 characters»...), looked up
 * by the document language, and they stay in English until the matching
 * translation is registered. Registering one re-renders the components
 * already on the page, so it can arrive after the first paint: it is
 * cosmetic, it never blocks, and an English reader downloads nothing.
 */
const translations: Record<
	string,
	() => Promise<{ translation: Partial<Translation> }>
> = {
	es: () => import("./web-awesome-es.js"),
};

export async function loadWebAwesomeTranslation(
	locale: string,
	registerTranslation: RegisterTranslation,
): Promise<void> {
	try {
		const loaded = await translations[locale]?.();
		// Partial on purpose. `registerTranslation` from @shoelace-style/localize
		// merges into any `es` already registered, and its `term()` looks a key
		// up in the `es` dictionary, then in the region-less one, then in the
		// fallback: the first translation ever registered, which is the English
		// that Web Awesome's `utilities/localize.js` registers on import, before
		// this call can run. So a term missing here renders in English.
		if (loaded) registerTranslation(loaded.translation as Translation);
	} catch {
		// Cosmetic: the components keep their English.
	}
}
