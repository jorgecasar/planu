import type { Firestore } from "firebase/firestore";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { eventSchema, type PlanuEvent } from "../../domain/event.js";

// Same pattern as `analytics-adapter.test.ts`: mock the SDK functions this
// adapter calls, so `toContent()`'s field mapping and `create()`/`update()`'s
// document shape are tested without an emulator — the whole point of moving
// this logic behind a port.

const addDocMock = vi.fn();
const arrayRemoveMock = vi.fn((uid: string) => ({ arrayRemove: uid }));
const collectionMock = vi.fn((_db: unknown, name: string) => ({ path: name }));
const deleteDocMock = vi.fn();
const deleteFieldMock = vi.fn(() => "DELETE_FIELD");
const docMock = vi.fn((_db: unknown, name?: string, id?: string) =>
	id === undefined
		? { path: `${name}/new-id`, id: "new-id" }
		: { path: `${name}/${id}` },
);
const getCountFromServerMock = vi.fn();
const getDocsMock = vi.fn();
const queryMock = vi.fn((source: unknown, ...clauses: unknown[]) => ({
	source,
	clauses,
}));
const serverTimestampMock = vi.fn(() => "SERVER_TIMESTAMP");
const setDocMock = vi.fn();
const updateDocMock = vi.fn();
const whereMock = vi.fn((field: string, op: string, value: unknown) => ({
	field,
	op,
	value,
}));
const fromDateMock = vi.fn((date: Date) => ({ toDate: () => date }));
const getDocMock = vi.fn(async () => ({
	data: () => ({ userId: "owner-1" }) as Record<string, unknown> | undefined,
}));
// ADR 0020: the counter moves in a transaction that reads it and writes it
// together with the event, so two quick writes do not read the same value.
const tx = {
	get: vi.fn((_ref: unknown) => getDocMock()),
	set: vi.fn(),
	delete: vi.fn(),
};
const runTransactionMock = vi.fn(
	async (_db: unknown, update: (t: typeof tx) => Promise<unknown>) =>
		update(tx),
);
const batch = {
	update: vi.fn(),
	set: vi.fn(),
	delete: vi.fn(),
	commit: vi.fn(),
};

vi.mock("firebase/firestore", () => ({
	addDoc: addDocMock,
	arrayRemove: arrayRemoveMock,
	collection: collectionMock,
	deleteDoc: deleteDocMock,
	deleteField: deleteFieldMock,
	doc: docMock,
	getCountFromServer: getCountFromServerMock,
	getDoc: getDocMock,
	getDocs: getDocsMock,
	query: queryMock,
	runTransaction: runTransactionMock,
	serverTimestamp: serverTimestampMock,
	setDoc: setDocMock,
	Timestamp: { fromDate: fromDateMock },
	updateDoc: updateDocMock,
	where: whereMock,
	writeBatch: () => batch,
}));

const { FirebaseEventRepository, toContent } = await import(
	"./event-repository.js"
);

const BASE_VALUES: PlanuEvent = {
	title: "Cena",
	description: undefined,
	location: undefined,
	startDate: null,
	endDate: null,
	allDay: true,
	isPublic: false,
	imageUrl: undefined,
	userId: "abc",
	memberIds: [],
	roles: {},
	tags: [],
};

