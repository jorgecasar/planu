import {
	addDoc,
	collection,
	type Firestore,
	serverTimestamp,
} from "firebase/firestore";
import type { AiUsagePort } from "../../application/ports/ai-usage.js";
import { AI_USAGE_COLLECTION } from "../firestore-schema/ai-usage.js";

/** `AiUsagePort` over Firestore: create-only, the rules allow nothing else. */
export function createAiUsageAdapter(firestore: Firestore): AiUsagePort {
	return {
		async record(usage) {
			await addDoc(collection(firestore, AI_USAGE_COLLECTION), {
				...usage,
				createdAt: serverTimestamp(),
			});
		},
	};
}
