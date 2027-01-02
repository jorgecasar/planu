import { expect, type Page, test } from "@playwright/test";
import { atEachViewport, axeBuilder } from "../e2e/tests/axe.js";

/**
 * Tests de la landing **prerrenderizada**, contra `dist/` y no contra
 * `npm run dev`: en desarrollo esta página no existe.
 *
 * Cierran lo que T26 llamaba «contraste verificado, no supuesto» —la tabla de
 * `theme.css` era un cálculo sobre los valores— y lo que T27 pedía de axe.
 */

const LOCALES = [
	{
		path: "/",
		lang: "en",
		heading:
			"Your plans, organised. Share them only with the people you choose.",
		title: "planu — Your plans, privately",
	},
	{
		path: "/en/",
		lang: "en",
		heading:
			"Your plans, organised. Share them only with the people you choose.",
		title: "planu — Your plans, privately",
	},
	{
		path: "/es/",
		lang: "es",
		heading: "Tus planes, en orden. Compártelos solo con quien tú elijas.",
		title: "planu — Tus planes, en privado",
	},
];

for (const { path, lang, heading, title } of LOCALES) {
	test(`${path} sirve la landing en ${lang}`, async ({ page }) => {
		const response = await page.goto(path);

		expect(response?.status()).toBe(200);
		await expect(page.locator("html")).toHaveAttribute("lang", lang);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
		// El <title> tiene su propia comprobación: un `msg()` importado antes de
		// `configureLocalization` en build-landing.js quedaba congelado en
		// inglés para siempre, y nada que mirase sólo el `<h1>` lo habría
		// cazado —el cuerpo renderizado por @lit-labs/ssr sí se traducía bien—.
		await expect(page).toHaveTitle(title);
	});

	test(`${path} no tiene violaciones de accesibilidad`, async ({ page }) => {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

		// Pinned WCAG 2.1 A/AA tags (contrast included), desktop and mobile.
		await atEachViewport(page, async (name) => {
			const results = await axeBuilder(page).analyze();
			expect(results.violations, `${path} ${name}`).toEqual([]);
		});
	});
}

// HU-1451: landing and legal pages follow the system theme.
const THEMED_PATHS = [
	"/en/",
	"/es/",
	"/en/privacy.html",
	"/es/privacy.html",
	"/en/terms.html",
	"/es/terms.html",
];

for (const path of THEMED_PATHS) {
	test(`${path} en oscuro es oscura y sin violaciones de axe`, async ({
		page,
	}) => {
		// The body paints no background of its own: its text colour tells the theme.
		const textColour = () =>
			page.evaluate(() => getComputedStyle(document.body).color);
		expect((await page.goto(path))?.status()).toBe(200);
		const light = await textColour();

		await page.emulateMedia({ colorScheme: "dark" });

		expect(await textColour()).not.toBe(light);
		await atEachViewport(page, async (name) => {
			const results = await axeBuilder(page).analyze();
			expect(results.violations, `${path} ${name}`).toEqual([]);
		});
	});
}

test("la raíz es la landing, no la aplicación", async ({ page }) => {
	// La redirección de `/` a `/app` se quitó de `firebase.json`. Si volviera,
	// este test es lo que lo dice: la landing dejaría de ser la portada.
	await page.goto("/");

	await expect(page).toHaveURL(/\/$/);
	await expect(
		page.getByRole("link", { name: "Create your account" }).first(),
	).toBeVisible();
});

const SHARING_COPY = [
	{
		path: "/en/",
		old: "They need a planu account",
		current:
			"Invite someone by email and decide whether they only look or can edit too. They don't need an account yet: the invitation waits 30 days for them to sign up and accept it, and you can take their access away whenever you like.",
	},
	{
		path: "/es/",
		old: "Necesita una cuenta de planu",
		current:
			"Invita por correo y decide si cada persona solo mira o también puede editar. No hace falta que ya tenga cuenta: la invitación la espera 30 días para que cree su cuenta y la acepte, y puedes quitarle el acceso cuando quieras.",
	},
];

for (const { path, old, current } of SHARING_COPY) {
	test(`${path} no promete invitaciones que la app no cumple`, async ({
		page,
	}) => {
		// The copy must not promise instant access or signup links: an invitation
		// is accepted, nothing is sent by email, and an offer to an address with no
		// account waits 30 days (ADR 0012, HU-434).
		await page.goto(path);
		await expect(page.getByText(current)).toHaveCount(1);
		await expect(page.getByText(old)).toHaveCount(0);
		await expect(page.getByText("signup link")).toHaveCount(0);
		await expect(
			page.getByText(`© ${new Date().getFullYear()} planu`),
		).toHaveCount(1);
	});
}

test("el JSON-LD no declara precio: D7 retiró «gratis» del copy", async ({
	page,
}) => {
	await page.goto("/");
	const raw = await page
		.locator("script[type='application/ld+json']")
		.innerText();
	expect(raw).not.toContain("offers");
	expect(raw).not.toContain("price");
});

// One test per JSON-LD field, per page and language: each fails if that field
// is missing or points at another page.
type LdNode = Record<string, unknown>;
for (const [path, lang] of [
	["/", "en"],
	["/en/", "en"],
	["/es/", "es"],
] as const) {
	const readLd = async (page: Page) => {
		const scripts = page.locator("script[type='application/ld+json']");
		expect(await scripts.count()).toBe(1);
		const data = JSON.parse(await scripts.innerText()) as {
			"@graph": LdNode[];
		};
		const find = (type: string) => {
			const node = data["@graph"].find((item) => item["@type"] === type);
			if (!node) throw new Error(`no ${type} in the JSON-LD`);
			return node;
		};
		return { app: find("SoftwareApplication"), site: find("WebSite") };
	};

	test(`${path} JSON-LD: @context de schema.org`, async ({ page }) => {
		await page.goto(path);
		const raw = JSON.parse(
			await page.locator("script[type='application/ld+json']").innerText(),
		) as LdNode;
		expect(raw["@context"]).toBe("https://schema.org");
	});

	test(`${path} JSON-LD: inLanguage ${lang} en la aplicación y el sitio`, async ({
		page,
	}) => {
		await page.goto(path);
		const { app, site } = await readLd(page);
		expect(app["inLanguage"]).toBe(lang);
		expect(site["inLanguage"]).toBe(lang);
	});

	test(`${path} JSON-LD: url propia y absoluta`, async ({ page }) => {
		await page.goto(path);
		const { app, site } = await readLd(page);
		expect(app["url"]).toBe(`${SITE}${path}`);
		expect(site["url"]).toBe(`${SITE}${path}`);
	});

	test(`${path} JSON-LD: imagen absoluta`, async ({ page }) => {
		await page.goto(path);
		const { app } = await readLd(page);
		expect(app["image"]).toBe(`${SITE}/assets/landing/og.png`);
	});

	test(`${path} JSON-LD: WebSite con nombre`, async ({ page }) => {
		await page.goto(path);
		const { app, site } = await readLd(page);
		expect(site["name"]).toBe("planu");
		expect(app["name"]).toBe("planu");
	});
}

