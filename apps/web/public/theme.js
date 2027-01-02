// Applies the theme chosen on this device, or follows the system's. A classic,
// blocking script in <head>, so the classes are set before the first paint; a
// file of its own, not inline, so the CSP stays as it is.
{
	const dark = matchMedia("(prefers-color-scheme: dark)");
	let choice;
	try {
		// Same key as `src/domain/theme-preference.ts`.
		choice = localStorage.getItem("planu-theme");
	} catch {
		// Blocked storage: follow the system until a choice is made.
	}
	const apply = () => {
		const isDark = choice === "dark" || (choice !== "light" && dark.matches);
		const { classList } = document.documentElement;
		classList.toggle("wa-dark", isDark);
		classList.toggle("wa-light", !isDark);
	};
	apply();
	dark.addEventListener("change", apply);
	addEventListener("planu-theme", (event) => {
		choice = event.detail;
		apply();
	});
}
