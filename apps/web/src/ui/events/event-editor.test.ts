import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type {
	AiModelPort,
	AiModelRequest,
	ModelLike,
} from "../../application/ports/ai-model.js";
import { busyGuard } from "../../domain/busy-guard.js";
import type { PageReadErrorReason } from "../../domain/page-read-error.js";
import { MAX_TAG_LENGTH, MAX_TAGS } from "../../domain/tags.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";
import { TAG_SUGGESTION_SCHEMA } from "./suggest-tags.js";

/**
 * `generateContent` is what each test reconfigures with
 * `mockResolvedValueOnce` to simulate a specific model response.
 */
interface FakeModelResponse {
	response: { text: () => string; inferenceSource: string };
}

const generateContent = vi.fn(
	async (): Promise<FakeModelResponse> => ({
		response: { text: () => '{"tags":[]}', inferenceSource: "on_device" },
	}),
);

/** A fake `AiModelPort`: no SDK, no emulator. */
const aiModel = {
	build: vi.fn(
		async (_request: AiModelRequest): Promise<ModelLike> => ({
			initializeDeviceModel: async () => {},
			generateContent,
		}),
	),
} satisfies AiModelPort;

const IMAGEN =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function mount(
	setup: (el: PlanuEventEditor) => void,
): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

/**
 * A fake `EventRepositoryPort` that only stores what it receives. `create`
 * is what these tests exercise; `update` tags along in case a future test
 * opens the editor in edit mode.
 */
function fakeRepository() {
	const calls: { values: unknown; ownerUid?: string; id?: string }[] = [];
	return {
		calls,
		create: async (values: unknown, ownerUid: string) => {
			calls.push({ values, ownerUid });
			return { id: "new-id" };
		},
		update: async (id: string, values: unknown) => {
			calls.push({ values, id });
		},
	};
}

/** A fake `AnalyticsPort` with only `trackFirstEventCreated` mocked. */
function fakeAnalytics() {
	return {
		trackSignUp: () => {},
		trackFirstEventCreated: vi.fn(),
		trackShare: () => {},
		trackAiUsed: () => {},
	};
}

/** Reads a `wa-input`'s `.value` by its `name` attribute. */
function field(el: PlanuEventEditor, name: string): HTMLInputElement {
	const found = el.shadowRoot?.querySelector<HTMLInputElement>(
		`[name="${name}"]`,
	);
	if (!found) throw new Error(`Field "${name}" is not in the DOM`);
	return found;
}

/**
 * Writes a `wa-input`'s `.value` and waits for it to propagate to the
 * `ElementInternals` backing `FormData`.
 *
 * `wa-input` syncs its value to the form from `willUpdate()`, a Lit cycle
 * that runs asynchronously after the property is assigned. Without waiting
 * for `updateComplete` — the field's own, not just the editor's — a
 * `submit()` right after could read a value that hadn't propagated yet.
 */
async function setField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = field(el, name);
	input.value = value;
	await (input as InputHost).updateComplete;
	await el.updateComplete;
}

// --- The tags field ---------------------------------------------------------
//
// The native `input` that `wa-input` hides in its shadow root is what gets
// operated on, because that's what a person touches: the editor's
// handlers read `composedPath()[0]`, so an event dispatched on the host
// wouldn't carry the typed value.

type InputHost = HTMLElement & { updateComplete?: Promise<unknown> };

async function tagField(el: PlanuEventEditor): Promise<HTMLInputElement> {
	const host = el.shadowRoot?.querySelector<InputHost>("#tag");
	await host?.updateComplete;
	const inner = host?.shadowRoot?.querySelector("input");
	if (!inner) throw new Error("El campo de etiquetas no está en el DOM");
	return inner;
}

async function typeTag(el: PlanuEventEditor, text: string): Promise<void> {
	const inner = await tagField(el);
	inner.value = text;
	inner.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
}

async function pressEnter(el: PlanuEventEditor): Promise<void> {
	const inner = await tagField(el);
	inner.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "Enter",
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	// The component reports the change once it has repainted.
	await new Promise((resolve) => setTimeout(resolve));
	await el.updateComplete;
}

async function addTag(el: PlanuEventEditor, text: string): Promise<void> {
	await typeTag(el, text);
	await pressEnter(el);
}

const chosen = (el: PlanuEventEditor): string[] =>
	el.shadowRoot?.querySelector<HTMLElement & { value: string[] }>(
		"wa-tag-input",
	)?.value ?? [];

const suggested = (el: PlanuEventEditor): string[] =>
	[...(el.shadowRoot?.querySelectorAll("ul.suggestions wa-button") ?? [])].map(
		(button) => button.textContent?.trim() ?? "",
	);

const errorText = (el: PlanuEventEditor): string =>
	el.shadowRoot
		?.querySelector('wa-callout[variant="danger"]')
		?.textContent?.trim() ?? "";

test("el borrador de la IA aporta la portada del evento", async () => {
	// This is the contract between the generator and the editor: the
	// poster the event was extracted from becomes its image.
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro", imageUrl: IMAGEN };
		editor.open = true;
	});

	const img = el.shadowRoot?.querySelector("img");
	expect(img?.getAttribute("src")).toBe(IMAGEN);

	el.remove();
});

test("la vista previa de la portada tiene un texto alternativo descriptivo", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro", imageUrl: IMAGEN };
		editor.open = true;
	});

	const img = el.shadowRoot?.querySelector(".cover img");
	expect(img?.getAttribute("alt")).toBe("Cover image preview");

	el.remove();
});

test("la portada y las etiquetas conservan su maquetación en el editor", async () => {
	// Their styles now come from the controllers' sheets, not the editor's own.
	const el = await mount((editor) => {
		editor.draft = { title: "Feria", imageUrl: IMAGEN, tags: ["cine"] };
		editor.open = true;
	});
	const style = (selector: string) => {
		const found = el.shadowRoot?.querySelector(selector);
		if (!found) throw new Error(`No ${selector}`);
		return getComputedStyle(found);
	};
	expect(style(".cover").flexDirection).toBe("column");
	expect(style(".cover img").objectFit).toBe("contain");
	expect(style(".tags").flexDirection).toBe("column");

	el.remove();
});

test("el borrador prerrellena los campos del formulario", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro", location: "Retiro" };
		editor.open = true;
	});

	const title = el.shadowRoot?.querySelector('wa-input[name="title"]');
	const location = el.shadowRoot?.querySelector('wa-input[name="location"]');
	expect((title as HTMLInputElement | null)?.value).toBe("Feria del libro");
	expect((location as HTMLInputElement | null)?.value).toBe("Retiro");

	el.remove();
});

test("sin abrir no se renderiza el formulario", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro" };
	});

	expect(el.shadowRoot?.querySelector("form")).toBeNull();

	el.remove();
});

test("dice al usuario dónde se generó el evento", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro" };
		editor.draftSource = "on_device";
		editor.open = true;
	});

	expect(el.shadowRoot?.querySelector("wa-callout")?.textContent).toContain(
		"Generated on your device",
	);

	el.remove();
});

test("un alta manual no muestra el aviso de la IA", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();

	el.remove();
});

test("un borrador de ejemplo (T33) avisa de que es un ejemplo, no de la IA", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Dinner with friends" };
		editor.isSample = true;
		editor.open = true;
	});

	const texto = el.shadowRoot?.querySelector("wa-callout")?.textContent ?? "";
	expect(texto).toContain("This is a sample event.");
	expect(texto).not.toContain("Generated by AI");

	el.remove();
});

test("el ejemplo también prerrellena el formulario, como cualquier borrador", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Dinner with friends", location: "At home" };
		editor.isSample = true;
		editor.open = true;
	});

	const title = el.shadowRoot?.querySelector('wa-input[name="title"]');
	expect((title as HTMLInputElement | null)?.value).toBe("Dinner with friends");

	el.remove();
});

// --- Tags --------------------------------------------------------------------

test("al abrir, las etiquetas llegan normalizadas", async () => {
	// What the AI proposes hasn't gone through `normalizeTag`, and neither
	// has a legacy event: if the editor painted them as-is, saving would
	// overwrite "Music" over "music" and the filter would see two tags
	// where there's one.
	const el = await mount((editor) => {
		editor.draft = {
			tags: ["  MÚSICA  ", "música", "  ", "x".repeat(MAX_TAG_LENGTH + 1)],
		};
		editor.open = true;
	});

	expect(chosen(el)).toEqual(["música"]);

	el.remove();
});

test("Intro añade la etiqueta ya normalizada", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	await addTag(el, "  Música  Clásica ");

	expect(chosen(el)).toEqual(["música clásica"]);
	expect((await tagField(el)).value).toBe("");

	el.remove();
});

