import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { closeFilters, openFilters } from "./tests/filters.js";
import { expectBackOnList, openEditorByHand } from "./tests/new-event.js";
import { signUpVerified } from "./verified-account.js";

/**
 * Cada test parte de una cuenta nueva para no compartir eventos.
 *
 * Verificada, no sólo creada: ADR 0011 exige un email verificado para usar
 * eventos (docs/adr/0011-verificacion-de-email-obligatoria.md). El guard
 * (T61) lleva al perfil a una cuenta sin verificar y, con T60, las reglas
 * le deniegan crear, leer o editar cualquier evento.
 */
async function signUp(page: Page): Promise<void> {
	await signUpVerified(page);
}

async function openEditor(page: Page): Promise<void> {
	await openEditorByHand(page);
}

/**
 * Un día relativo a hoy, en el formato que espera `<input type="date">`.
 *
 * Relativo y no una fecha fija: un literal se queda en el pasado y el test
 * empieza a fallar solo un día cualquiera.
 */
function dayFromToday(offset: number): string {
	const date = new Date();
	date.setDate(date.getDate() + offset);
	const pad = (value: number) => `${value}`.padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Los eventos que tienen que verse en el calendario son **de hoy**, y no de un
 * día cualquiera.
 *
 * El calendario arranca en el mes en curso, así que un evento a dos días vista
 * cae fuera de la rejilla cada vez que el mes se acaba, y el test empezaría a
 * fallar un día al mes sin que nada se hubiera roto. Hoy siempre está dentro.
 */
async function createEventToday(page: Page, title: string): Promise<void> {
	await createDatedEvent(page, title, 0);
}

async function createDatedEvent(
	page: Page,
	title: string,
	offset: number,
): Promise<void> {
	await openEditor(page);
	await page.getByLabel("Title").fill(title);
	await page.getByLabel("Day", { exact: true }).fill(dayFromToday(offset));
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
}

/** Same as `createEventToday`, but with times: for T49's views. */
async function createEventTodayWithTime(
	page: Page,
	title: string,
	startTime: string,
	endTime: string,
): Promise<void> {
	await openEditor(page);
	await page.getByLabel("Title").fill(title);
	await page.getByLabel("Day", { exact: true }).fill(dayFromToday(0));
	await page.getByLabel("Starts", { exact: true }).fill(startTime);
	await page.getByLabel("Ends", { exact: true }).fill(endTime);
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
}

async function createUndatedEvent(page: Page, title: string): Promise<void> {
	await openEditor(page);
	await page.getByLabel("Title").fill(title);
	await page.getByRole("button", { name: "Save plan" }).click();
	await expectBackOnList(page);
}

/** Below 1024px the month is behind a button (HU-1176); above, it is fixed. */
async function openMonth(page: Page): Promise<void> {
	const toggle = page.locator("planu-month-menu button[aria-expanded]");
	if (await toggle.isVisible()) await toggle.click();
	await expect(page.locator("planu-month-calendar")).toBeVisible();
}

const todayCell = (page: Page) =>
	page.locator('planu-month-calendar [aria-current="date"]');

/**
 * Espera a que no quede ninguna animación en vuelo.
 *
 * Web Awesome anima con la Web Animations API, y axe mide colores sobre lo que
 * hay pintado: escanear a mitad de un fundido da contrastes que nadie ve.
 * Apagar las animaciones por CSS **no** sirve, porque las lanza el propio
 * componente desde JavaScript.
 *
 * **Hoy no espera nada, y conviene saberlo.** Una revisión instrumentó el bucle
 * y midió `document.getAnimations().length` a ambos lados: cero antes y cero
 * después en las vistas, porque conmutar no abre ningún diálogo ni cajón.
 * Se queda como red por dos motivos: cuesta una llamada, y la primera vista que
 * anime al entrar —o el primer `wa-details` que se abra dentro del bucle— la
 * necesitaría sin que nadie se acordara. Lo que **no** hace es sostener la
 * casilla del checkpoint: la evidencia de `plan.md` no la menciona.
 */
async function settle(page: Page): Promise<void> {
	await page.evaluate(() =>
		Promise.all(
			document.getAnimations().map((animation) =>
				animation.finished.catch(() => {
					/* cancelada: también ha terminado */
				}),
			),
		),
	);
}

test("choosing a day lists its plans and offers a new one", async ({
	page,
}) => {
	await signUp(page);
	await createEventToday(page, "Concierto de verano");
	await openMonth(page);

	await todayCell(page).click();
	await expect(
		page
			.locator("planu-month-menu")
			.getByRole("link", { name: "Concierto de verano" }),
	).toBeVisible();

	await page.getByRole("button", { name: /^Plan on day / }).click();
	await expect(page.getByLabel("Day", { exact: true })).toHaveValue(
		dayFromToday(0),
	);
});

test("los filtros se aplican en el calendario", async ({ page }) => {
	// Los dos eventos son del mismo día, así que ninguno puede desaparecer de la
	// rejilla por caer en otro mes: si uno se va, es por el filtro y por nada
	// más.
	await signUp(page);
	await createEventToday(page, "Concierto de verano");
	await createEventToday(page, "Feria del libro");
	await openMonth(page);
	await todayCell(page).click();

	const plans = page.locator("planu-month-menu li a");
	await expect(plans).toHaveCount(2);

	await page.getByRole("searchbox", { name: "Search" }).fill("Concierto");

	await expect(plans).toHaveText(["Concierto de verano"]);
});

test("el listado con el mes abierto no tiene violaciones de accesibilidad", async ({
	page,
}) => {
	await signUp(page);
	await createEventToday(page, "Concierto de verano");
	await createUndatedEvent(page, "Algún día");
	await openMonth(page);
	await todayCell(page).click();
	await settle(page);

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);
	// Sin esto, una vista que no llegara a pintarse daría cero violaciones
	// sobre cero elementos y el test no distinguiría eso de estar limpia.
	expect(results.passes.length).toBeGreaterThan(0);
});

