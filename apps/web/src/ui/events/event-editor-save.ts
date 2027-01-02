import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";

import { msg } from "@lit/localize";
import { html, nothing } from "lit";
import type { AnalyticsPort } from "../../application/ports/analytics.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import { saveEvent } from "../../application/save-event.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type { DateFields } from "../../domain/date-fields.js";
import {
	type PlanuEvent,
	type StoredEvent,
	titleTooShortMessage,
} from "../../domain/event.js";
import { writableEventSchema } from "../../domain/event-period.js";
import { spansSeveralDays } from "../../domain/event-plan.js";
import {
	fromPlanZone,
	inPlanZone,
	timeZoneToSave,
} from "../../domain/event-time-zone.js";
import type { CoverField } from "./cover-field.js";
import { readEditorPeriod } from "./event-editor-dates.js";
import {
	kindToSave,
	readHoursForHow,
	readPlanFromForm,
} from "./event-editor-plan.js";
import { revealSection } from "./form-section.js";
import type { HoursField } from "./hours-field.js";
import type { How } from "./how-question.js";
import type { TagField } from "./tag-field.js";

export interface EditorSubmission {
	form: HTMLFormElement;
	eventRepository: EventRepositoryPort;
	analytics: AnalyticsPort;
	user: Pick<SessionUser, "uid">;
	/** Present in edit mode. */
	event: StoredEvent | undefined;
	draft: Partial<PlanuEvent> | undefined;
	isFirstEvent: boolean;
	connectivity: Connectivity;
	how: How;
	currentDates: DateFields;
	hoursField: Pick<HoursField, "read">;
	coverField: Pick<CoverField, "imageUrl" | "coverFocus">;
	tagField: Pick<TagField, "tags">;
	chosenHow: How | undefined;
	typedDates: Partial<DateFields>;
	/** Called once everything is valid and the write starts. */
	onSaving?: () => void;
}

interface Failure {
	ok: false;
	message: string;
	field?: PropertyKey | undefined;
}

export type SubmitResult = { ok: true } | Failure;

const failure = (message: string, field?: PropertyKey): Failure => ({
	ok: false,
	message,
	field,
});

function formValues(options: EditorSubmission) {
	const { event, user, how, chosenHow } = options;
	const data = new FormData(options.form);
	const text = (key: string) => String(data.get(key) ?? "").trim();
	const period = readEditorPeriod(how, text, options.currentDates);
	return {
		data,
		values: {
			title: text("title"),
			description: text("description"),
			location: text("location"),
			startDate: period.startDate,
			endDate: period.endDate,
			allDay: period.allDay,
			kind: kindToSave({
				how,
				savedKind: event?.kind,
				chosenHow,
				spansDays: event !== undefined && spansSeveralDays(event),
				isNew: event === undefined,
			}),
			imageUrl: options.coverField.imageUrl,
			coverFocus: options.coverField.coverFocus,
			infoUrl: text("infoUrl"),
			userId: user.uid,
			tags: options.tagField.tags,
			isPublic: data.has("isPublic"),
		},
	};
}

/** The event the form holds, validated, or why it can't be saved. */
function readSubmission(options: EditorSubmission) {
	const { how, chosenHow, draft } = options;
	// The form holds the hours of the plan's zone: read against those.
	const event = options.event && inPlanZone(options.event);
	const { data, values } = formValues({ ...options, event });
	const plan = readPlanFromForm(how, data, {
		chosenHow,
		typedDateCount: Object.keys(options.typedDates).length,
		existing: event,
	});
	if (!plan) {
		return failure(
			msg("Choose both a day and a time for your plan."),
			"plannedAt",
		);
	}
	const stored = { ...event, ...draft };
	const read = readHoursForHow(how, stored, options.hoursField);
	if ("error" in read) return failure(read.error, "hours");
	const parsed = writableEventSchema().safeParse({
		...plan,
		...read.hours,
		...values,
	});
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		return failure(issue?.message ?? msg("Check the form."), issue?.path[0]);
	}
	return { ok: true as const, values: parsed.data };
}