test("repetir una etiqueta no la duplica y limpia el campo", async () => {
	// Without clearing the field, the user is left with what they just
	// typed still there, with no sign that it was already added.
	const el = await mount((editor) => {
		editor.draft = { tags: ["cine"] };
		editor.open = true;
	});

	await addTag(el, "  CINE  ");

	expect(chosen(el)).toEqual(["cine"]);
	expect((await tagField(el)).value).toBe("");

	el.remove();
});

test("pasarse de longitud avisa en vez de recortar en silencio", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	await addTag(el, "a".repeat(MAX_TAG_LENGTH + 1));

	expect(chosen(el)).toEqual([]);
	expect(errorText(el)).toContain(`${MAX_TAG_LENGTH} characters or fewer`);

	el.remove();
});

test("añadir una etiqueta no borra un aviso ajeno", async () => {
	// `error` is the channel for the whole dialog. Clearing it blindly when
	// adding a tag used to wipe out the warning that the cover hadn't been
	// uploaded, without the user having done anything about it.
	const el = await mount((editor) => {
		editor.open = true;
	});

	await addTag(el, "a".repeat(MAX_TAG_LENGTH + 1));
	// It gets replaced by a warning that isn't about the tags field.
	const callout = el.shadowRoot?.querySelector('wa-callout[variant="danger"]');
	expect(callout).not.toBeNull();
	(el as unknown as { error: string }).error =
		"The image could not be uploaded. Please try again.";
	await el.updateComplete;

	await addTag(el, "música");

	expect(chosen(el)).toEqual(["música"]);
	expect(errorText(el)).toContain("could not be uploaded");

	el.remove();
});

test("con el cupo lleno el campo no admite más y no se sugiere nada", async () => {
	// Offering what can't be added is noise, and a live field that ignores
	// every Enter is worse: it doesn't explain why.
	const el = await mount((editor) => {
		editor.knownTags = ["cine", "teatro"];
		editor.draft = {
			tags: Array.from({ length: MAX_TAGS }, (_, i) => `t${i}`),
		};
		editor.open = true;
	});

	expect(chosen(el)).toHaveLength(MAX_TAGS);
	expect((await tagField(el)).readOnly).toBe(true);
	expect(el.shadowRoot?.querySelector("ul.suggestions")).toBeNull();

	el.remove();
});

test("las sugerencias excluyen las etiquetas ya puestas", async () => {
	const el = await mount((editor) => {
		editor.knownTags = ["cena", "cine"];
		editor.draft = { tags: ["cine"] };
		editor.open = true;
	});

	expect(suggested(el)).toEqual(["cena"]);

	el.remove();
});

test("cambiar de evento con el editor abierto renueva las etiquetas", async () => {
	// Today there's no path that triggers this, but there was more than
	// enough reason for there to be one: reacting only to `open` left the
	// editor showing the previous event's tags with no warning at all.
	const el = await mount((editor) => {
		editor.draft = { tags: ["cine"] };
		editor.open = true;
	});
	expect(chosen(el)).toEqual(["cine"]);

	el.draft = { tags: ["teatro"] };
	await el.updateComplete;

	expect(chosen(el)).toEqual(["teatro"]);

	el.remove();
});

async function chooseHow(
	el: PlanuEventEditor,
	value: "single" | "multiDay" | "window",
): Promise<void> {
	const radio = el.shadowRoot?.querySelector<InputHost>(
		`wa-radio[value="${value}"], input[type="radio"][value="${value}"]`,
	);
	if (!radio) throw new Error(`Option "${value}" is not in the DOM`);
	radio.click();
	await radio.closest<InputHost>("wa-radio-group")?.updateComplete;
	await radio.updateComplete;
	await Promise.resolve();
	await el.updateComplete;
}

// --- Dates and time (T48) ---------------------------------------------------

test("tres campos en Un día (sin fecha de fin) y cuatro en varios días", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	expect(field(el, "startDate").getAttribute("type")).toBe("date");
	expect(field(el, "startTime").getAttribute("type")).toBe("time");
	expect(field(el, "endTime").getAttribute("type")).toBe("time");
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();

	await chooseHow(el, "multiDay");
	expect(field(el, "startDate").getAttribute("type")).toBe("date");
	expect(field(el, "startTime").getAttribute("type")).toBe("time");
	expect(field(el, "endDate").getAttribute("type")).toBe("date");
	expect(field(el, "endTime").getAttribute("type")).toBe("time");

	el.remove();
});

test("reabrir con horas guardadas las muestra en sus campos", async () => {
	// The literal acceptance criterion: "Dinner, Jul 4 19:30–23:00", reopen
	// and see 19:30 and 23:00 in their fields.
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Cena",
			startDate: new Date(2026, 6, 4, 19, 30),
			endDate: new Date(2026, 6, 4, 23, 0),
			allDay: false,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	expect(field(el, "startDate").value).toBe("2026-07-04");
	expect(field(el, "startTime").value).toBe("19:30");
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	expect(field(el, "endTime").value).toBe("23:00");

	el.remove();
});

test("un evento de día completo no muestra ninguna hora al reabrir", async () => {
	// The other side of the same criterion: "Vacation, Aug 1–15" with no
	// times, and none shown on reopen.
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Vacaciones",
			startDate: new Date(2026, 7, 1),
			endDate: new Date(2026, 7, 15),
			allDay: true,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	expect(field(el, "startTime").value).toBe("");
	expect(field(el, "endTime").value).toBe("");

	el.remove();
});

test("escribir una hora de inicio guarda el evento con allDay: false", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Cena de prueba");
	// As the picker does it, so the end follows (HU-786).
	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "19:30");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ allDay: false });

	el.remove();
});

test("escribir sólo una hora de fin también guarda el evento con allDay: false", async () => {
	// Symmetric to the startTime-alone case above: decision 4 says "writing
	// either time" declares it timed, and the flag is `startTime === "" &&
	// endTime === ""` — a mutation dropping the endTime half of that AND
	// would still pass the startTime-only test.
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Cena de prueba");
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	await setField(el, "startDate", "2026-07-04");
	await setField(el, "endTime", "23:00");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ allDay: false });

	el.remove();
});

test("una hora sin ninguna fecha no declara el evento con hora", async () => {
	// The spec's data model is explicit: with no date, allDay "doesn't mean
	// anything — it's saved as true and never read." Filling only a time
	// field, with both date fields left empty, must not flip the flag.
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Algo pendiente");
	await setField(el, "startTime", "09:00");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ allDay: true });

	el.remove();
});

test("un evento heredado con solo inicio se abre con el fin completado", async () => {
	// HU-786: an event never has only a start. One saved before the rule
	// opens with the default end already in its fields — an hour after a
	// timed start — so saving it completes the document.
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Turno",
			startDate: new Date(2026, 6, 4, 9, 0),
			endDate: null,
			allDay: false,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	expect(field(el, "startTime").value).toBe("09:00");
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	expect(field(el, "endTime").value).toBe("10:00");

	el.remove();
});

test("isFirstEvent dispara la analítica de primer evento una sola vez, no en cada alta (GH-94)", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		setState(editor, "analytics", analytics);
		editor.isFirstEvent = true;
		editor.open = true;
	});

	await fillTitle(el, "Primer evento");
	await submitAndWaitForClose(el);

	expect(analytics.trackFirstEventCreated).toHaveBeenCalledOnce();

	// What the view does once its listing holds the new event.
	el.isFirstEvent = false;
	el.open = true;
	await el.updateComplete;
	await fillTitle(el, "Segundo evento");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(2);
	expect(analytics.trackFirstEventCreated).toHaveBeenCalledOnce();

	el.remove();
});

test("isFirstEvent se lee antes de escribir: el listado ya trae el evento nuevo cuando create() resuelve", async () => {
	// Firestore's latency compensation fires the listing's snapshot with the
	// new event before `addDoc` resolves, so the view clears the flag mid-write.
	const analytics = fakeAnalytics();
	let editor: PlanuEventEditor | undefined;
	const repository = {
		create: async () => {
			if (editor) editor.isFirstEvent = false;
			return { id: "new-id" };
		},
		update: async () => {},
	};
	const el = await mount((created) => {
		setState(created, "eventRepository", repository);
		setState(created, "user", { uid: "abc" });
		setState(created, "analytics", analytics);
		created.isFirstEvent = true;
		created.open = true;
	});
	editor = el;

	await fillTitle(el, "Primer evento");
	await submitAndWaitForClose(el);

	expect(analytics.trackFirstEventCreated).toHaveBeenCalledOnce();

	el.remove();
});

test("sin isFirstEvent no se dispara la analítica de primer evento", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		setState(editor, "analytics", analytics);
		editor.open = true;
	});

	await fillTitle(el, "Segundo evento");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(analytics.trackFirstEventCreated).not.toHaveBeenCalled();

	el.remove();
});

