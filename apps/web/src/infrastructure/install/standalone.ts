/** The parts of `window` that tell whether the app runs installed. */
export interface StandaloneWindow {
	matchMedia(query: string): { matches: boolean };
	navigator: {
		/** iOS Safari only. */
		standalone?: boolean;
	};
}

export const isStandalone = (win: StandaloneWindow): boolean =>
	win.matchMedia("(display-mode: standalone)").matches ||
	win.navigator.standalone === true;
