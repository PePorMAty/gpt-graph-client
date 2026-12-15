import type { Connection, Edge, XYPosition } from "@xyflow/react";
import type { CustomNode } from "../types";

export type LiveNodeInput = {
  id: string;
  type: "product" | "transformation";
  position: XYPosition;
  label?: string;
};

export type CardFields = Partial<Record<"label" | "description" | "aggregatedDescription", string>>;
type Move = { id: string; position: XYPosition };

type BasicChange =
  | { kind: "remove_nodes"; ids: string[] }
  | { kind: "move_nodes"; moves: Move[] }
  | { kind: "edit_card"; nodeId: string; fields: CardFields }
  | { kind: "remove_edge"; edgeId: string };

export type LiveRequest = LiveNodeInput | BasicChange | ({
  kind: "connect";
  viaTransformation?: boolean;
  replaceEdgeId?: string;
  newNode?: LiveNodeInput;
} & Connection);

export type LiveEdit = BasicChange | {
  kind: "connect";
  addedNodes: CustomNode[];
  addedEdges: Edge[];
  removedEdges: string[];
};

export type LiveOperation = { version: number } & ({ node: CustomNode } | { change: LiveEdit });
export type SubmitLiveEdit = (request: LiveRequest) => Promise<boolean>;
