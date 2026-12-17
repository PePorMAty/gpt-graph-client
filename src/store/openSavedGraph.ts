// Открыть сохранённый граф с сервера на полотне — по id, без библиотеки.
//
// Нужен окну конфликта сохранения («Граф изменили, пока вы работали» →
// «Открыть их версию»): свежая версия кладётся на полотно так же, как при
// открытии из библиотеки — узлы, источники, привязка «Обновить …» с версией,
// закладки и история, слепок «сохранено».

import { createAsyncThunk } from "@reduxjs/toolkit";

import type { AppDispatch, RootState } from "./store";
import type { SavedGraphFile, SaveGraphPayload } from "./types";

import { loadSavedGraph } from "./api/saved-graph-api";
import { getPilotSession } from "./api/pilot-auth";
import { openGraphExtras } from "./graphExtras";
import { loadGraphFromFile } from "./slices/gptSlice";
import { markGraphSaved, setOpenedGraph } from "./slices/savedGraphSlice";
import { graphSignature } from "../utils/graphSignature";
import { normalizeNodes } from "../utils/normalize-nodes";
import { normalizeEdges } from "../utils/normalize-edges";
import { requestFitView } from "../utils/requestFitView";

export type OpenedGraphDraft = { payload: SaveGraphPayload; version: number };

export function putSavedGraphOnCanvas(dispatch: AppDispatch, id: string, file: SavedGraphFile, draft?: OpenedGraphDraft, { recovering = false } = {}) {
  const { user, revision } = getPilotSession();
  if (!user || !file.pilotRole) throw new Error("Войдите в аккаунт и проверьте доступ к графу.");
  const restored = file.pilotRole === "viewer" ? undefined : draft;
  const payload = restored?.payload;
  const load = loadGraphFromFile({
    nodes: payload?.nodes ?? file.graph.nodes, edges: payload?.edges ?? file.graph.edges,
    leafNodes: payload?.leaf_nodes ?? file.state.leaf_nodes, hasMore: payload?.has_more ?? file.state.has_more,
    originalPrompt: payload?.prompt ?? file.meta.prompt ?? null,
    sourcesPool: (payload?.sources ?? file.state.sources)?.pool,
    sourcesSeqCounter: (payload?.sources ?? file.state.sources)?.seqCounter,
    recovering,
  });
  dispatch(recovering ? { ...load, meta: { skipLocalHistory: true } } : load);
  dispatch(setOpenedGraph({ id, name: file.meta.name, version: restored?.version ?? file.meta.version ?? null, liveSync: file.liveSync,
    access: { userId: user.id, revision, role: file.pilotRole } }));
  dispatch(openGraphExtras(id));
  dispatch(markGraphSaved({ signature: graphSignature(normalizeNodes(file.graph.nodes), normalizeEdges(file.graph.edges)), opened: true }));
}

export const openSavedGraphOnCanvas = createAsyncThunk<
  SavedGraphFile["meta"],
  string,
  { state: RootState; dispatch: AppDispatch }
>(
  "savedGraphs/openOnCanvas",
  async (id, { dispatch }) => {
    const { revision } = getPilotSession();
    const file = await loadSavedGraph(id);
    if (getPilotSession().revision !== revision) throw new Error("Аккаунт сменился во время загрузки графа.");
    putSavedGraphOnCanvas(dispatch, id, file);
    requestFitView();
    return file.meta;
  },
);