test("el movimiento de la landing usa los tokens de transición de Web Awesome", async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.goto("/");
	const durations = await page.evaluate(() => {
		const root = getComputedStyle(document.documentElement);
		const text = document.querySelector(".hero > div");
		const button = document.querySelector("a.wa-button.wa-brand");
		if (!text || !button) throw new Error("hero not found");
		return {
			slow: root.getPropertyValue("--wa-transition-slow").trim(),
			fast: root.getPropertyValue("--wa-transition-fast").trim(),
			text: getComputedStyle(text).animationDuration,
			button: getComputedStyle(button).transitionDuration,
		};
	});
	// The token may be written as `300ms` or `.3s`: compare in seconds.
	const seconds = (value: string) =>
		Number.parseFloat(value) / (value.endsWith("ms") ? 1000 : 1);
	expect(seconds(durations.text)).toBe(seconds(durations.slow));
	// The button also keeps Web Awesome's own transitions: ours is the last.
	expect(seconds(durations.button.split(", ").at(-1) ?? "")).toBe(
		seconds(durations.fast),
	);
});

test("la landing no carga JavaScript", async ({ page }) => {
	// El único `<script>` permitido es el JSON-LD. Un bundle aquí rompería el
	// LCP que la página existe para proteger, y T29 lo prohíbe.
	await page.goto("/");

	const types = await page
		.locator("script")
		.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("type")));
	expect(types).toEqual(["application/ld+json"]);
});

// The first test above only visits `/`. The Spanish page and every legal page
// come from other templates, so a script added there would go unnoticed.
const SITE = "https://planu-app.web.app";
const LEGAL_PAGES = [
	"/privacy.html",
	"/terms.html",
	"/accessibility.html",
	"/en/privacy.html",
	"/en/terms.html",
	"/en/accessibility.html",
	"/es/privacy.html",
	"/es/terms.html",
	"/es/accessibility.html",
];

// HU-559: the landing has no JavaScript, so it cannot detect the language or
// switch it by script. It offers a plain link to the other one in the header.
const LANGUAGE_SWITCH = [
	{ path: "/", label: "Español", href: "/es/", lang: "es" },
	{ path: "/en/", label: "Español", href: "/es/", lang: "es" },
	{ path: "/es/", label: "English", href: "/en/", lang: "en" },
];

for (const { path, label, href, lang } of LANGUAGE_SWITCH) {
	test(`${path} deja cambiar de idioma con un enlace normal a ${href}`, async ({
		page,
	}) => {
		await page.goto(path);

		const link = page.locator("header a[hreflang]");
		await expect(link).toHaveCount(1);
		await expect(link).toHaveText(label);
		await expect(link).toHaveAttribute("href", href);
		await expect(link).toHaveAttribute("hreflang", lang);
		await expect(link).toHaveAttribute("lang", lang);
		await link.click();
		await expect(page).toHaveURL(new RegExp(`${href}$`));
	});
}

// HU-539: the privacy page must say what outlives a deletion and what an offer
// to an email keeps. Each text is checked against the code and the cloud setup
// (offers: OFFER_TTL_DAYS; logs 30 days; Storage soft delete 7 days).
const RETENTION_COPY = [
	{
		path: "/en/privacy.html",
		offer:
			"If the person you invite has no planu account yet, we keep a pending offer with their email address as you typed it (not hashed), your name and the event title, so they can accept once they sign up. It expires after 30 days and is then deleted automatically; you can withdraw it earlier.",
		left: "Some traces outlast the deletion. A log line with a truncated one-way fingerprint of your account id records that the clean-up ran; Google Cloud keeps it for 30 days. Deleted images stay recoverable in Firebase Storage for 7 days before they are gone for good. We keep no backups of the database.",
	},
	{
		path: "/es/privacy.html",
		offer:
			"Si la persona a la que invitas aún no tiene cuenta en planu, guardamos una oferta pendiente con su correo tal como lo escribiste (sin cifrar), tu nombre y el título del evento, para que pueda aceptarla cuando cree su cuenta. Caduca a los 30 días y se borra sola; puedes retirarla antes.",
		left: "Algunas huellas duran más que el borrado. Una línea de registro con una huella unidireccional truncada del identificador de tu cuenta deja constancia de que la limpieza se hizo; Google Cloud la conserva 30 días. Las imágenes borradas siguen siendo recuperables en Firebase Storage durante 7 días antes de desaparecer del todo. No guardamos copias de seguridad de la base de datos.",
	},
];

for (const { path, offer, left } of RETENTION_COPY) {
	test(`${path} dice qué guarda una oferta por correo y qué sobrevive al borrado`, async ({
		page,
	}) => {
		await page.goto(path);
		await expect(page.getByText(offer)).toHaveCount(1);
		await expect(page.getByText(left)).toHaveCount(1);
	});
}

// The contact address is the only way to exercise data rights, so it must
// reach the owner. `planu.app` is not ours (HU-548): no page may point there.
// Replace this with the real domain's address when there is one.
const CONTACT = "jorge.casar@gmail.com";

for (const path of ["/", "/en/", "/es/", ...LEGAL_PAGES]) {
	test(`${path} publica un contacto que llega al responsable`, async ({
		page,
	}) => {
		await page.goto(path);

		const hrefs = await page
			.locator("a[href^='mailto:']")
			.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("href")));
		expect(hrefs.length).toBeGreaterThan(0);
		for (const href of hrefs) expect(href).toBe(`mailto:${CONTACT}`);
		await expect(page.locator("body")).not.toContainText("planu.app");
	});
}

