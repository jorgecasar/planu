// Follows the system color theme. A classic, blocking script in <head>, so the
// classes are set before the first paint; a file of its own, not inline, so the
// CSP stays as it is.
{
	const dark = matchMedia("(prefers-color-scheme: dark)");
	const apply = () => {
		const { classList } = document.documentElement;
		classList.toggle("wa-dark", dark.matches);
		classList.toggle("wa-light", !dark.matches);
	};
	apply();
	dark.addEventListener("change", apply);
}
