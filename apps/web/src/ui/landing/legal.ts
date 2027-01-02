import { msg, str } from "@lit/localize";
import { html, type TemplateResult } from "lit";
import { CONTACT_EMAIL } from "./contact.js";

/**
 * Privacidad, términos y aviso de cookies (T30).
 *
 * Misma disciplina que el resto de la landing: prerrenderizado, sin
 * JavaScript, `light DOM`, con `LOCALE_PREFIX` para los enlaces internos.
 *
 * El contenido describe el tratamiento **real**, no uno hipotético — el ADR
 * 0009 de analítica es lo que decide si esta página lleva aviso de cookies, y
 * lo lleva porque la elección fue Firebase Analytics, que sí las usa. Nada
 * aquí promete lo que el código no hace: el borrado de cuenta (T32) y su
 * limpieza en servidor existen, y Analytics, Performance y Sentry sólo
 * arrancan tras el consentimiento (ADR 0017). Texto BORRADOR (HU-438).
 */

const LOCALE_PREFIX = "__LOCALE_PREFIX__";

// The pages are prerendered, so this is the year of the build. It stays out of
// the translated string so that it never goes stale in the XLIFF.
const COPYRIGHT_YEAR = new Date().getFullYear();

/** The footer line shared by the landing and the legal pages. */
export function copyrightNotice(): string {
	return msg(
		str`© ${COPYRIGHT_YEAR} planu. Built with Lit, Web Awesome and Firebase.`,
	);
}

/** Minimum age (LOPDGDD art. 7), stated in privacy and terms (ADR 0036). */
function minimumAgeNotice(): string {
	return msg(
		"You must be 14 or older to use planu. We do not ask your birth date.",
	);
}

/** Date of the pages that the latest privacy revision did not touch. */
function unrevisedDate(): string {
	return msg("Last updated: 26 December 2026");
}

/** Usernames and their quarantine (HU-1128, HU-1130). */
function usernameSection(): TemplateResult {
	return html`
		<h2>${msg("Username")}</h2>
		<p>
			${msg(
				"You can choose a username so that people can invite you without knowing your email. Whoever knows it can invite you with it. If you change it or delete your account, it stays blocked for 90 days so that nobody impersonates you; after that, someone else can take it.",
			)}
		</p>
	`;
}

/** Share links (ADR 0038, ADR 0046). */
function shareLinkSection(): TemplateResult {
	return html`
		<h2>${msg("Sharing with a link")}</h2>
		<p>
			${msg(
				"Whoever created a plan can generate a link to share it. Anyone who has the link, even without an account, sees the title, the dates and the name of its creator, as they were when the link was generated. They do not see the location, the description or the image. With a verified account they can join the plan as a viewer; from then on they see all of it and the other members see their name. The link expires after 30 days. You can revoke it or generate another whenever you like; whoever already joined keeps access until you remove them from the plan. We keep only a fingerprint of the link and count how many are created and used to curb abuse. If you open a link without being signed in, your browser remembers it for one hour at most.",
			)}
		</p>
	`;
}

/** Browser assistants through WebMCP (ADR 0039, ADR 0040). */
function assistantSection(): TemplateResult {
	return html`
		<h2>${msg("Assistants in the browser")}</h2>
		<p>
			${msg(
				"If your browser has a WebMCP-compatible assistant, while you are signed in it can search and read your plans and create new plans when you ask it to. What that assistant does with what it reads depends on whoever provides it to you. The plans it creates are private.",
			)}
		</p>
	`;
}

/** Abuse protection, the local copy and administration (ADR 0025, ADR 0030). */
function operationSections(): TemplateResult {
	return html`
		<h2>${msg("Protection against abuse and technical logs")}</h2>
		<p>
			${msg(
				"Opening the app loads Google reCAPTCHA. It is needed to check that requests come from planu and not from a program trying to abuse the service, which is why it loads without asking you. Google receives browser data and your IP address, and may store its own cookies. Google Cloud logs the calls to our server, with the IP address, and keeps those logs for 30 days.",
			)}
		</p>

		<h2>${msg("What is stored on your device")}</h2>
		<p>
			${msg(
				"To work offline, the app keeps in your browser a copy of the plans you have opened and of their covers. It is deleted when you sign out, when you delete your account or when someone else signs in.",
			)}
		</p>

		<h2>${msg("Who administers planu")}</h2>
		<p>
			${msg(
				"The person responsible can see the email, the name and the last sign-in of accounts with cloud AI, and how much each account uses AI without its name.",
			)}
		</p>
	`;
}

