import { registerServiceWorker, type WorkerContainer } from "./register.js";

export interface StartOptions {
	container: WorkerContainer | undefined;
	/** Where the update notice goes. */
	host: Element;
	/** Loads the notice element on demand, so it costs nothing until needed. */
	loadNotice(): Promise<HTMLElement & { apply?: () => void }>;
	reload(): void;
	/** See `RegisterOptions.watch`. */
	watch?(check: () => void): void;
	/**
	 * Gets the same `apply` the notice has, so the page can use it on its own
	 * at a moment that costs the person nothing.
	 */
	onReady?(apply: () => void): void;
}

/** Registers the worker and shows the update notice when a version is waiting. */
export async function startServiceWorker(options: StartOptions): Promise<void> {
	await registerServiceWorker(options.container, {
		reload: options.reload,
		...(options.watch ? { watch: options.watch } : {}),
		onUpdateReady(apply) {
			options.onReady?.(apply);
			void options.loadNotice().then((notice) => {
				notice.apply = apply;
				options.host.append(notice);
			});
		},
	});
}