for (const path of ["/en/", "/es/"]) {
	test(`${path} no carga más JavaScript que el JSON-LD`, async ({ page }) => {
		await page.goto(path);

		const types = await page
			.locator("script")
			.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("type")));
		expect(types).toEqual(["application/ld+json"]);
	});
}

for (const path of LEGAL_PAGES) {
	test(`${path} no carga ningún JavaScript`, async ({ page }) => {
		await page.goto(path);

		await expect(page.locator("script")).toHaveCount(0);
	});
}

for (const path of ["/", "/en/", "/es/"]) {
	test(`${path} declara a qué URL apunta cada idioma, con x-default en la raíz`, async ({
		page,
	}) => {
		await page.goto(path);

		const alternates = await page
			.locator("link[rel='alternate'][hreflang]")
			.evaluateAll((nodes) =>
				Object.fromEntries(
					nodes.map((node) => [
						node.getAttribute("hreflang"),
						node.getAttribute("href"),
					]),
				),
			);
		// Swapping two of them would still answer 200 on every URL.
		expect(alternates).toEqual({
			es: `${SITE}/es/`,
			en: `${SITE}/en/`,
			"x-default": `${SITE}/`,
		});
	});
}

// Each page names its own absolute URL as canonical, exactly once. A page that
// pointed at another language would be dropped from the index in its favour.
for (const path of ["/", "/en/", "/es/", ...LEGAL_PAGES]) {
	test(`${path} lleva un único canonical absoluto que apunta a sí misma`, async ({
		page,
	}) => {
		await page.goto(path);

		const hrefs = await page
			.locator("link[rel='canonical']")
			.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
		expect(hrefs).toEqual([`${SITE}${path}`]);
	});
}

// Social cards: every tag exactly once, and per page and language rather than
// fixed to the root. The legal pages are noindex and carry none of them.
for (const [path, locale, other] of [
	["/", "en_US", "es_ES"],
	["/en/", "en_US", "es_ES"],
	["/es/", "es_ES", "en_US"],
] as const) {
	test(`${path} lleva las etiquetas Open Graph y Twitter de su URL e idioma`, async ({
		page,
	}) => {
		await page.goto(path);

		const read = async (selector: string) =>
			page
				.locator(selector)
				.evaluateAll((nodes) =>
					nodes.map((node) => node.getAttribute("content")),
				);
		const og = (name: string) => read(`meta[property='${name}']`);
		const tw = (name: string) => read(`meta[name='${name}']`);

		expect(await og("og:url")).toEqual([`${SITE}${path}`]);
		expect(await og("og:locale")).toEqual([locale]);
		expect(await og("og:locale:alternate")).toEqual([other]);
		expect(await og("og:site_name")).toEqual(["planu"]);
		expect(await og("og:image")).toEqual([`${SITE}/assets/landing/og.png`]);
		expect(await og("og:image:width")).toEqual(["1200"]);
		expect(await og("og:image:height")).toEqual(["630"]);
		const [alt] = await og("og:image:alt");
		expect(alt?.length).toBeGreaterThan(10);
		expect(await tw("twitter:card")).toEqual(["summary_large_image"]);
		expect(await tw("twitter:image")).toEqual([
			`${SITE}/assets/landing/og.png`,
		]);
		expect(await tw("twitter:image:alt")).toEqual([alt]);
		expect(await tw("twitter:title")).toEqual(await og("og:title"));
		expect(await tw("twitter:description")).toEqual(await og("og:description"));
		const [title] = await og("og:title");
		expect(title?.length).toBeGreaterThan(5);
	});
}

for (const [path, description] of [
	["/", /^Create, search and filter plans/],
	["/en/", /^Create, search and filter plans/],
	["/es/", /^Crea, busca y filtra planes/],
] as const) {
	test(`el JSON-LD de ${path} describe planu en el idioma de la página`, async ({
		page,
	}) => {
		await page.goto(path);

		const raw = await page
			.locator("script[type='application/ld+json']")
			.innerText();
		const graph = (JSON.parse(raw) as { "@graph": LdNode[] })["@graph"];
		const data = graph.find(
			(node) => node["@type"] === "SoftwareApplication",
		) as LdNode;
		expect(data).toMatchObject({
			name: "planu",
			applicationCategory: "ProductivityApplication",
			operatingSystem: "Web",
		});
		expect(data["description"]).toMatch(description);
	});
}

for (const path of ["/", "/en/", "/es/"]) {
	test(`el HTML de ${path} pesa 18 KB o menos, con el CSS en línea`, async ({
		request,
	}) => {
		const response = await request.get(path);

		expect(response.status()).toBe(200);
		// The build only fails above 24 KB (`scripts/build-landing.js`); the
		// spec asks for 18 KB so the page keeps room for the LCP.
		expect((await response.body()).length).toBeLessThanOrEqual(18 * 1024);
	});
}

test("la landing se ve con JavaScript desactivado", async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await page.goto("/");

	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expect(
		page.getByRole("link", { name: "Create your account" }).first(),
	).toBeVisible();
	// Los cuatro iconos son SVG en línea, no `<wa-icon>`: un custom element no se
	// definiría nunca aquí y las tarjetas saldrían sin icono.
	await expect(page.locator("svg.feature-icon")).toHaveCount(4);

	await context.close();
});

test("cada idioma enlaza sus propios legales, y las páginas existen (T30)", async ({
	page,
	request,
}) => {
	// El pie enlazaba a `/es/privacy.html` en los dos idiomas, así que la versión
	// inglesa mandaba a la española. Y hasta T30 ninguna de las dos páginas
	// existía siquiera: comprobar sólo el `href` habría dejado pasar un enlace
	// a un 404, que es justo lo que pasaba antes.
	await page.goto("/");
	const enHref = await page
		.getByRole("link", { name: "Privacy", exact: true })
		.getAttribute("href");
	expect(enHref).toBe("/privacy.html");
	expect((await request.get(enHref ?? "")).status()).toBe(200);

	await page.goto("/es/");
	const esHref = await page
		.getByRole("link", { name: "Privacidad", exact: true })
		.getAttribute("href");
	expect(esHref).toBe("/es/privacy.html");
	expect((await request.get(esHref ?? "")).status()).toBe(200);

	// HU-456: the accessibility statement is linked from the same footer.
	await page.goto("/");
	const enA11y = await page
		.getByRole("link", { name: "Accessibility", exact: true })
		.getAttribute("href");
	expect(enA11y).toBe("/accessibility.html");
	expect((await request.get(enA11y ?? "")).status()).toBe(200);

	await page.goto("/es/");
	const esA11y = await page
		.getByRole("link", { name: "Accesibilidad", exact: true })
		.getAttribute("href");
	expect(esA11y).toBe("/es/accessibility.html");
	expect((await request.get(esA11y ?? "")).status()).toBe(200);
});

