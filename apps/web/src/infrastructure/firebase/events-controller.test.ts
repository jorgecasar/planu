import type { DocumentData, Timestamp } from "firebase/firestore";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { beforeEach, describe, expect, test, vi } from "vitest";

/** `onSnapshot` double, plus the query builders `EventsController` calls. */
const spy = {
	subscriptions: 0,
	unsubscriptions: 0,
	emit: undefined as
		| ((
				docs: { id: string; data: DocumentData }[],
				fromCache?: boolean,
				hasPendingWrites?: boolean,
		  ) => void)
		| undefined,
	fail: undefined as ((error: unknown) => void) | undefined,
	options: undefined as unknown,
};

const collectionMock = vi.fn((_db: unknown, name: string) => ({ path: name }));
const whereMock = vi.fn((field: string, op: string, value: unknown) => ({
	field,
	op,
	value,
}));
const queryMock = vi.fn((source: unknown, ...clauses: unknown[]) => ({
	source,
	clauses,
}));

/** `event-mapper.ts`'s `toStoredEvent()` needs a real class for `instanceof`. */
class FakeTimestamp {
	readonly #date: Date;
	constructor(date: Date = new Date(0)) {
		this.#date = date;
	}
	toDate(): Date {
		return this.#date;
	}
}

const fakeTimestamp = (date: Date): Timestamp =>
	new FakeTimestamp(date) as unknown as Timestamp;

vi.mock("firebase/firestore", () => ({
	collection: collectionMock,
	query: queryMock,
	where: whereMock,
	Timestamp: FakeTimestamp,
	onSnapshot: (
		_query: unknown,
		options: unknown,
		onNext: (snapshot: unknown) => void,
		onError: (error: unknown) => void,
	) => {
		spy.subscriptions++;
		spy.options = options;
		spy.emit = (docs, fromCache = false, hasPendingWrites = false) => {
			onNext({
				docs: docs.map((d) => ({ id: d.id, data: () => d.data })),
				metadata: { fromCache, hasPendingWrites },
			});
		};
		spy.fail = onError;
		return () => {
			spy.unsubscriptions++;
		};
	},
	queryEqual: (a: unknown, b: unknown) => a === b,
}));

const { EventsController } = await import("./events-controller.js");

/** Minimal host that counts the `requestUpdate` calls it receives. */
class FakeHost implements ReactiveControllerHost {
	updates = 0;
	readonly controllers: ReactiveController[] = [];
	readonly updateComplete = Promise.resolve(true);

	addController(controller: ReactiveController): void {
		this.controllers.push(controller);
	}
	removeController(): void {}
	requestUpdate(): void {
		this.updates++;
	}
	connect(): void {
		for (const controller of this.controllers) controller.hostConnected?.();
	}
	disconnect(): void {
		for (const controller of this.controllers) controller.hostDisconnected?.();
	}
}

const EVENT_DOCUMENT = {
	title: "Cena",
	description: "",
	location: "",
	imageUrl: "",
	userId: "owner-1",
	memberIds: ["owner-1"],
	roles: {},
	startDate: null,
	endDate: null,
	createdAt: null,
	tags: [],
	allDay: true,
};

/** A connected controller, ready to have `setFirestore`/`setUid`/
 * `setInterested` called on it. */
function newController() {
	const host = new FakeHost();
	const controller = new EventsController(host);
	host.connect();
	return controller;
}

/** The three inputs a subscription needs, all satisfied at once — most
 * tests don't care about the order they arrive in, just the end state. */
function readyController() {
	const controller = newController();
	controller.setFirestore({} as never);
	controller.setUid("owner-1");
	controller.setInterested(true);
	return controller;
}

beforeEach(() => {
	spy.subscriptions = 0;
	spy.unsubscriptions = 0;
	collectionMock.mockClear();
	whereMock.mockClear();
	queryMock.mockClear();
});

test("sin uid ni firestore ni interés no se suscribe y el estado es ready sin eventos", () => {
	const controller = newController();

	expect(spy.subscriptions).toBe(0);
	expect(controller.snapshot).toEqual({ status: "ready", events: [] });
});