describe("toContent", () => {
	test("los campos de texto opcionales se guardan como cadena vacía, no null", () => {
		const content = toContent(BASE_VALUES);

		expect(content.description).toBe("");
		expect(content.location).toBe("");
		expect(content.imageUrl).toBe("");
		expect(content.infoUrl).toBe("");
	});

	test("guarda el enlace de más información", () => {
		const content = toContent({
			...BASE_VALUES,
			infoUrl: "https://example.com/info",
		});

		expect(content.infoUrl).toBe("https://example.com/info");
	});

	test("sin fechas, startDate y endDate se guardan como null", () => {
		const content = toContent(BASE_VALUES);

		expect(content.startDate).toBeNull();
		expect(content.endDate).toBeNull();
		expect(fromDateMock).not.toHaveBeenCalled();
	});

	test("con fechas, pasan por Timestamp.fromDate", () => {
		const start = new Date(2026, 6, 4, 19, 30);
		const end = new Date(2026, 6, 4, 23, 0);

		const content = toContent({
			...BASE_VALUES,
			startDate: start,
			endDate: end,
		});

		expect(fromDateMock).toHaveBeenCalledWith(start);
		expect(fromDateMock).toHaveBeenCalledWith(end);
		expect(content.startDate).toEqual({ toDate: expect.any(Function) });
	});

	test("allDay y tags pasan sin transformar", () => {
		const content = toContent({
			...BASE_VALUES,
			allDay: false,
			tags: ["cine"],
		});

		expect(content.allDay).toBe(false);
		expect(content.tags).toEqual(["cine"]);
	});

	test("isPublic sólo se escribe cuando es true", () => {
		expect(toContent(BASE_VALUES)).not.toHaveProperty("isPublic");
		expect(toContent({ ...BASE_VALUES, isPublic: true }).isPublic).toBe(true);
	});

	test("un evento parseado sin isPublic recibe false por defecto y toContent sigue sin escribir el campo", () => {
		const parsed = eventSchema().parse({
			title: "Cena",
			memberIds: ["owner-1"],
			roles: {},
		});
		const content = toContent(parsed);

		expect(parsed.isPublic).toBe(false);
		expect(content).not.toHaveProperty("isPublic");
		expect("isPublic" in content).toBe(false);
	});

	test("kind, plannedAt y plannedDurationMin sólo se escriben cuando están definidos", () => {
		fromDateMock.mockClear();
		const emptyContent = toContent(BASE_VALUES);
		expect(emptyContent).not.toHaveProperty("kind");
		expect(emptyContent).not.toHaveProperty("plannedAt");
		expect(emptyContent).not.toHaveProperty("plannedDurationMin");

		const nullPlanContent = toContent({ ...BASE_VALUES, plannedAt: null });
		expect(nullPlanContent).not.toHaveProperty("plannedAt");
		expect(fromDateMock).not.toHaveBeenCalled();

		const plannedAt = new Date(2026, 6, 8, 18, 30);
		const plannedContent = toContent({
			...BASE_VALUES,
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			kind: "window",
			plannedAt,
			plannedDurationMin: 90,
		});
		expect(fromDateMock).toHaveBeenCalledWith(plannedAt);
		expect(plannedContent).toMatchObject({
			kind: "window",
			plannedAt: { toDate: expect.any(Function) },
			plannedDurationMin: 90,
		});
	});

	test("en multiDay sin plan toContent escribe kind y omite plannedAt y plannedDurationMin", () => {
		fromDateMock.mockClear();
		const content = toContent({
			...BASE_VALUES,
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			kind: "multiDay",
		});

		expect(content).toMatchObject({ kind: "multiDay" });
		expect(content).not.toHaveProperty("plannedAt");
		expect(content).not.toHaveProperty("plannedDurationMin");
	});

	test("shifts y closedDays se omiten si faltan o están vacíos, y convierten sus fechas con Timestamp.fromDate", () => {
		fromDateMock.mockClear();
		const absent = toContent(BASE_VALUES);
		expect(absent).not.toHaveProperty("shifts");
		expect(absent).not.toHaveProperty("closedDays");
		expect("shifts" in absent).toBe(false);
		expect("closedDays" in absent).toBe(false);

		const empty = toContent({
			...BASE_VALUES,
			shifts: [],
			closedDays: [],
		} as PlanuEvent);
		expect(empty).not.toHaveProperty("shifts");
		expect(empty).not.toHaveProperty("closedDays");
		expect(fromDateMock).not.toHaveBeenCalled();

		const shiftStart = new Date(2027, 0, 4);
		const shiftEnd = new Date(2027, 0, 15);
		const closedOne = new Date(2027, 0, 6);
		const closedTwo = new Date(2027, 0, 11);
		const withHours = toContent({
			...BASE_VALUES,
			kind: "window",
			shifts: [
				{
					startDate: shiftStart,
					endDate: shiftEnd,
					weekdays: [1, 3, 5],
					opens: "10:00",
					closes: "14:00",
				},
			],
			closedDays: [closedOne, closedTwo],
		} as PlanuEvent) as Record<string, unknown>;

		expect(fromDateMock).toHaveBeenCalledWith(shiftStart);
		expect(fromDateMock).toHaveBeenCalledWith(shiftEnd);
		expect(fromDateMock).toHaveBeenCalledWith(closedOne);
		expect(fromDateMock).toHaveBeenCalledWith(closedTwo);

		const writtenShifts = withHours["shifts"] as Array<{
			startDate: { toDate: () => Date };
			endDate: { toDate: () => Date };
			weekdays: number[];
			opens: string;
			closes: string;
		}>;
		const writtenClosed = withHours["closedDays"] as Array<{
			toDate: () => Date;
		}>;
		expect(writtenShifts).toHaveLength(1);
		expect(writtenShifts[0]?.startDate.toDate()).toEqual(shiftStart);
		expect(writtenShifts[0]?.endDate.toDate()).toEqual(shiftEnd);
		expect(writtenShifts[0]).toMatchObject({
			weekdays: [1, 3, 5],
			opens: "10:00",
			closes: "14:00",
		});
		expect(writtenClosed.map((ts) => ts.toDate())).toEqual([
			closedOne,
			closedTwo,
		]);
	});
});

