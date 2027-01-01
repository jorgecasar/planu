import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
	type ReportProblemPayload,
	type ReportProblemPort,
	reportProblemContext,
} from "../../application/ports/report-problem.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

/** The limits of the callable `reportProblem`. */
const MAX_ANSWERS_LENGTH = 2000;
const MAX_DEVICE_FIELD_LENGTH = 512;

type ReportType = ReportProblemPayload["type"];

interface Question {
	name: string;
	label: string;
	optional?: boolean;
}

/** A factory: `msg()` must run at render time, in the current locale. */
const questions = (type: ReportType): Question[] =>
	type === "problem"
		? [
				{ name: "action", label: msg("What were you doing?") },
				{ name: "actual", label: msg("What happened?") },
				{ name: "expected", label: msg("What did you expect?") },
			]
		: [
				{ name: "goal", label: msg("What would you like to be able to do?") },
				{ name: "reason", label: msg("What would it be for?") },
				{
					name: "done",
					label: msg("How would you know it is done well? (optional)"),
					optional: true,
				},
			];

/** Sent without asking, and shown before sending. */
const device = () => ({
	browser: navigator.userAgent.slice(0, MAX_DEVICE_FIELD_LENGTH),
	screenSize: `${window.screen.width} × ${window.screen.height}`,
	language: navigator.language,
});

/** The form to report a problem or share an idea, in a dialog. */
@customElement("planu-report-problem-form")
export class PlanuReportProblemForm extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		p {
			margin: 0;
		}

		fieldset {
			display: flex;
			flex-wrap: wrap;
			gap: var(--wa-space-m);
			border: 0;
			margin: 0;
			padding: 0;
		}

		label {
			display: inline-flex;
			align-items: center;
			gap: var(--wa-space-2xs);
			min-block-size: 44px;
		}

		.device {
			overflow-wrap: anywhere;
		}
	`,
	];

	@consume({ context: reportProblemContext, subscribe: true })
	private port: ReportProblemPort | undefined;

	@state() private type: ReportType | undefined;
	@state() private answers: Record<string, string> = {};
	@state() private error = "";
	@state() private sending = false;
	@state() private sent = false;

	override render() {
		return html`<wa-dialog
			label=${msg("Report a problem or share an idea")}
			open
			@wa-after-hide=${this.#onAfterHide}
		>
			<p role="status">
				${this.sent ? msg("Sent. Thank you for telling us.") : nothing}
			</p>
			${this.sent ? nothing : this.#renderForm()}
		</wa-dialog>`;
	}

	#renderForm() {
		return html`<form class="wa-stack" novalidate @submit=${this.#onSubmit}>
			<fieldset ?disabled=${this.sending}>
				<legend>${msg("What do you want to tell us?")}</legend>
				${this.#renderType("problem", msg("A problem"))}
				${this.#renderType("idea", msg("An idea"))}
			</fieldset>
			${this.type ? this.#renderQuestions(this.type) : nothing}
		</form>`;
	}

	#renderType(type: ReportType, label: string) {
		return html`<label>
			<input
				type="radio"
				name="type"
				value=${type}
				.checked=${this.type === type}
				@change=${this.#onType}
			/>
			${label}
		</label>`;
	}

	#renderQuestions(type: ReportType) {
		return html`
			<p>${msg("Do not write personal data, yours or anyone else's.")}</p>
			${questions(type).map((question) => this.#renderQuestion(question))}
			<p class="wa-caption-s">
				${msg(str`${this.#length(type)} of ${MAX_ANSWERS_LENGTH} characters`)}
			</p>
			${this.#renderPreview()}
			${
				this.error
					? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
					: nothing
			}
			<wa-button type="submit" variant="brand" ?disabled=${this.sending}>
				${this.sending ? msg("Sending…") : msg("Send")}
			</wa-button>
		`;
	}

	#renderQuestion({ name, label, optional }: Question) {
		return html`<wa-textarea
			name=${name}
			label=${label}
			?required=${!optional}
			?disabled=${this.sending}
			.value=${this.answers[name] ?? ""}
			@input=${this.#onAnswer}
		></wa-textarea>`;
	}

	#renderPreview() {
		const { browser, screenSize, language } = device();
		return html`<div class="device wa-caption-s">
			<p>${msg("We will send your answers above and:")}</p>
			<ul>
				<li>${msg(str`Browser: ${browser}`)}</li>
				<li>${msg(str`Screen size: ${screenSize}`)}</li>
				<li>${msg(str`Language: ${language}`)}</li>
			</ul>
			<p>
				${msg("It is linked to your account, to tell you how it turns out. Your email and your name are not sent.")}
			</p>
		</div>`;
	}

	/** Only what the chosen type asks, without blank optional answers. */
	#filled(type: ReportType): Record<string, string> {
		const entries = questions(type)
			.map(({ name }) => [name, this.answers[name] ?? ""] as const)
			.filter(([, value]) => value.trim() !== "");
		return Object.fromEntries(entries);
	}

	#length(type: ReportType): number {
		return Object.values(this.#filled(type)).join("").length;
	}

	#validate(type: ReportType): string {
		const filled = this.#filled(type);
		const missing = questions(type).some(
			({ name, optional }) => !optional && !(name in filled),
		);
		if (missing) return msg("Answer all the required questions.");
		if (this.#length(type) > MAX_ANSWERS_LENGTH) {
			return msg(
				str`Your answers add up to more than ${MAX_ANSWERS_LENGTH} characters.`,
			);
		}
		return "";
	}

	#onType(event: Event): void {
		this.type = (event.target as HTMLInputElement).value as ReportType;
		this.error = "";
	}

	#onAnswer(event: Event): void {
		const { name, value } = event.target as HTMLTextAreaElement;
		this.answers = { ...this.answers, [name]: value };
	}

	async #onSubmit(event: Event): Promise<void> {
		event.preventDefault();
		const { type } = this;
		if (!type || this.sending) return;
		this.error = this.#validate(type);
		if (!this.error) await this.#send(type);
	}

	async #send(type: ReportType): Promise<void> {
		this.sending = true;
		try {
			if (!this.port) throw new Error("No report port");
			const result = await this.port.send({
				type,
				answers: this.#filled(type),
				...device(),
			} as ReportProblemPayload);
			this.sent = result.kind === "ok";
			if (!this.sent) {
				this.error = msg(
					"The daily limit of reports has been reached. Try again later.",
				);
			}
		} catch {
			// The person is told, and what they wrote stays in the form.
			this.error = msg("It could not be sent. Try again.");
		} finally {
			this.sending = false;
		}
	}

	#onAfterHide(event: Event): void {
		if (event.target !== event.currentTarget) return;
		this.dispatchEvent(new CustomEvent("report-closed"));
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-report-problem-form": PlanuReportProblemForm;
	}
}
