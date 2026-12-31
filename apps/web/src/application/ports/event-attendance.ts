import { createContext } from "@lit/context";
import type {
	EventAttendance,
	EventAttendanceInput,
} from "../../domain/event-attendance.js";

/** Who is coming: every member's answer to a plan, and one's own to write. */
export interface EventAttendancePort {
	/** Calls `onChange` with all the answers; returns the unsubscribe. */
	observe(
		eventId: string,
		onChange: (answers: EventAttendance[]) => void,
		onError: (error: Error) => void,
	): () => void;
	save(
		eventId: string,
		uid: string,
		attendance: EventAttendanceInput,
	): Promise<void>;
	delete(eventId: string, uid: string): Promise<void>;
}

export const eventAttendanceContext = createContext<
	EventAttendancePort | undefined
>("event-attendance");
