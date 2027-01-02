import { afterEach, describe, expect, test, vi } from "vitest";

/**
 * Cargado dinámicamente: el módulo no existe hasta que el coder lo construya.
 * `@vite-ignore` impide que Vite intente resolverlo al transformar, y la
 * concatenación del especificador no es un literal estático, así que este
 * fichero de prueba se recopila aunque el módulo falte. La importación se
 * hace dentro del cuerpo de cada prueba, nunca al nivel superior, y no hay
 * `await` de nivel superior.
 */
const REGISTER_MODULE = "./" + "register.js";

/** Valores centinela que las pruebas buscan (y esperan ver eliminados). */
const MARKER_UID = "MARKER_UID_HU1102";
const MARKER_UID_MIEMBRO = "MARKER_UID_MIEMBRO_HU1102";
const MARKER_ID_EVENTO = "MARKER_ID_EVENTO_HU1102";
const MARKER_CORREO = "MARKER_CORREO_HU1102@example.com";
const MARKER_ID_INEXISTENTE = "MARKER_ID_INEXISTENTE_HU1102";

interface WebMcpTool {
	name: string;
	description: string;
	inputSchema: unknown;
	annotations: {
		readOnlyHint: boolean;
		untrustedContentHint: boolean;
	};
	call: (input: unknown) => Promise<unknown>;
}

interface RegisterWebMcpModule {
	registerWebMcp?: (options: { eventRepository: EventRepository }) => {
		signIn: () => void;
		signOut: () => void;
	};
}

interface EventRepository {
	searchEvents: (criteria: unknown) => Promise<unknown>;
	getEvent: (id: unknown) => Promise<unknown | null>;
}

async function loadRegister(): Promise<RegisterWebMcpModule> {
	try {
		return (await import(
			/* @vite-ignore */ REGISTER_MODULE
		)) as RegisterWebMcpModule;
	} catch {
		// El módulo no existe antes de la implementación.
		return {};
	}
}

function fakeModelContext() {
	const registradas = new Map<
		string,
		{ tool: WebMcpTool; signal: AbortSignal }
	>();
	return {
		registerTool: vi.fn(
			(tool: WebMcpTool, options: { signal: AbortSignal }) => {
				registradas.set(tool.name, { tool, signal: options.signal });
			},
		),
		registradas,
	};
}

function fakeEventRepository() {
	const peticiones: unknown[] = [];
	let resultadoBusqueda: unknown = [];
	let resultadoObtener: unknown | null = null;
	const searchEvents = vi.fn(async (criteria: unknown): Promise<unknown> => {
		peticiones.push(criteria);
		return resultadoBusqueda;
	});
	const getEvent = vi.fn(
		async (_id: unknown): Promise<unknown | null> => resultadoObtener,
	);
	return {
		searchEvents,
		getEvent,
		peticiones,
		setSearchResult: (valor: unknown) => {
			resultadoBusqueda = valor;
		},
		setGetResult: (valor: unknown | null) => {
			resultadoObtener = valor;
		},
	};
}

function instalarModelContext(valor: unknown): void {
	(document as unknown as { modelContext?: unknown }).modelContext = valor;
}

function restablecerModelContext(): void {
	(document as unknown as { modelContext?: unknown }).modelContext = undefined;
}

async function settleCall(tool: WebMcpTool, input: unknown): Promise<unknown> {
	try {
		return await tool.call(input);
	} catch (error: unknown) {
		return { rejected: error instanceof Error ? error.name : String(error) };
	}
}

afterEach(() => {
	restablecerModelContext();
	document.body.replaceChildren();
});

test("el módulo carga y exporta registerWebMcp", async () => {
	await expect(
		import(/* @vite-ignore */ REGISTER_MODULE),
	).resolves.toHaveProperty("registerWebMcp");
});

test("sin document.modelContext no se registra nada ni se lanza", async () => {
	const modulo = await loadRegister();
	expect(modulo.registerWebMcp).toBeDefined();
	if (!modulo.registerWebMcp) return;

	const modelo = fakeModelContext();
	const repositorio = fakeEventRepository();
	const { signIn, signOut } = modulo.registerWebMcp({
		eventRepository: repositorio,
	});
	expect(() => signIn()).not.toThrow();
	expect(() => signOut()).not.toThrow();
	expect(modelo.registerTool).not.toHaveBeenCalled();
});

