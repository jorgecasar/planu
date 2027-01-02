import type { Translation } from "@awesome.me/webawesome/dist/utilities/localize.js";

/**
 * The Spanish for the Web Awesome strings this app shows, copied from
 * `@awesome.me/webawesome/dist/translations/es.js` (a test keeps them equal).
 *
 * Not imported from there: that module imports Web Awesome's localization
 * core, and with the top-level await in `main.ts` Rolldown cannot see the core
 * is already loaded, so it splits it out of the `web-awesome` chunk into one
 * more file that every page loads. A term missing here stays in English: see
 * `loadWebAwesomeTranslation`.
 */
export const translation = {
	$code: "es",
	$name: "Español",
	$dir: "ltr",
	clearEntry: "Borrar entrada",
	close: "Cerrar",
	loading: "Cargando",
	numCharacters: (num: number) =>
		num === 1 ? "1 carácter" : `${num} caracteres`,
	numCharactersRemaining: (num: number) =>
		num === 1 ? "1 carácter restante" : `${num} caracteres restantes`,
	// Web Awesome's own says "3 opción seleccionada".
	numOptionsSelected: (num: number) =>
		num === 0
			? "No hay opciones seleccionadas"
			: num === 1
				? "1 opción seleccionada"
				: `${num} opciones seleccionadas`,
	progress: "Progreso",
	remove: "Eliminar",
	scrollToEnd: "Desplazarse hasta el final",
	scrollToStart: "Desplazarse al inicio",
	tagAdded: (tag: string) => `Se añadió ${tag}`,
	tagAlreadyAdded: (tag: string) => `${tag} ya existe`,
	tagInputKeyboardHelp:
		"Pulse Retroceso o Suprimir para eliminar esta etiqueta.",
	tagRemoved: (tag: string) => `Se eliminó ${tag}`,
} satisfies Partial<Translation>;