test("privacy.html y terms.html responden 200 en los dos idiomas y no se indexan", async ({
	request,
}) => {
	for (const path of [
		"/privacy.html",
		"/terms.html",
		"/accessibility.html",
		"/es/privacy.html",
		"/es/terms.html",
		"/es/accessibility.html",
	]) {
		const response = await request.get(path);
		expect(response.status(), path).toBe(200);

		const body = await response.text();
		// noindex: son páginas legales, no contenido que interese a un buscador,
		// y no están en sitemap.xml por el mismo motivo.
		expect(body, path).toContain('name="robots" content="noindex"');
	}
});

test("las páginas legales en español tienen su título traducido, no el inglés", async ({
	page,
}) => {
	// El síntoma exacto que este test existe para cazar: `<h1>` y el cuerpo
	// salían en español —pasan por @lit-labs/ssr, que sí resuelve `msg()`
	// correctamente— pero el `<title>` de la pestaña se quedaba en inglés,
	// porque se construía con un `msg()` importado antes de
	// `configureLocalization` en build-landing.js.
	await page.goto("/es/privacy.html");
	await expect(page).toHaveTitle("Política de privacidad — planu");

	await page.goto("/es/terms.html");
	await expect(page).toHaveTitle("Términos de servicio — planu");

	await page.goto("/es/accessibility.html");
	await expect(page).toHaveTitle("Declaración de accesibilidad — planu");
});

test("accessibility.html es honesta: declara el objetivo, lo verificado y lo que no", async ({
	page,
}) => {
	await page.goto("/accessibility.html");
	await expect(page).toHaveTitle("Accessibility Statement — planu");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(
		"Accessibility Statement",
	);
	const body = page.locator("main");
	await expect(body).toContainText("WCAG 2.1");
	await expect(body).toContainText("axe-core");
	await expect(body).toContainText("No external manual audit");
	await expect(body).toContainText("screen readers");
	await expect(body).toContainText("not reviewed by a lawyer");
	await expect(
		body.locator(`a[href="mailto:${CONTACT}"]`).first(),
	).toBeVisible();

	await page.goto("/es/accessibility.html");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(
		"Declaración de accesibilidad",
	);
	await expect(page.locator("main")).toContainText("WCAG 2.1");
	await expect(page.locator("main")).toContainText("lectores de pantalla");
});

test("privacy.html describe el tratamiento real, no un texto genérico", async ({
	page,
}) => {
	// Ancla el contenido a hechos verificables del propio repo, no a que "haya
	// texto": el aviso de cookies existe *porque* ADR 0009 eligió Firebase
	// Analytics, y esta página tiene que decirlo, no callarlo.
	await page.goto("/privacy.html");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText(
		"Privacy Policy",
	);
	// El cuerpo, no el aviso de cookies del pie: los dos mencionan Firebase
	// Analytics, y en esta página coinciden en pantalla.
	await expect(
		page.locator(".wa-prose").getByText("Firebase Analytics", { exact: false }),
	).toBeVisible();
	await expect(
		page.getByText("uses AI on your own device by default", { exact: false }),
	).toBeVisible();
	await expect(
		page.getByText("sent to Google Vertex AI", { exact: false }),
	).toBeVisible();
	await expect(
		page.getByText("cloud AI is switched off", { exact: false }),
	).toHaveCount(0);
	await expect(
		page.getByText("delete your account yourself", { exact: false }),
	).toBeVisible();
});

test("es/privacy.html explica la IA en la nube (HU-638)", async ({ page }) => {
	await page.goto("/es/privacy.html");
	await expect(
		page.getByText("usa por defecto IA en tu propio dispositivo", {
			exact: false,
		}),
	).toBeVisible();
	await expect(
		page.getByText("se envían a Google Vertex AI", { exact: false }),
	).toBeVisible();
	await expect(
		page.getByText("IA en la nube está desactivada", { exact: false }),
	).toHaveCount(0);
});

test("privacy.html no afirma lo que el código ya no hace (HU-431)", async ({
	page,
}) => {
	await page.goto("/privacy.html");
	const body = page.locator(".wa-prose");

	// Borrado: existe el botón y la limpieza en servidor; el texto antiguo no.
	await expect(
		body.getByText("clean-up removes the events", { exact: false }),
	).toBeVisible();
	await expect(body.getByText("no self-service", { exact: false })).toHaveCount(
		0,
	);
	// Analítica, rendimiento y errores esperan al consentimiento.
	await expect(
		body.getByText("Only if you accept, the app uses Firebase Analytics", {
			exact: false,
		}),
	).toBeVisible();
	await expect(
		body.getByText("Firebase Performance", { exact: false }),
	).toBeVisible();
	await expect(
		body.getByText("only after you accept", { exact: false }),
	).toBeVisible();
	await expect(
		body.getByText("off entirely unless", { exact: false }),
	).toHaveCount(0);
	// La fecha es la de esta revisión, no la del prototipo.
	await expect(page.getByText("Last updated: 31 December 2026")).toBeVisible();
	await expect(page.getByText("22 August 2026", { exact: false })).toHaveCount(
		0,
	);
});

test("el aviso de cookies está en toda página de la landing, no sólo en privacy.html", async ({
	page,
}) => {
	// El aviso dice que Analytics guarda su identificador sólo tras aceptar
	// (ADR 0017) y no puede vivir detrás de un enlace que nadie tiene por qué
	// seguir.
	for (const path of [
		"/",
		"/privacy.html",
		"/terms.html",
		"/accessibility.html",
	]) {
		await page.goto(path);
		// El aviso vive en el pie, así que se ancla ahí y no a cualquier mención
		// de Firebase Analytics en la página — privacy.html también la nombra en
		// el cuerpo.
		await expect(
			page
				.locator(".cookie-notice")
				.getByText("Only if you accept, Firebase Analytics", { exact: false }),
		).toBeVisible();
		await expect(
			page
				.locator(".cookie-notice")
				.getByText("sign-in session", { exact: false }),
		).toBeVisible();
	}
});

