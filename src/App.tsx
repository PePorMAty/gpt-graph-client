import { useCallback, useEffect, useState } from "react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import { ReactFlowProvider } from "@xyflow/react";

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
import { getMyGraphAccess, initializePilotSession, supportsPilotAuth, usePilotSession } from "./store/api/pilot-auth";
import { GraphShareDialog } from "./components/library/GraphShareDialog";
import { loadGraphFromFile } from "./store/slices/gptSlice";
import { clearLibrary, clearOpenedGraph, setOpenedAccess, setOpenedLiveSync } from "./store/slices/savedGraphSlice";
import { useCanvasSession } from "./hooks/useCanvasSession";
import { useLiveGraph } from "./hooks/useLiveGraph";
import type { BuildStage } from "./store/liveGraphOperations";

import styles from "./styles/App.module.css";

/** Разделы рельса, у которых есть выезжающая панель поверх холста. */
const PANEL_SECTIONS: RailSection[] = [
  "create",
  "sources",
  "balance",
  "bookmarks",
  "history",
];

const BUILD_STAGES: Record<BuildStage, string> = {
  sources: "ищет источники",
  aggregate: "обобщает источники",
  building: "выполняет запрос",
  review: "проверяет результат",
  applying: "сохраняет результат",
  done: "добавил результат",
  error: "запрос требует внимания",
};

