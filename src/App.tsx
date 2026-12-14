import { useCallback, useEffect, useState } from "react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import { ReactFlowProvider } from "@xyflow/react";
import { useStore } from "react-redux";

import { Flow } from "./Flow";
import { TopBar } from "./components/top-bar/TopBar";
import { LeftRail, type RailSection } from "./components/left-rail/LeftRail";
import { RailPanel } from "./components/rail-panel/RailPanel";
import { StatusBar } from "./components/status-bar/StatusBar";
import { ShareGraphModal } from "./components/share-graph-modal";
import { SaveConflictModal } from "./components/saved-graph/SaveConflictModal";
import { LibraryScreen } from "./components/library/LibraryScreen";
import { SharedGraphView } from "./components/shared-graph-view";
import { GuidePage } from "./components/guide/GuidePage";
import { ToastContainer } from "./components/toast/ToastContainer";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import { setBalanceMode } from "./store/slices/materialBalanceSlice";
import { PilotAccount } from "./components/pilot-account/PilotAccount";
import { getPilotSession, initializePilotSession, isPilotGraphId, listPilotGraphs, usePilotSession, type PilotGraph } from "./store/api/pilot-auth";
import { loadSavedGraph } from "./store/api/saved-graph-api";
import { loadGraphFromFile } from "./store/slices/gptSlice";
import { clearOpenedGraph, markGraphSaved, setOpenedGraph } from "./store/slices/savedGraphSlice";
import { openGraphExtras } from "./store/graphExtras";
import type { RootState } from "./store/store";
import { graphSignature } from "./utils/graphSignature";
import { requestFitView } from "./utils/requestFitView";

import styles from "./styles/App.module.css";

/** Разделы рельса, у которых есть выезжающая панель поверх холста. */
const PANEL_SECTIONS: RailSection[] = [
  "create",
  "sources",
  "balance",
  "bookmarks",
  "history",
];