test("las páginas legales no tienen violaciones de accesibilidad", async ({
	page,
}) => {
	for (const path of ["/privacy.html", "/terms.html", "/accessibility.html"]) {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

		await atEachViewport(page, async (name) => {
			const results = await axeBuilder(page).analyze();
			expect(results.violations, `${path} ${name}`).toEqual([]);
		});
	}
});

test("el hreflang apunta a URLs que existen", async ({ page, request }) => {
	await page.goto("/");

	const hrefs = await page
		.locator("link[rel=alternate][hreflang]")
		.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
	expect(hrefs.length).toBeGreaterThan(0);

	for (const href of hrefs) {
		// Se comprueba la ruta contra este servidor, no el dominio de producción.
		const path = new URL(href ?? "").pathname;
		const response = await request.get(path);
		expect(response.status(), `${href} → ${path}`).toBe(200);
	}
});

test("el doctype es el primer nodo del documento", async ({ page }) => {
	// `@lit-labs/ssr` colaba un `<!--lit-part-->` delante, y un documento cuyo
	// primer nodo no es el doctype se pinta en quirks mode.
	await page.goto("/");

	const mode = await page.evaluate(() => document.compatMode);
	expect(mode).toBe("CSS1Compat");
});

test("las clases del marcado tienen estilos detrás", async ({ page }) => {
	// Esto es lo que faltaba, y por eso se publicó una landing sin estilos: los
	// demás tests miran el DOM —encabezados, landmarks, hreflang— y axe no se
	// queja de una página sin CSS, porque el HTML semántico es accesible igual.
	// Nadie comprobaba la presentación.
	//
	// Dos fallos distintos se colaron así: faltaba la hoja de Web Awesome
	// entera, y nueve clases (`wa-text-3xl`, `wa-button--brand`…) estaban
	// inventadas con la convención de otro framework.
	const paginas = [
		"/",
		"/privacy.html",
		"/terms.html",
		"/accessibility.html",
		"/en/",
		"/en/privacy.html",
		"/en/terms.html",
		"/en/accessibility.html",
		"/es/",
		"/es/privacy.html",
		"/es/terms.html",
		"/es/accessibility.html",
	];

	// Toda clase `wa-*` del marcado debe casar con alguna regla de la hoja de
	// Web Awesome, la que llega por `<link>`. Sólo ésa: con el CSS en línea
	// contando, `landing.css` podía definir `wa-text-3xl` y el test lo daba
	// por bueno, que es justo la clase inventada que venía a impedir.
	for (const ruta of paginas) {
		const respuesta = await page.goto(ruta);
		expect(respuesta?.ok(), ruta).toBe(true);

		const huerfanas = await page.evaluate(() => {
			const usadas = new Set<string>();
			for (const el of document.querySelectorAll("[class]")) {
				for (const c of el.classList) {
					if (c.startsWith("wa-")) usadas.add(c);
				}
			}

			let reglas = "";
			for (const hoja of Array.from(document.styleSheets)) {
				if (!hoja.href?.includes("/assets/webawesome-")) continue;
				try {
					for (const regla of Array.from(hoja.cssRules))
						reglas += regla.cssText;
				} catch {
					// Una hoja de otro origen no se puede leer; aquí no hay ninguna.
				}
			}

			// Las utilidades de layout se declaran como `[class*='wa-stack']`, no
			// como `.wa-stack`, y basta con que el nombre aparezca en esa forma. El
			// resto exige el selector `.clase` exacto: una inventada que sea
			// prefijo de una real (`wa-size` frente a `wa-size-l`) no casa.
			const existe = (c: string) =>
				new RegExp(`\\.${c}(?![\\w-])`).test(reglas) ||
				reglas.includes(`[class*="${c}"]`) ||
				reglas.includes(`[class*='${c}']`);
			return [...usadas].filter((c) => !existe(c)).sort();
		});

		expect(huerfanas, ruta).toEqual([]);
	}
});

test("el hero se pinta con la tipografía y el color de la marca", async ({
	page,
}) => {
	// Una comprobación de verdad sobre píxeles: si la hoja no cargara, el h1
	// saldría con la fuente y el tamaño por defecto del navegador.
	await page.goto("/");

	const h1 = page.getByRole("heading", { level: 1 });
	const estilo = await h1.evaluate((el) => {
		const c = getComputedStyle(el);
		return { fontFamily: c.fontFamily, fontSize: c.fontSize };
	});

	expect(estilo.fontFamily).toContain("Fredoka");
	// El tamaño por defecto de un h1 es 32px; el token `3xl` es mayor.
	expect(Number.parseFloat(estilo.fontSize)).toBeGreaterThan(32);
});

test("cada familia se descarga una sola vez y los encabezados no van en falsa negrita", async ({
	page,
}) => {
	const fuentes: string[] = [];
	page.on("response", (r) => {
		if (r.url().endsWith(".woff2"))
			fuentes.push(r.url().split("/").pop() ?? "");
	});
	await page.goto("/en/");
	await page.evaluate(() => document.fonts.ready);

	expect(fuentes.filter((f) => f.startsWith("fredoka"))).toEqual([
		"fredoka-latin.woff2",
	]);
	expect(fuentes.filter((f) => f.startsWith("nunito"))).toHaveLength(1);
	// Fredoka is variable 400-700: headings use the 600 of the theme token.
	const pesos = await page
		.locator("h1, h2, h3")
		.evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight));
	expect(pesos.length).toBeGreaterThan(0);
	expect(new Set(pesos)).toEqual(new Set(["600"]));
});

test("los encabezados de las páginas legales tampoco van en falsa negrita", async ({
	page,
}) => {
	for (const ruta of [
		"/en/privacy.html",
		"/en/terms.html",
		"/en/accessibility.html",
	]) {
		await page.goto(ruta);
		const pesos = await page
			.locator("h1, h2, h3")
			.evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight));
		expect(pesos.length).toBeGreaterThan(0);
		expect(new Set(pesos), ruta).toEqual(new Set(["600"]));
	}
});