function legalHeader(title: string, lastUpdated: string): TemplateResult {
	// Built outside the template, not `href="${LOCALE_PREFIX}/"`: lit-analyzer's
	// `no-unintended-mixed-binding` flags a binding directly followed by a
	// literal `/` as a likely accidental double slash, even though the build
	// substitutes `LOCALE_PREFIX` to either `""` or `/{locale}` and the result
	// is correct either way. One bound value sidesteps the false positive
	// without changing the rendered HTML.
	const backHref = `${LOCALE_PREFIX}/`;
	return html`
		<header class="wa-stack wa-gap-xs legal-header">
			<a class="legal-back" href="${backHref}">${msg("← Back to planu")}</a>
			<h1 class="wa-heading-3xl">${title}</h1>
			<p class="wa-color-text-quiet wa-font-size-s">
				${lastUpdated}
			</p>
		</header>
	`;
}

function legalFooter(): TemplateResult {
	const base = LOCALE_PREFIX;
	return html`
		<footer class="wa-stack wa-gap-m">
			<div class="wa-cluster wa-gap-m wa-justify-content-center wa-font-size-s wa-color-text-quiet">
				<a href="${base}/privacy.html">${msg("Privacy")}</a>
				<span aria-hidden="true">·</span>
				<a href="${base}/terms.html">${msg("Terms")}</a>
				<span aria-hidden="true">·</span>
				<a href="${base}/accessibility.html">${msg("Accessibility")}</a>
				<span aria-hidden="true">·</span>
				<a href="mailto:${CONTACT_EMAIL}">${msg("Contact")}</a>
			</div>
			<p class="wa-font-size-xs wa-color-text-quiet">
				${copyrightNotice()}
			</p>
			${cookiesNotice()}
		</footer>
	`;
}

function legalPageShell(
	title: string,
	lastUpdated: string,
	body: TemplateResult,
): TemplateResult {
	return html`
		<!doctype html>
		<html lang="en" class="wa-theme-planu wa-palette-default wa-auto">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<meta name="color-scheme" content="light dark" />
				<title><!--TITLE_PLACEHOLDER--></title>
				<meta name="robots" content="noindex" />
				<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
				<!--CANONICAL_PLACEHOLDER-->
				<link rel="stylesheet" href="__WA_STYLESHEET__" />
				<style><!--INLINE_CSS_PLACEHOLDER--></style>
			</head>
			<body>
				<main class="legal-page">
					${legalHeader(title, lastUpdated)}
					<div class="wa-prose">${body}</div>
				</main>
				${legalFooter()}
			</body>
		</html>
	`;
}

/**
 * Política de privacidad.
 *
 * Cada apartado corresponde a un dato que la aplicación toca de verdad, no a
 * una plantilla genérica: cuenta (Firebase Auth), eventos y directorio
 * (Firestore), imágenes (Storage), generación con IA (ADR 0003), analítica
 * (ADR 0009) y errores (Sentry). Ninguno se documenta si el código no lo
 * hace todavía.
 */
