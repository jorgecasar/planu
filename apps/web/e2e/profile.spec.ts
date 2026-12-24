import { createHash, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import { axeBuilder } from "./tests/axe.js";
import { openEditorByHand } from "./tests/new-event.js";
import {
	API_KEY,
	AUTH_EMULATOR,
	createVerifiedAccount,
	newEmail,
	signIn,
	signUpVerified,
} from "./verified-account.js";

const FIRESTORE_EMULATOR =
	"http://127.0.0.1:8181/v1/projects/planu-app/databases/planu/documents";

/**
 * Verificada, no sólo creada: ADR 0011 exige un email verificado para usar
 * eventos (docs/adr/0011-verificacion-de-email-obligatoria.md). El guard
 * (T61) lleva al perfil a una cuenta sin verificar y, con T60, las reglas
 * le deniegan crear, leer o editar cualquier evento.
 */
async function signUp(page: Page): Promise<void> {
	await signUpVerified(page);
}

test("el menú de la cabecera lleva de verdad a /app/profile", async ({
	page,
}) => {
	// Reproduce el bug tal cual se reportó: clic en el menú, no `page.goto()`
	// directo a la ruta. `#onMenuSelect` navegaba a `/profile`, que sólo
	// existe como redirect 301 en `firebase.json` — Hosting lo aplica, pero
	// `@lit-labs/router` no la reconoce, así que el clic no navegaba a
	// ningún sitio. Sólo un refresco, que sí pasa por Hosting, disimulaba el
	// fallo; los tests que ya había aquí usaban `page.goto("/app/profile")`
	// directo y por eso ninguno lo cazó.
	await signUp(page);
	await expect(page.getByRole("button", { name: "New event" })).toBeVisible();

	// El botón de la cabecera es el único dentro de `banner`: `label` es el
	// email generado al azar en `signUp`, así que se localiza por posición,
	// no por texto impredecible.
	await page.getByRole("banner").getByRole("button").click();
	await page.getByRole("menuitem", { name: "My account" }).click();

	await expect(page).toHaveURL(/\/app\/profile$/);
	await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
});

test("desde el perfil se vuelve a la lista de planes (HU-682)", async ({
	page,
}) => {
	await signUp(page);
	await page.goto("/app/profile");
	await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();

	await page.getByRole("link", { name: "Back to my plans" }).click();
	await expect(page).toHaveURL(/\/app$/);
	await expect(page.getByRole("button", { name: "New event" })).toBeVisible();

	// El logo de la cabecera también lleva a la lista.
	await page.getByRole("banner").getByRole("button").click();
	await page.getByRole("menuitem", { name: "My account" }).click();
	await expect(page).toHaveURL(/\/app\/profile$/);
	await page.getByRole("banner").getByRole("link", { name: "planu" }).click();
	await expect(page).toHaveURL(/\/app$/);
});

test("el perfil enlaza a las páginas legales prerrenderizadas (T30)", async ({
	page,
}) => {
	// Sólo el `href`, no que la página cargue: `/privacy.html` y `/terms.html`
	// son ficheros del prerender de T28 y no existen bajo `npm run dev`, que es
	// contra lo que corre este fichero — `apps/web/e2e-landing/landing.spec.ts`
	// es quien comprueba, contra `dist/`, que esas rutas responden 200.
	await signUp(page);
	await page.goto("/app/profile");

	const privacyLink = page.getByRole("link", { name: "Privacy", exact: true });
	const termsLink = page.getByRole("link", { name: "Terms" });
	await expect(privacyLink).toHaveAttribute("href", "/privacy.html");
	await expect(termsLink).toHaveAttribute("href", "/terms.html");
	await expect(privacyLink).toHaveAttribute("target", "_blank");
	await expect(termsLink).toHaveAttribute("target", "_blank");
});

test("renombrar desde el perfil actualiza Auth, userProfiles y el directorio", async ({
	page,
}) => {
	const email = newEmail();
	// Generated per run, so no credential literal lives in the spec.
	const passphrase = randomUUID();
	await createVerifiedAccount(page, email, passphrase);
	await signIn(page, email, passphrase);
	await page.goto("/app/profile");

	await page.getByLabel("Display name").fill("Ana Maria");
	await page.getByRole("button", { name: "Save name" }).click();
	await expect(page.getByText("Name saved.")).toBeVisible();

	// Auth: a fresh sign-in reads the stored account, not this page's cache.
	const signedIn = await page.request.post(
		`${AUTH_EMULATOR}/accounts:signInWithPassword?key=${API_KEY}`,
		{ data: { email, password: passphrase, returnSecureToken: true } },
	);
	const { idToken, localId } = (await signedIn.json()) as {
		idToken: string;
		localId: string;
	};
	const lookup = await page.request.post(
		`${AUTH_EMULATOR}/accounts:lookup?key=${API_KEY}`,
		{ data: { idToken } },
	);
	const { users } = (await lookup.json()) as {
		users: { displayName?: string }[];
	};
	expect(users[0]?.displayName).toBe("Ana Maria");

	const hash = createHash("sha256").update(email.toLowerCase()).digest("hex");
	for (const path of [`userProfiles/${localId}`, `userDirectory/${hash}`]) {
		await expect
			.poll(async () => {
				const response = await page.request.get(
					`${FIRESTORE_EMULATOR}/${path}`,
					{ headers: { Authorization: "Bearer owner" } },
				);
				const doc = (await response.json()) as {
					fields?: { displayName?: { stringValue?: string } };
				};
				return doc.fields?.displayName?.stringValue;
			}, path)
			.toBe("Ana Maria");
	}
});

test("descargar mis datos entrega un JSON con el evento propio (HU-448)", async ({
	page,
}) => {
	await signUp(page);
	await openEditorByHand(page);
	await page.getByLabel("Title").fill("Mi evento exportado");
	await page.getByRole("button", { name: "Save event" }).click();
	await expect(
		page.getByRole("heading", { name: "Mi evento exportado" }),
	).toBeVisible();
	await page.goto("/app/profile");

	const download = page.waitForEvent("download");
	await page.getByRole("button", { name: "Download my data" }).click();
	const file = await download;

	const stream = await file.createReadStream();
	let text = "";
	for await (const chunk of stream) text += chunk;
	const data = JSON.parse(text) as {
		format: string;
		events: { data: { title?: string } }[];
	};
	expect(data.format).toBe("planu-account-export");
	expect(data.events.map((e) => e.data.title)).toContain("Mi evento exportado");
});
test("el perfil no tiene violaciones de accesibilidad", async ({ page }) => {
	await signUp(page);
	await page.goto("/app/profile");
	await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();

	const results = await axeBuilder(page).analyze();
	expect(results.violations).toEqual([]);
});