test("los botones de llamada a la acción se pintan como botones", async ({
	page,
}) => {
	// `<wa-button>` es un componente y aquí no hay JS: `a.wa-button` lo
	// estiliza `native.css`, con `wa-brand`, `wa-outlined` y `wa-size-l`.
	await page.goto("/");

	const estilo = (name: string) =>
		page
			.getByRole("link", { name })
			.first()
			.evaluate((el) => {
				const c = getComputedStyle(el);
				return {
					display: c.display,
					background: c.backgroundColor,
					border: c.borderTopColor,
					decoration: c.textDecorationLine,
					size: c.fontSize,
				};
			});
	const marca = await page.evaluate(() => {
		const probe = document.createElement("span");
		probe.style.color = "var(--wa-color-brand-fill-loud)";
		probe.style.borderColor = "var(--wa-color-brand-border-loud)";
		document.body.append(probe);
		const c = getComputedStyle(probe);
		return { fill: c.color, border: c.borderTopColor };
	});

	const primario = await estilo("Create your account");
	expect(primario.display).toBe("flex");
	expect(primario.decoration).toBe("none");
	// Coral de la marca, no el fondo transparente de un enlace suelto.
	expect(primario.background).toBe(marca.fill);
	// `wa-size-l`: el tamaño grande.
	expect(Number.parseFloat(primario.size)).toBeGreaterThan(16);

	// «Sign in» is a plain text link (`wa-plain`): it must not look like a
	// second primary action.
	const secundario = await estilo("Sign in");
	expect(secundario.decoration).toBe("none");
	expect(secundario.background).toBe("rgba(0, 0, 0, 0)");
	expect(secundario.border).toBe("rgba(0, 0, 0, 0)");
	expect(secundario.background).not.toBe(marca.fill);
});

for (const { path, cta, signIn } of [
	{ path: "/en/", cta: "Create your account", signIn: "Sign in" },
	{ path: "/es/", cta: "Crea tu cuenta", signIn: "Iniciar sesión" },
]) {
	test(`${path} tiene una sola acción primaria, en el hero y en el cierre, y «${signIn}» no compite`, async ({
		page,
	}) => {
		await page.goto(path);

		const primarias = page.locator("a.wa-button.wa-brand");
		// El mismo destino y la misma etiqueta dos veces: hero y cierre.
		await expect(primarias).toHaveCount(2);
		for (const primaria of await primarias.all()) {
			await expect(primaria).toHaveText(cta);
			await expect(primaria).toHaveAttribute("href", "/app/login?mode=signup");
		}
		await expect(page.locator(".hero a.wa-button.wa-brand")).toHaveCount(1);
		await expect(page.locator(".closing a.wa-button.wa-brand")).toHaveCount(1);
		// «Iniciar sesión» en el cierre es un enlace de texto, no un segundo botón.
		const enCierre = page.locator(".closing p a");
		await expect(enCierre).toHaveText(signIn);
		await expect(enCierre).toHaveAttribute("href", "/app/login");
		await expect(enCierre).not.toHaveClass(/wa-button/);

		const entrar = page.locator("header a.wa-button");
		await expect(entrar).toHaveText(signIn);
		await expect(entrar).toHaveAttribute("href", "/app/login");
		await expect(entrar).toHaveClass(/wa-plain/);
		await expect(entrar).not.toHaveClass(/wa-brand/);

		// D7: nothing in the repo backs «free» or «no ads».
		await expect(
			page.getByText(/\bfree\b|\bgratis\b|\bno ads\b|sin anuncios/i),
		).toHaveCount(0);
	});

	for (const [ancho, alto] of [
		[390, 844],
		[1280, 800],
	] as const) {
		test(`${path} muestra h1 y CTA en la primera pantalla a ${ancho}x${alto}`, async ({
			page,
		}) => {
			await page.setViewportSize({ width: ancho, height: alto });
			await page.goto(path);

			for (const locator of [
				page.getByRole("heading", { level: 1 }),
				page.locator(".hero a.wa-button.wa-brand"),
			]) {
				const box = await locator.boundingBox();
				expect(box).not.toBeNull();
				expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(alto);
			}
		});
	}

	test(`${path} cierra con su título y los enlaces del pie miden al menos 44 px`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(path);
		await expect(page.locator(".closing h2")).toHaveText(
			path === "/es/"
				? "Empieza con tu primer plan"
				: "Start with your first plan",
		);
		const links = page.locator("footer a");
		expect(await links.count()).toBeGreaterThanOrEqual(3);
		for (const link of await links.all()) {
			const box = await link.boundingBox();
			expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
		}
	});
	test(`${path} no hace scroll horizontal a 320 px`, async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto(path);

		const [ancho, visible] = await page.evaluate(() => [
			document.documentElement.scrollWidth,
			document.documentElement.clientWidth,
		]);
		expect(ancho).toBeLessThanOrEqual(visible);
	});
}

test("las tarjetas se reparten en rejilla, no en una columna", async ({
	page,
}) => {
	// Si `wa-grid` no tuviera estilos, los cuatro artículos quedarían apilados y
	// todos compartirían el mismo `x`.
	await page.goto("/");

	const xs = await page
		.locator(".feature-card")
		.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x));

	expect(xs.length).toBe(4);
	expect(new Set(xs).size).toBeGreaterThan(1);
});

const BENEFITS = [
	{
		path: "/",
		h2: "What you can do with planu",
		h3s: [
			"Private until you say so",
			"Viewer or editor, you choose",
			"From a poster or a text to a plan",
			"To your calendar",
		],
	},
	{
		path: "/es/",
		h2: "Qué puedes hacer con planu",
		h3s: [
			"Privado hasta que tú digas",
			"Lector o editor, tú eliges",
			"De un cartel o un texto al plan",
			"A tu calendario",
		],
	},
];

for (const { path, h2, h3s } of BENEFITS) {
	test(`${path} muestra cuatro beneficios, en orden y sin frases retiradas`, async ({
		page,
	}) => {
		await page.goto(path);

		// El h2 de la sección y, debajo, un h3 por tarjeta en el orden de la spec.
		const section = page.locator(".features");
		await expect(section.getByRole("heading", { level: 2 })).toHaveText(h2);
		await expect(section.getByRole("heading", { level: 3 })).toHaveText(h3s);

		// Frases que la spec retira: una promesa de velocidad, de "sin teclear" y
		// una lista de aplicaciones de calendario que la app no comprueba.
		const text = (await section.innerText()).toLowerCase();
		for (const banned of [
			"in seconds",
			"en segundos",
			"no typing",
			"no hace falta escribir",
			"apple calendar",
			"outlook",
			"free",
			"gratis",
			"ads",
			"anuncios",
		]) {
			expect(text).not.toMatch(new RegExp(`\\b${banned}\\b`));
		}
	});
}