test("con uid pero sin firestore el estado es loading", () => {
	const controller = newController();

	controller.setUid("owner-1");
	controller.setInterested(true);

	expect(spy.subscriptions).toBe(0);
	expect(controller.snapshot).toEqual({ status: "loading", events: [] });
});

test("con uid y firestore pero sin interés no se suscribe, y el estado es loading", () => {
	// The regression this guards: before `setInterested` existed, having a
	// uid and a Firestore instance was enough to open the subscription and
	// keep it open on every route for the rest of the session, not just the
	// one that actually shows the listing.
	const controller = newController();

	controller.setFirestore({} as never);
	controller.setUid("owner-1");

	expect(spy.subscriptions).toBe(0);
	expect(controller.snapshot).toEqual({ status: "loading", events: [] });
});

test("con firestore, uid e interés consulta por memberIds array-contains el uid", () => {
	readyController();

	expect(spy.subscriptions).toBe(1);
	expect(whereMock).toHaveBeenCalledWith(
		"memberIds",
		"array-contains",
		"owner-1",
	);
	expect(collectionMock).toHaveBeenCalledWith(expect.anything(), "events");
});

test("mientras no llega el primer snapshot el estado es loading", () => {
	const controller = readyController();

	expect(controller.snapshot.status).toBe("loading");
});

test("al llegar datos válidos el estado pasa a ready con los eventos traducidos", () => {
	const controller = readyController();

	spy.emit?.([{ id: "event-1", data: EVENT_DOCUMENT }]);

	expect(controller.snapshot).toEqual({
		status: "ready",
		events: [expect.objectContaining({ id: "event-1", title: "Cena" })],
	});
});

test("un documento que no valida se descarta sin tumbar la lista", () => {
	const controller = readyController();

	spy.emit?.([
		{ id: "event-1", data: EVENT_DOCUMENT },
		{ id: "invalid", data: { ...EVENT_DOCUMENT, title: 42 } },
	]);

	expect(controller.snapshot.events).toHaveLength(1);
});

test("un fallo del snapshot pasa el estado a error", () => {
	const controller = readyController();

	spy.fail?.(new Error("permission-denied"));

	expect(controller.snapshot).toEqual({
		status: "error",
		events: [],
		errorCode: "unknown",
	});
});

test("el error lleva el código de Firestore para poder diagnosticarlo", () => {
	const controller = readyController();

	spy.fail?.(Object.assign(new Error("x"), { code: "invalid-argument" }));

	expect(controller.snapshot).toMatchObject({
		status: "error",
		errorCode: "invalid-argument",
	});
});