describe("con document.modelContext", () => {
	test("registra search_events y get_event al iniciar sesión", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();

		expect(modelo.registerTool).toHaveBeenCalledTimes(2);
		const nombres = [...modelo.registradas.keys()].sort();
		expect(nombres).toEqual(["get_event", "search_events"]);

		restablecerModelContext();
	});

	test("las herramientas se declaran de sólo lectura y contenido no fiable", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();

		for (const nombre of ["search_events", "get_event"]) {
			const herramienta = modelo.registradas.get(nombre)?.tool;
			expect(herramienta).toBeDefined();
			if (!herramienta) continue;
			expect(herramienta.annotations.readOnlyHint).toBe(true);
			expect(herramienta.annotations.untrustedContentHint).toBe(true);
		}

		restablecerModelContext();
	});

	test("anula las señales al cerrar sesión", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn, signOut } = modulo.registerWebMcp({
			eventRepository: repositorio,
		});
		signIn();
		const signals = [...modelo.registradas.values()].map(
			(entrada) => entrada.signal,
		);
		expect(signals.every((s) => !s.aborted)).toBe(true);

		signOut();
		expect(signals.every((s) => s.aborted)).toBe(true);

		restablecerModelContext();
	});

	test("search_events consulta el puerto de eventos", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("search_events")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		await herramienta.call({ query: "concierto" });
		expect(repositorio.searchEvents).toHaveBeenCalledWith({
			query: "concierto",
		});

		restablecerModelContext();
	});

	test("search_events devuelve un error legible si la entrada no valida el esquema de dominio", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("search_events")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = (await settleCall(herramienta, { query: 42 })) as {
			error?: string;
		};
		expect(resultado).toEqual({ error: expect.any(String) });
		expect(resultado.error).toMatch(/query/i);
		expect(
			(resultado.error ?? "").replace(/query/i, "").trim().length,
		).toBeGreaterThan(0);
		expect(repositorio.searchEvents).not.toHaveBeenCalled();

		restablecerModelContext();
	});

	test("search_events trata cadenas vacías y etiquetas vacías como ausentes", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("search_events")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const sinEtiquetas = await settleCall(herramienta, {
			query: "",
			from: "",
			to: "",
			tags: [],
		});
		expect(sinEtiquetas).toEqual([]);

		const conEtiquetaVacia = await settleCall(herramienta, {
			query: "",
			from: "",
			to: "",
			tags: [""],
		});
		expect(conEtiquetaVacia).toEqual([]);

		expect(repositorio.searchEvents).toHaveBeenCalledTimes(2);
		for (const peticion of repositorio.peticiones as Array<{
			query?: unknown;
			from?: unknown;
			to?: unknown;
			tags?: unknown[];
		}>) {
			expect(peticion.query).toBeUndefined();
			expect(peticion.from).toBeUndefined();
			expect(peticion.to).toBeUndefined();
			expect(peticion.tags ?? []).toEqual([]);
		}

		restablecerModelContext();
	});

	test("search_events devuelve eventos sin uids ni correos", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		repositorio.setSearchResult([
			{
				id: MARKER_ID_EVENTO,
				titulo: "Concierto",
				userId: MARKER_UID,
				memberIds: [MARKER_UID, MARKER_UID_MIEMBRO],
				email: MARKER_CORREO,
			},
		]);
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("search_events")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = (await herramienta.call({
			query: "concierto",
		})) as unknown as Array<{
			id?: string;
			userId?: string;
			memberIds?: unknown;
			email?: unknown;
		}>;
		expect(resultado).toHaveLength(1);
		expect(resultado[0]?.id).toBe(MARKER_ID_EVENTO);
		expect(resultado[0]?.userId).toBeUndefined();
		expect(resultado[0]?.memberIds).toBeUndefined();
		expect(resultado[0]?.email).toBeUndefined();

		restablecerModelContext();
	});

	test("get_event consulta el puerto de eventos", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("get_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		await herramienta.call({ id: MARKER_ID_EVENTO });
		expect(repositorio.getEvent).toHaveBeenCalledWith(MARKER_ID_EVENTO);

		restablecerModelContext();
	});

	test("get_event devuelve un error legible si la entrada no valida el esquema de dominio", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("get_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = (await settleCall(herramienta, { id: 42 })) as {
			error?: string;
		};
		expect(resultado).toEqual({ error: expect.any(String) });
		expect(resultado.error).toMatch(/id/i);
		expect(
			(resultado.error ?? "").replace(/id/i, "").trim().length,
		).toBeGreaterThan(0);
		expect(repositorio.getEvent).not.toHaveBeenCalled();

		restablecerModelContext();
	});

	test("get_event con id vacío devuelve el mismo error legible que sin id y no consulta el listado", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("get_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const conVacio = (await settleCall(herramienta, { id: "" })) as {
			error?: string;
		};
		expect(conVacio).toEqual({ error: expect.any(String) });

		const sinId = (await settleCall(herramienta, {})) as { error?: string };
		expect(sinId).toEqual({ error: expect.any(String) });

		expect(conVacio).toEqual(sinId);
		expect(conVacio.error).toMatch(/id/i);
		expect(repositorio.getEvent).not.toHaveBeenCalled();
		expect(repositorio.searchEvents).not.toHaveBeenCalled();

		restablecerModelContext();
	});

	test("get_event devuelve el evento sin uid ni correo", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		repositorio.setGetResult({
			id: MARKER_ID_EVENTO,
			titulo: "Concierto",
			userId: MARKER_UID,
			memberIds: [MARKER_UID],
			email: MARKER_CORREO,
		});
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("get_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = (await herramienta.call({
			id: MARKER_ID_EVENTO,
		})) as unknown as {
			id?: string;
			userId?: string;
			memberIds?: unknown;
			email?: unknown;
		};
		expect(resultado?.id).toBe(MARKER_ID_EVENTO);
		expect(resultado?.userId).toBeUndefined();
		expect(resultado?.memberIds).toBeUndefined();
		expect(resultado?.email).toBeUndefined();

		restablecerModelContext();
	});

	test("get_event devuelve null cuando el evento no existe", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		repositorio.setGetResult(null);
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const herramienta = modelo.registradas.get("get_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = await herramienta.call({ id: MARKER_ID_INEXISTENTE });
		expect(resultado).toBeNull();

		restablecerModelContext();
	});

	test("un fallo inesperado del repositorio sigue rechazando la llamada", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();
		const buscar = modelo.registradas.get("search_events")?.tool;
		const obtener = modelo.registradas.get("get_event")?.tool;
		expect(buscar).toBeDefined();
		expect(obtener).toBeDefined();
		if (!buscar || !obtener) return;

		repositorio.searchEvents.mockRejectedValueOnce(
			new Error("MARKER_READ_FAILURE_HU1466"),
		);
		await expect(buscar.call({ query: "concierto" })).rejects.toThrow(
			"MARKER_READ_FAILURE_HU1466",
		);

		repositorio.getEvent.mockRejectedValueOnce(
			new Error("MARKER_GET_FAILURE_HU1466"),
		);
		await expect(obtener.call({ id: MARKER_ID_EVENTO })).rejects.toThrow(
			"MARKER_GET_FAILURE_HU1466",
		);

		restablecerModelContext();
	});

	test("search_events and get_event descriptions explain undated plans and date filter behaviour", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();

		const searchTool = modelo.registradas.get("search_events")?.tool;
		const getTool = modelo.registradas.get("get_event")?.tool;
		expect(searchTool).toBeDefined();
		expect(getTool).toBeDefined();
		if (!searchTool || !getTool) return;

		const undatedPattern =
			/without\s+(?:a\s+)?dates?|no\s+dates?|undated|may\s+(?:not\s+have|have\s+no|lack)\s+(?:a\s+)?dates?/i;
		const notExcludedPattern =
			/not\s+exclud|never\s+exclud|still\s+(?:includ|return|match)|includ(?:ed|es)|kept|remain/i;

		expect(searchTool.description).toMatch(undatedPattern);
		expect(searchTool.description).toMatch(notExcludedPattern);
		expect(getTool.description).toMatch(undatedPattern);

		restablecerModelContext();
	});

	test("search_events and get_event return timeZone, zoned timestamps, shifts and closedDays", async () => {
		const modulo = await loadRegister();
		expect(modulo.registerWebMcp).toBeDefined();
		if (!modulo.registerWebMcp) return;

		const modelo = fakeModelContext();
		instalarModelContext(modelo);
		const repositorio = fakeEventRepository();
		const stored = {
			id: MARKER_ID_EVENTO,
			title: "Exhibition",
			allDay: false,
			timeZone: "Europe/Madrid",
			startDate: new Date("2027-01-02T17:00:00.000Z"),
			endDate: new Date("2027-01-02T19:00:00.000Z"),
			shifts: [
				{
					startDate: new Date(2027, 0, 2),
					endDate: new Date(2027, 0, 31),
					weekdays: [1, 2, 3, 4, 5],
					opens: "10:00",
					closes: "18:00",
				},
			],
			closedDays: [new Date(2027, 0, 6)],
			userId: MARKER_UID,
			updatedBy: MARKER_UID,
			memberIds: [MARKER_UID, MARKER_UID_MIEMBRO],
			roles: { [MARKER_UID_MIEMBRO]: "viewer" },
			imageUrl: "https://example.com/MARKER_COVER_HU1468.jpg",
			tags: [],
			isPublic: false,
		};
		repositorio.setSearchResult([stored]);
		repositorio.setGetResult(stored);

		const { signIn } = modulo.registerWebMcp({ eventRepository: repositorio });
		signIn();

		const searchTool = modelo.registradas.get("search_events")?.tool;
		const getTool = modelo.registradas.get("get_event")?.tool;
		expect(searchTool).toBeDefined();
		expect(getTool).toBeDefined();
		if (!searchTool || !getTool) return;

		const expected = {
			timeZone: "Europe/Madrid",
			startDate: "2027-01-02T18:00:00+01:00",
			endDate: "2027-01-02T20:00:00+01:00",
			shifts: [
				{
					startDate: "2027-01-02",
					endDate: "2027-01-31",
					weekdays: [1, 2, 3, 4, 5],
					opens: "10:00",
					closes: "18:00",
				},
			],
			closedDays: ["2027-01-06"],
		};

		const searchResult = (await searchTool.call({})) as Array<
			Record<string, unknown>
		>;
		expect(searchResult[0]).toMatchObject(expected);
		expect(searchResult[0]?.["roles"]).toBeUndefined();
		expect(searchResult[0]?.["imageUrl"]).toBeUndefined();

		const getResult = (await getTool.call({
			id: MARKER_ID_EVENTO,
		})) as Record<string, unknown>;
		expect(getResult).toMatchObject(expected);
		expect(getResult["roles"]).toBeUndefined();
		expect(getResult["imageUrl"]).toBeUndefined();

		restablecerModelContext();
	});
});