const STEPS = [
	{
		path: "/",
		stepsH2: "How to start",
		steps: [
			"Create your account",
			"Add your first plan",
			"Share it or take it with you",
		],
	},
	{
		path: "/es/",
		stepsH2: "Cómo empezar",
		steps: [
			"Crea tu cuenta",
			"Añade tu primer plan",
			"Compártelo o llévatelo contigo",
		],
	},
];

for (const { path, stepsH2, steps } of STEPS) {
	test(`${path} tiene «${stepsH2}» tras los beneficios, con tres pasos`, async ({
		page,
	}) => {
		await page.goto(path);

		// Orden de las secciones y de sus encabezados: h1 → h2 → h3.
		const classes = await page
			.locator("main > section")
			.evaluateAll((els) => els.map((el) => el.classList[0]));
		expect(classes).toEqual(["hero", "features", "steps", "rules", "closing"]);

		const stepsSection = page.locator(".steps");
		await expect(stepsSection.getByRole("heading", { level: 2 })).toHaveText(
			stepsH2,
		);
		await expect(stepsSection.getByRole("heading", { level: 3 })).toHaveText(
			steps,
		);
		await expect(stepsSection.locator("ol > li")).toHaveCount(3);

		// Nada que la spec retira ni que la app no cumpla: ni «gratis», ni
		// invitar a quien no tiene cuenta.
		const text = (await stepsSection.innerText()).toLowerCase();
		for (const banned of [
			"free",
			"gratis",
			"ads",
			"anuncios",
			"in seconds",
			"en segundos",
			"without an account",
			"sin cuenta",
			"registration link",
			"enlace de registro",
		]) {
			expect(text).not.toMatch(new RegExp(`\\b${banned}\\b`));
		}
	});
}

const RULES = [
	{
		path: "/",
		h2: "Your plans, your rules",
		roles: ["You", "Editor", "Viewer"],
		editor: "Reads and edits the content. Can't invite or delete.",
		viewer: "Only reads.",
		note: "Anyone can leave a plan that was shared with them, and you can delete your account whenever you want.",
	},
	{
		path: "/es/",
		h2: "Tus planes, tus reglas",
		roles: ["Tú", "Editor", "Lector"],
		editor: "Lee y edita el contenido. No puede invitar ni borrar.",
		viewer: "Solo lee.",
		note: "Cualquiera puede salir de un plan que le hayan compartido, y tú puedes borrar tu cuenta cuando quieras.",
	},
];

for (const { path, h2, roles, editor, viewer, note } of RULES) {
	test(`${path} tiene «${h2}» con la tabla de roles en una lista de definiciones`, async ({
		page,
	}) => {
		await page.goto(path);

		const rules = page.locator(".rules");
		await expect(rules.getByRole("heading", { level: 2 })).toHaveText(h2);
		await expect(rules.locator("dl > div > dt")).toHaveText(roles);
		await expect(rules.locator("dl > div > dd")).toHaveCount(3);
		// El editor no invita ni borra, y su texto no promete subir imágenes:
		// storage.rules solo deja escribir al dueño. El lector solo lee.
		await expect(rules.locator("dd").nth(1)).toHaveText(editor);
		await expect(rules.locator("dd").nth(2)).toHaveText(viewer);
		await expect(rules.locator("p")).toHaveText(note);

		// Sin tarjetas y sin promesas que la app no cumple (#280).
		await expect(rules.locator(".feature-card")).toHaveCount(0);
		const text = (await rules.innerText()).toLowerCase();
		for (const banned of [
			"free",
			"gratis",
			"image",
			"imagen",
			"without an account",
			"sin cuenta",
		]) {
			expect(text).not.toMatch(new RegExp(`\\b${banned}\\b`));
		}
	});
}