// The owner confirmed Google's terms for Vertex AI requests on 2026-12-16,
// outside the repo. No repo document states them (docs/auditoria-ue.md
// section 7), so the AI section below still makes no claim about retention or
// training: add one only with the source that backs it.
export function privacyPage(): TemplateResult {
	return legalPageShell(
		msg("Privacy Policy"),
		msg("Last updated: 2 January 2027"),
		html`
			<p>
				${msg(
					"planu is a private event planner. This page describes what we actually collect, why, and who else sees it — not a generic template. If a paragraph here stops matching the code, the code is what changes, not this page.",
				)}
			</p>

			<h2>${msg("Your account")}</h2>
			<p>
				${msg(
					"Signing up with email and password, or with Google, is handled by Firebase Authentication. We store your email, and — if you sign in with Google — the name and photo your Google account already shares with sites you sign into. We never see or store your password: Firebase does that.",
				)}
			</p>
			<p>${minimumAgeNotice()}</p>

			${usernameSection()}

			<h2>${msg("Your events")}</h2>
			<p>
				${msg(
					"Events are private by default: only you can read one you created, unless you explicitly invite someone. Title, description, location, dates and tags live in our database and are never public — see the security section below for what that promise does and does not cover.",
				)}
			</p>

			<h2>${msg("Sharing an event")}</h2>
			<p>
				${msg(
					"To invite someone by email, your device turns that email into a fingerprint (a one-way hash) and looks it up against a directory every user publishes to — never a list of raw emails. Whoever you invite sees your name and photo, never your email address, and you see theirs the same way.",
				)}
			</p>
			<p>
				${msg(
					"If the person you invite has no planu account yet, we keep a pending offer with their email address as you typed it (not hashed), your name and the event title, so they can accept once they sign up. It expires after 30 days and is then deleted automatically; you can withdraw it earlier.",
				)}
			</p>

			<p>
				${msg(
					"On a shared plan you can answer whether you are going and how many companions you bring, without their names. The other members of the plan see your name, your answer and the number of companions.",
				)}
			</p>

			${shareLinkSection()}

			<h2>${msg("Event cover images")}</h2>
			<p>
				${msg(
					"An uploaded cover photo goes to Firebase Storage under a path tied to your account. Reading the event's text always requires being signed in as someone with access; the image link itself does not check your session — it works from an unguessable address instead. Do not use a cover photo for something you would not want reachable by whoever gets hold of that address.",
				)}
			</p>

			<h2>${msg("AI-assisted event creation")}</h2>
			<p>
				${msg(
					"Creating an event from a photo or pasted text uses AI on your own device by default (Chrome's built-in model), and then the photo or text never leaves it. Cloud AI is only used when your device cannot do it, and only for accounts that have cloud access enabled. In that case, and only then, the photo or text is sent to Google Vertex AI, in Google's European Union multi-region, to generate the event; planu does not store it. For each cloud generation planu keeps a usage record tied to your account — the model, the token counts, the duration and the date — and never the photo or the text. When you delete your account, these records are anonymised, as explained below.",
				)}
			</p>

			<p>
				${msg(
					"If you paste the address of a page, our server downloads it to read it, so that website receives the visit from our server and not from your device. We count how many pages each account reads to curb abuse. In plans marked as public with an information page, accounts with cloud AI can ask for suggested links: that page is sent to Vertex AI and the result, with no personal data, is shared by the plans with the same page.",
				)}
			</p>

			${assistantSection()}

			<h2>${msg("Push notifications")}</h2>
			<p>
				${msg(
					"Choose your notifications (invitations, plans about to end or start) and how early; all start off. We keep these settings, per-event alerts, your time zone and a token per device, all removed with your account; your data download includes the settings. Google (FCM) delivers them. We send invitations, plans about to end or start, and shared plans that change or are cancelled. Legal basis: your consent (GDPR art. 6.1.a), by explicit button or by turning one on. We store the text version and the last save date; turning them off withdraws it. Browser permission is per device: planu only asks when you press its button, your browser stores it, and you can withdraw it in its settings.",
				)}
			</p>

			<h2>${msg("Activity we measure")}</h2>
			<p>
				${msg(
					"Only if you accept, the app uses Firebase Analytics (Google Analytics) to count five things: that you visited, that you signed up, that you created your first event, that you shared an event, and that you used AI to create one. It also uses Firebase Performance to measure how fast pages load. If you refuse, or have not chosen, none of this is sent. We never send what you typed — no titles, no descriptions, no locations, no dates, no names. See the cookie notice below for what this means for your browser.",
				)}
			</p>

			<h2>${msg("Error reports")}</h2>
			<p>
				${msg(
					"If something breaks, a bare error report — no personal data attached by us — can be sent to Sentry, our error-tracking tool, so we can fix it. This happens only after you accept, and only if the deployment you are using has it configured.",
				)}
			</p>

			<h2>${msg("What protects this, and what it does not yet")}</h2>
			<p>
				${msg(
					"Firestore and Storage security rules enforce every promise above at the database level, not just in what the interface shows you — tested against real attacks, not assumed. Two things they do not cover: the cover image's address is guessable-resistant, not access-controlled, as noted above; and the type of an uploaded file is declared by your browser and not checked against its actual content.",
				)}
			</p>

			${operationSections()}

			<h2>${msg("Deleting your data")}</h2>
			<p>
				${msg(
					"You can delete your account yourself from your profile page. After that, an automatic clean-up removes the events you created and their images, your sharing memberships and invitations, and your profile and directory entry. If anything is left, write to the address below and we will remove it by hand.",
				)}
			</p>
			<p>
				${msg(
					"Some traces outlast the deletion. A log line with a truncated one-way fingerprint of your account id records that the clean-up ran; Google Cloud keeps it for 30 days. Deleted images stay recoverable in Firebase Storage for 7 days before they are gone for good. We only make a copy before a data migration. We delete it after 30 days at most, or earlier if you delete your account.",
				)}
			</p>
			<p>
				${msg(
					"Anonymised AI usage records — the model, the token counts and the date of each cloud generation — are kept to size the service; once your account is deleted they no longer identify it.",
				)}
			</p>

			<h2>${msg("Who to contact")}</h2>
			<p>
				${msg("Questions about any of this: ")}
				<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.
			</p>

			<h2>${msg("Not legal advice")}</h2>
			<p>
				${msg(
					"This page is an honest description of what the product does, written by the people who built it — not a lawyer, and not a substitute for one.",
				)}
			</p>
		`,
	);
}

