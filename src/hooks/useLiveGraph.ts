import { useCallback, useEffect, useRef, useState } from "react";
import { shallowEqual, useStore } from "react-redux";
import axios from "axios";
import type { BuildActivity, LiveOperation, LiveParticipant, LiveRequest, ReportBuildActivity, SubmitLiveEdit } from "../store/liveGraphOperations";
import type { Action } from "@reduxjs/toolkit";
import { receiveHistory } from "../store/slices/historySlice";
import type { RootState } from "../store/store";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { getPilotSession, refreshPilotSession } from "../store/api/pilot-auth";
import { appendLiveNodes, applyGeneratedChange, applyLiveConnection, onNodesChange, refreshLiveLeaves, removeEdge, removeNodes, restoreMaterialBalances, updateNodeData } from "../store/slices/gptSlice";
import { fetchMaterialBalances } from "../store/api/graph-extras-api";
import { whenMaterialBalancesRestored } from "../store/graphExtras";
import { isBalanceWritePending } from "../store/middleware/graphExtrasMiddleware";
import { clearStepState } from "../store/slices/sourcesSlice";
import { markGraphSaved, setLiveVersion, setOpenedAccess, setOpenedLiveSync } from "../store/slices/savedGraphSlice";
import { graphSignature } from "../utils/graphSignature";
import { showToast } from "../components/toast/toastStore";

import { createGraphCursors, type CursorPosition } from "./graphCursors";

export type LiveGraphStatus = "connecting" | "ready" | "offline" | "snapshot";

type StreamMessage = { type: "ready"; cursors?: boolean } | { type: "snapshot" | "balances-changed" } | { type: "operations"; operations: LiveOperation[] }
  | { type: "cursor"; userId: string; position: CursorPosition | null }
  | { type: "build-activity"; tasks: BuildActivity[] } | { type: "presence"; participants: LiveParticipant[] };