test("día completo con día de origen justo cuando la medianoche local no existe", async () => {
	// 6 September 2026 is the day Chile's clock jumps forward from 00:00 —
	// this suite runs under TZ=America/Santiago specifically to catch this.
	// #normalize's `new Date(year, month, day)` must still land back on the
	// 6th, not slip to the 5th or 7th because local midnight is skipped.
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = {
			id: "1",
			title: "Turno",
			startDate: new Date(2026, 8, 6, 14, 30),
			endDate: null,
			allDay: false,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	// The legacy event opens with its end completed (HU-786): both times go.
	await setField(el, "startTime", "");
	await setField(el, "endTime", "");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	const saved = repository.calls[0]?.values as { startDate: Date };
	expect(saved.startDate.getMonth()).toBe(8);
	expect(saved.startDate.getDate()).toBe(6);

	el.remove();
});

test("borrar las dos horas devuelve el evento a día completo", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = {
			id: "1",
			title: "Cena",
			startDate: new Date(2026, 6, 4, 19, 30),
			endDate: new Date(2026, 6, 4, 23, 0),
			allDay: false,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	await setField(el, "startTime", "");
	await setField(el, "endTime", "");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ allDay: true });

	el.remove();
});

test("de día completo, las fechas se guardan al comienzo del día local", async () => {
	// Decision 5 of the spec: without this, an all-day event would drag along
	// a leftover time from whenever it had one, and `toIcsDate()` would stop
	// being enough.
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Vacaciones");
	await chooseHow(el, "multiDay");
	await setField(el, "startDate", "2026-08-01");
	await setField(el, "endDate", "2026-08-15");
	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	const saved = repository.calls[0]?.values as {
		allDay: boolean;
		startDate: Date;
		endDate: Date;
	};
	expect(saved.allDay).toBe(true);
	expect(saved.startDate.getHours()).toBe(0);
	expect(saved.startDate.getMinutes()).toBe(0);
	expect(saved.endDate.getHours()).toBe(0);
	expect(saved.endDate.getMinutes()).toBe(0);

	el.remove();
});

test("una hora de fin sin su propia fecha no inventa una, y solo inicio no se guarda", async () => {
	// The date rules over the time, not the other way around: writing only
	// the end time without also setting its date doesn't drag in the start
	// date or any other. What remains is a start alone, which HU-786 forbids:
	// the save is refused with a message instead of storing it.
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Turno de guardia");
	await chooseHow(el, "window");
	await setField(el, "startDate", "2026-07-04");
	await setField(el, "startTime", "09:00");
	await setField(el, "endTime", "17:00");
	submit(el);
	await el.updateComplete;

	expect(repository.calls).toHaveLength(0);
	const alert = el.shadowRoot?.querySelector(
		'[data-field-error="endDate"][role="alert"]',
	);
	expect(alert?.textContent?.trim()).toBe(
		"An event with a start date needs an end date.",
	);

	el.remove();
});

// --- AI tag suggestion (T24) ------------------------------------------------
//
// The quality of what the model suggests is tested separately, without the
// component, in `suggest-tags.test.ts`. Here it's only the wiring: how
// they get painted, how they get added, and when the editor even decides
// to try.

/**
 * State fields are `private` in TypeScript but public at runtime: Lit
 * doesn't know about TS visibility, and assigning to them triggers the
 * same reactivity as if they were public. The same principle is already
 * used above when setting `draft` to test the generator's result without
 * invoking it.
 */
function setState(el: PlanuEventEditor, key: string, value: unknown): void {
	(el as unknown as Record<string, unknown>)[key] = value;
}

/** Same principle, one level down: the AI's tags live in its controller. */
function seedAiSuggestions(el: PlanuEventEditor, tags: string[]): void {
	const host = el as unknown as { tagSuggestions: { suggested: string[] } };
	host.tagSuggestions.suggested = tags;
}

const aiSuggested = (el: PlanuEventEditor): string[] =>
	[
		...(el.shadowRoot?.querySelectorAll("ul.ai-suggestions wa-button") ?? []),
	].map((button) => button.textContent?.trim() ?? "");

async function fillTitle(el: PlanuEventEditor, value: string): Promise<void> {
	const host = el.shadowRoot?.querySelector<InputHost>(
		'wa-input[name="title"]',
	);
	await host?.updateComplete;
	const inner = host?.shadowRoot?.querySelector("input");
	if (!inner) throw new Error("El campo de título no está en el DOM");
	inner.value = value;
	inner.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
}

function submit(el: PlanuEventEditor): void {
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
}

/**
 * Submits the form and resolves once the editor closes itself. A successful
 * save always ends in `#close()`, which dispatches `planu-editor-close` after
 * the repository call and the first-event analytics have run, so that event
 * is the editor's own "saved" signal. If the save never succeeds, the test
 * times out instead of asserting on a half-finished save.
 */
async function submitAndWaitForClose(el: PlanuEventEditor): Promise<void> {
	const closed = new Promise<void>((resolve) => {
		el.addEventListener("planu-editor-close", () => resolve(), { once: true });
	});
	submit(el);
	await closed;
	await el.updateComplete;
}

test("una sugerencia de la IA se pinta con etiqueta propia, distinta del autocompletado", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	seedAiSuggestions(el, ["música", "verano"]);
	await el.updateComplete;

	expect(aiSuggested(el)).toEqual(["música", "verano"]);
	// And it doesn't get confused with the autocomplete's "Suggested tags" list.
	expect(suggested(el)).toEqual([]);

	el.remove();
});

test("aceptar una sugerencia la añade y la quita de la lista, sin tocar las demás", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	seedAiSuggestions(el, ["música", "verano", "amigos"]);
	await el.updateComplete;

	const boton = [
		...(el.shadowRoot?.querySelectorAll("ul.ai-suggestions wa-button") ?? []),
	].find((b) => b.textContent?.trim() === "verano") as HTMLElement;
	boton.click();
	await el.updateComplete;

	expect(chosen(el)).toEqual(["verano"]);
	expect(aiSuggested(el)).toEqual(["música", "amigos"]);

	el.remove();
});

test("reabrir el editor olvida las sugerencias de la vez anterior", async () => {
	const el = await mount((editor) => {
		editor.draft = { tags: ["cine"] };
		editor.open = true;
	});
	seedAiSuggestions(el, ["música"]);
	await el.updateComplete;
	expect(aiSuggested(el)).toEqual(["música"]);

	// Closing and reopening is what triggers the `willUpdate` that resets
	// the state.
	el.open = false;
	await el.updateComplete;
	el.open = true;
	await el.updateComplete;

	expect(aiSuggested(el)).toEqual([]);

	el.remove();
});

test("guardar no depende en nada de la sugerencia: ni la mira, ni espera por ella", async () => {
	// The earlier design intercepted the first submission with no tags to
	// offer suggestions, and a review found a real bug there: the editor is
	// a single instance reused across events (`events-view.ts` toggles
	// `.open`/`.event` on the same element), so the async gap before
	// saving could let a suggestion —or the save itself— apply to the
	// wrong event if the user reopened the editor in the meantime. The
	// suggestion is now a separate button: saving is exactly the same
	// synchronous path as before T24, and this test pins that down so it
	// doesn't get coupled again.
	const el = await mount((editor) => {
		setState(editor, "eventRepository", {
			create: () => Promise.reject(new Error("boom")),
		});
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Cena de prueba");
	submit(el);
	// A rejecting fake repository, not a rejecting fake Firestore: `create()`
	// (T48) is what `#save` awaits now. A failed save closes nothing and
	// dispatches nothing, so the only signal is the error callout itself.
	await vi.waitFor(() =>
		expect(errorText(el)).toBe(
			"The event could not be saved. Please try again.",
		),
	);
	expect(aiSuggested(el)).toEqual([]);

	el.remove();
});

// --- The suggest button ------------------------------------------------------

test("sin IA disponible, no se ofrece el botón: un botón que siempre falla es peor que ninguno", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes("Suggest tags"),
	);
	expect(boton).toBeUndefined();

	el.remove();
});

test("con la IA disponible, el botón aparece", async () => {
	const el = await mount((editor) => {
		setState(editor, "aiAvailable", true);
		editor.open = true;
	});

	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes("Suggest tags with AI"),
	);
	expect(boton).toBeDefined();

	el.remove();
});

test("pulsarlo sin puerto de IA no hace nada, y no deja el botón colgado", async () => {
	// Without `aiModelContext` the editor doesn't even try: the same
	// silence T24 asks for when the AI isn't available.
	const el = await mount((editor) => {
		setState(editor, "aiAvailable", true);
		editor.open = true;
	});

	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes("Suggest tags with AI"),
	) as HTMLElement;
	// With no port, `#onSuggestTags` returns before its first `await`: by the
	// time `click()` returns there is nothing left in flight to wait for.
	boton.click();
	await el.updateComplete;

	expect(errorText(el)).toBe("");
	expect(boton.hasAttribute("disabled")).toBe(false);

	el.remove();
});