function Workspace() {
  const location = useLocation();
  const navigate = useNavigate();
  const isGraphScreen = location.pathname === "/";

  const [section, setSection] = useState<RailSection>("graph");
  const [shareOpen, setShareOpen] = useState(false);
  const [accessGraphId, setAccessGraphId] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [invite, setInvite] = useState("");
  const auth = usePilotSession();
  const canSignIn = supportsPilotAuth();
  const dispatch = useAppDispatch();
  const { openedGraphId, openedAccess, openedLiveSync } = useAppSelector((state) => state.savedGraphs);
  const canvasSession = useCanvasSession(openedGraphId);
  const { userId: graphUserId, revision: graphRevision } = openedAccess ?? {};
  const hasSavedGraph = Boolean(openedGraphId);
  const pilotCopy = /^pilot-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.json$/.test(openedGraphId ?? "");
  const graphAllowed = !canvasSession.restoring && (!hasSavedGraph || Boolean(openedAccess?.userId === auth.user?.id && graphRevision === auth.revision && openedAccess?.role));
  const graphReadOnly = hasSavedGraph && (!graphAllowed || openedAccess?.role === "viewer");
  const canManageGraph = isGraphScreen && graphAllowed && openedAccess?.role === "owner";
  const live = useLiveGraph(openedLiveSync && graphAllowed ? openedGraphId : null, auth.revision);

  useEffect(() => { initializePilotSession(); }, []);
  useEffect(() => { if (!auth.user) dispatch(clearLibrary()); }, [auth.user, dispatch]);
  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get("invite");
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
      setInvite(token);
      setAccountOpen(true);
      navigate({ pathname: location.pathname, search: location.search }, { replace: true });
    }
  }, [location.hash, location.pathname, location.search, navigate]);

  useEffect(() => {
    if (!openedGraphId || !graphUserId || graphUserId !== auth.user?.id) return;
    let active = true;
    const check = () => {
      void getMyGraphAccess(openedGraphId).then(({ role, liveSync }) => {
        if (!active) return;
        dispatch(setOpenedAccess({ id: openedGraphId, access: { userId: graphUserId, role, revision: auth.revision } }));
        if (typeof liveSync === "boolean") dispatch(setOpenedLiveSync({ id: openedGraphId, enabled: liveSync }));
      }).catch(() => {});
    };
    if (graphRevision !== auth.revision) check();
    window.addEventListener("focus", check);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") check();
    }, 15_000);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, [openedGraphId, graphUserId, graphRevision, auth.user?.id, auth.revision, dispatch]);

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
  const closeSavedGraph = () => {
    canvasSession.discard();
    if (hasSavedGraph) {
      dispatch(loadGraphFromFile({ nodes: [], edges: [], leafNodes: [], hasMore: false, originalPrompt: null }));
      dispatch(clearOpenedGraph());
    }
  };
  const balanceOpen = panelOpen && panelSection === "balance";
  useEffect(() => {
    dispatch(setBalanceMode(balanceOpen));
  }, [dispatch, balanceOpen]);

  // Панель над холстом сдвигается и под карточку узла, и под панель раздела.
  const leftOccupied = isGraphScreen && (panelOpen || cardOpen);

  return (
    <div className={styles.shell}>
      <TopBar onShare={hasSavedGraph ? undefined : () => setShareOpen(true)}
        onManageAccess={canManageGraph ? () => setAccessGraphId(openedGraphId) : undefined}
        showLibrary={Boolean(auth.user)}
        account={canSignIn ? (auth.user?.name ?? "Войти") : undefined} onAccount={() => setAccountOpen(true)} />

      {!graphAllowed && isGraphScreen && (
        <div className={styles.pilotLock}>
          {canvasSession.restoring && (!canvasSession.waitingForAccount || !canSignIn) ? (
            <span>{canvasSession.error ? "Не удалось восстановить граф." : "Восстанавливаем открытый граф…"}</span>
          ) : (
            <span>{auth.user?.id === graphUserId && auth.user ? "Граф недоступен или проверяется доступ." : "Войдите в тот же аккаунт, чтобы продолжить работу."}</span>
          )}
          {canvasSession.restoring && canvasSession.error && auth.user && <button type="button" onClick={canvasSession.retry}>Повторить</button>}
          {canSignIn && !auth.user && <button type="button" onClick={() => setAccountOpen(true)}>Войти</button>}
          <button type="button" onClick={closeSavedGraph}>Закрыть граф</button>
        </div>
      )}

      <div className={styles.main} inert={!graphAllowed && isGraphScreen} aria-hidden={!graphAllowed && isGraphScreen ? true : undefined}>
        {/* Рельс — инструменты полотна. В библиотеке им нечего делать, и её
            список графов занимает освободившееся место. */}
        {isGraphScreen && !graphReadOnly && (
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
          {/* При переходах в библиотеку сохраняем полотно и положение камеры. */}
          <div className={`${styles.canvasLayer} ${isGraphScreen ? "" : styles.hiddenCanvas}`} inert={!isGraphScreen}>
            <Flow active={isGraphScreen && graphAllowed} pilotGraph={pilotCopy || openedLiveSync} pilotReadOnly={graphReadOnly}
              viewerGraph={graphAllowed && openedAccess?.role === "viewer"} submitLiveEdit={live.submit} reportBuildActivity={live.report} />
          </div>

          {panelOpen && panelSection && !graphReadOnly && (
            <RailPanel
              section={panelSection}
              onClose={() => setSection("graph")}
            />
          )}

          {!isGraphScreen && (
            <div className={styles.screenOverlay}>
              {auth.user ? <LibraryScreen key={auth.revision} /> : (
                <div className={styles.libraryGate}>
                  <p>Войдите, чтобы открыть библиотеку графов.</p>
                  {canSignIn && <button type="button" onClick={() => setAccountOpen(true)}>Войти</button>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {isGraphScreen && graphAllowed && live.tasks.length > 0 && (
        <ul className={styles.buildActivity} aria-label="Запросы на графе" aria-live="polite">
          {live.tasks.map((task) => (
            <li key={task.taskId}>
              <strong>{task.actorName}</strong> · {task.kind === "step" ? "Шаг" : "Преобразование"} · {BUILD_STAGES[task.stage]}
            </li>
          ))}
        </ul>
      )}
      {isGraphScreen && graphAllowed && <StatusBar liveStatus={live.status} />}

      {!hasSavedGraph && <ShareGraphModal isOpen={shareOpen} onClose={() => setShareOpen(false)} />}
      {accessGraphId && accessGraphId === openedGraphId && canManageGraph && (
        <GraphShareDialog key={accessGraphId} graphId={accessGraphId} onClose={() => setAccessGraphId(null)} />
      )}
      {/* Окно «Граф изменили, пока вы работали» — сохраняют и с полотна, и из
          библиотеки, поэтому оно общее. */}
      {graphAllowed && <SaveConflictModal />}
      {accountOpen && <PilotAccount invite={invite} onSignedOut={closeSavedGraph}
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