/** Términos de servicio. */
export function termsPage(): TemplateResult {
	return legalPageShell(
		msg("Terms of Service"),
		unrevisedDate(),
		html`
			<p>
				${msg(
					"planu is a free product with no paid plan. These terms describe what that means in practice, not a template written for a business model we do not have.",
				)}
			</p>

			<h2>${msg("The service")}</h2>
			<p>
				${msg(
					"planu lets you create, search and filter your own events, and optionally share individual events with people you invite. It is provided as-is, free of charge, with no service-level guarantee: we have no paid plan and no support contract to promise uptime against.",
				)}
			</p>

			<h2>${msg("Your account")}</h2>
			<p>
				${msg(
					"You are responsible for the accuracy of what you enter and for keeping your account credentials to yourself. Sharing an event hands the person you invite the role you chose — viewer or editor — and nothing more; you can change or remove that access at any time from the event's share dialog.",
				)}
			</p>
			<p>${minimumAgeNotice()}</p>

			<h2>${msg("Acceptable use")}</h2>
			<p>
				${msg(
					"Do not use planu to store or share content that is illegal, or that you do not have the right to share with the people you invite. Do not attempt to access another account's data by circumventing the application — the security rules described in our privacy policy exist precisely to stop that, and attempting it is not permitted even where it happens to fail.",
				)}
			</p>

			<h2>${msg("Changes")}</h2>
			<p>
				${msg(
					"We may change these terms as the product changes. Meaningful changes will be reflected on this page with an updated date at the top.",
				)}
			</p>

			<h2>${msg("Who to contact")}</h2>
			<p>
				${msg("Questions about these terms: ")}
				<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.
			</p>

			<h2>${msg("Not legal advice")}</h2>
			<p>
				${msg(
					"This page is an honest description of the product's terms, written by the people who built it — not a lawyer, and not a substitute for one.",
				)}
			</p>
		`,
	);
}

