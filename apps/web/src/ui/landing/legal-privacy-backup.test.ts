import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";
import xliff from "../../../xliff/es.xlf?raw";
import generatedEs from "../../generated/landing-locales/es.js?raw";
import { privacyPage } from "./legal.js";

const EXPECTED_EN =
	"Some traces outlast the deletion. A log line with a truncated one-way fingerprint of your account id records that the clean-up ran; Google Cloud keeps it for 30 days. Deleted images stay recoverable in Firebase Storage for 7 days before they are gone for good. We only make a copy before a data migration. We delete it after 30 days at most, or earlier if you delete your account.";

const EXPECTED_ES =
	"Algunas huellas duran más que el borrado. Una línea de registro con una huella unidireccional truncada del identificador de tu cuenta deja constancia de que la limpieza se hizo; Google Cloud la conserva 30 días. Las imágenes borradas siguen siendo recuperables en Firebase Storage durante 7 días antes de desaparecer del todo. Solo hacemos una copia antes de una migración de datos. La borramos a los 30 días como máximo, o antes si borras tu cuenta.";

const OLD_EN = "We keep no backups of the database.";
const OLD_ES = "No guardamos copias de seguridad de la base de datos.";

function mount(template: TemplateResult): HTMLElement {
	const host = document.createElement("div");
	render(template, host);
	return host;
}

function proseText(host: HTMLElement): string {
	return (host.querySelector(".wa-prose")?.textContent ?? "")
		.replace(/\s+/g, " ")
		.trim();
}

describe("privacy policy backup retention (HU-1557)", () => {
	it("renders the exact English paragraph about migration copies", () => {
		const text = proseText(mount(privacyPage()));

		expect(text).toContain(EXPECTED_EN);
	});

	it("does not keep the old no-backups sentence in the rendered English page", () => {
		const text = proseText(mount(privacyPage()));

		expect(text).not.toContain(OLD_EN);
	});

	it("contains the exact Spanish target paragraph in the xliff", () => {
		expect(xliff).toContain(`<target>${EXPECTED_ES}</target>`);
	});

	it("does not keep the old no-backups sentence in Spanish xliff or generated locale", () => {
		expect(xliff).not.toContain(OLD_ES);
		expect(generatedEs).not.toContain(OLD_ES);
	});

	it("does not keep the old no-backups sentence in the generated English source locale", () => {
		expect(proseText(mount(privacyPage()))).not.toContain(OLD_EN);
	});
});
