import { useCallback, useEffect, useState } from "react";
import { useStore } from "react-redux";
import axios from "axios";
import type { CustomNode } from "../types";
import type { RootState } from "../store/store";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { getPilotSession, refreshPilotSession } from "../store/api/pilot-auth";
import { appendLiveNodes } from "../store/slices/gptSlice";
import { markGraphSaved, setLiveVersion, setOpenedAccess, setOpenedLiveSync } from "../store/slices/savedGraphSlice";
import { graphSignature } from "../utils/graphSignature";
import { showToast } from "../components/toast/toastStore";

export type LiveGraphStatus = "connecting" | "ready" | "offline" | "snapshot";

export interface LiveNodeInput {
  id: string;
  type: "product" | "transformation";
  position: { x: number; y: number };
}

type Operation = { version: number; node: CustomNode };
type StreamMessage = { type: "ready" | "snapshot" } | { type: "operations"; operations: Operation[] };

export function useLiveGraph(graphId: string | null, revision: number) {
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const loadSeq = useAppSelector((state) => state.graph.loadSeq);
  const [status, setStatus] = useState<LiveGraphStatus>("connecting");

  const apply = useCallback((operations: Operation[]) => {
    const { graph: { data }, savedGraphs } = store.getState();
    const { openedGraphId, openedGraphVersion, savedSignature } = savedGraphs;
    if (!openedGraphId || openedGraphId !== graphId || openedGraphVersion == null || getPilotSession().revision !== revision) return false;
    const next = operations.filter(({ version }) => version > openedGraphVersion);
    if (!next.length) return true;
    if (next.some(({ version }, i) => version !== openedGraphVersion + i + 1)) return false;

    const hadLocalEdits = graphSignature(data.nodes, data.edges) !== savedSignature;
    dispatch(appendLiveNodes(next.map(({ node }) => node)));
    dispatch(setLiveVersion({ id: openedGraphId, version: next[next.length - 1].version }));
    if (!hadLocalEdits) {
      const { nodes, edges } = store.getState().graph.data;
      dispatch(markGraphSaved({ signature: graphSignature(nodes, edges), opened: true }));
    }
    return true;
  }, [dispatch, graphId, revision, store]);

  useEffect(() => {
    if (!graphId) return;
    const id: string = graphId;
    let stopped = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1000;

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
        const connection = new WebSocket(url);
        socket = connection;
        let needsSnapshot = false;
        connection.onmessage = (event) => {
          if (stopped || getPilotSession().revision !== revision) return;
          const message = JSON.parse(event.data) as StreamMessage;
          if (message.type === "ready") {
            delay = 1000;
            setStatus("ready");
          } else if (message.type === "snapshot") {
            // Между операциями был сохранён целый снимок. Сохраняем локальное
            // полотно и прежнюю версию до явного открытия свежего графа.
            needsSnapshot = true;
            setStatus("snapshot");
          } else if (message.type === "operations" && !apply(message.operations)) {
            connection.close();
          }
        };
        connection.onclose = ({ code }) => {
          if (stopped || getPilotSession().revision !== revision) return;
          if (code === 4403) {
            dispatch(setOpenedAccess({ id, access: { userId: user.id, revision, role: null } }));
            return;
          }
          if (code === 4404) {
            dispatch(setOpenedLiveSync({ id, enabled: false }));
            return;
          }
          if (!needsSnapshot) setStatus("offline");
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
      socket?.close();
    };
  }, [apply, dispatch, graphId, loadSeq, revision, store]);

  const addNode = useCallback(async (input: LiveNodeInput) => {
    if (!graphId || getPilotSession().revision !== revision || store.getState().savedGraphs.openedGraphId !== graphId) return;
    const url = `${import.meta.env.VITE_API_URL}/graph-files/${encodeURIComponent(graphId)}/live-operations`;
    const send = () => axios.post<Operation>(url, input, { timeout: 10_000 });
    try {
      let response;
      try { response = await send(); } catch (error) {
        if (!axios.isAxiosError(error) || error.response || getPilotSession().revision !== revision) throw error;
        // Обрыв после записи безопасно повторяется с тем же UUID.
        response = await send();
      }
      apply([response.data]);
    } catch (error) {
      if (getPilotSession().revision !== revision || store.getState().savedGraphs.openedGraphId !== graphId) return;
      const detail = axios.isAxiosError(error) ? error.response?.data?.error : undefined;
      showToast("error", typeof detail === "string" ? detail : "Сервер не подтвердил добавление узла. Проверьте полотно после восстановления связи.");
    }
  }, [apply, graphId, revision, store]);

  return { status: graphId ? status : undefined, addNode: graphId ? addNode : undefined };
}
