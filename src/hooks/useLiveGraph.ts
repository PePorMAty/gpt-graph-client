import type { Editing } from "./fieldPresence";
import { useCallback, useEffect, useRef, useState } from "react";
import { shallowEqual, useStore } from "react-redux";
import axios from "axios";
import type { BuildActivity, LiveOperation, LiveParticipant, ReportBuildActivity, SubmitLiveEdit } from "../store/liveGraphOperations";
import type { Action } from "@reduxjs/toolkit";
import { receiveHistory } from "../store/slices/historySlice";
import type { SavedGraphMeta } from "../store/types";
import type { RootState } from "../store/store";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { loadSavedGraph } from "../store/api/saved-graph-api";
import { putSavedGraphOnCanvas } from "../store/openSavedGraph";
import { getPilotSession, refreshPilotSession } from "../store/api/pilot-auth";
import { receiveSharedSources, appendLiveNodes, applyGeneratedChange, applyLiveConnection, onNodesChange, refreshLiveLeaves, removeEdge, removeNodes, restoreMaterialBalances, updateNodeData } from "../store/slices/gptSlice";
import { fetchMaterialBalances } from "../store/api/graph-extras-api";
import { whenMaterialBalancesRestored } from "../store/graphExtras";
import { isBalanceWritePending } from "../store/middleware/graphExtrasMiddleware";
import { clearStepState } from "../store/slices/sourcesSlice";
import { markGraphSaved, setLiveVersion, setOpenedAccess, setOpenedLiveSync, setSaveConflict } from "../store/slices/savedGraphSlice";
import { graphSignature } from "../utils/graphSignature";
import { showToast } from "../components/toast/toastStore";

import { createGraphCursors, type CursorPosition } from "./graphCursors";

import { createLiveOperationQueue } from "./liveOperationQueue";

export type LiveGraphStatus = "connecting" | "ready" | "offline" | "recovering" | "conflict";

type LiveConnection = {
  receive: (operations: LiveOperation[], submittedHere?: boolean) => boolean;
  canSubmit: () => boolean;
  resolveConflict: () => void;
  signal: AbortSignal;
};

type StreamMessage = { type: "ready"; editing?: boolean; cursors?: boolean } | { type: "snapshot" | "balances-changed" } | { type: "operations"; operations: LiveOperation[] }
  | { type: "cursors"; items: { userId: string; position: CursorPosition | null }[] }
  | { type: "cursor"; userId: string; position: CursorPosition | null }
  | { type: "build-activity"; tasks: BuildActivity[] } | { type: "presence"; participants: LiveParticipant[] };

