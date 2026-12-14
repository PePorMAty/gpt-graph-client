import { useEffect, useState } from "react";
import { useStore } from "react-redux";
import { isAxiosError } from "axios";
import { showToast } from "../components/toast/toastStore";
import { getPilotSession, usePilotSession } from "../store/api/pilot-auth";
import { loadSavedGraph } from "../store/api/saved-graph-api";
import { useAppDispatch } from "../store/hooks";
import { putSavedGraphOnCanvas, type OpenedGraphDraft } from "../store/openSavedGraph";
import { loadGraphFromFile } from "../store/slices/gptSlice";
import type { AppDispatch, RootState } from "../store/store";
import type { SaveGraphPayload } from "../store/types";
import { buildSaveGraphPayload } from "../utils/buildSaveGraphPayload";
import { AUTOSAVE_KEY } from "../utils/clearCanvas";
import { getLeafNodes } from "../utils/getLeafNodes";
import { graphSignature } from "../utils/graphSignature";
import { requestFitView } from "../utils/requestFitView";

const OPENED_KEY = "opened-graph";
const DRAFT_KEY = "opened-graph-draft";
type OpenedGraph = { id: string; userId: string };

function readOpenedGraph(): OpenedGraph | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(OPENED_KEY) ?? "null");
    if (typeof saved?.id === "string" && typeof saved.userId === "string") return saved;
  } catch { /* хранилище недоступно или повреждено */ }
  return null;
}

function forgetOpenedGraph() {
  try {
    sessionStorage.removeItem(OPENED_KEY);
    sessionStorage.removeItem(DRAFT_KEY);
  } catch { /* хранилище недоступно */ }
}

function readDraft(opened: OpenedGraph): OpenedGraphDraft | undefined {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null");
    if (draft?.id === opened.id && draft.userId === opened.userId && Number.isInteger(draft.version)
      && Array.isArray(draft.payload?.nodes) && Array.isArray(draft.payload.edges)) return draft;
  } catch { /* серверный граф всё ещё можно открыть */ }
}

function restoreUnboundCanvas(dispatch: AppDispatch) {
  try {
    const raw = sessionStorage.getItem(AUTOSAVE_KEY) ?? localStorage.getItem("saved-graph");
    if (!raw) return;
    const saved: Partial<SaveGraphPayload> & { openedGraph?: { id?: string } } = JSON.parse(raw);
    if (saved.openedGraph?.id || !Array.isArray(saved.nodes) || !saved.nodes.length) return;
    const edges = Array.isArray(saved.edges) ? saved.edges : [];
    dispatch(loadGraphFromFile({
      nodes: saved.nodes, edges,
      leafNodes: Array.isArray(saved.leaf_nodes) ? saved.leaf_nodes : getLeafNodes(saved.nodes, edges),
      hasMore: Boolean(saved.has_more), originalPrompt: typeof saved.prompt === "string" ? saved.prompt : null,
      sourcesPool: saved.sources?.pool, sourcesSeqCounter: saved.sources?.seqCounter,
    }));
  } catch { /* хранилище недоступно или повреждено */ }
}

