import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/input/input.js";

import { msg } from "@lit/localize";
import { html, nothing, type ReactiveControllerHost } from "lit";
import { ifDefined } from "lit/directives/if-defined.js";
import type { DateFields } from "../../domain/date-fields.js";
import type { PlanuEvent } from "../../domain/event.js";
import { DEFAULT_PLANNED_DURATION_MIN } from "../../domain/event-plan.js";
import { toInputDate, toInputTime } from "../../domain/format-dates.js";

interface PlanFields {
	plannedDate: string;
	plannedTime: string;
	plannedDurationMin: string;
}

type Plan = Partial<Pick<PlanuEvent, "plannedAt" | "plannedDurationMin">>;

function toPlanFields({ plannedAt, plannedDurationMin }: Plan): PlanFields {
	return {
		plannedDate: toInputDate(plannedAt),
		plannedTime: toInputTime(plannedAt),
		plannedDurationMin: String(
			plannedDurationMin ?? DEFAULT_PLANNED_DURATION_MIN,
		),
	};
}

/**
 * The plan the submitted form holds, empty when there is none; `undefined`
 * when only one of day and time is written.
 */
export function readPlanFields(data: FormData): Plan | undefined {
	const text = (name: keyof PlanFields) => String(data.get(name) ?? "");
	const day = text("plannedDate");
	const time = text("plannedTime");
	if (!day && !time) return {};
	if (!day || !time) return undefined;
	const duration = text("plannedDurationMin");
	return {
		plannedAt: new Date(`${day}T${time}:00`),
		...(duration ? { plannedDurationMin: Number(duration) } : {}),
	};
}

/**
 * The plan of a `window` event in the editor (ADR 0032): a day within the
 * period, a time and a duration. The host decides when to render it.
 */
export class PlanField {
	/** What the person wrote or removed; unset while the event's plan shows. */
	#typed: PlanFields | undefined;

	constructor(
		private readonly host: ReactiveControllerHost & { renderRoot: ParentNode },
		private readonly options: { onEdit: () => void },
	) {}

	reset(): void {
		this.#typed = undefined;
	}

	clear(): void {
		this.#typed = toPlanFields({});
		this.host.requestUpdate();
	}

	/** The day the fields show, at midnight. */
	day(initial: Plan): Date | undefined {
		return this.#at(initial, "00:00");
	}

	/** The day and time the fields show, once both are there. */
	moment(initial: Plan): Date | undefined {
		return this.#at(initial);
	}

	#at(initial: Plan, time?: string): Date | undefined {
		const fields = this.#typed ?? toPlanFields(initial);
		const at = time ?? fields.plannedTime;
		if (!fields.plannedDate || !at) return undefined;
		return new Date(`${fields.plannedDate}T${at}:00`);
	}

	/** `warning` is about the day and time, so it sits right after them. */
	render(initial: Plan, period: DateFields, warning: unknown) {
		const fields = this.#typed ?? toPlanFields(initial);
		const onType = (event: Event) => this.#onType(event, fields);
		return html`<fieldset class="dates" @input=${onType} @change=${onType}>
			<legend>${msg("Your plan (optional)")}</legend>
			<wa-input
				type="date"
				name="plannedDate"
				label=${msg("Day")}
				min=${ifDefined(period.startDate || undefined)}
				max=${ifDefined(period.endDate || undefined)}
				.value=${fields.plannedDate}
			></wa-input>
			<wa-input
				type="time"
				name="plannedTime"
				label=${msg("Time")}
				.value=${fields.plannedTime}
			></wa-input>
			${warning}
			<details data-field="plannedDurationMin">
				<summary>${msg("More options")}</summary>
				<wa-input
					type="number"
					name="plannedDurationMin"
					label=${msg("How long will you stay? (minutes)")}
					min="15"
					max="1440"
					.value=${fields.plannedDurationMin}
				></wa-input>
			</details>
			${this.#renderRemove(fields)}
		</fieldset>`;
	}

	#renderRemove({ plannedDate, plannedTime }: PlanFields) {
		if (!plannedDate && !plannedTime) return nothing;
		return html`<wa-button appearance="plain" @click=${this.#remove}
			>${msg("Remove plan")}</wa-button
		>`;
	}

	#onType(event: Event, shown: PlanFields): void {
		const { name, value } = event.target as HTMLElement & {
			name: keyof PlanFields;
			value: string | null;
		};
		this.#typed = { ...(this.#typed ?? shown), [name]: value ?? "" };
		this.host.requestUpdate();
	}

	readonly #remove = (): void => {
		this.clear();
		this.options.onEdit();
		// The button goes away with the plan: keep the focus in its group.
		this.host.renderRoot
			.querySelector<HTMLElement>('[name="plannedDate"]')
			?.focus();
	};
}