test("robots.txt no bloquea la landing y apunta al sitemap", async ({
	request,
}) => {
	const response = await request.get("/robots.txt");
	expect(response.status()).toBe(200);

	const body = await response.text();
	expect(body).toMatch(/Allow:\s*\//);
	expect(body).not.toMatch(/Disallow:\s*\/\s*$/m);
	expect(body).toContain("Sitemap: https://planu-app.web.app/sitemap.xml");
});

test("sitemap.xml lista sólo las URLs de la landing, con hreflang", async ({
	request,
}) => {
	const response = await request.get("/sitemap.xml");
	expect(response.status()).toBe(200);

	const body = await response.text();
	// Nada de /app entre las <loc>: es privado por diseño, no algo que el
	// sitemap invite a indexar aunque robots.txt lo bloquee por separado. Sólo
	// las <loc>, porque el propio comentario del fichero menciona "/app" al
	// explicar por qué no está.
	const locs = [...body.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
	expect(locs.some((loc) => loc?.includes("/app"))).toBe(false);
	for (const loc of ["planu-app.web.app/</loc>", "/en/</loc>", "/es/</loc>"]) {
		expect(body).toContain(loc);
	}
	expect(body).toContain('hreflang="x-default"');
});

for (const [path, lang] of [
	["/", "en"],
	["/es/", "es"],
] as const) {
	test(`las capturas de compartir y exportar (${lang}) existen, con sus medidas y bajo 60 KB`, async ({
		page,
		request,
	}) => {
		await page.goto(path);
		const shots = page.locator(".feature-card img.feature-shot");
		await expect(shots).toHaveCount(2);
		const expected = [
			[`/assets/landing/share-${lang}.webp`, 544, 600],
			[`/assets/landing/export-${lang}.webp`, 1200, 420],
		] as const;
		for (const [index, [src, width, height]] of expected.entries()) {
			const shot = shots.nth(index);
			await expect(shot).toHaveAttribute("src", src);
			await expect(shot).toHaveAttribute("width", String(width));
			await expect(shot).toHaveAttribute("height", String(height));
			// Debajo del pliegue: no compite con el LCP del hero.
			await expect(shot).toHaveAttribute("loading", "lazy");
			expect((await shot.getAttribute("alt"))?.length).toBeGreaterThan(20);
			const response = await request.get(src);
			expect(response.status()).toBe(200);
			expect((await response.body()).length).toBeLessThan(60 * 1024);
		}
	});
}
for (const [path, lang] of [
	["/", "en"],
	["/es/", "es"],
] as const) {
	test(`en 390 px el hero (${lang}) carga el recorte móvil, con su proporción y bajo 60 KB`, async ({
		page,
		request,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(path);
		const img = page.locator("figure.hero-figure img");
		await expect(img).toBeVisible();
		const mobile = `/assets/landing/hero-mobile-${lang}.webp`;
		await expect
			.poll(() => img.evaluate((el: HTMLImageElement) => el.currentSrc))
			.toContain(mobile);
		const [natural, box] = await img.evaluate((el: HTMLImageElement) => {
			const rect = el.getBoundingClientRect();
			return [
				[el.naturalWidth, el.naturalHeight],
				[rect.width, rect.height],
			];
		});
		expect(natural).toEqual([390, 550]);
		// Sin estirar: la caja tiene la proporción del recorte, no la del escritorio.
		expect((box?.[0] ?? 0) / (box?.[1] ?? 1)).toBeCloseTo(390 / 550, 1);
		const response = await request.get(mobile);
		expect(response.status()).toBe(200);
		expect((await response.body()).length).toBeLessThan(60 * 1024);
	});
}
test("el movimiento solo se aplica sin «reducir movimiento», y nunca oculta nada", async ({
	page,
}) => {
	const motion = () =>
		page.evaluate(() => {
			const text = document.querySelector(".hero > div");
			const image = document.querySelector(".hero-figure img");
			const button = document.querySelector("a.wa-button.wa-brand");
			if (!text || !image || !button) throw new Error("hero not found");
			return {
				textAnimation: getComputedStyle(text).animationName,
				imageAnimation: getComputedStyle(image).animationName,
				textOpacity: getComputedStyle(text).opacity,
				// Web Awesome ya anima el color del botón: lo nuestro es `transform`.
				buttonTransform:
					getComputedStyle(button).transitionProperty.includes("transform"),
			};
		});
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.goto("/");
	expect(await motion()).toEqual({
		textAnimation: "hero-rise",
		// La imagen del hero es el LCP: no se anima.
		imageAnimation: "none",
		textOpacity: "1",
		buttonTransform: true,
	});
	await page.emulateMedia({ reducedMotion: "reduce" });
	expect(await motion()).toEqual({
		textAnimation: "none",
		imageAnimation: "none",
		textOpacity: "1",
		buttonTransform: false,
	});
});
test("el hero en español usa la captura en español, de 1200×675 y bajo 60 KB", async ({
	page,
	request,
}) => {
	await page.goto("/es/");
	const img = page.locator("figure.hero-figure img");
	await expect(img).toHaveAttribute("src", "/assets/landing/hero-es.webp");
	await expect(img).toHaveAttribute("alt", /lista de planes de planu/);
	const response = await request.get("/assets/landing/hero-es.webp");
	expect(response.status()).toBe(200);
	expect((await response.body()).length).toBeLessThan(60 * 1024);
});
// The hero image is the LCP element (Lighthouse names it, HU-414): without the
// hint the browser ranks it as any other image and discovers its priority late.
for (const path of ["/", "/en/", "/es/"]) {
	test(`la imagen del hero (${path}) pide prioridad alta, y es la única`, async ({
		page,
	}) => {
		await page.goto(path);

		await expect(page.locator("figure.hero-figure img")).toHaveAttribute(
			"fetchpriority",
			"high",
		);
		// Only the LCP image: a second one would cancel the hint.
		await expect(page.locator("img[fetchpriority='high']")).toHaveCount(1);
	});
}

test("la imagen del hero existe, con las medidas que declara y sin recorte inesperado", async ({
	page,
	request,
}) => {
	await page.goto("/");

	const img = page.locator("figure.hero-figure img");
	await expect(img).toBeVisible();

	const [ancho, alto] = await img.evaluate((el: HTMLImageElement) => [
		el.naturalWidth,
		el.naturalHeight,
	]);
	// Las medidas declaradas en el <img> (width/height) existen para reservar
	// el hueco antes de que la imagen cargue; si no coinciden con las reales
	// hay salto de layout (CLS) en el momento en que sí carga.
	expect(ancho).toBe(1200);
	expect(alto).toBe(675);

	// La captura es la de este idioma, y se pide sin diferir: es el LCP.
	const src = await img.getAttribute("src");
	expect(src).toBe("/assets/landing/hero-en.webp");
	await expect(img).not.toHaveAttribute("loading", "lazy");
	const response = await request.get(src ?? "");
	expect(response.status()).toBe(200);
	// No es el peso exacto —cambia con cada regeneración— sino el tope de la
	// especificación: 60 KB por captura.
	const bytes = (await response.body()).length;
	expect(bytes).toBeLessThan(60 * 1024);
});

// ADR 0023: `/` follows Accept-Language through Hosting i18n, which a static
// server cannot do. What it CAN check is that the per-language URLs stay the
// canonical ones, and that the language link and hreflang still point at them.
for (const [path, otherPath, otherLang] of [
	["/", "/es/", "es"],
	["/en/", "/es/", "es"],
	["/es/", "/en/", "en"],
] as const) {
	test(`${path} enlaza al otro idioma y anuncia /es/ y /en/ con hreflang`, async ({
		page,
	}) => {
		await page.goto(path);
		const link = page.locator(`header a[hreflang="${otherLang}"]`);
		await expect(link).toHaveAttribute("href", otherPath);
		for (const [lang, href] of [
			["es", `${SITE}/es/`],
			["en", `${SITE}/en/`],
			["x-default", `${SITE}/`],
		]) {
			await expect(
				page.locator(`link[rel="alternate"][hreflang="${lang}"]`),
			).toHaveAttribute("href", href as string);
		}
		await link.click();
		await expect(page).toHaveURL(new RegExp(`${otherPath}$`));
		await expect(page.locator("html")).toHaveAttribute("lang", otherLang);
	});
}

test("la copia de i18n de Hosting declara /es/ como canonical", async ({
	request,
}) => {
	const html = await (await request.get("/localized/es/")).text();
	expect(html).toContain(`rel="canonical" href="${SITE}/es/"`);
	expect(html).toContain('<html lang="es"');
});
