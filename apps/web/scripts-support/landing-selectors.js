/**
 * Selectors and labels `scripts/capture-landing.js` drives the app with. A test
 * renders the current components against them, so a redesign fails there and
 * not at the next capture. Plain ESM with no dependencies: Node imports it.
 */
export const cardSelector = "planu-event-card";
/** Inside the card: the link to the plan's page. */
export const cardOpenSelector = "a.open";
/** Inside the plan's page. */
export const shareActionSelector = 'wa-button[data-action="share"]';
export const shareDialogSelector = "planu-share-dialog";
/** The app is driven in English when it invites. */
export const inviteEmailLabel = "Invite by email or username";
export const inviteButtonSelector = 'wa-button[type="submit"]';
export const invitationSentText = "Invitation sent.";
/** The account page's export button, in each language captured. */
export const exportCalendarName = /^(Export calendar|Exportar el calendario)$/;
