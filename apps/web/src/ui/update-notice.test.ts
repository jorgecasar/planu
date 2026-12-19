import { afterEach, expect, test, vi } from "vitest";
import type { PlanuUpdateNotice } from "./update-notice.js";
import "./update-notice.js";

const mounted: PlanuUpdateNotice[] = [];

async function mount(apply: () => void): Promise<PlanuUpdateNotice> {
	const el = document.createElement("planu-update-notice") as PlanuUpdateNotice;
	el.apply = apply;
	document.body.append(el);
	mounted.push(el);
	await el.updateComplete;
	return el;
}

afterEach(() => {
	for (const el of mounted.splice(0)) el.remove();
});

test("avisa de la versión nueva en una región de estado", async () => {
	const el = await mount(() => {});

	const status = el.shadowRoot?.querySelector("[role='status']");
	expect(status).not.toBeNull();
	expect(status?.textContent).toMatch(/new version/i);
});

test("el aviso queda fijo abajo, encima del contenido: si no, la app ocupa la pantalla y no se ve", async () => {
	const el = await mount(() => {});

	const style = getComputedStyle(el);
	expect(style.position).toBe("fixed");
	expect(style.bottom).toBe("0px");
	expect(Number(style.zIndex)).toBeGreaterThanOrEqual(20);
});

test("pulsar actualizar aplica la versión y deshabilita el botón", async () => {
	const apply = vi.fn();
	const el = await mount(apply);

	const button = el.shadowRoot?.querySelector("button");
	(button as HTMLElement).click();
	await el.updateComplete;

	expect(apply).toHaveBeenCalledOnce();
	expect(button?.hasAttribute("disabled")).toBe(true);
});

test("pulsar «Más tarde» lo oculta sin aplicar nada", async () => {
	const apply = vi.fn();
	const el = await mount(apply);

	const buttons = Array.from(el.shadowRoot?.querySelectorAll("button") ?? []);
	(buttons[1] as HTMLElement).click();
	await el.updateComplete;

	expect(apply).not.toHaveBeenCalled();
	expect(el.shadowRoot?.querySelector("[role='status']")).toBeNull();
});