export function useLiveGraph(graphId: string | null, revision: number) {
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const loadSeq = useAppSelector((state) => state.graph.loadSeq);
  const [cursors] = useState(createGraphCursors);
  const [status, setStatus] = useState<LiveGraphStatus>("connecting");
  const sender = useRef<((edit: Editing) => void) | null>(null);
  const editing = useRef<Editing>(null);
  const reportEditing = useCallback((edit: Editing) => {
    editing.current = edit;
    sender.current?.(edit);
  }, []);
  const connectionRef = useRef<LiveConnection | null>(null);
  const [saving, setSaving] = useState(false);
  const pendingWrite = useRef<Promise<unknown>>(Promise.resolve());
  const pendingActivity = useRef<Promise<unknown>>(Promise.resolve());
  const [activity, setActivity] = useState<{ graphId: string; tasks: BuildActivity[] } | null>(null);
  const [presence, setPresence] = useState<{
    graphId: string; loadSeq: number; revision: number; participants: LiveParticipant[];
  } | null>(null);
  const tasks = useAppSelector((state) => {
    if (!graphId || activity?.graphId !== graphId || !activity.tasks.length) return [];
    const ids = new Set(state.graph.data.nodes.map(({ id }) => id));
    return activity.tasks.filter(({ nodeId, relatedNodeIds }) => ids.has(nodeId) &&
      (relatedNodeIds ?? []).every((id) => ids.has(id)));
  }, shallowEqual);

  const isCurrent = useCallback(() => {
    const { graph, savedGraphs } = store.getState();
    return Boolean(graphId && savedGraphs.openedGraphId === graphId && savedGraphs.openedLiveSync &&
      savedGraphs.openedAccess?.role && savedGraphs.openedAccess.revision === revision &&
      graph.loadSeq === loadSeq && getPilotSession().revision === revision);
  }, [graphId, loadSeq, revision, store]);

  const apply = useCallback((next: { operation: LiveOperation; submittedHere: boolean }[]) => {
    const { openedGraphId } = store.getState().savedGraphs;
    if (!openedGraphId || !next.length) return;

    let updateLeaves = false;
    for (const { operation, submittedHere } of next) {
      const edit = (action: Action) => dispatch({
        ...action, meta: { skipLocalHistory: !submittedHere || "history" in operation },
      });
      if ("node" in operation) {
        edit(appendLiveNodes([operation.node]));
        updateLeaves = true;
        continue;
      }
      const { change } = operation;
      switch (change.kind) {
        case "remove_nodes":
          edit(removeNodes(change.ids));
          for (const nodeId of change.ids) {
            dispatch(clearStepState({ nodeId, direction: "up" }));
            dispatch(clearStepState({ nodeId, direction: "down" }));
          }
          updateLeaves = true;
          break;
        case "move_nodes":
          edit(onNodesChange(change.moves.map(({ id, position }) => ({ type: "position", id, position }))));
          break;
        case "share_sources":
          edit(receiveSharedSources(change));
          break;
        case "edit_card":
        case "fill_card":
          edit(updateNodeData({ nodeId: change.nodeId, data: change.fields }));
          break;
        case "remove_edge":
          edit(removeEdge(change.edgeId));
          updateLeaves = true;
          break;
        case "connect":
          edit(applyLiveConnection(change));
          updateLeaves = true;
          break;
        case "apply_generation":
          edit(applyGeneratedChange(change));
          updateLeaves = true;
          break;
      }
    }
    const history = next.flatMap(({ operation }) => operation.history ? [operation.history] : []);
    if (history.length) dispatch(receiveHistory(history));
    if (updateLeaves) dispatch(refreshLiveLeaves());
    dispatch(setLiveVersion({ id: openedGraphId, version: next[next.length - 1].operation.version }));
    const { nodes, edges } = store.getState().graph.data;
    dispatch(markGraphSaved({ signature: graphSignature(nodes, edges), opened: true }));
  }, [dispatch, store]);

  useEffect(() => {
    if (!graphId) return;
    const id: string = graphId;
    const scope = new AbortController();
    const queue = createLiveOperationQueue();
    let recoveringSnapshot = false;
    let conflict: SavedGraphMeta | undefined;
    let waitingForOperations = false;
    let needsSnapshot = false;
    let streamReady = false;
    let stopped = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let nextRetry: (() => void) | undefined;
    let delay = 1000;
    let catchupTimer: ReturnType<typeof setTimeout>;
    let connectionTimer: ReturnType<typeof setTimeout>;
    let balancesRequest = 0;

    async function refreshBalances() {
      const request = ++balancesRequest;
      await whenMaterialBalancesRestored();
      if (stopped || request !== balancesRequest) return;
      const before = new Map(store.getState().graph.data.nodes.filter((node) =>
        node.type === "transformation" && !isBalanceWritePending(id, node.id),
      ).map((node) => [node.id, node.data.materialBalances]));
      try {
        const balances = await fetchMaterialBalances(id);
        const { graph, savedGraphs } = store.getState();
        if (stopped || request !== balancesRequest || savedGraphs.openedGraphId !== id ||
            graph.loadSeq !== loadSeq || getPilotSession().revision !== revision) return;
        const changed = Object.fromEntries(graph.data.nodes.flatMap(({ id: nodeId, data }) => {
          const value = balances[nodeId];
          return Array.isArray(value) && before.has(nodeId) && before.get(nodeId) === data.materialBalances &&
            !isBalanceWritePending(id, nodeId) && JSON.stringify(value) !== JSON.stringify(data.materialBalances)
            ? [[nodeId, value] as const] : [];
        }));
        if (Object.keys(changed).length) dispatch(restoreMaterialBalances(changed));
      } catch {
        // Переподключение повторно пришлёт уведомление о сохранённых расчётах.
      }
    }

    function schedule(action: () => void) {
      if (stopped) return;
      clearTimeout(timer);
      nextRetry = action;
      timer = setTimeout(resume, delay);
      delay = Math.min(delay * 2, 10_000);
    }

    function resume() {
      if (stopped || !nextRetry) return;
      clearTimeout(timer);
      const action = nextRetry;
      nextRetry = undefined;
      action();
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") resume();
    }

    function receive(operations: LiveOperation[], submittedHere = false) {
      if (stopped || !isCurrent()) return false;
      const version = store.getState().savedGraphs.openedGraphVersion;
      if (version == null) return false;
      const { next, hasGap } = queue.add(operations, version, submittedHere);
      if (needsSnapshot) return true;
      if (next.length && hasLocalChanges(store.getState())) {
        needsSnapshot = true;
        setStatus("recovering");
        if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
        else void restoreSnapshot();
        return true;
      }
      apply(next);
      waitingForOperations = hasGap;
      if (hasGap) {
        setStatus("recovering");
        clearTimeout(catchupTimer);
        catchupTimer = setTimeout(() => socket?.close(), 1000);
      } else {
        clearTimeout(catchupTimer);
        if (streamReady) setStatus("ready");
      }
      return true;
    }

    async function restoreSnapshot() {
      if (stopped || recoveringSnapshot || !isCurrent()) return;
      const before = store.getState();
      recoveringSnapshot = true;
      setStatus("recovering");
      try {
        const file = await loadSavedGraph(id, scope.signal);
        if (stopped || !isCurrent()) return;
        const current = store.getState();
        if (hasLocalChanges(current)) {
          conflict = { ...file.meta, id, leafCount: file.state.leaf_nodes.length };
          setStatus("conflict");
          return;
        }
        if (current.graph !== before.graph || current.savedGraphs.openedGraphVersion !== before.savedGraphs.openedGraphVersion) {
          schedule(() => void restoreSnapshot());
          return;
        }
        putSavedGraphOnCanvas(dispatch, id, file, undefined, { recovering: true });
      } catch (error) {
        if (stopped || !isCurrent()) return;
        if (axios.isAxiosError(error) && [403, 404].includes(error.response?.status ?? 0)) {
          const user = getPilotSession().user;
          if (user) dispatch(setOpenedAccess({ id, access: { userId: user.id, revision, role: null } }));
          return;
        }
        setStatus("offline");
        schedule(() => void restoreSnapshot());
      } finally {
        recoveringSnapshot = false;
      }
    }

    const liveConnection: LiveConnection = {
      receive,
      canSubmit: () => !needsSnapshot,
      resolveConflict: () => {
        if (conflict && isCurrent()) dispatch(setSaveConflict({ id, current: conflict }));
      },
      signal: scope.signal,
    };
    connectionRef.current = liveConnection;

    async function connect() {
      try {
        const user = await refreshPilotSession();
        if (stopped || !user || getPilotSession().revision !== revision) return;
        const { openedGraphId, openedGraphVersion } = store.getState().savedGraphs;
        if (openedGraphId !== graphId || openedGraphVersion == null) return;
        const url = new URL(`${import.meta.env.VITE_API_URL}/graph-files/live-events`, window.location.href);
        if (url.origin !== window.location.origin || url.protocol !== "https:") return;
        url.protocol = "wss:";
        url.searchParams.set("id", id);
        url.searchParams.set("after", String(openedGraphVersion));
        url.searchParams.set("protocol", "4");
        url.searchParams.set("cursors", "1");
        url.searchParams.set("cursorBatch", "1");
        url.searchParams.set("sources", "1");
        streamReady = false;
        const connection = new WebSocket(url);
        socket = connection;
        connectionTimer = setTimeout(() => connection.close(), 15_000);
        connection.onmessage = (event) => {
          if (stopped || !isCurrent()) return;
          const message = JSON.parse(event.data) as StreamMessage;
          if (message.type === "ready") {
            streamReady = true;
            if (message.editing) {
              sender.current = edit => {
                if (connection.readyState === WebSocket.OPEN && isCurrent())
                  connection.send(JSON.stringify({ type: "editing", editing: edit }));
              };
              if (editing.current) sender.current(editing.current);
            }
            clearTimeout(connectionTimer);
            delay = 1000;
            setStatus(waitingForOperations ? "recovering" : "ready");
            if (message.cursors) cursors.setSender((position) => {
              if (connection.readyState === WebSocket.OPEN && connection.bufferedAmount < 16 * 1024) {
                connection.send(JSON.stringify({ type: "cursor", position }));
              }
            });
          } else if (message.type === "snapshot") {
            needsSnapshot = true;
            setStatus("recovering");
            connection.close();
          } else if (message.type === "build-activity") {
            setActivity({ graphId: id, tasks: message.tasks });
          } else if (message.type === "presence") {
            setPresence({ graphId: id, loadSeq, revision, participants: message.participants });
          } else if (message.type === "cursors") {
            cursors.receiveBatch(message.items, user.id);
          } else if (message.type === "cursor") {
            if (message.userId !== user.id) cursors.receive(message.userId, message.position);
          } else if (message.type === "balances-changed") {
            void refreshBalances();
          } else if (message.type === "operations") {
            receive(message.operations);
          }
        };
        connection.onclose = ({ code }) => {
          if (stopped || !isCurrent()) return;
          streamReady = false;
          clearTimeout(connectionTimer);
          clearTimeout(catchupTimer);
          cursors.disconnect();
          setActivity(null);
          setPresence(null);
          if (code === 4403) {
            dispatch(setOpenedAccess({ id, access: { userId: user.id, revision, role: null } }));
            return;
          }
          if (code === 4404) {
            dispatch(setOpenedLiveSync({ id, enabled: false }));
            return;
          }
          if (needsSnapshot || code === 4009) {
            needsSnapshot = true;
            void restoreSnapshot();
            return;
          }
          setStatus("offline");
          schedule(() => void connect());
        };
      } catch {
        if (!stopped) setStatus("offline");
        schedule(() => void connect());
      }
    }

    setStatus("connecting");
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void connect();
    return () => {
      stopped = true;
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      scope.abort();
      sender.current = null;
      connectionRef.current = null;
      clearTimeout(timer);
      clearTimeout(catchupTimer);
      clearTimeout(connectionTimer);
      cursors.disconnect();
      socket?.close();
    };
  }, [apply, cursors, dispatch, graphId, isCurrent, loadSeq, revision, store]);

  const submit: SubmitLiveEdit = useCallback<SubmitLiveEdit>((input, onCardConflict) => {
    const operation = "kind" in input ? { ...input, id: crypto.randomUUID() } : input;
    const queued = pendingWrite.current.then(async () => {
      if (!graphId || !isCurrent()) return false;
      const connection = connectionRef.current;
      if (!connection?.canSubmit()) {
        showToast("error", "Дождитесь восстановления актуальной версии графа.");
        return false;
      }
      const { openedAccess, openedLiveSync } = store.getState().savedGraphs;
      if (!openedLiveSync || (openedAccess?.role !== "owner" && openedAccess?.role !== "editor")) return false;
      const url = `${import.meta.env.VITE_API_URL}/graph-files/${encodeURIComponent(graphId)}/live-operations?history=1`;
      const send = () => axios.post<LiveOperation>(url, operation, { timeout: 10_000 });
      setSaving(true);
      try {
        let response;
        try { response = await send(); } catch (error) {
          if (!axios.isAxiosError(error) || error.response || !isCurrent()) throw error;
          // При обрыве повторяем запрос с тем же UUID.
          response = await send();
        }
        if (!connection.receive([response.data], true)) return false;
        const applied = await waitForVersion(store, response.data.version, connection.signal);
        if (!applied && isCurrent()) {
          showToast("info", "Сервер сохранил правку. Полотно обновится после восстановления связи.");
        }
        return applied && isCurrent();
      } catch (error) {
        if (isCurrent()) {
          const response = axios.isAxiosError(error) ? error.response : undefined;
          if ("kind" in input && input.kind === "edit_card" && onCardConflict && response?.status === 409) {
            if (response.data?.code === "card_conflict") {
              onCardConflict({ currentFields: response.data.currentFields });
              return false;
            }
            if (response.data?.code === "card_removed") {
              onCardConflict({ removed: true });
              return false;
            }
          }
          const detail = response?.data?.error;
          showToast("error", typeof detail === "string" ? detail : "Сервер не подтвердил правку. Проверьте полотно после восстановления связи.");
        }
        return false;
      } finally {
        setSaving(false);
      }
    });
    pendingWrite.current = queued;
    return queued;
  }, [graphId, isCurrent, store]);

  const report: ReportBuildActivity = useCallback((task) => {
    if (!graphId) return Promise.resolve(false);
    const queued = pendingActivity.current.then(async () => {
      const { savedGraphs, graph } = store.getState();
      if (savedGraphs.openedGraphId !== graphId || graph.loadSeq !== loadSeq || getPilotSession().revision !== revision) return false;
      const url = `${import.meta.env.VITE_API_URL}/graph-files/${encodeURIComponent(graphId)}/live-build-activity`;
      try {
        await axios.post(url, task, { timeout: 10000 });
        return isCurrent();
      } catch {
        if (task.shared && isCurrent() && task.stage !== "clear") showToast("error", "Не удалось обновить общий шаг. Проверьте подключение и кто ведёт построение.");
        return false;
      }
    });
    pendingActivity.current = queued;
    return queued;
  }, [graphId, loadSeq, revision, store, isCurrent]);

  return {
    status: graphId ? status : undefined,
    saving: Boolean(graphId && saving),
    resolveConflict: () => connectionRef.current?.resolveConflict(),
    submit: graphId ? submit : undefined,
    reportEditing: graphId ? reportEditing : undefined,
    report: graphId ? report : undefined,
    tasks,
    cursors,
    participants: status === "ready" && presence?.graphId === graphId &&
      presence.loadSeq === loadSeq && presence.revision === revision ? presence.participants : undefined,
  };
}

function waitForVersion(store: ReturnType<typeof useStore<RootState>>, version: number, signal: AbortSignal): Promise<boolean> {
  const applied = () => (store.getState().savedGraphs.openedGraphVersion ?? 0) >= version;
  if (signal.aborted || applied()) return Promise.resolve(!signal.aborted);
  return new Promise((resolve) => {
    const finish = (success: boolean) => {
      clearTimeout(timer);
      unsubscribe();
      signal.removeEventListener("abort", cancel);
      resolve(success);
    };
    const cancel = () => finish(false);
    const unsubscribe = store.subscribe(() => { if (applied()) finish(true); });
    const timer = setTimeout(cancel, 15_000);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function hasLocalChanges({ graph, savedGraphs }: RootState) {
  return graphSignature(graph.data.nodes, graph.data.edges) !== savedGraphs.savedSignature;
}