describe("FirebaseEventRepository", () => {
	const repository = new FirebaseEventRepository({} as Firestore);

	beforeEach(() => {
		addDocMock.mockReset().mockResolvedValue({ id: "new-id" });
		batch.set.mockClear();
		batch.commit.mockReset().mockResolvedValue(undefined);
		tx.get.mockClear();
		tx.set.mockClear();
		tx.delete.mockClear();
		runTransactionMock.mockClear();
		// No counter yet (no `events` field): a first event.
		getDocMock
			.mockReset()
			.mockResolvedValue({ data: () => ({ userId: "owner-1" }) });
		getCountFromServerMock.mockReset();
		setDocMock.mockReset().mockResolvedValue(undefined);
		deleteDocMock.mockReset().mockResolvedValue(undefined);
		updateDocMock.mockReset().mockResolvedValue(undefined);
		arrayRemoveMock.mockClear();
		deleteFieldMock.mockClear();
		queryMock.mockClear();
		whereMock.mockClear();
		collectionMock.mockClear();
	});

	test("create() escribe sin contar antes: ni getCountFromServer ni query (GH-94)", async () => {
		// The first-event signal comes from the listing the view already has
		// loaded; an aggregation here was a serial, billed round trip per save.
		const created = await repository.create(BASE_VALUES, "owner-1");

		expect(getCountFromServerMock).not.toHaveBeenCalled();
		expect(queryMock).not.toHaveBeenCalled();
		expect(runTransactionMock).toHaveBeenCalledOnce();
		expect(created).toEqual({ id: "new-id" });
	});

	test("create() escribe al dueño como único miembro, sin invitados", async () => {
		await repository.create(BASE_VALUES, "owner-1");

		expect(tx.set).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				userId: "owner-1",
				memberIds: ["owner-1"],
				roles: {},
				createdAt: "SERVER_TIMESTAMP",
			}),
		);
	});

	test("create() lee y sube el contador del dueño en una transacción (ADR 0020)", async () => {
		getDocMock.mockResolvedValue({ data: () => ({ events: 7 }) });

		await repository.create(BASE_VALUES, "owner-1");

		expect(tx.get).toHaveBeenCalledWith({ path: "userQuotas/owner-1" });
		expect(tx.set).toHaveBeenCalledWith(
			{ path: "userQuotas/owner-1" },
			{ events: 8, lastEventId: "new-id" },
		);
		expect(runTransactionMock).toHaveBeenCalledOnce();
	});

	test("create() de un evento privado no escribe la clave isPublic; uno público escribe isPublic: true", async () => {
		await repository.create(BASE_VALUES, "owner-1");

		const [, privateDoc] = tx.set.mock.calls[0] as [
			unknown,
			Record<string, unknown>,
		];
		expect(privateDoc).not.toHaveProperty("isPublic");
		expect("isPublic" in privateDoc).toBe(false);

		tx.set.mockClear();
		await repository.create({ ...BASE_VALUES, isPublic: true }, "owner-1");

		const [, publicDoc] = tx.set.mock.calls[0] as [
			unknown,
			Record<string, unknown>,
		];
		expect(publicDoc["isPublic"]).toBe(true);
	});

	test("create() omite kind y plan cuando faltan y los escribe cuando están definidos", async () => {
		fromDateMock.mockClear();
		await repository.create(BASE_VALUES, "owner-1");

		const [, withoutPlan] = tx.set.mock.calls[0] as [
			unknown,
			Record<string, unknown>,
		];
		expect(withoutPlan).not.toHaveProperty("kind");
		expect(withoutPlan).not.toHaveProperty("plannedAt");
		expect(withoutPlan).not.toHaveProperty("plannedDurationMin");

		tx.set.mockClear();
		fromDateMock.mockClear();
		const plannedAt = new Date(2026, 6, 8, 18, 30);
		await repository.create(
			{
				...BASE_VALUES,
				startDate: new Date(2026, 6, 7),
				endDate: new Date(2026, 6, 10),
				kind: "window",
				plannedAt,
				plannedDurationMin: 90,
			},
			"owner-1",
		);

		const [, withPlan] = tx.set.mock.calls[0] as [
			unknown,
			Record<string, unknown>,
		];
		expect(fromDateMock).toHaveBeenCalledWith(plannedAt);
		expect(withPlan).toMatchObject({
			kind: "window",
			plannedAt: { toDate: expect.any(Function) },
			plannedDurationMin: 90,
		});
	});

	test("update() no toca userId, memberIds ni roles: sólo contenido, con merge", async () => {
		await repository.update("event-1", { ...BASE_VALUES, title: "Editado" });

		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ title: "Editado" }),
			{ merge: true },
		);
		const [, written] = setDocMock.mock.calls[0] as [unknown, object];
		expect(written).not.toHaveProperty("userId");
		expect(written).not.toHaveProperty("memberIds");
		expect(written).not.toHaveProperty("roles");
	});

	test("update() escribe isPublic: true cuando es público y deleteField() cuando es privado", async () => {
		await repository.update("event-1", { ...BASE_VALUES, isPublic: true });

		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ isPublic: true }),
			{ merge: true },
		);

		setDocMock.mockClear();
		deleteFieldMock.mockClear();

		await repository.update("event-1", { ...BASE_VALUES, isPublic: false });

		expect(deleteFieldMock).toHaveBeenCalled();
		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ isPublic: "DELETE_FIELD" }),
			{ merge: true },
		);
	});

	test("update() escribe kind y plan cuando están definidos y usa deleteField() al borrarlos", async () => {
		fromDateMock.mockClear();
		const plannedAt = new Date(2026, 6, 8, 18, 30);
		await repository.update("event-1", {
			...BASE_VALUES,
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			kind: "window",
			plannedAt,
			plannedDurationMin: 90,
		});

		expect(fromDateMock).toHaveBeenCalledWith(plannedAt);
		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				kind: "window",
				plannedAt: { toDate: expect.any(Function) },
				plannedDurationMin: 90,
			}),
			{ merge: true },
		);

		setDocMock.mockClear();
		deleteFieldMock.mockClear();

		await repository.update("event-1", {
			...BASE_VALUES,
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			kind: "multiDay",
			plannedAt: null,
		});

		expect(deleteFieldMock).toHaveBeenCalled();
		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				kind: "multiDay",
				plannedAt: "DELETE_FIELD",
				plannedDurationMin: "DELETE_FIELD",
			}),
			{ merge: true },
		);

		setDocMock.mockClear();
		deleteFieldMock.mockClear();

		await repository.update("event-1", {
			...BASE_VALUES,
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 7),
		});

		expect(deleteFieldMock).toHaveBeenCalled();
		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				kind: "DELETE_FIELD",
				plannedAt: "DELETE_FIELD",
				plannedDurationMin: "DELETE_FIELD",
			}),
			{ merge: true },
		);
	});

	test("create() omite shifts y closedDays cuando faltan o están vacíos, y los guarda cuando hay datos", async () => {
		fromDateMock.mockClear();
		await repository.create(
			{ ...BASE_VALUES, shifts: [], closedDays: [] } as PlanuEvent,
			"owner-1",
		);

		const [, withoutHours] = tx.set.mock.calls[0] as [
			unknown,
			Record<string, unknown>,
		];
		expect(withoutHours).not.toHaveProperty("shifts");
		expect(withoutHours).not.toHaveProperty("closedDays");

		tx.set.mockClear();
		fromDateMock.mockClear();
		const shiftStart = new Date(2027, 0, 4);
		const shiftEnd = new Date(2027, 0, 15);
		const closedDay = new Date(2027, 0, 6);
		await repository.create(
			{
				...BASE_VALUES,
				startDate: shiftStart,
				endDate: shiftEnd,
				kind: "window",
				shifts: [
					{
						startDate: shiftStart,
						endDate: shiftEnd,
						weekdays: [1, 3, 5],
						opens: "10:00",
						closes: "14:00",
					},
				],
				closedDays: [closedDay],
			} as PlanuEvent,
			"owner-1",
		);

		const [, withHours] = tx.set.mock.calls[0] as [
			unknown,
			Record<string, unknown>,
		];
		expect(fromDateMock).toHaveBeenCalledWith(closedDay);
		expect(withHours["shifts"]).toEqual([
			{
				startDate: { toDate: expect.any(Function) },
				endDate: { toDate: expect.any(Function) },
				weekdays: [1, 3, 5],
				opens: "10:00",
				closes: "14:00",
			},
		]);
		expect(withHours["closedDays"]).toEqual([{ toDate: expect.any(Function) }]);
	});

	test("update() guarda shifts y closedDays y usa deleteField() al vaciarlos o pasar a multiDay", async () => {
		fromDateMock.mockClear();
		const shiftStart = new Date(2027, 0, 4);
		const shiftEnd = new Date(2027, 0, 15);
		const closedDay = new Date(2027, 0, 6);
		const sampleShift = {
			startDate: shiftStart,
			endDate: shiftEnd,
			weekdays: [1, 3, 5],
			opens: "10:00",
			closes: "14:00",
		};

		await repository.update("event-1", {
			...BASE_VALUES,
			startDate: shiftStart,
			endDate: shiftEnd,
			kind: "window",
			shifts: [sampleShift],
			closedDays: [closedDay],
		} as PlanuEvent);

		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				shifts: [
					{
						startDate: { toDate: expect.any(Function) },
						endDate: { toDate: expect.any(Function) },
						weekdays: [1, 3, 5],
						opens: "10:00",
						closes: "14:00",
					},
				],
				closedDays: [{ toDate: expect.any(Function) }],
			}),
			{ merge: true },
		);

		// Clearing closedDays while keeping shifts deletes only closedDays.
		setDocMock.mockClear();
		deleteFieldMock.mockClear();
		await repository.update("event-1", {
			...BASE_VALUES,
			startDate: shiftStart,
			endDate: shiftEnd,
			kind: "window",
			shifts: [sampleShift],
			closedDays: [],
		} as PlanuEvent);

		expect(deleteFieldMock).toHaveBeenCalled();
		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				shifts: [expect.objectContaining({ opens: "10:00", closes: "14:00" })],
				closedDays: "DELETE_FIELD",
			}),
			{ merge: true },
		);

		// Clearing shifts with empty arrays deletes both fields.
		setDocMock.mockClear();
		deleteFieldMock.mockClear();
		await repository.update("event-1", {
			...BASE_VALUES,
			startDate: shiftStart,
			endDate: shiftEnd,
			kind: "window",
			shifts: [],
			closedDays: [],
		} as PlanuEvent);

		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				shifts: "DELETE_FIELD",
				closedDays: "DELETE_FIELD",
			}),
			{ merge: true },
		);

		// Switching to multiDay without hours deletes both fields in the same write (ADR 0041).
		setDocMock.mockClear();
		deleteFieldMock.mockClear();
		await repository.update("event-1", {
			...BASE_VALUES,
			startDate: shiftStart,
			endDate: shiftEnd,
			kind: "multiDay",
		});

		expect(setDocMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				kind: "multiDay",
				shifts: "DELETE_FIELD",
				closedDays: "DELETE_FIELD",
			}),
			{ merge: true },
		);
	});

	test("update() sin red no espera al servidor: el cambio ya está en el dispositivo", async () => {
		// Offline, Firestore's promise only settles when the server confirms,
		// so waiting for it would leave the editor on "Saving" until the
		// connection came back.
		setDocMock.mockReturnValueOnce(new Promise(() => {}));
		const offline = new FirebaseEventRepository({} as Firestore, () => false);

		await expect(
			offline.update("event-1", { ...BASE_VALUES, title: "Editado" }),
		).resolves.toBeUndefined();
		expect(setDocMock).toHaveBeenCalled();
	});

	test("update() sin red no deja sin tratar un rechazo posterior del servidor", async () => {
		const unhandled = vi.fn();
		window.addEventListener("unhandledrejection", unhandled);
		setDocMock.mockReturnValueOnce(
			Promise.reject(new Error("permission-denied")),
		);
		const offline = new FirebaseEventRepository({} as Firestore, () => false);

		await offline.update("event-1", { ...BASE_VALUES, title: "Editado" });
		await new Promise((resolve) => setTimeout(resolve, 50));

		window.removeEventListener("unhandledrejection", unhandled);
		expect(unhandled).not.toHaveBeenCalled();
	});

	test("update() con una red que no responde tampoco espera para siempre", async () => {
		// `navigator.onLine` can say yes while nothing gets out (a Wi-Fi without
		// internet, a flaky connection): the change is stored on the device all
		// the same, so the editor stops waiting after a grace period.
		setDocMock.mockReturnValueOnce(new Promise(() => {}));
		const flaky = new FirebaseEventRepository({} as Firestore, () => true, 20);

		await expect(
			flaky.update("event-1", { ...BASE_VALUES, title: "Editado" }),
		).resolves.toBeUndefined();
	});

	test("update() con red espera la confirmación y propaga su fallo", async () => {
		setDocMock.mockRejectedValueOnce(new Error("permission-denied"));
		const online = new FirebaseEventRepository({} as Firestore, () => true);

		await expect(
			online.update("event-1", { ...BASE_VALUES, title: "Editado" }),
		).rejects.toThrow("permission-denied");
	});

	describe("delete()", () => {
		const rows = (count: number, prefix: string) => ({
			docs: Array.from({ length: count }, (_, i) => ({
				ref: { path: `${prefix}/${i}` },
			})),
		});

		beforeEach(() => {
			batch.delete.mockClear();
			batch.set.mockClear();
			batch.commit.mockReset().mockResolvedValue(undefined);
			getDocsMock.mockReset().mockResolvedValue({ docs: [] });
		});

		test("borra el documento del evento, sin tocar un contador a cero", async () => {
			await repository.delete("event-1", "owner-1");

			expect(tx.delete).toHaveBeenCalledWith({ path: "events/event-1" });
			expect(tx.set).not.toHaveBeenCalled();
		});

		test("con contador, borra y lo baja en uno en la misma transacción (ADR 0020)", async () => {
			getDocMock.mockResolvedValue({ data: () => ({ events: 3 }) });

			await repository.delete("event-1", "owner-1");

			expect(tx.delete).toHaveBeenCalledWith({ path: "events/event-1" });
			expect(tx.set).toHaveBeenCalledWith(
				expect.objectContaining({ path: "userQuotas/owner-1" }),
				{ events: 2, lastEventId: "event-1" },
			);
			expect(deleteDocMock).not.toHaveBeenCalled();
		});

		test("lista invitaciones y ofertas por invitedBy y eventId, después de borrar el evento", async () => {
			await repository.delete("event-1", "owner-1");

			const sources = queryMock.mock.calls.map(([source]) => source);
			expect(sources).toEqual([
				{ path: "eventInvites" },
				{ path: "eventInvitesByEmail" },
			]);
			for (const [, ...clauses] of queryMock.mock.calls) {
				expect(clauses).toEqual([
					{ field: "invitedBy", op: "==", value: "owner-1" },
					{ field: "eventId", op: "==", value: "event-1" },
				]);
			}
			expect(runTransactionMock.mock.invocationCallOrder[0]).toBeLessThan(
				getDocsMock.mock.invocationCallOrder[0] ?? 0,
			);
		});

		test("borra lo encontrado en lotes de 450, nunca en el lote del evento", async () => {
			getDocsMock
				.mockResolvedValueOnce(rows(451, "eventInvites"))
				.mockResolvedValueOnce(rows(0, "eventInvitesByEmail"));
			const sizes: number[] = [];
			batch.commit.mockImplementation(async () => {
				sizes.push(
					batch.delete.mock.calls.length - sizes.reduce((a, b) => a + b, 0),
				);
			});

			await repository.delete("event-1", "owner-1");

			expect(sizes).toEqual([450, 1]);
			expect(batch.delete).toHaveBeenCalledTimes(451);
		});

		test("sin nada que limpiar no abre ningún lote", async () => {
			await repository.delete("event-1", "owner-1");

			expect(batch.commit).not.toHaveBeenCalled();
		});

		test("si la limpieza falla, se registra y la promesa no se rechaza", async () => {
			const failure = new Error("denied");
			getDocsMock.mockRejectedValue(failure);
			const logged = vi.spyOn(console, "error").mockImplementation(() => {});

			await expect(
				repository.delete("event-1", "owner-1"),
			).resolves.toBeUndefined();

			expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
			logged.mockRestore();
		});

		test("limpia invitaciones y ofertas en paralelo usando Promise.allSettled", async () => {
			let releaseInvites: (value: ReturnType<typeof rows>) => void = () => {};
			const pendingInvites = new Promise<ReturnType<typeof rows>>((resolve) => {
				releaseInvites = resolve;
			});
			getDocsMock
				.mockReturnValueOnce(pendingInvites)
				.mockResolvedValueOnce(rows(1, "eventInvitesByEmail"));
			const allSettled = vi.spyOn(Promise, "allSettled");

			try {
				const deletion = repository.delete("event-1", "owner-1");
				await new Promise((resolve) => setTimeout(resolve, 0));

				// Both queries start concurrently and the second collection finishes
				// deleting before the first query settles.
				expect(allSettled).toHaveBeenCalled();
				expect(getDocsMock).toHaveBeenCalledTimes(2);
				expect(batch.delete).toHaveBeenCalledWith({
					path: "eventInvitesByEmail/0",
				});
				expect(batch.commit).toHaveBeenCalledTimes(1);

				releaseInvites(rows(1, "eventInvites"));
				await expect(deletion).resolves.toBeUndefined();

				expect(batch.delete).toHaveBeenCalledWith({ path: "eventInvites/0" });
				expect(batch.commit).toHaveBeenCalledTimes(2);
			} finally {
				releaseInvites(rows(0, "eventInvites"));
				allSettled.mockRestore();
			}
		});

		test("si fallan ambas colecciones, registra cada fallo y nunca rechaza", async () => {
			const invitesFailure = new Error("MARKER_INVITES_FAIL_HU869");
			const offersFailure = new Error("MARKER_OFFERS_FAIL_HU869");
			getDocsMock
				.mockRejectedValueOnce(invitesFailure)
				.mockRejectedValueOnce(offersFailure);
			const logged = vi.spyOn(console, "error").mockImplementation(() => {});
			const allSettled = vi.spyOn(Promise, "allSettled");

			try {
				await expect(
					repository.delete("event-1", "owner-1"),
				).resolves.toBeUndefined();

				expect(allSettled).toHaveBeenCalled();
				expect(logged).toHaveBeenCalledTimes(2);
				expect(logged).toHaveBeenCalledWith(expect.any(String), invitesFailure);
				expect(logged).toHaveBeenCalledWith(expect.any(String), offersFailure);
			} finally {
				logged.mockRestore();
				allSettled.mockRestore();
			}
		});

		test("si falla una colección, limpia la otra, registra el fallo y nunca rechaza", async () => {
			const invitesFailure = new Error("MARKER_PARTIAL_FAIL_HU869");
			getDocsMock
				.mockRejectedValueOnce(invitesFailure)
				.mockResolvedValueOnce(rows(1, "eventInvitesByEmail"));
			const logged = vi.spyOn(console, "error").mockImplementation(() => {});
			const allSettled = vi.spyOn(Promise, "allSettled");

			try {
				await expect(
					repository.delete("event-1", "owner-1"),
				).resolves.toBeUndefined();

				expect(allSettled).toHaveBeenCalled();
				expect(batch.delete).toHaveBeenCalledWith({
					path: "eventInvitesByEmail/0",
				});
				expect(batch.commit).toHaveBeenCalledTimes(1);
				expect(logged).toHaveBeenCalledTimes(1);
				expect(logged).toHaveBeenCalledWith(expect.any(String), invitesFailure);
			} finally {
				logged.mockRestore();
				allSettled.mockRestore();
			}
		});

		test("si falla el commit de un lote de limpieza, registra el fallo y nunca rechaza", async () => {
			const commitFailure = new Error("MARKER_COMMIT_FAIL_HU869");
			getDocsMock
				.mockResolvedValueOnce(rows(1, "eventInvites"))
				.mockResolvedValueOnce(rows(0, "eventInvitesByEmail"));
			batch.commit.mockRejectedValueOnce(commitFailure);
			const logged = vi.spyOn(console, "error").mockImplementation(() => {});
			const allSettled = vi.spyOn(Promise, "allSettled");

			try {
				await expect(
					repository.delete("event-1", "owner-1"),
				).resolves.toBeUndefined();

				expect(allSettled).toHaveBeenCalled();
				expect(logged).toHaveBeenCalledTimes(1);
				expect(logged).toHaveBeenCalledWith(expect.any(String), commitFailure);
			} finally {
				logged.mockRestore();
				allSettled.mockRestore();
			}
		});

		test("si falla el borrado del evento, se propaga y no se limpia nada", async () => {
			runTransactionMock.mockRejectedValueOnce(new Error("denied"));

			await expect(repository.delete("event-1", "owner-1")).rejects.toThrow(
				"denied",
			);
			expect(getDocsMock).not.toHaveBeenCalled();
		});
	});

	test("leave() saca sólo el uid indicado y deja una lápida en el mismo lote", async () => {
		await repository.leave("event-1", "guest-1");

		expect(arrayRemoveMock).toHaveBeenCalledWith("guest-1");
		expect(deleteFieldMock).toHaveBeenCalled();
		expect(batch.update).toHaveBeenCalledWith(
			{ path: "events/event-1" },
			{
				memberIds: { arrayRemove: "guest-1" },
				"roles.guest-1": "DELETE_FIELD",
				updatedBy: "guest-1",
			},
		);
		expect(batch.set).toHaveBeenCalledWith(
			{ path: "eventInvites/event-1_guest-1" },
			{
				eventId: "event-1",
				inviteeUid: "guest-1",
				invitedBy: "owner-1",
				status: "removed",
				decidedAt: "SERVER_TIMESTAMP",
			},
		);
		expect(batch.commit).toHaveBeenCalledOnce();
	});
});