export function useLiveGraph(graphId: string | null, revision: number) {
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const loadSeq = useAppSelector((state) => state.graph.loadSeq);
  const [cursors] = useState(createGraphCursors);
  const [status, setStatus] = useState<LiveGraphStatus>("connecting");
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

  const apply = useCallback((operations: LiveOperation[], submittedHere = false) => {
    const { graph: { data, loadSeq: currentLoad }, savedGraphs } = store.getState();
    const { openedGraphId, openedGraphVersion, savedSignature } = savedGraphs;
    if (!openedGraphId || openedGraphId !== graphId || openedGraphVersion == null ||
        currentLoad !== loadSeq || getPilotSession().revision !== revision) return false;
    const next = operations.filter(({ version }) => version > openedGraphVersion);
    if (!next.length) return true;
    if (next.some(({ version }, i) => version !== openedGraphVersion + i + 1)) return false;

    const hadLocalEdits = graphSignature(data.nodes, data.edges) !== savedSignature;
    let updateLeaves = false;
    for (const operation of next) {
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
    const history = next.flatMap((operation) => operation.history ? [operation.history] : []);
    if (history.length) dispatch(receiveHistory(history));
    if (updateLeaves) dispatch(refreshLiveLeaves());
    dispatch(setLiveVersion({ id: openedGraphId, version: next[next.length - 1].version }));
    if (!hadLocalEdits) {
      const { nodes, edges } = store.getState().graph.data;
      dispatch(markGraphSaved({ signature: graphSignature(nodes, edges), opened: true }));
    }
    return true;
  }, [dispatch, graphId, loadSeq, revision, store]);

  useEffect(() => {
    if (!graphId) return;
    const id: string = graphId;
    let stopped = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1000;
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

    const retry = () => {
      if (stopped) return;
      timer = setTimeout(() => void connect(), delay);
      delay = Math.min(delay * 2, 10_000);
    };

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
        const connection = new WebSocket(url);
        socket = connection;
        let needsSnapshot = false;
        connection.onmessage = (event) => {
          if (stopped || getPilotSession().revision !== revision) return;
          const message = JSON.parse(event.data) as StreamMessage;
          if (message.type === "ready") {
            delay = 1000;
            setStatus("ready");
            if (message.cursors) cursors.setSender((position) => {
              if (connection.readyState === WebSocket.OPEN && connection.bufferedAmount < 16 * 1024) {
                connection.send(JSON.stringify({ type: "cursor", position }));
              }
            });
          } else if (message.type === "snapshot") {
            // Между операциями был сохранён целый снимок. Сохраняем локальное
            // полотно и прежнюю версию до явного открытия свежего графа.
            needsSnapshot = true;
            setStatus("snapshot");
          } else if (message.type === "build-activity") {
            setActivity({ graphId: id, tasks: message.tasks });
          } else if (message.type === "presence") {
            setPresence({ graphId: id, loadSeq, revision, participants: message.participants });
          } else if (message.type === "cursor") {
            if (message.userId !== user.id) cursors.receive(message.userId, message.position);
          } else if (message.type === "balances-changed") {
            void refreshBalances();
          } else if (message.type === "operations" && !apply(message.operations)) {
            connection.close();
          }
        };
        connection.onclose = ({ code }) => {
          if (stopped || getPilotSession().revision !== revision) return;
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
          if (needsSnapshot) return;
          setStatus("offline");
          retry();
        };
      } catch {
        if (!stopped) setStatus("offline");
        retry();
      }
    }

    setStatus("connecting");
    void connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      cursors.disconnect();
      socket?.close();
    };
  }, [apply, cursors, dispatch, graphId, loadSeq, revision, store]);

  const submit: SubmitLiveEdit = useCallback((input: LiveRequest) => {
    const operation = "kind" in input ? { ...input, id: crypto.randomUUID() } : input;
    const isCurrent = () => {
      const { graph, savedGraphs } = store.getState();
      return graphId && savedGraphs.openedGraphId === graphId && graph.loadSeq === loadSeq && getPilotSession().revision === revision;
    };
    const queued = pendingWrite.current.then(async () => {
      if (!graphId || !isCurrent()) return false;
      const { openedAccess, openedLiveSync } = store.getState().savedGraphs;
      if (!openedLiveSync || (openedAccess?.role !== "owner" && openedAccess?.role !== "editor")) return false;
      const url = `${import.meta.env.VITE_API_URL}/graph-files/${encodeURIComponent(graphId)}/live-operations?history=1`;
      const send = () => axios.post<LiveOperation>(url, operation, { timeout: 10_000 });
      try {
        let response;
        try { response = await send(); } catch (error) {
          if (!axios.isAxiosError(error) || error.response || !isCurrent()) throw error;
          // При обрыве повторяем запрос с тем же UUID.
          response = await send();
        }
        apply([response.data], true);
        return isCurrent() === true;
      } catch (error) {
        if (isCurrent()) {
          const detail = axios.isAxiosError(error) ? error.response?.data?.error : undefined;
          showToast("error", typeof detail === "string" ? detail : "Сервер не подтвердил правку. Проверьте полотно после восстановления связи.");
        }
        return false;
      }
    });
    pendingWrite.current = queued;
    return queued;
  }, [apply, graphId, loadSeq, revision, store]);

  const report: ReportBuildActivity = useCallback((task) => {
    if (!graphId) return;
    pendingActivity.current = pendingActivity.current.then(async () => {
      const { savedGraphs, graph } = store.getState();
      if (savedGraphs.openedGraphId !== graphId || graph.loadSeq !== loadSeq || getPilotSession().revision !== revision) return;
      const url = `${import.meta.env.VITE_API_URL}/graph-files/${encodeURIComponent(graphId)}/live-build-activity`;
      await axios.post(url, task, { timeout: 5000 }).catch(() => undefined);
    });
  }, [graphId, loadSeq, revision, store]);

  return {
    status: graphId ? status : undefined,
    submit: graphId ? submit : undefined,
    report: graphId ? report : undefined,
    tasks,
    cursors,
    participants: status === "ready" && presence?.graphId === graphId &&
      presence.loadSeq === loadSeq && presence.revision === revision ? presence.participants : undefined,
  };
}