describe("fallos pasajeros de la primera petición", () => {
	const transient = () =>
		Object.assign(new Error("denied"), { code: "permission-denied" });

	test("un rechazo pasajero no enseña el error: reintenta y acaba en ready", () => {
		vi.useFakeTimers();
		const controller = readyController();

		spy.fail?.(transient());
		expect(controller.snapshot.status).toBe("loading");
		expect(spy.subscriptions).toBe(1);

		vi.advanceTimersByTime(1000);
		expect(spy.subscriptions).toBe(2);
		spy.emit?.([{ id: "e1", data: EVENT_DOCUMENT }]);

		expect(controller.snapshot.status).toBe("ready");
		vi.useRealTimers();
	});

	test("si sigue fallando tras los reintentos, entonces sí es un error", () => {
		vi.useFakeTimers();
		const controller = readyController();

		for (let attempt = 0; attempt < 3; attempt++) {
			spy.fail?.(transient());
			vi.advanceTimersByTime(10_000);
		}
		expect(controller.snapshot.status).toBe("loading");
		spy.fail?.(transient());

		expect(controller.snapshot.status).toBe("error");
		vi.useRealTimers();
	});

	test("con la lista ya mostrada, un fallo pasajero no la quita: no hay parpadeo a cargando", () => {
		vi.useFakeTimers();
		const controller = readyController();
		spy.emit?.([{ id: "e1", data: EVENT_DOCUMENT }]);

		spy.fail?.(transient());
		expect(controller.snapshot.status).toBe("ready");
		expect(controller.snapshot.events).toHaveLength(1);

		vi.advanceTimersByTime(1000);
		expect(spy.subscriptions).toBe(2);
		expect(controller.snapshot.status).toBe("ready");
		vi.useRealTimers();
	});

	test("los resultados que solo vienen de la caché no reinician los reintentos: no hay bucle", () => {
		vi.useFakeTimers();
		readyController();

		// Each attempt answers from the cache and then the server refuses it.
		for (let round = 0; round < 10; round++) {
			spy.emit?.([{ id: "e1", data: EVENT_DOCUMENT }], true);
			spy.fail?.(transient());
			vi.advanceTimersByTime(10_000);
		}

		expect(spy.subscriptions).toBeLessThanOrEqual(4);
		vi.useRealTimers();
	});

	test("un fallo con otro código sigue siendo un error inmediato", () => {
		const controller = readyController();

		spy.fail?.(Object.assign(new Error("x"), { code: "invalid-argument" }));

		expect(controller.snapshot.status).toBe("error");
	});

	test("soltar el interés cancela el reintento pendiente", () => {
		vi.useFakeTimers();
		const controller = readyController();
		spy.fail?.(transient());

		controller.setInterested(false);
		vi.advanceTimersByTime(10_000);

		expect(spy.subscriptions).toBe(1);
		vi.useRealTimers();
	});

	test("tras recuperarse, un fallo posterior vuelve a tener sus reintentos", () => {
		vi.useFakeTimers();
		readyController();
		spy.fail?.(transient());
		vi.advanceTimersByTime(1000);
		spy.emit?.([]);

		spy.fail?.(transient());
		vi.advanceTimersByTime(1000);

		expect(spy.subscriptions).toBe(3);
		vi.useRealTimers();
	});
});

test("cambiar de uid resuscribe; repetir el mismo no", () => {
	const controller = readyController();
	expect(spy.subscriptions).toBe(1);

	controller.setUid("owner-1");
	expect(spy.subscriptions).toBe(1);

	controller.setUid("owner-2");
	expect(spy.subscriptions).toBe(2);
	expect(spy.unsubscriptions).toBe(1);
});

test("perder el uid limpia la lista y corta la suscripción", () => {
	const controller = readyController();
	spy.emit?.([{ id: "event-1", data: EVENT_DOCUMENT }]);

	controller.setUid(undefined);

	expect(spy.unsubscriptions).toBe(1);
	expect(controller.snapshot).toEqual({ status: "ready", events: [] });
});

test("el snapshot de eventos es la misma referencia mientras no cambian los datos", () => {
	// `firebase-provider.ts` compares `.events` by reference to decide
	// whether to republish `eventsContext`; if this ever reallocated on every
	// read, that comparison would never dedupe and every unrelated re-render
	// would push a "new" snapshot downstream.
	const controller = readyController();
	spy.emit?.([{ id: "event-1", data: EVENT_DOCUMENT }]);

	const first = controller.snapshot;
	const second = controller.snapshot;

	expect(first.events).toBe(second.events);
});

describe("interés — el ciclo de vida que este controlador existe para reproducir", () => {
	test("perder el interés cierra la suscripción aunque uid y firestore sigan puestos", () => {
		const controller = readyController();
		expect(spy.subscriptions).toBe(1);

		controller.setInterested(false);

		expect(spy.unsubscriptions).toBe(1);
		// "loading", no "ready": con uid puesto pero sin interés, nadie está
		// mirando `eventsContext` — no hay una vista que pueda malinterpretar
		// "cero eventos" como "de verdad no tienes ninguno".
		expect(controller.snapshot).toEqual({ status: "loading", events: [] });
	});

	test("recuperar el interés reabre la suscripción con el mismo uid", () => {
		const controller = readyController();
		controller.setInterested(false);
		spy.subscriptions = 0;

		controller.setInterested(true);

		expect(spy.subscriptions).toBe(1);
	});

	test("repetir el mismo interés no reabre ni recierra la suscripción", () => {
		const controller = readyController();
		expect(spy.subscriptions).toBe(1);

		controller.setInterested(true);

		expect(spy.subscriptions).toBe(1);
		expect(spy.unsubscriptions).toBe(0);
	});

	test("sin interés todavía, tener uid y firestore no abre nada por sí solo", () => {
		const controller = newController();

		controller.setFirestore({} as never);
		controller.setUid("owner-1");
		controller.setFirestore({} as never);

		expect(spy.subscriptions).toBe(0);
	});
});