test("pulsar el botón sugiere de verdad, sin repetir lo que ya está puesto", async () => {
	// The only test that goes through the whole path: button →
	// #onSuggestTags → suggestTagsWithAi → ai-model-session → AiModelPort,
	// faked at the boundary and not at some point in between. It
	// also serves to check end-to-end the exclusion of already-added
	// tags, not only at the level of `suggest-tags.test.ts`.
	generateContent.mockResolvedValueOnce({
		response: {
			text: () => JSON.stringify({ tags: ["cena", "trabajo", "equipo"] }),
			inferenceSource: "on_device",
		},
	});

	const el = await mount((editor) => {
		setState(editor, "aiModel", aiModel);
		setState(editor, "user", { uid: "abc" });
		setState(editor, "aiAvailable", true);
		editor.draft = { tags: ["cena"] };
		editor.open = true;
	});

	await fillTitle(el, "Cena de fin de curso con el equipo");

	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes("Suggest tags with AI"),
	) as HTMLElement;
	boton.click();

	// The suggestion chain (warm-up, generation, parsing) emits no event of
	// its own; the rendered list is the first observable result.
	// "cena" doesn't appear: it was already added to the event.
	await vi.waitFor(() =>
		expect(aiSuggested(el)).toEqual(["trabajo", "equipo"]),
	);
	expect(aiModel.build).toHaveBeenCalledWith({
		// Cloud is closed by default: ai-policy resolves on-device.
		mode: "only_on_device",
		inputs: ["text"],
		responseConstraint: TAG_SUGGESTION_SCHEMA,
	});

	el.remove();
});

test("reabrir el editor olvida una sugerencia en vuelo, no sólo una ya mostrada", async () => {
	// The pattern `ai-event-generator.ts` used to reuse before it became a
	// recreated-on-mount component: the editor doesn't unmount between
	// events, so a response that arrives late must not apply to whatever is
	// being edited by then. The download resolves right away (the default
	// mock); what's left pending is the generation itself, so as to
	// reopen right after warming up the model and before the model
	// answers.
	let resuelveGeneracion: ((value: FakeModelResponse) => void) | undefined;
	let generationStarted: (() => void) | undefined;
	const started = new Promise<void>((resolve) => {
		generationStarted = resolve;
	});
	generateContent.mockImplementationOnce(() => {
		generationStarted?.();
		return new Promise((resolve) => {
			resuelveGeneracion = resolve;
		});
	});

	const el = await mount((editor) => {
		setState(editor, "aiModel", aiModel);
		setState(editor, "user", { uid: "abc" });
		setState(editor, "aiAvailable", true);
		editor.open = true;
	});
	await fillTitle(el, "Evento original");

	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes("Suggest tags with AI"),
	) as HTMLElement;
	boton.click();
	// Waits for the (fast) download to finish and the generation to be
	// left in flight, before reopening: the mocked call itself says so.
	await started;
	await el.updateComplete;
	expect(el.shadowRoot?.textContent).toContain("Suggesting tags");

	// It closes and reopens for another event while the model keeps
	// thinking: this is exactly the scenario that invalidates the response
	// when it arrives.
	el.open = false;
	await el.updateComplete;
	el.draft = { tags: ["nuevo"] };
	el.open = true;
	await el.updateComplete;

	// Now the old request's generation is allowed to resolve. Discarding it
	// changes nothing on screen, so there is no positive result to wait for;
	// what can be waited for is the editor reading the late response, which
	// happens only after the model's promise resolves. `vi.waitFor` polls on
	// a timer, so by the time it sees the read, the rest of the chain
	// (parsing, the stale-token check) has run as well.
	const lateText = vi.fn(() => JSON.stringify({ tags: ["tarde"] }));
	resuelveGeneracion?.({
		response: { text: lateText, inferenceSource: "on_device" },
	});
	await vi.waitFor(() => expect(lateText).toHaveBeenCalled());
	await el.updateComplete;

	expect(aiSuggested(el)).toEqual([]);
	expect(chosen(el)).toEqual(["nuevo"]);

	el.remove();
});

// --- The form as a page (GH-836) --------------------------------------------

const focusedName = (el: PlanuEventEditor) =>
	el.shadowRoot?.activeElement?.getAttribute("name");

test("el formulario es una seccion con su titulo, Cancelar y Guardar, sin dialogo", async () => {
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Cena",
			allDay: true,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	const section = el.shadowRoot?.querySelector("section");
	// The only dialog is the closed one that asks before leaving (#839).
	expect(
		el.shadowRoot?.querySelector("wa-dialog form, wa-dialog[open]"),
	).toBeNull();
	expect(section?.querySelector("h2")?.textContent).toContain("Edit event");
	const buttons = [...(section?.querySelectorAll("wa-button") ?? [])].map((b) =>
		b.textContent?.trim(),
	);
	expect(buttons).toEqual(expect.arrayContaining(["Cancel", "Save event"]));

	el.remove();
});

test("al abrir, el foco cae en el titulo", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	await vi.waitFor(() => expect(focusedName(el)).toBe("title"));

	el.remove();
});

test("cuando llega un borrador de la IA, se rellena y el foco vuelve al titulo", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await vi.waitFor(() => expect(focusedName(el)).toBe("title"));
	field(el, "location").focus();

	el.draft = { title: "Feria del libro" };
	el.draftSource = "on_device";

	await vi.waitFor(() => expect(focusedName(el)).toBe("title"));
	expect(field(el, "title").value).toBe("Feria del libro");
	expect(el.shadowRoot?.querySelector("wa-callout")?.textContent).toContain(
		"Generated on your device",
	);

	el.remove();
});

test("Cancelar cierra, avisa y no deja nada pintado", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	const closed = vi.fn();
	el.addEventListener("planu-editor-close", closed);

	el.shadowRoot?.querySelector<HTMLElement>("wa-button[data-cancel]")?.click();
	await el.updateComplete;

	expect(closed).toHaveBeenCalledOnce();
	expect(el.shadowRoot?.querySelector("section")).toBeNull();

	el.remove();
});

test("si la portada de la IA no se pudo subir, el editor lo avisa de forma accesible", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro" };
		editor.coverUploadFailed = true;
		editor.open = true;
	});

	const notice = el.shadowRoot?.querySelector("[data-cover-upload-failed]");
	expect(notice?.textContent).toContain("cover image couldn't be uploaded");
	expect(notice?.getAttribute("role")).toBe("status");

	el.remove();
});

test("si algunas páginas del borrador no se pudieron leer, el editor avisa con sus enlaces", async () => {
	const failed = [
		"https://bad-one.example/MARKER_UNREAD_1",
		"https://bad-two.example/MARKER_UNREAD_2",
	];
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro" };
		(editor as typeof editor & { failedUrls?: readonly string[] }).failedUrls =
			failed;
		editor.open = true;
	});

	try {
		const notice = el.shadowRoot?.querySelector("[data-failed-urls]");
		expect(notice).not.toBeNull();
		expect(notice?.getAttribute("variant")).toBe("warning");
		expect(notice?.getAttribute("role")).toBe("status");
		expect(notice?.textContent).toContain(failed[0]);
		expect(notice?.textContent).toContain(failed[1]);
	} finally {
		el.remove();
	}
});

test("sin páginas fallidas o sin borrador, el editor no muestra aviso de lectura fallida", async () => {
	const emptyEl = await mount((editor) => {
		editor.draft = { title: "Feria del libro" };
		(editor as typeof editor & { failedUrls?: readonly string[] }).failedUrls =
			[];
		editor.open = true;
	});
	try {
		expect(emptyEl.shadowRoot?.querySelector("[data-failed-urls]")).toBeNull();
	} finally {
		emptyEl.remove();
	}

	const editingEl = await mount((editor) => {
		editor.event = {
			id: "ev-1",
			title: "Feria del libro",
			description: "",
			location: "",
			memberIds: ["u1"],
			roles: {},
			allDay: true,
			isPublic: false,
			tags: [],
		};
		(editor as typeof editor & { failedUrls?: readonly string[] }).failedUrls =
			["https://bad-one.example/MARKER_SHOULD_HIDE"];
		editor.open = true;
	});
	try {
		expect(
			editingEl.shadowRoot?.querySelector("[data-failed-urls]"),
		).toBeNull();
	} finally {
		editingEl.remove();
	}
});

