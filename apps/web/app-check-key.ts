/**
 * Build-time guard: a deploy bundle without `VITE_APP_CHECK_SITE_KEY` starts
 * no App Check and sends no token, so enforcing the products would lock every
 * user of that build out. Only the deploy build is checked (production build
 * with `SENTRY_UPLOAD=true`, which only the deploy sets); the dev server, the
 * tests and the CI build run without the key.
 */
export function assertAppCheckKey(options: {
	command: string;
	mode: string;
	upload: boolean;
	siteKey: string | undefined;
}): void {
	const { command, mode, upload, siteKey } = options;
	if (command !== "build" || mode !== "production" || !upload) return;
	if (siteKey?.trim()) return;
	throw new Error(
		"Falta VITE_APP_CHECK_SITE_KEY en el build de despliegue. Sin ella el " +
			"cliente no envía token de App Check y, al pasar los productos a " +
			"Exigir, ninguna petición de este build sería válida. Configura la " +
			"variable del repositorio antes de desplegar.",
	);
}