/**
 * Declaración de accesibilidad (HU-456).
 *
 * Sólo afirma lo que se puede comprobar en el repositorio: el objetivo es
 * WCAG 2.1 AA; lo verificado son las pruebas automáticas de axe-core, los
 * contrastes AA de los temas claro y oscuro, el foco visible y el enlace de
 * salto; lo no verificado (auditoría externa, lectores de pantalla con
 * personas) se dice como tal, igual que los fallos conocidos de
 * `docs/revision-diseno-2.md`. Texto BORRADOR, como el resto de páginas
 * legales.
 */
/**
 * Keep «Known gaps» in step with what the tests prove: the «⋯» menu button of
 * an event card is named after its event ("More actions for «title»"), checked
 * by `event-card.test.ts` ("el menú «⋯» se llama como su evento"), so it is no
 * longer listed as a gap.
 */
export function accessibilityPage(): TemplateResult {
	return legalPageShell(
		msg("Accessibility Statement"),
		unrevisedDate(),
		html`
			<p>
				${msg(
					"We want planu to be usable by as many people as possible. This page says what we aim for, what we have actually checked, what we have not, and what we know is still wrong. It is a draft, not reviewed by a lawyer.",
				)}
			</p>

			<h2>${msg("Our target")}</h2>
			<p>
				${msg(
					"The target is level AA of WCAG 2.1, the Web Content Accessibility Guidelines. It is a target, not a claim that planu fully conforms to it.",
				)}
			</p>

			<h2>${msg("What we have verified")}</h2>
			<ul>
				<li>
					${msg(
						"The axe-core automated checker reports zero violations in every reachable state of the app, as recorded in our second design review (docs/revision-diseno-2.md).",
					)}
				</li>
				<li>
					${msg(
						"The colour contrast of the light and dark themes meets AA, and an automated test (theme-contrast.test.ts) keeps it that way.",
					)}
				</li>
				<li>
					${msg(
						"Keyboard focus is visible, and the app has a skip link to jump to the main content.",
					)}
				</li>
			</ul>

			<h2>${msg("What we have not verified")}</h2>
			<ul>
				<li>
					${msg(
						"No external manual audit has been done. Automated tools find only part of the possible problems.",
					)}
				</li>
				<li>
					${msg(
						"Nobody has tested planu with screen readers: no person has used it with one, so we cannot say how it sounds.",
					)}
				</li>
			</ul>

			<h2>${msg("Known gaps")}</h2>
			<ul>
				<li>
					${msg(
						"Native browser validation messages appear only in English, whatever language you chose for planu.",
					)}
				</li>
			</ul>

			<h2>${msg("Report a barrier")}</h2>
			<p>
				${msg(
					"If something does not work for you, tell us what you were trying to do and what got in the way: ",
				)}
				<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.
			</p>

			<h2>${msg("Not legal advice")}</h2>
			<p>
				${msg(
					"This page is an honest description of the state of accessibility of the product, written by the people who built it — not a lawyer, and not a substitute for one.",
				)}
			</p>
		`,
	);
}

/**
 * Aviso de cookies.
 *
 * Existe **porque** ADR 0009 eligió Firebase Analytics, que usa
 * `localStorage`/cookies para el identificador de cliente. Con Umami o
 * Plausible esta página no haría falta — así lo deja escrito el propio ADR.
 *
 * Sin banner interactivo: la landing no carga JavaScript (T29) y un banner
 * que pida consentimiento con un botón necesitaría guardar esa elección en
 * algún sitio, que es JavaScript por definición. Se documenta aquí, enlazado
 * desde el pie, en vez de fingir un control que la página no puede ofrecer sin
 * dejar de ser una landing sin JavaScript.
 */
export function cookiesNotice(): TemplateResult {
	return html`
		<section class="wa-stack wa-gap-xs cookie-notice">
			<p class="wa-font-size-xs wa-color-text-quiet">
				${msg(
					"The app keeps in your browser your session, your privacy choice and what it needs to work offline. Google reCAPTCHA may store its cookies to curb abuse. Only if you accept, Firebase Analytics also stores an identifier to recognise repeat visits.",
				)}
			</p>
		</section>
	`;
}