test.each<[PageReadErrorReason, RegExp, string | null]>([
	["invalid-url", /not valid|invalid/i, "invalid-url"],
	[
		"blocked-address",
		/cannot be opened|not allowed|blocked/i,
		"blocked-address",
	],
	["too-large", /too large|too big/i, "too-large"],
	["unreadable", /could not be read|couldn't be read|unreadable/i, null],
	["timeout", /took too long|timed out/i, null],
	["signed-out", /session.*expired|sign in/i, "signed-out"],
	["rate-limited", /too many/i, "rate-limited"],
	[
		"app-check",
		/could not be verified|couldn't be verified|verify/i,
		"app-check",
	],
	["offline", /offline|connection/i, null],
	["service", /not responding|service.*unavailable/i, null],
	["unknown", /went wrong|unexpected|unknown reason/i, null],
])(
	"el aviso del editor explica en lenguaje claro el motivo %s sin códigos internos",
	async (reason, expectedPattern, rawCode) => {
		type FailedPageRead = { url: string; reason: PageReadErrorReason };
		type EditorWithReasons = PlanuEventEditor & {
			failedUrls?: readonly string[];
			failedPageReads?: readonly FailedPageRead[];
		};
		const url = "https://site.example/MARKER_REASON_PAGE";
		const el = await mount((editor) => {
			const target = editor as EditorWithReasons;
			target.draft = { title: "Feria del libro" };
			target.failedUrls = [url];
			target.failedPageReads = [{ url, reason }];
			target.open = true;
		});

		try {
			const notice = el.shadowRoot?.querySelector("[data-failed-urls]");
			expect(notice).not.toBeNull();
			expect(notice?.getAttribute("variant")).toBe("warning");
			expect(notice?.getAttribute("role")).toBe("status");
			const text = notice?.textContent ?? "";
			expect(text).toContain(url);
			expect(text).toMatch(expectedPattern);
			if (rawCode) expect(text).not.toContain(rawCode);
		} finally {
			el.remove();
		}
	},
);

test("el aviso del editor muestra cada enlace fallido con su propio motivo y sin detalles internos", async () => {
	type FailedPageRead = {
		url: string;
		reason: PageReadErrorReason;
		message?: string;
		cause?: unknown;
	};
	type EditorWithReasons = PlanuEventEditor & {
		failedUrls?: readonly string[];
		failedPageReads?: readonly FailedPageRead[];
	};
	const slowUrl = "https://slow.example/MARKER_SLOW_LINK";
	const largeUrl = "https://large.example/MARKER_LARGE_LINK";
	const el = await mount((editor) => {
		const target = editor as EditorWithReasons;
		target.draft = { title: "Feria del libro" };
		target.failedUrls = [slowUrl, largeUrl];
		target.failedPageReads = [
			{
				url: slowUrl,
				reason: "timeout",
				message: "MARKER_EDITOR_INTERNAL",
				cause: new Error("MARKER_EDITOR_STACK"),
			},
			{
				url: largeUrl,
				reason: "too-large",
			},
		];
		target.open = true;
	});

	try {
		const notice = el.shadowRoot?.querySelector("[data-failed-urls]");
		expect(notice).not.toBeNull();
		const text = notice?.textContent ?? "";
		expect(text).toContain(slowUrl);
		expect(text).toContain(largeUrl);
		expect(text).toMatch(/took too long|timed out/i);
		expect(text).toMatch(/too large|too big/i);
		expect(text).not.toContain("too-large");
		expect(text).not.toContain("MARKER_EDITOR_INTERNAL");
		expect(text).not.toContain("MARKER_EDITOR_STACK");
	} finally {
		el.remove();
	}
});

test("al editar un evento existente no muestra el aviso aunque failedPageReads tenga datos", async () => {
	type FailedPageRead = { url: string; reason: PageReadErrorReason };
	type EditorWithReasons = PlanuEventEditor & {
		failedPageReads?: readonly FailedPageRead[];
	};
	const el = await mount((editor) => {
		const target = editor as EditorWithReasons;
		target.event = {
			id: "ev-1",
			title: "Feria del libro",
			description: "",
			location: "",
			memberIds: ["u1"],
			roles: {},
			allDay: true,
			isPublic: false,
			tags: [],
		};
		target.failedPageReads = [
			{ url: "https://slow.example/MARKER_HIDDEN", reason: "timeout" },
		];
		target.open = true;
	});

	try {
		expect(el.shadowRoot?.querySelector("[data-failed-urls]")).toBeNull();
	} finally {
		el.remove();
	}
});

test("una generación en la nube muestra tokens y coste estimado; en el dispositivo no", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria del libro" };
		editor.draftSource = "in_cloud";
		editor.draftUsage = {
			model: "gemini-2.5-flash-lite",
			promptTokenCount: 1000,
			candidatesTokenCount: 234,
			totalTokenCount: 1234,
		};
		editor.open = true;
	});

	const line = el.shadowRoot?.querySelector("[data-ai-usage]");
	expect(line?.textContent).toContain("1,234 tokens");
	expect(line?.textContent).toContain("(estimate)");
	expect(line?.getAttribute("role")).toBe("status");

	el.draftSource = "on_device";
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("[data-ai-usage]")).toBeNull();

	el.remove();
});

// --- Date range limits (HU-637) ---------------------------------------------

/** Types into a date/time field the way the picker does: value, then events. */
async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = field(el, name);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await (input as InputHost).updateComplete;
	await el.updateComplete;
	await (input as InputHost).updateComplete;
}

/** The native `<input>` inside a `wa-input`: what the browser enforces. */
function nativeInput(el: PlanuEventEditor, name: string): HTMLInputElement {
	const inner = field(el, name).shadowRoot?.querySelector("input");
	if (!inner) throw new Error(`Field "${name}" has no native input`);
	return inner;
}

test("el selector de fin no admite fechas anteriores al inicio, y viceversa", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");
	const attr = (name: string, attribute: string) =>
		field(el, name).getAttribute(attribute);

	expect(attr("endDate", "min")).toBeNull();
	expect(attr("startDate", "max")).toBeNull();

	await typeField(el, "startDate", "2026-07-04");
	expect(attr("endDate", "min")).toBe("2026-07-04");

	await typeField(el, "endDate", "2026-07-10");
	expect(attr("startDate", "max")).toBe("2026-07-10");

	// wa-input must hand the limit down to the native picker.
	await (field(el, "endDate") as InputHost).updateComplete;
	expect(nativeInput(el, "endDate").min).toBe("2026-07-04");
	expect(nativeInput(el, "startDate").max).toBe("2026-07-10");

	el.remove();
});

test("un fin escrito antes del inicio se ajusta al inicio, y al revés", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "endDate", "2026-07-01");
	expect(field(el, "endDate").value).toBe("2026-07-04");

	await typeField(el, "startDate", "2026-07-30");
	expect(field(el, "startDate").value).toBe("2026-07-04");
	expect(field(el, "endDate").getAttribute("min")).toBe("2026-07-04");

	el.remove();
});

test("los límites parten de las fechas guardadas del evento", async () => {
	const el = await mount((editor) => {
		editor.open = true;
		editor.draft = {
			startDate: new Date(2026, 7, 1),
			endDate: new Date(2026, 7, 15),
		};
	});

	expect(field(el, "endDate").getAttribute("min")).toBe("2026-08-01");
	expect(field(el, "startDate").getAttribute("max")).toBe("2026-08-15");

	el.remove();
});

test("el mismo día en varios días, la hora de fin no puede ser anterior a la de inicio", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "endDate", "2026-07-04");
	await typeField(el, "startTime", "19:30");
	expect(field(el, "endTime").getAttribute("min")).toBe("19:30");

	await typeField(el, "endTime", "18:00");
	expect(field(el, "endTime").value).toBe("19:30");

	// Different days: any end time is fine.
	await typeField(el, "endDate", "2026-07-05");
	expect(field(el, "endTime").getAttribute("min")).toBeNull();

	el.remove();
});

test("mover el inicio después del fin, el mismo día en varios días, arrastra la hora de fin", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "endDate", "2026-07-04");
	await typeField(el, "startTime", "09:00");
	await typeField(el, "endTime", "10:00");

	await typeField(el, "startTime", "11:00");
	expect(field(el, "endTime").value).toBe("11:00");

	el.remove();
});

test("igualar las fechas con una hora de fin anterior arrastra la hora de fin", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "endDate", "2026-07-05");
	await typeField(el, "startTime", "19:30");
	await typeField(el, "endTime", "08:00");
	expect(field(el, "endTime").value).toBe("08:00");

	await typeField(el, "endDate", "2026-07-04");
	expect(field(el, "endTime").value).toBe("19:30");

	el.remove();
});

// --- An event never has only a start (HU-786) -------------------------------

test("poner la fecha de inicio pone la de fin ese mismo día", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");

	await typeField(el, "startDate", "2026-07-04");
	expect(field(el, "endDate").value).toBe("2026-07-04");
	expect(field(el, "endTime").value).toBe("");

	el.remove();
});

test("poner la hora de inicio pone la de fin una hora después", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "19:30");
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	expect(field(el, "endTime").value).toBe("20:30");

	el.remove();
});