test("el orden de encabezados no se rompe con el mes", async ({ page }) => {
	// h1 planu → h2 grupo → h3 tarjeta; el mes no es un encabezado.
	await signUp(page);
	await createEventToday(page, "Concierto de verano");
	await openMonth(page);

	// Por rol y nivel, que es lo que oye quien navega por encabezados: el
	// selector CSS encontraría además los encabezados de los diálogos que la
	// tarjeta trae dentro y que nadie está viendo.
	await expect(
		page.getByRole("heading", { name: "Concierto de verano", level: 3 }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Concierto de verano", level: 2 }),
	).toHaveCount(0);
});

test.describe("navegador en alemán, interfaz en inglés", () => {
	test.use({ locale: "de-DE" });

	test("el calendario escribe los días en el idioma de la interfaz", async ({
		page,
	}) => {
		// El caso que `src/i18n/localization.ts` avisa por su nombre y que una
		// revisión encontró vivo: sin pasarle el locale, `Intl` cae al del
		// navegador y los días salían en alemán dentro de una pantalla en
		// inglés. El alemán no está traducido, así que la interfaz sirve inglés
		// y **eso** es lo que manda.
		await signUp(page);
		await createEventToday(page, "Concierto de verano");
		await openMonth(page);

		const hoy = new Date();
		const enIngles = new Intl.DateTimeFormat("en", { weekday: "long" }).format(
			hoy,
		);
		const enAleman = new Intl.DateTimeFormat("de", { weekday: "long" }).format(
			hoy,
		);

		const dia = todayCell(page);
		await expect(dia).toContainText(enIngles);
		await expect(dia).not.toContainText(enAleman);
	});
});

// --- Order by hour (T49) -----------------------------------------------------

test("los planes de hoy salen ordenados por hora", async ({ page }) => {
	await signUp(page);
	await createEventTodayWithTime(page, "Tarde", "18:00", "19:00");
	await createEventTodayWithTime(page, "Temprano", "09:00", "10:00");
	await openMonth(page);
	await todayCell(page).click();

	await expect(page.locator("planu-month-menu li a")).toHaveText([
		"Temprano",
		"Tarde",
	]);
});

// --- Hour-aware range filter (T50) -------------------------------------------

test("el rango con hora coge la cena de las 19:30 y no la de las 21:00", async ({
	page,
}) => {
	// The hours spec's literal acceptance criterion: 19:00–20:00 catches the
	// 19:30 dinner and not the 21:00 one.
	await signUp(page);
	await createEventTodayWithTime(page, "Cena temprana", "19:30", "20:30");
	await createEventTodayWithTime(page, "Cena tardía", "21:00", "22:00");

	const hoy = dayFromToday(0);
	await openFilters(page);
	await page.getByRole("button", { name: "Choose dates" }).click();
	await page.getByLabel("From", { exact: true }).fill(hoy);
	await page.getByLabel("From time").fill("19:00");
	await page.getByLabel("To", { exact: true }).fill(hoy);
	await page.getByLabel("To time").fill("20:00");
	await closeFilters(page);

	await expect(
		page.getByRole("heading", { name: "Cena temprana" }),
	).toBeVisible();
	await expect(page.getByRole("heading", { name: "Cena tardía" })).toBeHidden();
});
