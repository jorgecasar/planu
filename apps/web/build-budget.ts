import type { BudgetConfig } from "./chunk-budget";

const KiB = 1024;

/**
 * Gzip budget per built JS chunk (`npm run build` fails past it; see
 * `scripts/check-chunk-budget.js` and .agents/skills/planu-rendimiento).
 *
 * Measured on 2026-12-16 (gzip KiB, raw KiB in brackets), budget = measured
 * + ~10 %, rounded up to 0.1:
 *   app (entry)   2.11 (4.7)     -> 2.4
 *   profile-view  5.19 (16.6)     -> 5.8
 *   share-dialog  5.77 (17.8)     -> 6.4
 *   decorate      6.08 (16.0)     -> 6.7
 *   permissions   9.68 (37.3)     -> 10.7
 *   app-shell     10.03 (35.1)    -> 11.1; raised to 11.7 on 2026-12-19: the
 *                 connection toast (ADR 0031) lives in it, +0.5 KiB gzip, and
 *                 it cannot be a lazy entry (that blows the `input` chunk);
 *                 raised to 11.8 on 2026-12-20: it sat at 0 B of margin and the
 *                 hashes in the chunk names alone move its gzip by +-2 B per
 *                 build, so any change flipped the check;
 *                 raised to 11.9 on 2026-12-21: the install toast mount (#781)
 *                 and the lazy Web Awesome Spanish terms (#789) each fit alone
 *                 and together were +63 B over; both are one dynamic import
 *                 each, to be merged into a single lazy module (#795);
 *                 raised to 12.0 on 2026-12-21: deferring the AI generator
 *                 (#798) made rolldown split `input` and the analytics port
 *                 into chunks of their own, and their import lines are +21 B
 *                 over; no code moved into app-shell;
 *                 lowered to 11.9 on 2026-12-23 (#795): the toast mount, the
 *                 Spanish terms and the admin claim check ride in one lazy
 *                 chunk (`shell-deferred`), loaded after the first paint;
 *                 measured 12110 B
 *   app           2.4 -> 2.45 on 2026-12-21 for the same reason (+3 B)
 *   es            12.95 (29.4)    -> 14.3; raised to 14.6 on 2026-12-21: the
 *                 Spanish catalog grows with every new UI string and the
 *                 group help lines (#801) put it +102 B over; it is the
 *                 lazy locale, never loaded for English
 *   event-editor  15.58 (48.1)    -> 17.2; raised to 17.6 on 2026-12-21: the
 *                 infoUrl field (#785) and the start-needs-end rule (#786)
 *                 each fit alone and together were +147 B over; the editor is
 *                 split into lazy chunks in #798, which gives the cap back;
 *                 lowered to 8.4 on 2026-12-21 (#798): the AI generator and
 *                 the extraction it runs load with `import()` when the editor
 *                 opens for a new event; measured 8.14 (+3 %);
 *                 raised to 14.6 for wa-tag-input (#817), always on the form:
 *                 measured 14.16 (+3 %)
 *   ai-event-generator  7.74 (#798, its own lazy chunk now)  -> 8.0 (+3 %)
 *   input         5.43 (#798: wa-input's internals, split out of
 *                 web-awesome when the generator became a lazy entry) -> 5.6
 *   event-route   #835: only its pages import the editor now, so the bundler
 *                 folds it in (no `event-editor` chunk left); measured 16.33,
 *                 what the two added up to before -> 16.8 (+3 %).
 *                 ai-event-generator takes the `strip-code-fence` chunk it
 *                 shared with the editor: measured 11.32 -> 11.7 (+3 %)
 *   dropdown      16.40 (56.3)    -> 18.1
 *   schemas       23.89 (84.7)    -> 26.3
 *   events-view   28.10 (97.2)    -> 31.0
 *   web-awesome   48.45 (225.1)   -> 53.3
 *   index.esm     167.77 (568.1)  -> 184.6  (Firebase; the name is shared by
 *                 about ten chunks, the largest sets the budget)
 * Every other chunk was under 4.6 KiB gzip and falls under the default.
 *
 * Raised on 2026-12-18 (HU-714, ADR 0030), measured with the CI env:
 *   firebase-provider  5.10 (gzip; was under the 5 KiB default) -> 5.6
 *   It always loads at startup and now also decides when the local copy of the
 *   data is dropped. The opening of Firestore and the cleanup already live in
 *   the lazy `local-cache` chunk; what stays is the sign-out hook, the guard
 *   that reloads the page when Firestore was closed, and the owner check.
 *
 * Raised on 2026-12-24 (#827, notification settings page, lazy):
 *   app        2.47 -> 2.5   (preload map entries for the two new chunks)
 *   app-shell  11.92 -> 12.0 (one more route; the admin import already moved
 *                             to `shell-deferred` to make room)
 *   select     8.85 -> 9.8   (now shared by two lazy pages, so it is its own
 *                             chunk instead of part of `events-view`)
 *
 * Raised on 2026-12-24 (#839, the warning about unsaved changes):
 *   event-route  17.50 -> 18.0 (the guard; the form needs it from the start)
 *   es           14.62 -> 14.8 (its three strings)
 *
 * Raised on 2026-12-24 (#847, the user menu):
 *   app-shell  12.11 -> 12.2 (who is signed in and the privacy link)
 *
 * Raised on 2026-12-24 (#828, permission button and privacy text):
 *   es         14.8 -> 15.6  (eleven new strings, two of them paragraphs of the
 *                             privacy page, which shares the catalog; measured
 *                             15.17, +2.8 %)
 *
 * Raised on 2026-12-24 (HU-838, the When block in the event editor):
 *   event-route  18.0 -> 18.2 (nested fieldsets/legends, min-inline-size: 0,
 *                              and the three localized legends; measured
 *                              18503 B / 18.07 KiB)
 *
 * Raised on 2026-12-24 (HU-864, the menu button and the inbox in its menu):
 *   app-shell  12.2 -> 12.4 (the icon, the inbox's entry, the mark and its live
 *                            region; the count, its words and the look of the
 *                            mark stay in the lazy `inbox`; measured 12662 B)
 *
 * Raised on 2026-12-25 (HU-863, the public flag in the event editor):
 *   event-route  18.2 -> 18.6 (checkbox and its hint; measured 18818 B)
 *
 * Raised on 2026-12-25 (HU-858, preload map entries for the two new lazy
 * chunks, `cloud-ai-adapter` and `app-check`; `firebase-provider` went down
 * from 5517 to 5000 B):
 *   app        2.5  -> 2.55 (measured 2577 B)
 *   app-shell  12.4 -> 12.5 (measured 12721 B)
 *
 * Raised on 2026-12-25 (HU-933, «From a link»):
 *   es         15.6 -> 16.1  (fifteen new strings, eleven of them the reasons a
 *                             page cannot be read; measured 16147 B, +2 %)
 *   app        2.55 -> 2.6   (measured 2612 B, 1 B over)
 *
 * Raised on 2026-12-25 (HU-934, unread pages in the event editor):
 *   event-route  18.6 -> 18.8 (the notice with its links, on the form from the
 *                             start; measured 19135 B, 89 B over)
 *
 * Changed on 2026-12-25 (HU-936, Markdown descriptions):
 *   markdown     26.3 (new, lazy: Marked, DOMPurify and wa-markdown, loaded
 *                when there is a description to show; measured 24484 B)
 *   live         37.8 (new name, not new code: wa-markdown shares the Web
 *                Awesome base, so rolldown split the old `web-awesome` chunk in
 *                two; measured 35158 B)
 *   web-awesome  53.3 -> 10.6 (what is left of it; measured 9.88 kB)
 *
 * Raised on 2026-12-25 (HU-950, main red after merging HU-947 and HU-936):
 *   event-route  18.8 -> 20.7 (each fit alone, together were 16 B over;
 *                             measured 19267 B, +10 %)
 *
 * Raised on 2026-12-25 (HU-955, the card in the inbox that turns notices on):
 *   app-shell  12.5 -> 12.6 (preload map entries for `push-registration` and
 *                            `notification-settings`, which the inbox now
 *                            imports; measured 12829 B, 29 B over)
 *
 * Raised on 2026-12-29 (HU-1043, shifts and closed days in the editor):
 *   event-route  20.7 -> 22.4 (`hours-field`, measured 22231 B, +3 %). Loading
 *                             it with `import()` was measured: it splits Lit
 *                             into a new chunk and puts two other budgets over.
 *
 * Raised on 2026-12-29 (HU-1179, bottom navigation replaces the header menu):
 *   dropdown     18.1 -> 25.0 (the shell no longer imports it, so it left
 *                             startup; now lazy only, rolldown folded into it
 *                             modules other lazy pages share. Measured 24830 B)
 *
 * Raised on 2026-12-30 (HU-1228):
 *   profile-view 5.8 -> 5.9 (HU-1184 left it at the cap; the same 18878 B
 *                            gzip to 5940 B once other chunks' hashes change)
 *   event-route 22.4 -> 22.5 (same effect: main is 1 B under the cap, and the
 *                             same 72923 B gzip to 22941 B here)
 *
 * Raised on 2027-01-02 (HU-1452, the theme row in the account screen):
 *   profile-view 5.9 -> 6.3 (measured 6413 B). Loading it with `import()` was
 *                             measured: still 146 B over, and it splits a 25 KB
 *                             Web Awesome chunk that breaks the default budget.
 *
 * Raising a budget is a decision: say why in the PR that does it.
 */
export const BUDGET: BudgetConfig = {
	defaultBytes: 5 * KiB,
	chunks: {
		app: Math.round(2.6 * KiB),
		select: Math.round(9.8 * KiB),
		"profile-view": Math.round(6.3 * KiB),
		"share-dialog": Math.round(6.4 * KiB),
		decorate: Math.round(6.7 * KiB),
		permissions: Math.round(10.7 * KiB),
		"app-shell": Math.round(12.6 * KiB),
		es: Math.round(16.1 * KiB),
		"event-route": Math.round(22.5 * KiB),
		"ai-event-generator": Math.round(11.7 * KiB),
		input: Math.round(5.6 * KiB),
		dropdown: Math.round(25.0 * KiB),
		schemas: Math.round(26.3 * KiB),
		"events-view": Math.round(31.0 * KiB),
		"web-awesome": Math.round(10.6 * KiB),
		live: Math.round(37.8 * KiB),
		markdown: Math.round(26.3 * KiB),
		"index.esm": Math.round(184.6 * KiB),
		"firebase-provider": Math.round(5.6 * KiB),
	},
};
