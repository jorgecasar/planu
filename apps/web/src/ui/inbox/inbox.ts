import "./inbox-link.js";
import "./inbox-page.js";
// Here and not in the page, which creates it by hand, as the invitation list.
import "../notifications/push-ask-card.js";

/**
 * The inbox's chunk (GH-804): the pending count in the header menu, and the
 * page its entry leads to.
 *
 * One chunk and not two: `app-shell.ts` sits at its gzip cap, and each lazy
 * chunk it can reach costs it bytes in its preload map. `shell-deferred.ts` loads
 * this once there is a session, for the count. `events-view.ts` imports it too, so
 * the inbox route only has to load the listing's chunk, which also defines the
 * invitation list the page shows. A page in a chunk of its own made Rollup
 * move the shared Lit code apart from `@lit/context`, into a new chunk every
 * view then imports.
 */