describe("ciclo de vida del host (trasladado de collection-controller.test.ts)", () => {
	test("no se suscribe hasta que el host se conecta", () => {
		const host = new FakeHost();
		const controller = new EventsController(host);
		controller.setFirestore({} as never);
		controller.setUid("owner-1");
		controller.setInterested(true);
		expect(spy.subscriptions).toBe(0);

		host.connect();

		expect(spy.subscriptions).toBe(1);
	});

	test("se desuscribe al desconectarse el host", () => {
		const host = new FakeHost();
		const controller = new EventsController(host);
		host.connect();
		controller.setFirestore({} as never);
		controller.setUid("owner-1");
		controller.setInterested(true);

		host.disconnect();

		expect(spy.unsubscriptions).toBe(1);
	});
});

describe("orden de llegada", () => {
	test("el uid puede llegar antes que firestore, sin suscribirse hasta tener los tres", () => {
		const controller = newController();

		controller.setUid("owner-1");
		expect(spy.subscriptions).toBe(0);

		controller.setFirestore({} as never);
		expect(spy.subscriptions).toBe(0);

		controller.setInterested(true);
		expect(spy.subscriptions).toBe(1);
	});

	test("el interés puede llegar antes que uid y firestore", () => {
		const controller = newController();

		controller.setInterested(true);
		expect(spy.subscriptions).toBe(0);

		controller.setFirestore({} as never);
		expect(spy.subscriptions).toBe(0);

		controller.setUid("owner-1");
		expect(spy.subscriptions).toBe(1);
	});
});

describe("EventsController listing resilience", () => {
	test("confirms the list when only the metadata changes", () => {
		const controller = readyController();
		const docs = [{ id: "a", data: EVENT_DOCUMENT }];

		expect(spy.options).toEqual({ includeMetadataChanges: true });

		spy.emit?.(docs, true);
		expect(controller.confirmedByServer).toBe(false);

		spy.emit?.(docs, false, true);
		expect(controller.confirmedByServer).toBe(false);

		spy.emit?.(docs);
		expect(controller.confirmedByServer).toBe(true);
	});

	test("lists plans with unreadable optional fields while still discarding plans with invalid required fields", () => {
		const controller = readyController();
		const start = new Date(2027, 0, 15);
		const earlierEnd = new Date(2027, 0, 4);
		const { title: _omitted, ...withoutTitle } = EVENT_DOCUMENT;

		spy.emit?.([
			{
				id: "plan-bad-shift",
				data: { ...EVENT_DOCUMENT, title: "Plan A", shifts: [1] },
			},
			{
				id: "plan-bad-closed-day",
				data: { ...EVENT_DOCUMENT, title: "Plan B", closedDays: ["x"] },
			},
			{
				id: "plan-inverted-dates",
				data: {
					...EVENT_DOCUMENT,
					title: "Plan C",
					startDate: fakeTimestamp(start),
					endDate: fakeTimestamp(earlierEnd),
				},
			},
			{
				id: "plan-missing-title",
				data: withoutTitle,
			},
			{
				id: "plan-short-title",
				data: { ...EVENT_DOCUMENT, title: "ab" },
			},
			{
				id: "plan-numeric-title",
				data: { ...EVENT_DOCUMENT, title: 42 },
			},
		]);

		const { status, events } = controller.snapshot;

		expect(status).toBe("ready");
		expect(events.map((event) => event.id)).toEqual([
			"plan-bad-shift",
			"plan-bad-closed-day",
			"plan-inverted-dates",
		]);
		expect(events.map((event) => event.userId)).toEqual([
			"owner-1",
			"owner-1",
			"owner-1",
		]);
		expect(events[0]?.shifts ?? []).toEqual([]);
		expect(events[1]?.closedDays ?? []).toEqual([]);
		expect(events[2]?.startDate).toEqual(start);
		expect(events[2]?.endDate ?? null).toBeNull();
	});
});
