import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { installContext, userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	InstallOffer,
	InstallPort,
	Platform,
} from "../../domain/install-state.js";
import type { PlanuInstallToast } from "./install-toast.js";
import "./install-toast.js";

const user = {
	uid: "u1",
	email: "ana@example.com",
	displayName: null,
	photoURL: null,
	emailVerified: true,
} as SessionUser;

/** The rules are the port's (tested with it): here only what it offers. */
function fakePort(
	offer: InstallOffer | undefined,
	platform: Platform = "android",
) {
	const listeners = new Set<() => void>();
	const port: InstallPort & {
		current: InstallOffer | undefined;
		prompt: ReturnType<typeof vi.fn<InstallPort["prompt"]>>;
		dismiss: ReturnType<typeof vi.fn<InstallPort["dismiss"]>>;
		reinstalled: ReturnType<typeof vi.fn<InstallPort["reinstalled"]>>;
		change(next: InstallOffer | undefined): void;
	} = {
		current: offer,
		offer: () => port.current,
		platform: () => platform,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		prompt: vi.fn<InstallPort["prompt"]>(async () => "accepted"),
		dismiss: vi.fn<InstallPort["dismiss"]>(),
		reinstalled: vi.fn<InstallPort["reinstalled"]>(),
		change(next: InstallOffer | undefined) {
			port.current = next;
			for (const l of listeners) l();
		},
	};
	return port;
}

const hosts: HTMLElement[] = [];
afterEach(() => {
	for (const host of hosts.splice(0)) host.remove();
});

async function mount(
	port: InstallPort,
	options: {
		signedIn?: boolean;
		loader?: boolean;
	} = {},
) {
	const host = document.createElement("div");
	const provider = new ContextProvider(host, {
		context: userContext,
		initialValue: options.signedIn === false ? null : user,
	});
	document.body.append(host);
	hosts.push(host);
	const el = document.createElement("planu-install-toast");
	if (options.loader) {
		new ContextProvider(host, {
			context: installContext,
			initialValue: async () => port,
		});
	} else {
		el.install = port;
	}
	host.append(el);
	await el.updateComplete;
	return { el, provider };
}

const text = (el: PlanuInstallToast) =>
	el.querySelector("[role='status']")?.textContent?.trim() ?? "";
const button = (el: PlanuInstallToast, label: RegExp) =>
	[...(el.querySelectorAll("button") ?? [])].find((b) =>
		label.test(b.textContent ?? ""),
	);

test("la región de estado existe desde el principio y está vacía si no hay nada", async () => {
	const { el } = await mount(fakePort(undefined));
	expect(el.querySelectorAll("[role='status']")).toHaveLength(1);
	expect(text(el)).toBe("");
});

test("con sesión y la app instalable, invita a instalar", async () => {
	const { el } = await mount(fakePort("invite"));
	expect(text(el)).toMatch(/install/i);
	expect(button(el, /^\s*Install\s*$/)).toBeDefined();
});

test("toma el puerto del cargador que da la raíz de composición", async () => {
	const { el } = await mount(fakePort("invite"), { loader: true });
	await vi.waitFor(() => expect(el.install).toBeDefined());
	await el.updateComplete;
	expect(text(el)).toMatch(/install/i);
});

test("sin sesión no invita; al entrar, sí", async () => {
	const { el, provider } = await mount(fakePort("invite"), {
		signedIn: false,
	});
	expect(text(el)).toBe("");
	provider.setValue(user);
	await el.updateComplete;
	expect(text(el)).toMatch(/install/i);
});

test("sin sesión no pide el puerto; al entrar, sí", async () => {
	// app-shell defines the toast before there is a session (#795): the port
	// (its own lazy chunk) must still wait for one.
	const port = fakePort("invite");
	const loader = vi.fn(async () => port);
	const host = document.createElement("div");
	const provider = new ContextProvider(host, {
		context: userContext,
		initialValue: null,
	});
	new ContextProvider(host, { context: installContext, initialValue: loader });
	document.body.append(host);
	hosts.push(host);
	const el = document.createElement("planu-install-toast");
	host.append(el);
	await el.updateComplete;
	expect(loader).not.toHaveBeenCalled();

	provider.setValue(user);
	await vi.waitFor(() => expect(text(el)).toMatch(/install/i));
	expect(loader).toHaveBeenCalledTimes(1);
});

test("el botón lanza el diálogo del navegador y cierra el toast", async () => {
	const port = fakePort("invite");
	const { el } = await mount(port);
	button(el, /^\s*Install\s*$/)?.click();
	await el.updateComplete;
	expect(port.prompt).toHaveBeenCalledTimes(1);
	expect(text(el)).toBe("");
});

test("cerrar lo dice al puerto, que lo recuerda", async () => {
	const port = fakePort("invite");
	const { el } = await mount(port);
	button(el, /close/i)?.click();
	await el.updateComplete;
	expect(text(el)).toBe("");
	expect(port.dismiss).toHaveBeenCalledWith("invite");
});

test("en iOS explica los pasos de Añadir a pantalla de inicio, sin botón de instalar", async () => {
	const { el } = await mount(fakePort("ios-steps", "ios"));
	expect(text(el)).toMatch(/Add to Home Screen/);
	expect(button(el, /^\s*Install\s*$/)).toBeUndefined();
});

test("si el evento llega después, la invitación aparece entonces", async () => {
	const port = fakePort(undefined);
	const { el } = await mount(port);
	expect(text(el)).toBe("");
	port.change("invite");
	await el.updateComplete;
	expect(text(el)).toMatch(/install/i);
});

test("el aviso de reinstalar lleva los pasos de la plataforma", async () => {
	const android = await mount(fakePort("reinstall", "android"));
	expect(text(android.el)).toMatch(/reinstall/i);
	expect(text(android.el)).toMatch(/Android/);
	const ios = await mount(fakePort("reinstall", "ios"));
	expect(text(ios.el)).toMatch(/Safari/);
	const desktop = await mount(fakePort("reinstall", "other"));
	expect(text(desktop.el)).toMatch(/Uninstall/);
});

test("«Done» da por reinstalada la app; «Close» lo aplaza", async () => {
	const done = fakePort("reinstall");
	const first = await mount(done);
	button(first.el, /done/i)?.click();
	await first.el.updateComplete;
	expect(text(first.el)).toBe("");
	expect(done.reinstalled).toHaveBeenCalled();

	const closed = fakePort("reinstall");
	const second = await mount(closed);
	button(second.el, /close/i)?.click();
	await second.el.updateComplete;
	expect(closed.dismiss).toHaveBeenCalledWith("reinstall");
});

test("sin sombra propia, sigue fijo abajo y sus reglas no salen de él", async () => {
	const { el } = await mount(fakePort("invite"));
	expect(el.shadowRoot).toBeNull();
	expect(getComputedStyle(el).position).toBe("fixed");
	const outside = document.createElement("button");
	document.body.append(outside);
	hosts.push(outside);
	expect(getComputedStyle(outside).textDecorationLine).not.toBe("underline");
	expect(
		getComputedStyle(button(el, /close/i) as Element).textDecorationLine,
	).toBe("underline");
});