test("mover el inicio arrastra el fin automático, conservando la duración", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "19:30");
	await typeField(el, "startDate", "2026-07-10");
	expect(field(el, "endDate").value).toBe("2026-07-10");
	expect(field(el, "endTime").value).toBe("20:30");

	await typeField(el, "startTime", "23:30");
	expect(field(el, "endDate").value).toBe("2026-07-11");
	expect(field(el, "endTime").value).toBe("00:30");

	el.remove();
});

test("un fin que la persona cambió no se pisa al mover el inicio", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	await chooseHow(el, "multiDay");

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "endDate", "2026-07-15");
	await typeField(el, "startDate", "2026-07-06");
	expect(field(el, "endDate").value).toBe("2026-07-15");

	el.remove();
});

test("un evento con fin guardado no lo cambia al mover el inicio", async () => {
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Viaje",
			startDate: new Date(2026, 6, 4),
			endDate: new Date(2026, 6, 15),
			allDay: true,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	await typeField(el, "startDate", "2026-07-06");
	expect(field(el, "endDate").value).toBe("2026-07-15");

	el.remove();
});

test("vaciar el fin y guardar con inicio avisa y no guarda", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Cena");
	await chooseHow(el, "multiDay");
	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "endDate", "");
	submit(el);
	await el.updateComplete;

	expect(repository.calls).toHaveLength(0);
	const alert = el.shadowRoot?.querySelector(
		'[data-field-error="endDate"][role="alert"]',
	);
	expect(alert?.textContent?.trim()).toBe(
		"An event with a start date needs an end date.",
	);

	el.remove();
});

test("un evento heredado con solo inicio se guarda con el fin completado", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = {
			id: "1",
			title: "Feria",
			startDate: new Date(2026, 6, 4),
			endDate: null,
			allDay: true,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: new Date(2026, 6, 4),
		endDate: new Date(2026, 6, 4),
		allDay: true,
	});

	el.remove();
});

test("sin conexión, guardar un evento nuevo avisa y no llama al servidor", async () => {
	const create = vi.fn(() => new Promise<never>(() => {}));
	const el = await mount((editor) => {
		setState(editor, "eventRepository", { create });
		setState(editor, "user", { uid: "abc" });
		setState(editor, "connectivity", {
			online: () => false,
			subscribe: () => () => {},
		});
		editor.open = true;
	});

	await fillTitle(el, "Cena de prueba");
	submit(el);

	await vi.waitFor(() => expect(errorText(el)).toMatch(/connection|conexión/i));
	expect(create).not.toHaveBeenCalled();
	el.remove();
});

const offlineConnectivity = {
	online: () => false,
	subscribe: () => () => {},
};

test("sin conexión y sin modelo en el dispositivo, sugerir etiquetas queda deshabilitado con su explicación", async () => {
	const el = await mount((editor) => {
		setState(editor, "aiAvailable", true);
		setState(editor, "connectivity", offlineConnectivity);
		editor.open = true;
	});

	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes("Suggest tags with AI"),
	);
	expect(boton?.hasAttribute("disabled")).toBe(true);
	expect(el.shadowRoot?.querySelector("[data-offline]")).not.toBeNull();

	el.remove();
});

test("sin conexión pero con el modelo en el dispositivo, sugerir etiquetas sigue disponible", async () => {
	const el = await mount((editor) => {
		setState(editor, "aiAvailable", true);
		setState(editor, "localAvailability", "available");
		setState(editor, "connectivity", offlineConnectivity);
		editor.open = true;
	});

	const boton = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes("Suggest tags with AI"),
	);
	expect(boton?.hasAttribute("disabled")).toBe(false);
	expect(el.shadowRoot?.querySelector("[data-offline]")).toBeNull();

	el.remove();
});

test("con el editor abierto la app no se actualiza sola, y al cerrarlo sí", async () => {
	const releases: Array<ReturnType<typeof vi.fn>> = [];
	const hold = vi.spyOn(busyGuard, "hold").mockImplementation(() => {
		const release = vi.fn();
		releases.push(release);
		return release;
	});
	const el = await mount((editor) => {
		editor.open = true;
	});
	expect(releases).toHaveLength(1);
	expect(releases[0]).not.toHaveBeenCalled();

	el.open = false;
	await el.updateComplete;
	expect(releases[0]).toHaveBeenCalledOnce();

	el.open = true;
	await el.updateComplete;
	expect(releases).toHaveLength(2);
	el.remove();
	expect(releases[1]).toHaveBeenCalledOnce();

	// Moved in the page while open: it holds again when reconnected.
	const moved = await mount((editor) => {
		editor.open = true;
	});
	const before = releases.length;
	moved.remove();
	document.body.append(moved);
	await moved.updateComplete;
	expect(releases).toHaveLength(before + 1);
	moved.remove();
	hold.mockRestore();
});

// --- «More information» link (GH-785) ---------------------------------------

test("el enlace de más información tiene su campo, prerrellenado del borrador", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria", infoUrl: "https://feria.example" };
		editor.open = true;
	});

	const input = field(el, "infoUrl");
	expect(input.getAttribute("label")).toBe("More information (link)");
	expect(input.getAttribute("type")).toBe("url");
	expect(input.value).toBe("https://feria.example");

	el.remove();
});

test("guardar lleva el enlace, sin espacios", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Feria del libro");
	await setField(el, "infoUrl", "  https://feria.example/info  ");
	await submitAndWaitForClose(el);

	const saved = repository.calls[0]?.values as { infoUrl: string };
	expect(saved.infoUrl).toBe("https://feria.example/info");

	el.remove();
});

test("un enlace javascript: no se guarda y se explica por qué", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Feria del libro");
	await setField(el, "infoUrl", "javascript:alert(1)");
	submit(el);
	await el.updateComplete;

	await vi.waitFor(() => {
		const alert = el.shadowRoot?.querySelector(
			'[data-field-error="infoUrl"][role="alert"]',
		);
		expect(alert?.textContent?.trim()).toBe(
			"The link must start with http:// or https://.",
		);
	});
	expect(repository.calls).toHaveLength(0);

	el.remove();
});

// --- Collapsible sections (HU-837) ------------------------------------------

const openSections = (el: PlanuEventEditor): string[] =>
	[...(el.shadowRoot?.querySelectorAll("details[open]") ?? [])].map(
		(details) => details.getAttribute("data-field") ?? "",
	);

test("arriba quedan título, fechas y lugar; el resto, plegado", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});
	const order = [
		...(el.shadowRoot?.querySelectorAll("form [name], form details") ?? []),
	].map((n) => n.getAttribute("data-field") ?? n.getAttribute("name"));

	expect(order.slice(0, 8)).toEqual([
		"title",
		"startDate",
		"startTime",
		"endTime",
		"kind",
		"location",
		"description",
		"tags",
	]);
	expect(
		[...(el.shadowRoot?.querySelectorAll("details") ?? [])].map((d) =>
			d.getAttribute("data-field"),
		),
	).toEqual(["tags", "extras"]);
	expect(openSections(el)).toEqual([]);
	expect(el.shadowRoot?.querySelectorAll("#cover")).toHaveLength(1);

	el.remove();
});

test("lo escrito en secciones cerradas se guarda", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});
	await fillTitle(el, "Feria del libro");
	await setField(el, "description", "Casetas");
	await setField(el, "infoUrl", "https://feria.example");
	expect(openSections(el)).toEqual([]);
	await submitAndWaitForClose(el);

	expect(repository.calls[0]?.values).toMatchObject({
		description: "Casetas",
		infoUrl: "https://feria.example",
	});

	el.remove();
});

test("al editar se abren las secciones con contenido", async () => {
	const el = await mount((editor) => {
		editor.draft = {
			title: "Feria",
			description: "Casetas",
			infoUrl: "https://feria.example",
			imageUrl: IMAGEN,
			tags: ["cine"],
		};
		editor.open = true;
	});

	expect(openSections(el)).toEqual(["tags", "extras"]);

	el.remove();
});

test("si la subida de la portada falló, su sección se abre", async () => {
	const el = await mount((editor) => {
		editor.draft = { title: "Feria" };
		editor.coverUploadFailed = true;
		editor.open = true;
	});

	expect(openSections(el)).toEqual(["extras"]);

	el.remove();
});

test.each([
	["nope", "el navegador"],
	["javascript:alert(1)", "el esquema"],
])("un enlace no válido (%s, lo rechaza %s) abre su sección", async (url) => {
	const el = await mount((editor) => {
		setState(editor, "eventRepository", fakeRepository());
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});
	await fillTitle(el, "Feria del libro");
	await setField(el, "infoUrl", url);
	submit(el);

	await vi.waitFor(() => expect(openSections(el)).toEqual(["extras"]));

	el.remove();
});

