/**
 * Last-resort screen when the application's own modules cannot load (a
 * chunk missing after a deploy, offline on first visit). It is plain DOM on
 * purpose: nothing here can depend on Lit, Web Awesome or the app shell,
 * because those are exactly what failed.
 *
 * The text is bilingual (English / Spanish) rather than i18n: the first
 * load fails before the locale is guaranteed to be ready, and a short
 * fixed message in both languages is safer than a lookup that may itself
 * be the thing that broke.
 */
const MESSAGE =
	"planu could not start. Check your connection and reload. / planu no pudo iniciarse. Comprueba tu conexión y recarga.";
const LINK_TEXT = "Reload / Recargar";

export function showStartupFailure(doc: Document = document): void {
	if (doc.body.querySelector("[data-startup-failure]")) return;
	const box = doc.createElement("div");
	box.setAttribute("role", "alert");
	box.setAttribute("data-startup-failure", "");
	box.style.cssText = "font-family:sans-serif;padding:2rem;text-align:center";
	const text = doc.createElement("p");
	text.textContent = MESSAGE;
	const link = doc.createElement("a");
	link.setAttribute("href", doc.location?.pathname ?? "/");
	link.textContent = LINK_TEXT;
	box.append(text, link);
	doc.body.append(box);
}
