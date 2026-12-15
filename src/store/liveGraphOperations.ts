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

export type BuildStage = "sources" | "aggregate" | "building" | "review" | "applying" | "done" | "error";
export type BuildActivity = {
  taskId: string;
  nodeId: string;
  kind: "step" | "transformation";
  stage: BuildStage;
  actorName: string;
};
export type ReportBuildActivity = (activity: Omit<BuildActivity, "actorName" | "stage"> & { stage: BuildStage | "clear" }) => void;

export type GeneratedChange = {
  kind: "apply_generation";
  addedNodes: CustomNode[];
  addedEdges: Edge[];
  updatedNodes: { id: string; position?: XYPosition; data?: Partial<CustomNode["data"]> }[];
  removedNodes: string[];
  removedEdges: string[];
};

type BasicChange =
  | { kind: "remove_nodes"; ids: string[] }
  | { kind: "move_nodes"; moves: Move[] }
  | { kind: "edit_card"; nodeId: string; fields: CardFields }
  | { kind: "remove_edge"; edgeId: string };

export type LiveRequest = LiveNodeInput | BasicChange | (GeneratedChange & { baseVersion: number; anchorId: string }) | ({
  kind: "connect";
  viaTransformation?: boolean;
  replaceEdgeId?: string;
  newNode?: LiveNodeInput;
} & Connection);

export type LiveEdit = BasicChange | GeneratedChange | {
  kind: "connect";
  addedNodes: CustomNode[];
  addedEdges: Edge[];
  removedEdges: string[];
};

export type LiveOperation = { version: number } & ({ node: CustomNode } | { change: LiveEdit });
export type SubmitLiveEdit = (request: LiveRequest) => Promise<boolean>;
