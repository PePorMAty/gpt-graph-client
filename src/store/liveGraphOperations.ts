import type { Connection, Edge, XYPosition } from "@xyflow/react";
import type { CustomNode } from "../types";
import type { BuildDirection, HistoryEntry, ProductCard } from "./types";

export type LiveNodeInput = {
  baseVersion?: number;
  id: string;
  type: "product" | "transformation";
  position: XYPosition;
  label?: string;
};

export type CardFields = Partial<Record<"label" | "description" | "aggregatedDescription" | "industry" | "mainPurpose", string>>;
type Move = { id: string; position: XYPosition };

export type BuildStage = "sources" | "aggregate" | "building" | "review" | "applying" | "done" | "error";
export type StepDraft = {
  label: string;
  version: number;
  branch: string;
  text: string;
  step?: import("./types").StepChainApiStep | null;
  insufficientProducts?: string[];
};
export type BuildActivity = {
  actorId?: string;
  revision?: number;
  result?: "sources" | "summary" | "preview" | null;
  taskId: string;
  nodeId: string;
  kind: "step" | "transformation";
  direction?: BuildDirection;
  relatedNodeIds?: string[];
  stage: BuildStage;
  actorName: string;
};
export type ReportBuildActivity = (activity: Omit<BuildActivity, "actorName" | "stage"> & { stage: BuildStage | "clear"; shared?: boolean; draft?: StepDraft }) => Promise<boolean>;

export type LiveParticipant = { editing?: { nodeId: string; field: string }; userId: string; name: string; role: "owner" | "editor" | "viewer" };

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
  | { kind: "move_nodes"; moves: Move[]; baseVersion?: number }
  | { kind: "remove_edge"; edgeId: string };

type CardEdit = { kind: "edit_card"; nodeId: string; fields: CardFields };

export type LiveRequest =
  { kind: "set_code"; nodeId: string; codeKind: "okpd2" | "tnved"; expected: import("../types").CodeOverride | null; value: import("../types").CodeOverride | null } |
  { kind: "share_sources"; nodeId: string; productName: string; direction: BuildDirection; sources: import("./types").TechnologySource[] } | LiveNodeInput | (Exclude<BasicChange, { kind: "move_nodes" }> & { baseVersion: number }) |
  { kind: "move_nodes"; moves: Move[]; baseVersion: number } |
  { kind: "move_nodes"; moves: (Move & { expectedPosition: XYPosition })[]; baseVersion?: never } | (CardEdit & { expectedFields: CardFields }) |
  { kind: "replace_step_alternatives"; anchorId: string; direction: BuildDirection; baseVersion: number;
    alternatives: { index: number; label: string; description: string; position: XYPosition }[] } |
  { kind: "fill_card"; nodeId: string; baseVersion: number; expectedLabel: string; card: ProductCard; cardKind?: string; label?: string } |
  (GeneratedChange & { stepTaskId?: string; baseVersion: number; anchorId: string; relatedNodeIds: string[] }) | ({
  kind: "connect";
  viaTransformation?: boolean;
  replaceEdgeId?: string;
  baseVersion?: number;
  newNode?: LiveNodeInput;
} & Connection);

export type LiveEdit =
  { kind: "share_sources"; nodeId: string; key: string; direction: BuildDirection; entry: import("./types").SourcesPoolEntry } | BasicChange | CardEdit | GeneratedChange |
  { kind: "fill_card"; nodeId: string; fields: Partial<CustomNode["data"]> } | {
  kind: "connect";
  addedNodes: CustomNode[];
  addedEdges: Edge[];
  removedEdges: string[];
};

export type LiveOperation = { version: number; history?: HistoryEntry | null } & ({ node: CustomNode } | { change: LiveEdit });
export type CardEditConflict = { currentFields: CardFields } | { removed: true };
export type SubmitLiveEdit = (request: LiveRequest, onCardConflict?: (conflict: CardEditConflict) => void) => Promise<boolean>;
