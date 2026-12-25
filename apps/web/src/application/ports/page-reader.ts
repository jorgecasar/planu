import { createContext } from "@lit/context";

export { PageReadError } from "../../domain/page-read-error.js";

export interface PageContent {
	url: string;
	title: string;
	text: string;
}

export interface PageReaderPort {
	/** @throws {PageReadError} */
	read(url: string): Promise<PageContent>;
}

export const pageReaderContext =
	createContext<PageReaderPort>("planu.page-reader");
