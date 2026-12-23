import "./install/install-toast.js";

export { hasAdminClaim } from "../application/is-admin.js";

import { getLocale } from "../i18n/localization.js";
import {
	loadWebAwesomeTranslation,
	type RegisterTranslation,
} from "../i18n/web-awesome-translation.js";

/**
 * What `app-shell` loads once it has painted, behind its one dynamic import
 * for it (#795): each `import()` of its own cost the shell (and the entry's
 * preload map) bytes, and the shell sits at its gzip budget.
 *
 * - The install invitation (#781): this only defines `<planu-install-toast>`,
 *   which asks for the install port only once there is a session.
 * - Whether the session is an admin's: the header menu and the admin route
 *   both wait on a token read anyway.
 * - The Web Awesome terms in the page's language: the Spanish ones stay a
 *   chunk of their own, so an English reader downloads nothing more.
 *
 * `register` is Web Awesome's `registerTranslation`, handed in by the shell:
 * importing Web Awesome's localize module from this chunk made Rollup split it
 * out of the shared Web Awesome code into a chunk every view then imports.
 * The default export, not a named one: the shell reads it by name and the
 * name cannot be minified.
 */
export default function afterFirstPaint(
	register: RegisterTranslation,
): Promise<void> {
	return loadWebAwesomeTranslation(getLocale(), register);
}
