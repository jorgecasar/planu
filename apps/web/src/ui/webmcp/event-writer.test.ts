import { afterEach, describe, expect, test, vi } from "vitest";

/**
 * Loaded dynamically: the module does not exist until the coder builds it.
 * `@vite-ignore` stops Vite from trying to resolve it while transforming, and
 * concatenating the specifier is not a static literal, so this test file is
 * collected even when the module is missing. The import happens inside the
 * body of each test, never at the top level, and there is no top-level await.
 */
const EVENT_WRITER_MODULE = "./" + "event-writer.js";

/** Sentinel values the tests look for (and expect to see stripped). */
const MARKER_UID = "MARKER_UID_HU1103";
const MARKER_ID_EVENTO = "MARKER_ID_EVENTO_HU1103";
const MARKER_CORREO = "MARKER_CORREO_HU1103@example.com";

interface WebMcpTool {
	name: string;
	description: string;
	inputSchema: unknown;
	annotations: {
		consequentialHint: boolean;
		readOnlyHint?: boolean;
		untrustedContentHint?: boolean;
	};
	call: (input: unknown) => Promise<unknown>;
}

interface EventWriterModule {
	registerWebMcpWrite?: (options: {
		eventRepository: EventRepository;
		analytics: Analytics;
		ownerUid: string;
		isFirstEvent: () => boolean;
	}) => {
		signIn: () => void;
		signOut: () => void;
	};
}

interface EventRepository {
	create: (values: unknown, ownerUid: unknown) => Promise<{ id: string }>;
}

interface Analytics {
	trackFirstEventCreated: () => void;
}

async function loadEventWriter(): Promise<EventWriterModule> {
	try {
		return (await import(
			/* @vite-ignore */ EVENT_WRITER_MODULE
		)) as EventWriterModule;
	} catch {
		// The module does not exist before the implementation.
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
	const create = vi.fn(async (_values: unknown, _ownerUid: unknown) =>
		Promise.resolve({ id: MARKER_ID_EVENTO }),
	);
	return { create };
}

function fakeAnalytics() {
	return {
		trackFirstEventCreated: vi.fn(),
	};
}

function installModelContext(valor: unknown): void {
	(document as unknown as { modelContext?: unknown }).modelContext = valor;
}

function restoreModelContext(): void {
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
	restoreModelContext();
	document.body.replaceChildren();
});

test("the module loads and exports registerWebMcpWrite", async () => {
	await expect(
		import(/* @vite-ignore */ EVENT_WRITER_MODULE),
	).resolves.toHaveProperty("registerWebMcpWrite");
});

test("without document.modelContext nothing is registered and nothing throws", async () => {
	const modulo = await loadEventWriter();
	expect(modulo.registerWebMcpWrite).toBeDefined();
	if (!modulo.registerWebMcpWrite) return;

	const modelo = fakeModelContext();
	const repositorio = fakeEventRepository();
	const analytics = fakeAnalytics();
	const { signIn, signOut } = modulo.registerWebMcpWrite({
		eventRepository: repositorio,
		analytics,
		ownerUid: MARKER_UID,
		isFirstEvent: () => false,
	});
	expect(() => signIn()).not.toThrow();
	expect(() => signOut()).not.toThrow();
	expect(modelo.registerTool).not.toHaveBeenCalled();
});

