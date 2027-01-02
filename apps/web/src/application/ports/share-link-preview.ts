import { createContext } from "@lit/context";

/** What a link shows without an account, and nothing else (ADR 0038). */
export interface ShareLinkPreview {
	title: string | null;
	startsAt: string | null;
	endsAt: string | null;
	ownerName: string | null;
}

export interface ShareLinkPreviewPort {
	/** Rejects for an unknown, revoked or expired link, or too many tries. */
	preview(eventId: string, token: string): Promise<ShareLinkPreview>;
}

export const shareLinkPreviewContext = createContext<ShareLinkPreviewPort>(
	"planu.share-link-preview",
);
