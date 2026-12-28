import { createContext } from "react";
import type { LiveParticipant } from "../store/liveGraphOperations";

export type Editing = { nodeId: string; field: string } | null;
export const FieldPresence = createContext<{
  participants?: LiveParticipant[];
  userId?: string;
  report?: (edit: Editing) => void;
}>({});
