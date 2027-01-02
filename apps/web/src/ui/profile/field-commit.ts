/**
 * When a field with no button saves besides `change`: on Enter, once per
 * press, and again on leaving it after a save that failed.
 */
export class FieldCommit {
	/** The last save threw. A refused or invalid value does not count. */
	failed = false;
	#retryOnBlur = false;

	constructor(private readonly commit: () => void) {}

	readonly onKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "Enter" || event.isComposing) return;
		// Stops both the native `change` and the implicit submit.
		event.preventDefault();
		// Enter is this visit's retry: leaving must not repeat it.
		this.#retryOnBlur = false;
		this.commit();
	};

	/** Only a visit that starts after the failure retries on the way out. */
	readonly onFocus = (): void => {
		this.#retryOnBlur = this.failed;
	};

	readonly onBlur = (): void => {
		if (this.#retryOnBlur && this.failed) this.commit();
		this.#retryOnBlur = false;
	};
}