test("on a narrow screen the pinned Save bar reserves its room, until it closes", async () => {
	const { innerWidth, innerHeight } = window;
	await page.viewport(320, 640);
	const root = document.documentElement;
	const reserved = () => root.style.getPropertyValue("--planu-bottom-bar");
	const el = await mount((editor) => {
		editor.open = true;
	});

	await vi.waitFor(() => expect(reserved()).toMatch(/^[1-9]\d*px$/));
	expect(root.style.scrollPaddingBlockEnd).toBe(reserved());

	await page.viewport(1024, 640);
	await vi.waitFor(() => expect(reserved()).toBe(""));
	await page.viewport(320, 640);
	await vi.waitFor(() => expect(reserved()).not.toBe(""));

	el.open = false;
	await el.updateComplete;
	expect(reserved()).toBe("");
	expect(root.style.scrollPaddingBlockEnd).toBe("");

	el.remove();
	await page.viewport(innerWidth, innerHeight);
});

// --- «When» block (HU-838) --------------------------------------------------

test("en inglés el bloque «Cuándo» usa leyendas y etiquetas en inglés, no cadenas fijas en español", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const topFieldsets = [
		...(el.shadowRoot?.querySelectorAll(
			"form fieldset:not(fieldset fieldset)",
		) ?? []),
	];
	expect(topFieldsets).toHaveLength(1);
	const whenFieldset = topFieldsets[0] ?? null;
	expect(
		whenFieldset?.querySelector(":scope > legend")?.textContent?.trim(),
	).toBe("When");

	const whenLocator = page.getByRole("group", { name: "When", exact: true });
	expect(whenLocator.query()).toBe(whenFieldset);

	const labelOf = (container: Element | null, name: string) => {
		const input = container?.querySelector(`[name="${name}"]`);
		return (
			input?.getAttribute("label")?.trim() ||
			input?.querySelector('[slot="label"]')?.textContent?.trim() ||
			""
		);
	};

	// One day: Day, Starts, Ends, and no endDate.
	expect(whenFieldset?.querySelector('[name="endDate"]')).toBeNull();
	expect(labelOf(whenFieldset, "startDate")).toBe("Day");
	expect(labelOf(whenFieldset, "startTime")).toBe("Starts");
	expect(labelOf(whenFieldset, "endTime")).toBe("Ends");

	// Multi-day: Starts (optional) and Ends (optional) with 4 inputs.
	await chooseHow(el, "multiDay");
	const startGroup = whenLocator
		.getByRole("group", { name: /starts?.*optional/i })
		.query();
	const endGroup = whenLocator
		.getByRole("group", { name: /ends?.*optional/i })
		.query();
	expect(startGroup).not.toBeNull();
	expect(endGroup).not.toBeNull();
	expect(
		startGroup?.querySelector(":scope > legend")?.textContent?.trim(),
	).toBe("Starts (optional)");
	expect(endGroup?.querySelector(":scope > legend")?.textContent?.trim()).toBe(
		"Ends (optional)",
	);
	expect(labelOf(startGroup, "startDate")).toMatch(/date/i);
	expect(labelOf(startGroup, "startTime")).toMatch(/time/i);
	expect(labelOf(endGroup, "endDate")).toMatch(/date/i);
	expect(labelOf(endGroup, "endTime")).toMatch(/time/i);

	el.remove();
});

// --- Clear event dates (HU-884) ---------------------------------------------

test("en móvil se pueden vaciar inicio y fin ya introducidos (incluida la hora) con un control visible y accesible", async () => {
	const { innerWidth, innerHeight } = window;
	await page.viewport(320, 640);
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Cena",
			startDate: new Date(2026, 6, 4, 19, 30),
			endDate: new Date(2026, 6, 6, 23, 0),
			allDay: false,
			kind: "multiDay",
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	try {
		await Promise.all(
			[
				...(el.shadowRoot?.querySelectorAll<InputHost>(
					"fieldset wa-input, fieldset wa-button",
				) ?? []),
			].map((node) => node.updateComplete),
		);

		const viewportWidth = document.documentElement.clientWidth;
		const when = page.getByRole("group", { name: "When", exact: true });
		for (const [groupPattern, dateName, timeName] of [
			[/starts?/i, "startDate", "startTime"],
			[/ends?/i, "endDate", "endTime"],
		] as const) {
			const group = when.getByRole("group", { name: groupPattern });
			const buttons = group.getByRole("button", { name: /\S+/ });
			const visible = buttons.elements();
			expect(visible.length).toBeGreaterThan(0);
			for (const button of visible) {
				const rect = button.getBoundingClientRect();
				expect(rect.width).toBeGreaterThan(0);
				expect(rect.height).toBeGreaterThan(0);
				expect(rect.left).toBeGreaterThanOrEqual(0);
				expect(rect.right).toBeLessThanOrEqual(viewportWidth + 0.5);
			}

			await buttons.first().click();
			await (field(el, dateName) as InputHost).updateComplete;
			await el.updateComplete;
			await Promise.all([
				(field(el, dateName) as InputHost).updateComplete,
				(field(el, timeName) as InputHost).updateComplete,
			]);
			if (field(el, timeName).value !== "" && buttons.elements().length > 0) {
				await buttons.last().click();
				await (field(el, timeName) as InputHost).updateComplete;
				await el.updateComplete;
				await (field(el, timeName) as InputHost).updateComplete;
			}
		}

		expect(field(el, "startDate").value).toBe("");
		expect(field(el, "startTime").value).toBe("");
		expect(field(el, "endDate").value).toBe("");
		expect(field(el, "endTime").value).toBe("");
	} finally {
		el.remove();
		await page.viewport(innerWidth, innerHeight);
	}
});

test("al guardar, la fecha vaciada desaparece en un evento ya existente y no vuelve al reabrirlo", async () => {
	const repository = fakeRepository();
	const existing = {
		id: "1",
		title: "Cena",
		startDate: new Date(2026, 6, 4, 19, 30),
		endDate: new Date(2026, 6, 6, 23, 0),
		allDay: false,
		kind: "window" as const,
		isPublic: false,
		memberIds: ["abc"],
		roles: {},
		tags: [],
	};
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = existing;
		editor.open = true;
	});

	try {
		await Promise.all(
			[
				...(el.shadowRoot?.querySelectorAll<InputHost>(
					"fieldset wa-input, fieldset wa-button",
				) ?? []),
			].map((node) => node.updateComplete),
		);

		const when = page.getByRole("group", { name: "When", exact: true });
		const startButtons = when
			.getByRole("group", { name: /starts?/i })
			.getByRole("button", { name: /\S+/ });
		expect(startButtons.elements().length).toBeGreaterThan(0);
		await startButtons.first().click();
		await (field(el, "startDate") as InputHost).updateComplete;
		await el.updateComplete;
		await Promise.all([
			(field(el, "startDate") as InputHost).updateComplete,
			(field(el, "startTime") as InputHost).updateComplete,
		]);
		if (
			field(el, "startTime").value !== "" &&
			startButtons.elements().length > 0
		) {
			await startButtons.last().click();
			await (field(el, "startTime") as InputHost).updateComplete;
			await el.updateComplete;
			await (field(el, "startTime") as InputHost).updateComplete;
		}
		await submitAndWaitForClose(el);

		expect(repository.calls).toHaveLength(1);
		expect(repository.calls[0]?.id).toBe("1");
		expect(repository.calls[0]?.values).toMatchObject({
			startDate: null,
			endDate: new Date(2026, 6, 6, 23, 0),
			allDay: false,
		});

		const withoutStart = {
			...existing,
			...(repository.calls[0]?.values as Partial<typeof existing>),
		};
		el.event = withoutStart;
		el.open = true;
		await el.updateComplete;
		await Promise.all(
			[
				...(el.shadowRoot?.querySelectorAll<InputHost>(
					"fieldset wa-input, fieldset wa-button",
				) ?? []),
			].map((node) => node.updateComplete),
		);
		expect(field(el, "startDate").value).toBe("");
		expect(field(el, "startTime").value).toBe("");
		expect(field(el, "endDate").value).toBe("2026-07-06");
		expect(field(el, "endTime").value).toBe("23:00");

		const endButtons = when
			.getByRole("group", { name: /ends?/i })
			.getByRole("button", { name: /\S+/ });
		expect(endButtons.elements().length).toBeGreaterThan(0);
		await endButtons.first().click();
		await (field(el, "endDate") as InputHost).updateComplete;
		await el.updateComplete;
		await Promise.all([
			(field(el, "endDate") as InputHost).updateComplete,
			(field(el, "endTime") as InputHost).updateComplete,
		]);
		if (field(el, "endTime").value !== "" && endButtons.elements().length > 0) {
			await endButtons.last().click();
			await (field(el, "endTime") as InputHost).updateComplete;
			await el.updateComplete;
			await (field(el, "endTime") as InputHost).updateComplete;
		}
		await submitAndWaitForClose(el);

		expect(repository.calls).toHaveLength(2);
		expect(repository.calls[1]?.id).toBe("1");
		expect(repository.calls[1]?.values).toMatchObject({
			startDate: null,
			endDate: null,
			allDay: true,
		});

		el.event = {
			...withoutStart,
			...(repository.calls[1]?.values as Partial<typeof existing>),
		};
		el.open = true;
		await el.updateComplete;
		expect(field(el, "startDate").value).toBe("");
		expect(field(el, "startTime").value).toBe("");
		expect(field(el, "endDate").value).toBe("");
		expect(field(el, "endTime").value).toBe("");
	} finally {
		el.remove();
	}
});