function Workspace() {
  const location = useLocation();
  const store = useStore<RootState>();
  const navigate = useNavigate();
  const isGraphScreen = location.pathname === "/";

  const [section, setSection] = useState<RailSection>("graph");
  const [shareOpen, setShareOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [invite, setInvite] = useState("");
  const auth = usePilotSession();
  const [pilot, setPilot] = useState<{ id: string; userId: string; revision: number; role: PilotGraph["pilotRole"] | null } | null>(null);
  const { id: pilotId, userId: pilotUserId, revision: pilotRevision } = pilot ?? {};
  const openedGraphId = useAppSelector((state) => state.savedGraphs.openedGraphId);
  const activePilot = isPilotGraphId(openedGraphId);
  const pilotAllowed = !activePilot || Boolean(pilot?.id === openedGraphId && pilot.userId === auth.user?.id && pilot.revision === auth.revision && pilot.role);
  const pilotReadOnly = activePilot && (!pilotAllowed || pilot?.role === "viewer");

  useEffect(() => { initializePilotSession(); }, []);
  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get("invite");
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
      setInvite(token);
      setAccountOpen(true);
      navigate({ pathname: location.pathname, search: location.search }, { replace: true });
    }
  }, [location.hash, location.pathname, location.search, navigate]);

  useEffect(() => {
    if (!activePilot || !pilotId || pilotId !== openedGraphId || pilotUserId !== auth.user?.id) return;
    let active = true;
    const check = () => {
      void listPilotGraphs().then((graphs) => {
        if (!active) return;
        const role = graphs.find((graph) => graph.id === pilotId)?.pilotRole ?? null;
        setPilot((previous) => previous?.id === pilotId ? { ...previous, role, revision: auth.revision } : previous);
      }).catch(() => {});
    };
    if (pilotRevision !== auth.revision) check();
    window.addEventListener("focus", check);
    return () => { active = false; window.removeEventListener("focus", check); };
  }, [activePilot, openedGraphId, pilotId, pilotUserId, pilotRevision, auth.user?.id, auth.revision]);

  const handleRailSelect = useCallback((next: RailSection) => {
    // Повторный клик по открытому разделу закрывает панель и возвращает
    // обычное представление графа.
    setSection((prev) => (prev === next ? "graph" : next));
  }, []);

  // Карточка узла выезжает на то же место слева, что и панель раздела —
  // открывшаяся карточка её закрывает, иначе они наложились бы друг на друга.
  // Её состояние приходит событием из Flow: сама карточка живёт ниже каркаса.
  const [cardOpen, setCardOpen] = useState(false);
  useEffect(() => {
    const onToggle = (e: Event) => {
      const open = (e as CustomEvent<{ open: boolean }>).detail?.open === true;
      setCardOpen(open);
      if (open) setSection("graph");
    };
    window.addEventListener("node-card-toggle", onToggle);
    return () => window.removeEventListener("node-card-toggle", onToggle);
  }, []);

  // Раздел рельса просят открыть или закрыть из полотна: выбор
  // преобразования для баланса открывает его вкладку.
  useEffect(() => {
    const sectionOf = (e: Event) =>
      (e as CustomEvent<{ section?: RailSection }>).detail?.section;
    const onOpen = (e: Event) => {
      const next = sectionOf(e);
      if (next && PANEL_SECTIONS.includes(next)) setSection(next);
    };
    const onClose = (e: Event) => {
      const which = sectionOf(e);
      setSection((prev) => (prev === which ? "graph" : prev));
    };
    window.addEventListener("rail-open", onOpen);
    window.addEventListener("rail-close", onClose);
    return () => {
      window.removeEventListener("rail-open", onOpen);
      window.removeEventListener("rail-close", onClose);
    };
  }, []);

  const panelSection = PANEL_SECTIONS.includes(section) ? section : null;
  const panelOpen = isGraphScreen && panelSection !== null;

  // Материальный баланс на полотне включается его вкладкой левой панели:
  // открыта — на узлах расчёты, щелчок по преобразованию выбирает его;
  // закрыта — обычное полотно. Чипа над полотном больше нет.
  const dispatch = useAppDispatch();
  const openPilotGraph = async (graph: PilotGraph) => {
    const account = getPilotSession();
    if (!account.user) return false;
    if (graph.id === openedGraphId && pilotAllowed) {
      navigate("/");
      return true;
    }
    const { graph: { data: { nodes, edges } }, savedGraphs: { savedSignature } } = store.getState();
    if (nodes.length && graphSignature(nodes, edges) !== savedSignature && !window.confirm("Открыть другой граф? Несохранённые изменения текущего полотна будут потеряны.")) return false;
    const file = await loadSavedGraph(graph.id);
    if (getPilotSession().revision !== account.revision || !file.pilotRole) return false;
    setPilot({ id: graph.id, userId: account.user.id, revision: account.revision, role: file.pilotRole });
    dispatch(loadGraphFromFile({
      nodes: file.graph.nodes, edges: file.graph.edges, leafNodes: file.state.leaf_nodes,
      hasMore: file.state.has_more, originalPrompt: file.meta.prompt,
      sourcesPool: file.state.sources?.pool, sourcesSeqCounter: file.state.sources?.seqCounter,
    }));
    dispatch(setOpenedGraph({ id: graph.id, name: file.meta.name, version: file.meta.version }));
    dispatch(openGraphExtras(graph.id));
    dispatch(markGraphSaved({ signature: graphSignature(file.graph.nodes, file.graph.edges), opened: true }));
    navigate("/");
    requestFitView();
    return true;
  };
  const closePilotGraph = () => {
    if (activePilot) {
      dispatch(loadGraphFromFile({ nodes: [], edges: [], leafNodes: [], hasMore: false, originalPrompt: null }));
      dispatch(clearOpenedGraph());
    }
    setPilot(null);
  };
  const balanceOpen = panelOpen && panelSection === "balance";
  useEffect(() => {
    dispatch(setBalanceMode(balanceOpen));
  }, [dispatch, balanceOpen]);

  // Панель над холстом сдвигается и под карточку узла, и под панель раздела.
  const leftOccupied = isGraphScreen && (panelOpen || cardOpen);

  return (
    <div className={styles.shell}>
      <TopBar onShare={activePilot ? undefined : () => setShareOpen(true)}
        account={auth.available ? (auth.user?.name ?? "Войти") : undefined} onAccount={() => setAccountOpen(true)} />

      {!pilotAllowed && isGraphScreen && (
        <div className={styles.pilotLock}>
          <span>{auth.user?.id === pilot?.userId ? "Граф недоступен или проверяется доступ." : "Войдите в тот же аккаунт, чтобы продолжить работу."}</span>
          <button type="button" onClick={() => setAccountOpen(true)}>Аккаунт</button>
          <button type="button" onClick={closePilotGraph}>Закрыть граф</button>
        </div>
      )}

      <div className={styles.main} inert={!pilotAllowed && isGraphScreen} aria-hidden={!pilotAllowed && isGraphScreen ? true : undefined}>
        {/* Рельс — инструменты полотна. В библиотеке им нечего делать, и её
            список графов занимает освободившееся место. */}
        {isGraphScreen && !pilotReadOnly && (
          <LeftRail active={section} onSelect={handleRailSelect} />
        )}

        {/* --panel-offset: ширина открытой панели. Панель над холстом
            сдвигается на неё вправо, чтобы её кнопки не оказались под
            панелью раздела. Панель раздела шире карточки узла. */}
        <div
          className={styles.content}
          style={
            leftOccupied
              ? ({
                  "--panel-offset": panelOpen ? "var(--w-rail-panel)" : "var(--w-panel)",
                } as React.CSSProperties)
              : undefined
          }
        >
          {/* Полотно смонтировано всегда, «Библиотека» ложится поверх него.
              Через роутер оно размонтировалось бы при каждом переходе, а на
              обратном монтировании Flow поднимает граф из автосейва — из-за
              этого только что открытый сохранённый граф подменялся прежним,
              а камера улетала в другое место. */}
          <Flow pilotGraph={activePilot} pilotReadOnly={pilotReadOnly} />

          {panelOpen && panelSection && !pilotReadOnly && (
            <RailPanel
              section={panelSection}
              onClose={() => setSection("graph")}
            />
          )}

          {!isGraphScreen && (
            <div className={styles.screenOverlay}>
              <LibraryScreen />
            </div>
          )}
        </div>
      </div>

      {isGraphScreen && pilotAllowed && <StatusBar />}

      {!activePilot && <ShareGraphModal isOpen={shareOpen} onClose={() => setShareOpen(false)} />}
      {/* Окно «Граф изменили, пока вы работали» — сохраняют и с полотна, и из
          библиотеки, поэтому оно общее. */}
      {pilotAllowed && <SaveConflictModal />}
      {accountOpen && <PilotAccount invite={invite} onOpenGraph={openPilotGraph} onSignedOut={closePilotGraph}
        onClose={() => { setAccountOpen(false); setInvite(""); }} />}
    </div>
  );
}

function App() {
  return (
    <>
      <Routes>
        {/* Страница шар-ссылки живёт вне каркаса: только полотно. */}
        <Route
          path="/g/:shareId"
          element={
            <ReactFlowProvider>
              <SharedGraphView />
            </ReactFlowProvider>
          }
        />
        {/* Руководство пользователя — тоже вне каркаса: открывается в новой
            вкладке из меню «?». */}
        <Route path="/guide" element={<GuidePage />} />
        <Route
          path="*"
          element={
            <ReactFlowProvider>
              <Workspace />
            </ReactFlowProvider>
          }
        />
      </Routes>
      <ToastContainer />
    </>
  );
}

export default App;
