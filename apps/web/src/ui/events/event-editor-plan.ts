import { msg } from "@lit/localize";
import { nothing, type ReactiveControllerHost } from "lit";
import {
	type DateFields,
	fromDateFields,
	startMoment,
} from "../../domain/date-fields.js";
import type { PlanuEvent } from "../../domain/event.js";
import { spansSeveralDays } from "../../domain/event-plan.js";
import {
	type OpeningHours,
	planWarning,
	shouldWarnOutsideHours,
} from "../../domain/opening-hours.js";
import { renderSection } from "./form-section.js";
import { type Hours, HoursField } from "./hours-field.js";
import { renderHoursWarning } from "./hours-warning.js";
import { type How, selectHow } from "./how-question.js";
import { PlanField, readPlanFields } from "./plan-field.js";

type Plan = Partial<Pick<PlanuEvent, "plannedAt" | "plannedDurationMin">>;
type StoredHours = Partial<Pick<PlanuEvent, "shifts" | "closedDays">>;

export function selectedHow(
	chosenHow: How | undefined,
	initial: Partial<PlanuEvent>,
	dates: DateFields,
): How {
	return selectHow(
		chosenHow ?? initial.kind,
		spansSeveralDays(fromDateFields(dates)),
	);
}

/** Without plan fields, an untouched one-day event keeps its stored plan. */
export function readPlanFromForm(
	how: How,
	data: FormData,
	options: {
		chosenHow: How | undefined;
		typedDateCount: number;
		existing?: Plan | undefined;
	},
): Plan | undefined {
	const untouched =
		options.chosenHow === undefined && options.typedDateCount === 0;
	const { plannedAt, plannedDurationMin } = options.existing ?? {};
	if (how === "single" && untouched && plannedAt) {
		return {
			plannedAt,
			...(plannedDurationMin === undefined ? {} : { plannedDurationMin }),
		};
	}
	return readPlanFields(data);
}

/**
 * A `multiDay` event drops its hours (ADR 0041). Without the fields on
 * screen, the stored ones are carried so an edit doesn't delete them.
 */
export function readHoursForHow(
	how: How,
	stored: StoredHours,
	hoursField: Pick<HoursField, "read">,
): { hours: Hours } | { error: string } {
	if (how === "multiDay") return { hours: {} };
	if (how === "window") return hoursField.read(stored);
	const { shifts, closedDays } = stored;
	return { hours: { shifts, closedDays } };
}

/**
 * A saved event nobody answered for, still showing what it opened with,
 * keeps its `kind`, set or not.
 */
export function kindToSave(options: {
	how: How;
	savedKind: PlanuEvent["kind"];
	chosenHow: How | undefined;
	spansDays: boolean;
	/** There is no saved event to keep anything from. */
	isNew?: boolean;
}): PlanuEvent["kind"] {
	const { how, savedKind, chosenHow, spansDays, isNew } = options;
	if (how === "single") return undefined;
	const untouched =
		!isNew &&
		chosenHow === undefined &&
		how === selectHow(savedKind, spansDays);
	return untouched ? savedKind : how;
}

/** `warning` is about the planned day and time, so the plan shows it. */
export function renderPlanSection(
	initial: Partial<PlanuEvent>,
	live: DateFields,
	warning: Parameters<typeof renderHoursWarning>[0],
	planField: Pick<PlanField, "render">,
) {
	return planField.render(initial, live, renderHoursWarning(warning));
}

interface EditorPlanOptions {
	getOpeningHours: () => OpeningHours | undefined;
	onEdit: () => void;
}

/** The «how» of a plan: what was answered, and the fields that depend on it. */
export class EditorPlan {
	/** The answer to "What is it like?", once the person gives one. */
	chosenHow: How | undefined;

	readonly planField: PlanField;
	readonly hoursField: HoursField;

	constructor(
		host: ReactiveControllerHost & { renderRoot: ParentNode },
		private readonly options: EditorPlanOptions,
	) {
		this.planField = new PlanField(host, { onEdit: options.onEdit });
		this.hoursField = new HoursField(host, { onEdit: options.onEdit });
	}

	reset(): void {
		this.chosenHow = undefined;
		this.planField.reset();
		this.hoursField.reset();
	}

	/** Removed, not hidden: going back to `window` must not revive it. */
	choose(how: How): void {
		this.chosenHow = how;
		if (how !== "multiDay") return;
		this.planField.clear();
		this.hoursField.clear();
	}

	selected(initial: Partial<PlanuEvent>, dates: DateFields): How {
		return selectedHow(this.chosenHow, initial, dates);
	}

	/** Only "I pick which day I go" has hours and a planned day. */
	render(initial: Partial<PlanuEvent>, live: DateFields, how: How) {
		if (how !== "window") return nothing;
		return [this.#renderHours(initial), this.#renderPlan(initial, live)];
	}

	/** Without a planned day, a one-day period is judged by its start. */
	renderStartWarning(initial: Partial<PlanuEvent>, live: DateFields, how: How) {
		// A planned day is warned about next to its own fields.
		if (how === "window" && this.planField.day(initial)) return nothing;
		if (spansSeveralDays(fromDateFields(live))) return nothing;
		const at = startMoment(live);
		const event = { kind: how === "single" ? undefined : how };
		const hours = this.options.getOpeningHours();
		if (!at || !shouldWarnOutsideHours(event, hours, at)) return nothing;
		return renderHoursWarning("outsideHours");
	}

	#renderPlan(initial: Partial<PlanuEvent>, live: DateFields) {
		const warning = planWarning(
			this.options.getOpeningHours() ?? this.hoursField.current(initial),
			this.planField.day(initial),
			this.planField.moment(initial),
		);
		return renderPlanSection(initial, live, warning, this.planField);
	}

	/** ADR 0041: only a period event has shifts and closed days. */
	#renderHours(initial: Partial<PlanuEvent>) {
		return renderSection(
			"hours",
			msg("Opening hours"),
			Boolean(initial.shifts?.length || initial.closedDays?.length),
			this.hoursField.render(initial),
		);
	}
}