test("con inicio puesto no se ofrece vaciar el fin; vaciar el inicio conserva el fin y entonces permite vaciarlo", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	try {
		await chooseHow(el, "window");
		await typeField(el, "startDate", "2026-07-04");
		await typeField(el, "startTime", "19:30");
		await Promise.all(
			[
				...(el.shadowRoot?.querySelectorAll<InputHost>(
					"fieldset wa-input, fieldset wa-button",
				) ?? []),
			].map((node) => node.updateComplete),
		);

		const when = page.getByRole("group", { name: "When", exact: true });
		const startButtons = when
			.getByRole("group", { name: /starts?/i })
			.getByRole("button", { name: /\S+/ });
		const endButtons = when
			.getByRole("group", { name: /ends?/i })
			.getByRole("button", { name: /\S+/ });

		// With a start set, "Clear end" is not offered.
		expect(endButtons.elements()).toHaveLength(0);
		expect(startButtons.elements().length).toBeGreaterThan(0);

		el.open = false;
		await el.updateComplete;
		el.event = {
			id: "1",
			title: "Cena",
			startDate: new Date(2026, 6, 4, 19, 30),
			endDate: new Date(2026, 6, 6, 23, 0),
			allDay: false,
			kind: "window",
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		el.open = true;
		await el.updateComplete;
		await Promise.all(
			[
				...(el.shadowRoot?.querySelectorAll<InputHost>(
					"fieldset wa-input, fieldset wa-button",
				) ?? []),
			].map((node) => node.updateComplete),
		);

		expect(endButtons.elements()).toHaveLength(0);
		expect(startButtons.elements().length).toBeGreaterThan(0);

		// Clearing the start keeps the end intact.
		await startButtons.first().click();
		await (field(el, "startDate") as InputHost).updateComplete;
		await el.updateComplete;
		await Promise.all([
			(field(el, "startDate") as InputHost).updateComplete,
			(field(el, "startTime") as InputHost).updateComplete,
		]);
		if (
			field(el, "startTime").value !== "" &&
			startButtons.elements().length > 0
		) {
			await startButtons.last().click();
			await (field(el, "startTime") as InputHost).updateComplete;
			await el.updateComplete;
			await (field(el, "startTime") as InputHost).updateComplete;
		}

		expect(field(el, "startDate").value).toBe("");
		expect(field(el, "startTime").value).toBe("");
		expect(field(el, "endDate").value).toBe("2026-07-06");
		expect(field(el, "endTime").value).toBe("23:00");

		// Without a start, "Clear end" is offered and clears the end.
		await Promise.all(
			[
				...(el.shadowRoot?.querySelectorAll<InputHost>("fieldset wa-button") ??
					[]),
			].map((node) => node.updateComplete),
		);
		expect(endButtons.elements().length).toBeGreaterThan(0);
		await endButtons.first().click();
		await (field(el, "endDate") as InputHost).updateComplete;
		await el.updateComplete;
		await Promise.all([
			(field(el, "endDate") as InputHost).updateComplete,
			(field(el, "endTime") as InputHost).updateComplete,
		]);
		if (field(el, "endTime").value !== "" && endButtons.elements().length > 0) {
			await endButtons.last().click();
			await (field(el, "endTime") as InputHost).updateComplete;
			await el.updateComplete;
			await (field(el, "endTime") as InputHost).updateComplete;
		}

		expect(field(el, "endDate").value).toBe("");
		expect(field(el, "endTime").value).toBe("");
		expect(endButtons.elements()).toHaveLength(0);
	} finally {
		el.remove();
	}
});

// --- Public event flag (HU-863) ---------------------------------------------

function publicCheckbox(el: PlanuEventEditor): HTMLInputElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLInputElement>(
			'input[type="checkbox"][name="isPublic"]',
		) ?? null
	);
}

test("un evento nuevo empieza con isPublic desmarcado y guarda isPublic: false", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	try {
		const checkbox = publicCheckbox(el);
		expect(checkbox).not.toBeNull();
		if (!checkbox) return;
		expect(checkbox.checked).toBe(false);

		await fillTitle(el, "Cena en casa");
		await submitAndWaitForClose(el);

		expect(repository.calls).toHaveLength(1);
		expect(repository.calls[0]?.values).toMatchObject({ isPublic: false });
	} finally {
		el.remove();
	}
});

test("marcar un evento nuevo como público guarda isPublic: true", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	try {
		const checkbox = publicCheckbox(el);
		expect(checkbox).not.toBeNull();
		if (!checkbox) return;

		await fillTitle(el, "Concierto en la plaza");
		checkbox.click();
		await el.updateComplete;
		expect(checkbox.checked).toBe(true);

		await submitAndWaitForClose(el);

		expect(repository.calls).toHaveLength(1);
		expect(repository.calls[0]?.values).toMatchObject({ isPublic: true });
	} finally {
		el.remove();
	}
});

test("editar un evento público abre la casilla marcada y permite desmarcarlo al guardar", async () => {
	const repository = fakeRepository();
	const publicEvent = {
		id: "1",
		title: "Festival de verano",
		userId: "abc",
		allDay: true,
		isPublic: true,
		memberIds: ["abc"],
		roles: {},
		tags: [],
	};
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = publicEvent;
		editor.open = true;
	});

	try {
		const checkbox = publicCheckbox(el);
		expect(checkbox).not.toBeNull();
		if (!checkbox) return;
		expect(checkbox.checked).toBe(true);

		await submitAndWaitForClose(el);
		expect(repository.calls).toHaveLength(1);
		expect(repository.calls[0]?.id).toBe("1");
		expect(repository.calls[0]?.values).toMatchObject({ isPublic: true });

		el.event = publicEvent;
		el.open = true;
		await el.updateComplete;

		const reopened = publicCheckbox(el);
		expect(reopened).not.toBeNull();
		if (!reopened) return;
		expect(reopened.checked).toBe(true);
		reopened.click();
		await el.updateComplete;
		expect(reopened.checked).toBe(false);

		await submitAndWaitForClose(el);
		expect(repository.calls).toHaveLength(2);
		expect(repository.calls[1]?.id).toBe("1");
		expect(repository.calls[1]?.values).toMatchObject({ isPublic: false });
	} finally {
		el.remove();
	}
});

test("la casilla de evento público tiene etiqueta, ayuda asociada por aria-describedby y marca cambios sin guardar", async () => {
	const link = document.createElement("a");
	link.href = "/app/elsewhere";
	document.body.append(link);
	const router = vi.fn((event: Event) => event.preventDefault());
	const onClick = (event: Event) => {
		if (event.target === link) router(event);
	};
	window.addEventListener("click", onClick);

	const el = await mount((editor) => {
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	try {
		const checkbox = publicCheckbox(el);
		expect(checkbox).not.toBeNull();
		if (!checkbox) return;
		// It sits in a collapsed section: open it as a person would.
		checkbox.closest("details")?.querySelector("summary")?.click();
		const byRole = page.getByRole("checkbox", { name: "It is a public event" });
		expect(byRole.query()).toBe(checkbox);

		const hintId = checkbox.getAttribute("aria-describedby");
		expect(hintId).toBeTruthy();
		const hint = hintId ? el.shadowRoot?.getElementById(hintId) : null;
		expect(hint).not.toBeNull();
		expect(hint?.textContent?.trim()).toMatch(/private/i);
		expect(hint?.textContent?.trim()).toMatch(/suggest/i);

		checkbox.click();
		await el.updateComplete;

		const unload = new Event("beforeunload", { cancelable: true });
		window.dispatchEvent(unload);
		expect(unload.defaultPrevented).toBe(true);

		link.click();
		await el.updateComplete;
		const dialog = el.shadowRoot?.querySelector<
			HTMLElement & { open: boolean }
		>("wa-dialog[data-leave]");
		expect(router).not.toHaveBeenCalled();
		expect(dialog?.open).toBe(true);
	} finally {
		window.removeEventListener("click", onClick);
		link.remove();
		el.remove();
	}
});