describe("create y delete escriben primero en local (sin conexión)", () => {
	function offlineRepository() {
		return new FirebaseEventRepository({} as unknown as Firestore, () => false);
	}

	beforeEach(() => {
		batch.set.mockClear();
		batch.delete.mockClear();
		batch.commit.mockReset().mockResolvedValue(undefined);
		runTransactionMock.mockClear();
		getDocMock.mockReset();
	});

	test("create() sin conexión no falla, no usa transacción y escribe evento y contador en un lote", async () => {
		getDocMock.mockResolvedValue({ data: () => ({ events: 7 }) });
		const repository = offlineRepository();

		const created = await repository.create(BASE_VALUES, "owner-1");

		expect(runTransactionMock).not.toHaveBeenCalled();
		expect(batch.set).toHaveBeenCalledWith(
			expect.objectContaining({ id: "new-id" }),
			expect.objectContaining({
				userId: "owner-1",
				memberIds: ["owner-1"],
				roles: {},
			}),
		);
		expect(batch.set).toHaveBeenCalledWith(
			expect.objectContaining({ path: "userQuotas/owner-1" }),
			{ events: 8, lastEventId: "new-id" },
		);
		expect(batch.commit).toHaveBeenCalledOnce();
		expect(created).toEqual({ id: "new-id" });
	});

	test("create() sin conexión sin contador previo lo parte de cero", async () => {
		getDocMock.mockResolvedValue({ data: () => ({}) });
		const repository = offlineRepository();

		await repository.create(BASE_VALUES, "owner-1");

		expect(batch.set).toHaveBeenCalledWith(
			expect.objectContaining({ path: "userQuotas/owner-1" }),
			{ events: 1, lastEventId: "new-id" },
		);
		expect(batch.commit).toHaveBeenCalledOnce();
	});

	test("delete() sin conexión no falla, no usa transacción y borra el evento y baja el contador en un lote", async () => {
		getDocMock.mockResolvedValue({ data: () => ({ events: 3 }) });
		const repository = offlineRepository();

		await repository.delete("event-1", "owner-1");

		expect(runTransactionMock).not.toHaveBeenCalled();
		expect(batch.delete).toHaveBeenCalledWith({
			path: "events/event-1",
		});
		expect(batch.set).toHaveBeenCalledWith(
			expect.objectContaining({ path: "userQuotas/owner-1" }),
			{ events: 2, lastEventId: "event-1" },
		);
		expect(batch.commit).toHaveBeenCalledOnce();
	});

	test("delete() sin conexión con el contador en cero no lo deja negativo", async () => {
		getDocMock.mockResolvedValue({ data: () => ({ events: 0 }) });
		const repository = offlineRepository();

		await repository.delete("event-1", "owner-1");

		expect(batch.delete).toHaveBeenCalledWith({ path: "events/event-1" });
		expect(batch.set).not.toHaveBeenCalled();
		expect(batch.commit).toHaveBeenCalledOnce();
	});
});
