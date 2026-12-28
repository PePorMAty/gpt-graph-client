import { createContext } from "react";
import type { BuildActivity } from "../../store/liveGraphOperations";

export const SharedSteps = createContext<{ tasks: BuildActivity[]; open: (id: string) => void }>({ tasks: [], open: () => {} });
