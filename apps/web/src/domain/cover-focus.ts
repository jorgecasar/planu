import { z } from "zod";

/** The point of the cover the listing keeps in view, as fractions of the image. */
export interface CoverFocus {
	x: number;
	y: number;
}

export const CENTERED_FOCUS: Readonly<CoverFocus> = { x: 0.5, y: 0.5 };

const fraction = z.number().min(0).max(1);

/**
 * Missing means centred, and so does junk: a bad value must not drop the whole
 * event from the listing.
 */
export const coverFocusSchema = z
	.object({ x: fraction, y: fraction })
	.default({ ...CENTERED_FOCUS })
	.catch({ ...CENTERED_FOCUS })
	.optional();

export function isCentered(focus: CoverFocus): boolean {
	return focus.x === CENTERED_FOCUS.x && focus.y === CENTERED_FOCUS.y;
}

/** The CSS `object-position` that keeps the focal point in the crop. */
export function focusPosition(focus: CoverFocus = CENTERED_FOCUS): string {
	return `${Math.round(focus.x * 100)}% ${Math.round(focus.y * 100)}%`;
}