describe("with document.modelContext", () => {
	test("it registers create_event when signing in", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();

		expect(modelo.registerTool).toHaveBeenCalledTimes(1);
		expect([...modelo.registradas.keys()]).toEqual(["create_event"]);

		restoreModelContext();
	});

	test("the tool is annotated as a consequential action", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();

		const herramienta = modelo.registradas.get("create_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;
		expect(herramienta.annotations.consequentialHint).toBe(true);
		expect(herramienta.annotations.readOnlyHint).not.toBe(true);
		expect(herramienta.annotations.untrustedContentHint).not.toBe(true);

		restoreModelContext();
	});

	test("it aborts the signals when signing out", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn, signOut } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();
		const signals = [...modelo.registradas.values()].map(
			(entrada) => entrada.signal,
		);
		expect(signals.every((s) => !s.aborted)).toBe(true);

		signOut();
		expect(signals.every((s) => s.aborted)).toBe(true);

		restoreModelContext();
	});

	test("create_event writes a private event in the creator's name and returns its id", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();
		const herramienta = modelo.registradas.get("create_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = await herramienta.call({
			title: "Concierto de verano",
		});

		expect(repositorio.create).toHaveBeenCalledWith(
			expect.objectContaining({ title: "Concierto de verano" }),
			MARKER_UID,
		);
		expect(analytics.trackFirstEventCreated).not.toHaveBeenCalled();
		expect(resultado).toEqual({ id: MARKER_ID_EVENTO });

		restoreModelContext();
	});

	test("create_event returns a readable error for invalid input without throwing or writing", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();
		const herramienta = modelo.registradas.get("create_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const badTitle = (await settleCall(herramienta, { title: "ab" })) as {
			error?: string;
		};
		expect(badTitle).toEqual({ error: expect.any(String) });
		expect(badTitle.error).toMatch(/title/i);
		expect(
			(badTitle.error ?? "").replace(/title/i, "").trim().length,
		).toBeGreaterThan(0);

		const badDate = (await settleCall(herramienta, {
			title: "Concierto",
			startDate: "15-01-2027",
		})) as { error?: string };
		expect(badDate).toEqual({ error: expect.any(String) });
		expect(badDate.error).toMatch(/startDate/i);
		expect(
			(badDate.error ?? "").replace(/startDate/i, "").trim().length,
		).toBeGreaterThan(0);

		expect(repositorio.create).not.toHaveBeenCalled();

		restoreModelContext();
	});

	test("create_event treats empty date and time strings as absent", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();
		const herramienta = modelo.registradas.get("create_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = await settleCall(herramienta, {
			title: "Concierto de verano",
			startDate: "",
			startTime: "",
			endDate: "",
			endTime: "",
		});
		expect(resultado).toEqual({ id: MARKER_ID_EVENTO });
		expect(repositorio.create).toHaveBeenCalledWith(
			expect.objectContaining({
				title: "Concierto de verano",
				startDate: null,
				endDate: null,
			}),
			MARKER_UID,
		);

		restoreModelContext();
	});

	test("create_event rejects on an unexpected repository failure", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();
		const herramienta = modelo.registradas.get("create_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		repositorio.create.mockRejectedValueOnce(
			new Error("MARKER_WRITE_FAILURE_HU1466"),
		);

		await expect(
			herramienta.call({ title: "Concierto de verano" }),
		).rejects.toThrow("MARKER_WRITE_FAILURE_HU1466");

		restoreModelContext();
	});

	test("create_event returns a response without emails or uids", async () => {
		const modulo = await loadEventWriter();
		expect(modulo.registerWebMcpWrite).toBeDefined();
		if (!modulo.registerWebMcpWrite) return;

		const modelo = fakeModelContext();
		installModelContext(modelo);
		const repositorio = fakeEventRepository();
		const analytics = fakeAnalytics();
		const { signIn } = modulo.registerWebMcpWrite({
			eventRepository: repositorio,
			analytics,
			ownerUid: MARKER_UID,
			isFirstEvent: () => false,
		});
		signIn();
		const herramienta = modelo.registradas.get("create_event")?.tool;
		expect(herramienta).toBeDefined();
		if (!herramienta) return;

		const resultado = (await herramienta.call({
			title: "Concierto",
			userId: MARKER_UID,
			email: MARKER_CORREO,
		})) as unknown as { id?: string; userId?: unknown; email?: unknown };

		expect(resultado).toEqual({ id: MARKER_ID_EVENTO });
		expect(resultado.userId).toBeUndefined();
		expect(resultado.email).toBeUndefined();

		restoreModelContext();
	});
});
