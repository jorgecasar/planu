import { css } from "lit";

/**
 * A tag's look, shared by the card and by the editor.
 *
 * It used to live only in the card, and the result was that the editor's
 * tags got painted with Web Awesome's default neutral: **4.42:1**, below
 * the 4.5:1 AA requires. axe found it in the e2e, not a visual review.
 *
 * The tag's name rotates the hue and nothing else. Lightness and chroma
 * are constant within each scheme, so the contrast barely depends on which
 * word the user typed. These are the three properties `wa-tag` actually
 * reads, checked in its stylesheet and not assumed.
 *
 * `light-dark()` follows the inherited `color-scheme`, which the theme class
 * on `<html>` sets (`public/theme.js`), not the system preference: a chip
 * never disagrees with the card around it.
 */
export const tagChipStyles = css`
	wa-tag {
		--wa-color-fill-quiet: light-dark(
			oklch(0.94 0.045 var(--hue)),
			oklch(0.3 0.05 var(--hue))
		);
		--wa-color-on-quiet: light-dark(
			oklch(0.38 0.08 var(--hue)),
			oklch(0.9 0.06 var(--hue))
		);
		--wa-color-border-normal: light-dark(
			oklch(0.86 0.06 var(--hue)),
			oklch(0.45 0.07 var(--hue))
		);
	}
`;