export async function submitEventEditor(
	options: EditorSubmission,
): Promise<SubmitResult> {
	const read = readSubmission(options);
	if (!read.ok) return read;
	const { event, connectivity } = options;
	// Creating needs the server (a transaction); editing is stored on the
	// device and syncs later. Say so before trying, not after a failure.
	if (event === undefined && !connectivity.online()) {
		return failure(
			msg(
				"You are offline. A new plan needs a connection; you can still edit the ones you have.",
			),
		);
	}
	options.onSaving?.();
	const values = fromPlanZone(read.values, event);
	try {
		await saveEvent(options.eventRepository, options.analytics, {
			values: { ...values, ...timeZoneToSave(event, values) },
			ownerUid: options.user.uid,
			editingId: event?.id,
			isFirstEvent: () => options.isFirstEvent,
		});
		return { ok: true };
	} catch {
		// The user sees the failure and can try again.
		return failure(msg("The plan could not be saved. Please try again."));
	}
}

/** The buttons of the form, and the error that has no field of its own. */
export function renderEditorActions(options: {
	error: string;
	saving: boolean;
	uploading: boolean;
	onCancel: () => void;
}) {
	const { error, saving, uploading } = options;
	// By the buttons, where the person is when saving fails.
	return html`${
		error
			? html`<wa-callout variant="danger" role="alert">${error}</wa-callout>`
			: nothing
	}
		<div class="actions wa-cluster wa-justify-content-end">
			<wa-button appearance="outlined" data-cancel @click=${options.onCancel}>
				${msg("Cancel")}
			</wa-button>
			<wa-button
				variant="brand"
				type="submit"
				?disabled=${saving || uploading}
			>
				${saving ? msg("Saving…") : msg("Save plan")}
			</wa-button>
		</div>`;
}

const TITLE_ERROR_ID = "title-error";

/**
 * On the host and on the `<input>` inside it, which is the one a screen reader
 * is on. An id can't be referenced from that shadow root, so the inner one
 * carries the text itself. No message removes the marks.
 */
function describeTitle(root: ParentNode, message: string): void {
	const title = root.querySelector<HTMLElement>('[name="title"]');
	const input = title?.shadowRoot?.querySelector("input");
	const marks = [
		[title, "aria-describedby", TITLE_ERROR_ID],
		[title, "aria-invalid", "true"],
		[input, "aria-description", message],
		[input, "aria-invalid", "true"],
	] as const;
	for (const [node, name, value] of marks) {
		if (message) node?.setAttribute(name, value);
		else node?.removeAttribute(name);
	}
}

/** Removes the title's error once what is typed would be accepted. */
export function clearFixedTitleError(domEvent: Event): void {
	const input = domEvent.target as HTMLInputElement;
	const root = input.getRootNode() as ShadowRoot;
	const note = root.querySelector('[data-field-error="title"]');
	const { title } = writableEventSchema().shape;
	if (!note || !title.safeParse((input.value ?? "").trim()).success) return;
	note.remove();
	describeTitle(root, "");
}

/**
 * The browser blocks the submit on its own, and says nothing about a field it
 * cannot focus.
 */
export function handleInvalidControl(
	domEvent: Event,
	root: ParentNode,
	fail: (message: string, field: PropertyKey) => void,
): void {
	const control = domEvent.target as Element;
	if (control.getAttribute("name") === "title") {
		// No native bubble: the app says it next to the field.
		domEvent.preventDefault();
		fail(titleTooShortMessage(), "title");
	} else if (root.querySelector('[name="title"]:invalid')) {
		// An invalid title comes first: it keeps the focus and the screen.
		domEvent.preventDefault();
	} else {
		revealSection(root, control.closest("details")?.dataset["field"]);
	}
}

/**
 * Writes a field's error right below its control, focuses it and brings the
 * message into view. Returns the message when there is no control on screen:
 * it goes by the buttons.
 */
export function showFieldError(
	root: ParentNode,
	message: string,
	field?: PropertyKey,
): string {
	root.querySelector("[data-field-error]")?.remove();
	describeTitle(root, "");
	revealSection(root, field);
	const name = field === "plannedAt" ? "plannedDate" : String(field);
	const control = root.querySelector<HTMLElement>(
		name === "hours"
			? "[data-field=hours] wa-input,[data-add-shift]"
			: `[name="${name}"]`,
	);
	if (!control) return message;
	const note = document.createElement("small");
	note.role = "alert";
	note.dataset["fieldError"] = name;
	note.style.color = "var(--wa-color-danger-on-quiet)";
	note.textContent = message;
	control.after(note);
	if (name === "title") {
		note.id = TITLE_ERROR_ID;
		describeTitle(root, message);
	}
	control.focus();
	// Pinned actions reserve their height, so this clears them too.
	note.scrollIntoView({ block: "nearest" });
	return "";
}