function saveCanvasSession({ graph, savedGraphs }: RootState, pending: OpenedGraph | null) {
  const { openedGraphId, openedAccess, openedGraphVersion, savedSignature } = savedGraphs;
  const { data: { nodes, edges }, originalPrompt, leafNodes, hasMore, sourcesPool, sourcesSeqCounter } = graph;
  try {
    if (!openedGraphId) {
      if (pending) return;
      forgetOpenedGraph();
      if (!nodes.length) sessionStorage.removeItem(AUTOSAVE_KEY);
      else sessionStorage.setItem(AUTOSAVE_KEY, JSON.stringify(buildSaveGraphPayload({
        originalPrompt, nodes, edges, leafNodes, hasMore, sourcesPool, sourcesSeqCounter,
      })));
      return;
    }
    const { user, revision } = getPilotSession();
    if (!user || openedAccess?.userId !== user.id || openedAccess.revision !== revision) return;
    if (!openedAccess.role) {
      forgetOpenedGraph();
      return;
    }
    const opened = { id: openedGraphId, userId: user.id };
    sessionStorage.setItem(OPENED_KEY, JSON.stringify(opened));
    sessionStorage.removeItem(AUTOSAVE_KEY);
    if (openedAccess.role === "viewer" || openedGraphVersion == null || graphSignature(nodes, edges) === savedSignature) {
      sessionStorage.removeItem(DRAFT_KEY);
      return;
    }
    const draft = JSON.stringify({
      ...opened, version: openedGraphVersion,
      payload: buildSaveGraphPayload({ originalPrompt, nodes, edges, leafNodes, hasMore, sourcesPool, sourcesSeqCounter }),
    });
    sessionStorage.removeItem(DRAFT_KEY);
    sessionStorage.setItem(DRAFT_KEY, draft);
  } catch { /* если черновик превышает квоту, остаётся ссылка на серверный граф */ }
}

export function useCanvasSession(openedGraphId: string | null) {
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const { user, revision } = usePilotSession();
  const [pending, setPending] = useState(readOpenedGraph);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!pending && !openedGraphId) restoreUnboundCanvas(dispatch);
    // Читаем автосейв свободного полотна только при первом открытии приложения.
  }, []);

  useEffect(() => {
    if (!pending) return;
    if (openedGraphId) {
      setPending(null);
      return;
    }
    if (!user) return;
    if (user.id !== pending.userId) {
      forgetOpenedGraph();
      setPending(null);
      return;
    }

    const controller = new AbortController();
    void loadSavedGraph(pending.id, controller.signal).then((file) => {
      if (controller.signal.aborted || getPilotSession().revision !== revision || store.getState().savedGraphs.openedGraphId) return;
      const draft = readDraft(pending);
      putSavedGraphOnCanvas(dispatch, pending.id, file, draft);
      requestFitView();
      if (draft && file.pilotRole !== "viewer" && draft.version !== file.meta.version) {
        showToast("info", "Черновик восстановлен. На сервере есть более новая версия графа.");
      }
      setPending(null);
    }).catch((reason: unknown) => {
      if (controller.signal.aborted || getPilotSession().revision !== revision) return;
      if (isAxiosError(reason) && [403, 404].includes(reason.response?.status ?? 0)) {
        forgetOpenedGraph();
        setPending(null);
        showToast("error", "Последний открытый граф больше недоступен.");
      } else {
        setError(true);
      }
    });
    return () => controller.abort();
  }, [attempt, dispatch, openedGraphId, pending, revision, store, user?.id]);

  useEffect(() => {
    let previous = store.getState();
    let timer: ReturnType<typeof setTimeout>;
    const flush = () => saveCanvasSession(store.getState(), pending);
    const unsubscribe = store.subscribe(() => {
      const next = store.getState();
      const before = previous;
      previous = next;
      if (next.graph === before.graph && next.savedGraphs === before.savedGraphs) return;
      clearTimeout(timer);
      if (next.savedGraphs.openedGraphId !== before.savedGraphs.openedGraphId) {
        if (next.savedGraphs.openedGraphId) {
          flush();
          return;
        }
        forgetOpenedGraph();
      }
      timer = setTimeout(flush, 600);
    });
    window.addEventListener("pagehide", flush);
    return () => {
      unsubscribe();
      clearTimeout(timer);
      window.removeEventListener("pagehide", flush);
    };
  }, [pending, store]);

  return {
    restoring: Boolean(pending && !openedGraphId),
    waitingForAccount: Boolean(pending && !user),
    error,
    retry: () => { setError(false); setAttempt((value) => value + 1); },
    discard: () => { forgetOpenedGraph(); setPending(null); },
  };
}
