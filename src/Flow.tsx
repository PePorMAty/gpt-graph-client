import { useGraphFilters } from "./components/graph-toolbar/GraphFilters";
import { RemoteCursors } from "./components/remote-cursors/RemoteCursors";
import type { ComponentProps } from "react";
// components/Flow.tsx
import { useCallback, useRef, useState, useEffect, useMemo, useSyncExternalStore } from "react";
import { useStore } from "react-redux";
import type { RootState } from "./store/store";
import {
  Background,
  ReactFlow,
  ConnectionLineType,
  MarkerType,
  type Node,
  type OnConnect,
  type OnConnectEnd,
  type OnReconnect,
  type Edge,
  type NodeChange,
  type EdgeChange,
  type NodeTypes,
  type XYPosition,
  useReactFlow,
  useStoreApi,
  useUpdateNodeInternals,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import graphReducer, {
  updateNodeData,
  onNodesChange,
  onEdgesChange,
  onConnect,
  connectProductsViaStub,
  onReconnect,
  removeEdge,
  removeNodes,
  addNode,
  setGraphData,
  setProductIds,
  createStepAlternativeNodes,
  removeStepAlternativeNodes,
  insertTransformationsForNeighbors,
  mergeProductNodes,
  addSourcesToPool,
  mergeBaseSources,
  clearSourcesPool,
  clearGraphError,
  technologyNameFromCard,
} from "./store/slices/gptSlice";
import { whenProductIdsRestored } from "./store/graphExtras";
import { checkIndustry, industryKey } from "./store/slices/industrySlice";
import { checkLocalSources } from "./store/slices/localSourcesSlice";
import { useAppSelector, useAppDispatch } from "./store/hooks";
import { CardFieldConflictDialog, type CardFieldConflict } from "./components/flow-panel/CardFieldConflictDialog";
import { ProductEditContext } from "./components/industry/IndustryPanel";
import { branchKey, matchesAlternative } from "./utils/sharedStep";
import { FlowPanel } from "./components/flow-panel";
import { PanelBuildView } from "./components/flow-panel/FlowPanel";
import { finishAutoStep, getAutoStepSnapshot, subscribeAutoStep } from "./components/flow-panel/stepAutopilot";
import { Notification } from "./components/notification";
import { ProductNode, TransformationNode } from "./components/nodes";

import { SaveGraphModal } from "./components/save-graph-modal";
import { useSaveGraph } from "./hooks/useSaveGraph";
import { useGraphBuild } from "./hooks/useGraphBuild";
import { StepReview } from "./components/build-activity/StepReview";
import { openStepDraft } from "./components/chat/chatActions";
import type { BuildActivity, CardFields, ReportBuildActivity, SubmitLiveEdit } from "./store/liveGraphOperations";
import { layoutTree } from "./utils/layoutTree";
import { centerTreeOnRoot } from "./utils/centerTreeOnRoot";
import { findChainNodeIds } from "./utils/findChainNodeIds";
import { countProductSourcesByDirection } from "./utils/sourcesBadge";
import { collectSourceGroups } from "./utils/sourceRows";
import { onFitViewRequest } from "./utils/requestFitView";
import { collapseToProductsView } from "./utils/productsOnlyView";
import {
  buildFocusSubgraph,
  focusScopeDepths,
  type FocusScope,
  type FocusSubgraphResult,
} from "./utils/focusSubgraph";
import { focusLayoutSpacing } from "./utils/focusLayoutSpacing";
import {
  animateFocusTransition,
  nodesBounds,
  FOCUS_TRANSITION_MS,
  type FocusTransitionHandle,
} from "./utils/focusTransition";
import { applyHandlesByGeometry } from "./utils/normalize-edges";
import { collapseDuplicateTransformations } from "./utils/collapseDuplicateTransformations";
import { pushHistory } from "./store/slices/historySlice";
import { enrichSourcesFromNodes } from "./utils/enrichSourcesFromNodes";
import { clearCanvas } from "./utils/clearCanvas";
import { resolveProductIds } from "./utils/resolveProductIds";
import { readProductId } from "./utils/productIdentity";
import { ProductNavigation } from "./components/graph-toolbar/ProductNavigation";
import { GraphToolbar } from "./components/graph-toolbar/GraphToolbar";
import {
  CanvasTools,
  type CanvasMode,
} from "./components/canvas-tools/CanvasTools";
import { CanvasMinimap } from "./components/canvas-minimap/CanvasMinimap";
import { ChatPanel } from "./components/chat/ChatPanel";
import {
  CHAT_ADD,
  CHAT_AUTO_FOCUS,
  CHAT_UNLAYOUT,
  CHAT_CODES,
  CHAT_DELETE,
  CHAT_FILL_CARD,
  CHAT_LAYOUT,
  CHAT_MERGE,
  CHAT_OPEN_CARD,
  CHAT_RENAME,
  CHAT_SHOW_NODES,
} from "./components/chat/chatActions";
import { CodesPickBar } from "./components/product-codes/CodesPickBar";
import { ProductCodesModal, type CodesProduct } from "./components/product-codes/ProductCodesModal";
import { nodeCodes } from "./utils/nodeCodes";
import { contextNeighbours, productContext } from "./utils/productContext";
import styles from "./styles/Flow.module.css";
import type { CustomNode } from "./types";
import type { BuildDirection, TechnologySource } from "./store/types";
import { aggregateSources, fetchSources } from "./store/api/sources-api";
import {
  sourcesKey,
  clearStepState,
  resetStepBuild,
  restoreStepReview,
  setStepAggregatedText,
} from "./store/slices/sourcesSlice";
import { buildChainLevel1, expandNextInQueue } from "./store/api/graph-api";
import { fetchProductCard } from "./store/api/product-card-api";
import {
  fetchStepSourcesV2,
  aggregateStepSources,
  buildStep,
} from "./store/api/step-chain-api";
import {
  restoreStepPreview,
  initStepChainSession,
  acceptPendingStep,
  rejectPendingStep,
  forceStepPreview,
  undoLastStep,
  setStepChainContinueProduct,
  sourcesPoolKey,
} from "./store/slices/gptSlice";
import type { DirectionTabProps } from "./components/flow-panel/types";
import {
  parseAlternatives,
  dedupeAlternatives,
  alternativeKey,
} from "./utils/parseAlternatives";
import { previewStepOutcome } from "./utils/stepToFlow";
import { getAncestorProductLabels } from "./utils/graphReachability";
import { isRecycleEdge, recycleArrowAt } from "./utils/recycleEdge";
import {
  isByproductEdge,
  orientByProduction,
  orientByTFlow,
} from "./utils/edgeFlow";
import { alternativeRouteText } from "./utils/transformationRoutesView";
import { NodeContextMenu } from "./components/node-context-menu";
import { showToast } from "./components/toast/toastStore";
import { normalizeSourceUrl, sourceUrlKey } from "./utils/sourceUrl";
import {
  addBookmark,
  removeBookmark,
} from "./store/slices/bookmarksSlice";
import { PaneContextMenu } from "./components/node-context-menu/PaneContextMenu";
import { ConnectDropMenu } from "./components/node-context-menu/ConnectDropMenu";
import { EdgeContextMenu } from "./components/node-context-menu/EdgeContextMenu";
import { EDGE_TYPES } from "./components/edges";
import { ConfirmDeleteModal } from "./components/confirm-delete-modal";
import { DuplicateProductModal } from "./components/duplicate-product-modal";
import { OPEN_NODE_CARD_EVENT } from "./hooks/useGoToNode";
import {
  findDuplicateProduct,
  type DuplicateProduct,
} from "./utils/findDuplicateProduct";
import { ConfirmUnsavedModal } from "./components/ui/ConfirmUnsavedModal";
import { graphSignature } from "./utils/graphSignature";
import {
  TransformationBetweenModal,
  type ChainDirection,
  type ModalProduct,
} from "./components/transformation-between-modal";
import {
  areNodesLinked,
  getDirectProductNeighbors,
  type DirectProductNeighbor,
} from "./utils/getDirectProductNeighbors";
import { getLinkedProducts } from "./utils/getLinkedProducts";
import { buildStepChainContext } from "./utils/stepChainContext";
import { fetchTransformationsForNeighbors } from "./store/api/transformation-between-api";
import type { ChainLink } from "./store/types";
import type { ChainProductNode } from "./utils/chainToFlow";
import { getDefaultTransformationsBetweenPrompt } from "./prompts/transformationsBetweenPrompt";
import {
  focusBalanceProduct,
  pickBalanceTransformation,
  setBalanceMode,
} from "./store/slices/materialBalanceSlice";
import {
  balanceLayer as computeBalanceLayer,
  edgeKey as balanceEdgeKey,
} from "./utils/materialBalance";

const nodeTypes: NodeTypes = {
  product: ProductNode,
  transformation: TransformationNode,
};

/**
 * Сколько курсор держится на узле (или вне узлов), прежде чем подсветка
 * цепочки включится (погаснет). Меньше — подсветка мигает от узлов, через
 * которые курсор проезжает; больше — кажется, что она запаздывает.
 */
const HOVER_CHAIN_DELAY_MS = 150;

/** Стрелка связи рециклинга — цветом пунктира (styles/Flow.module.css). */
const RECYCLE_ARROW = {
  type: MarkerType.ArrowClosed,
  color: "#0d9488",
  width: 20,
  height: 20,
};

interface FlowProps {
  /**
   * Режим просмотра графа по шар-ссылке: полотно без редактирования, из
   * «обвеса» — только переключатели представления над ним.
   */
  sharedView?: boolean;
  pilotGraph?: boolean;
  pilotReadOnly?: boolean;
  viewerGraph?: boolean;
  active?: boolean;
  submitLiveEdit?: SubmitLiveEdit;
  reviewTask?: BuildActivity;
  closeReview?: () => void;
  reportBuildActivity?: ReportBuildActivity;
  remoteCursors?: Omit<ComponentProps<typeof RemoteCursors>, "selectedNodeId" | "focusOn">;
}

/** Состав графа для «верни раскладку»: какие узлы и связи, без мест. */
function layoutShape(nodes: { id: string }[], edges: Edge[]): string {
  const ids = nodes.map((n) => n.id).sort().join("|");
  const links = edges.map((e) => `${e.source}>${e.target}`).sort().join("|");
  return `${ids}#${links}`;
}

export const Flow = ({ sharedView = false, pilotGraph = false, pilotReadOnly = false, viewerGraph = false, active = true, reviewTask, closeReview, submitLiveEdit, reportBuildActivity, remoteCursors }: FlowProps = {}) => {
  const dragOrigins = useRef(new Map<string, XYPosition>());
  const pendingPositions = useRef(new Map<string, XYPosition>());
  const [livePositions, setLivePositions] = useState<ReadonlyMap<string, XYPosition>>(() => new Map());
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const { resume: resumeGraphBuild, begin: beginGraphBuild, announce: reportGraphBuild, clear: clearGraphBuild, publish: publishGraphBuild } =
    useGraphBuild(submitLiveEdit, reportBuildActivity);
  const {
    data,
    isLoading,
    error,
    rootId,
    source,
    chainBuild,
    originalPrompt,
  } = useAppSelector((store) => store.graph);
  const sourcesByNodeId = useAppSelector((s) => s.sources.byNodeId);
  const savedSignature = useAppSelector((s) => s.savedGraphs.savedSignature);

  const { fitView, fitBounds, setViewport, setCenter, screenToFlowPosition, getNodes } =
    useReactFlow();
  const rfStore = useStoreApi();
  const updateNodeInternals = useUpdateNodeInternals();
  const hasFittedView = useRef(false);

  // --- keep a live ref so timeouts always see the latest nodes ---
  const nodesRef = useRef(data.nodes);
  nodesRef.current = data.nodes;
  // Текст, из которого строили альтернативу (по id её узла), — для вкладки
  // «Технологические маршруты» преобразования, когда шаг примут.
  const altBuiltText = useRef(new Map<string, string>());

  // stable key that changes only when the SET of node IDs changes
  const nodeIdsKey = useMemo(
    () => data.nodes.map((n) => n.id).sort().join("|"),
    [data.nodes],
  );


  // When new nodes appear, wait for React Flow to measure them in the DOM,
  // then force-update all handle positions so edges connect correctly.
  useEffect(() => {
    if (!nodesRef.current.length) return;

    const timer = setTimeout(() => {
      updateNodeInternals(nodesRef.current.map((n) => n.id));
    }, 100);

    return () => clearTimeout(timer);
  }, [nodeIdsKey, updateNodeInternals]);
  const [isApplyingLayout, setIsApplyingLayout] = useState(false);

  const applyLayout = useCallback(async () => {
    if (!data.nodes.length || !rootId) return;

    setIsApplyingLayout(true);

    const { nodes, edges } = await layoutTree(data.nodes, data.edges, rootId);

    const centeredNodes = centerTreeOnRoot(nodes, rootId);

    dispatch(setGraphData({ nodes: centeredNodes, edges }));

    requestAnimationFrame(() => {
      fitView({ padding: 0.2, duration: 500 });
      hasFittedView.current = true;
      setIsApplyingLayout(false);
    });
  }, [data.nodes, data.edges, dispatch, fitView]);

  /**
   * Пересчитать раскладку всего полотна по ярусам (Сугияма).
   *
   * Отличается от applyLayout выше: та раскладывает дерево от корня и без
   * корня не работает вовсе. Здесь корень не нужен, а несвязанные куски графа
   * разводятся по горизонтали — это та самая раскладка, что считалась при
   * объединении графов. Нужна она и просто так: после ручных правок, удалений
   * и достроенных шагов узлы разъезжаются, и вернуть порядок было нечем.
   */
  const layoutBackupRef = useRef<{ nodes: CustomNode[]; edges: Edge[]; laid: string } | null>(null);
  /** Места продуктов, только что добавленных из чата (см. chatEditRef.add). */
  const chatPlacedRef = useRef<{ x: number; y: number }[]>([]);
  const handleRelayout = useCallback(async (signal?: AbortSignal) => {
    const snapshot = store.getState();
    const before = snapshot.graph.data;
    if (signal?.aborted || !before.nodes.length) return false;
    setIsApplyingLayout(true);
    try {
      const { openedGraphId, openedGraphVersion } = snapshot.savedGraphs;
      // Одинаковые преобразования — один узел (collapseDuplicateTransformations).
      // Шаги новые дублей не плодят, а графы, построенные раньше, приводятся
      // к этому здесь.
      const same = submitLiveEdit ? null : collapseDuplicateTransformations(before.nodes, before.edges);
      const { layoutForMergeTab } = await import("./hooks/useMergeGraph");
      const laid = await layoutForMergeTab(same?.nodes ?? before.nodes, same?.edges ?? before.edges);
      const current = store.getState();
      if (signal?.aborted || current.graph.loadSeq !== snapshot.graph.loadSeq ||
          current.savedGraphs.openedGraphId !== openedGraphId) return false;
      if (submitLiveEdit) {
        if (openedGraphVersion == null) return false;
        const moves = laid.nodes.map(({ id, position }) => ({ id, position }));
        const applied = await submitLiveEdit({ kind: "move_nodes", moves, baseVersion: openedGraphVersion });
        if (applied) requestAnimationFrame(() => fitView({ padding: 0.2, duration: 500 }));
        return applied;
      }
      dispatch(setGraphData({ nodes: laid.nodes, edges: laid.edges }));
      // «Верни как было» (чат, 20.11): граф до раскладки и подпись того, что
      // она дала, — отличить «после раскладки ничего не меняли».
      layoutBackupRef.current = { ...before, laid: layoutShape(laid.nodes, laid.edges) };
      if (same?.collapsed.length) {
        const names = [...new Set(same.collapsed)];
        const details =
          names.length > 3
            ? `«${names.slice(0, 3).join("», «")}» и ещё ${names.length - 3}`
            : `«${names.join("», «")}»`;
        dispatch(
          pushHistory({
            kind: "merge",
            title: `Схлопнуты одинаковые преобразования: ${same.collapsed.length}`,
            details,
          }),
        );
        showToast(
          "info",
          `Одинаковые преобразования схлопнуты: ${same.collapsed.length}`,
          details,
        );
      }
      requestAnimationFrame(() => fitView({ padding: 0.2, duration: 500 }));
      return true;
    } catch (e) {
      console.error("[relayout] не удалось пересчитать раскладку:", e);
      return false;
    } finally {
      setIsApplyingLayout(false);
    }
  }, [dispatch, fitView, store, submitLiveEdit]);

  // Режим «только продукты»: преобразования/альтернативы скрыты, продукты
  // склеены напрямую. Чистая проекция для рендера — store не мутируется,
  // выключение возвращает полный граф. Пока включён — полу-просмотр:
  // структурные правки заблокированы (двигать ноды и открывать карточки можно).
  const [productsOnly, setProductsOnly] = useState(false);
  // Режим указателя на полотне (правый рельс): выбор / рука / рамка.
  const [canvasMode, setCanvasMode] = useState<CanvasMode>("select");
  // Живой ref: обработчики полотна создаются один раз и иначе видели бы
  // режим, актуальный на момент их создания.
  const canvasModeRef = useRef(canvasMode);
  canvasModeRef.current = canvasMode;
  // Меню по правому клику на пустом месте (добавление узла).
  // Связь отпустили на пустом месте: окно «Связать с…» в точке отпускания.
  const [connectMenu, setConnectMenu] = useState<{
    x: number;
    y: number;
    fromId: string;
    direction: "down" | "up";
  } | null>(null);
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  // Слой данных ГИСП: бейджи с числом производителей у продуктов. Сам граф от
  // включения не перестраивается — это именно слой поверх него.
  const [industryData, setIndustryData] = useState(true);

  /* ── Слой промышленных данных (ГИСП) ── */

  const industryResults = useAppSelector((s) => s.industry.results);

  // Названия продуктов полотна. Ключ строкой — чтобы проверка запускалась от
  // смены самого набора продуктов, а не от каждой правки координат.
  const productNames = useMemo(
    () =>
      [
        ...new Set(
          data.nodes
            .filter((n) => n.type === "product")
            .map((n) => String(n.data?.label ?? "").trim())
            .filter(Boolean),
        ),
      ].sort(),
    [data.nodes],
  );
  const productNamesKey = productNames.join("|");

  // Спрашиваем реестр, когда слой включён. Санк сам отбрасывает уже known
  // названия, поэтому повторные включения тумблера ничего не стоят.
  useEffect(() => {
    if (!industryData || !productNames.length) return;
    dispatch(checkIndustry(productNames));
    // productNamesKey — стабильный слепок набора; productNames пересоздаётся.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [industryData, productNamesKey, dispatch]);

  // Есть ли у продуктов источники в базе сервера (PDF и найденное моделью
  // раньше) — как опознание: появился продукт, спрашиваем. Санк спрашивает
  // новые названия, а когда база изменилась (растёт version) — все.
  const localSourcesVersion = useAppSelector((s) => s.localSources.version);
  useEffect(() => {
    if (!productNames.length) return;
    dispatch(checkLocalSources(productNames));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productNamesKey, localSourcesVersion, dispatch]);

  /**
   * Опознаём продукты по справочнику и проставляем идентификаторы.
   *
   * Отдельно от проверки по реестру выше и от тумблера «Промышленные данные»:
   * это разные вопросы. Реестр отвечает, кто выпускает вещество; справочник —
   * какое это вещество. Второе нужно всегда, даже когда реестра нет вовсе:
   * идентификатор — то, по чему узлы считаются одним и тем же.
   *
   * Раньше справочник спрашивали только при ОБЪЕДИНЕНИИ графов и при
   * построении шага. У графа, построенного с нуля, идентификаторов не было — и
   * достроенный к нему шаг с «Кумолом» заводил второй узел рядом с «ИПБ»: у
   * шага идентификатор есть, у узла нет, сравнение падает на названия, а они
   * разные. Теперь опознаём сразу, как появился новый набор продуктов.
   *
   * Просмотр по ссылке не трогаем: там чужой граф, и менять его нечего.
   */
  useEffect(() => {
    if (sharedView || !productNames.length) return;
    let cancelled = false;

    (async () => {
      // Открыт сохранённый граф — сначала идентификаторы, записанные рядом с
      // ним: спрашивать справочник о продуктах, у которых они есть, незачем.
      await whenProductIdsRestored();
      if (cancelled) return;
      const nodes = nodesRef.current;
      const next = await resolveProductIds(nodes);
      // Тот же массив — справочнику нечего ни добавить, ни поправить.
      if (cancelled || next === nodes) return;

      // Берём только изменившиеся узлы: resolveProductIds отображает список
      // один в один, и несовпадение ссылки — это и есть «сюда проставили»
      // (или обновили устаревший ответ справочника, или отметили «спрошен»).
      const byNodeId: Record<string, { productId?: string; productIdVersion?: string }> = {};
      next.forEach((n, i) => {
        if (n === nodes[i]) return;
        const id = readProductId(n.data);
        const version = n.data?.productIdVersion;
        if (!id && !version) return;
        byNodeId[n.id] = {
          ...(id ? { productId: id } : {}),
          ...(version ? { productIdVersion: version } : {}),
        };
      });
      if (Object.keys(byNodeId).length) dispatch(setProductIds(byNodeId));
    })();

    return () => {
      cancelled = true;
    };
    // productNamesKey — стабильный слепок набора; productNames пересоздаётся.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productNamesKey, sharedView, dispatch]);
  // Показывать альтернативные маршруты (alt-узлы и их связи).
  const [showAlternatives, setShowAlternatives] = useState(true);

  // Фокус-режим («как в TheBrain»): в центре — фокус-узел, вокруг видна
  // окрестность на focusDepth шагов; клик по видимому продукту делает его
  // новым центром. Чистая проекция для рендера со СВОЕЙ раскладкой — store
  // не мутируется, выключение возвращает полный граф с исходными позициями.
  const [focusState, setFocusState] = useState<{
    focusId: string;
    history: string[];
  } | null>(null);
  const [focusDepth, setFocusDepth] = useState(2);
  // Охват окрестности: шаги (стандарт) / только родители и дети / вся
  // цепочка узла. Переживает навигацию и повторный вход в режим.
  const [focusScope, setFocusScope] = useState<FocusScope>("steps");
  // Разложенная окрестность фокуса (готовые позиции + рёбра с хэндлами).
  const [focusView, setFocusView] = useState<FocusSubgraphResult | null>(null);
  const focusOn = focusState !== null;
  // Живой ref текущей (в т.ч. промежуточной, во время анимации) проекции —
  // новый переход стартует ровно с того кадра, на котором прервали старый.
  const focusViewRef = useRef(focusView);
  focusViewRef.current = focusView;
  // Идущая анимация перехода между окрестностями.
  const focusAnimRef = useRef<FocusTransitionHandle | null>(null);
  // Обёртка панели над холстом — для замера её высоты при подгонке камеры.
  const toolbarWrapRef = useRef<HTMLDivElement | null>(null);
  // Узел, на котором закончилась навигация в фокус-режиме. При выходе камера
  // подлетает к нему в полном графе, а не разлетается на всё полотно: иначе
  // на графе в сотни узлов теряется место, откуда вышли.
  const focusExitNodeIdRef = useRef<string | null>(null);

  // Подгонка камеры под окрестность с учётом панели над холстом: fitBounds
  // умеет только равномерный отступ, из-за чего верхний узел раскладки
  // (предок, к которому чаще всего и шагают) оказывался ровно под панелью, и
  // она перехватывала клики. Считаем вьюпорт сами: равные отступы по краям +
  // высота панели дополнительно сверху.
  const fitFocusCamera = useCallback(
    (nodes: CustomNode[], duration: number, centerId: string) => {
      const b = nodesBounds(nodes);
      const center = nodes.find(n => n.id === centerId);
      if (center) {
        const rect = nodesBounds([center]);
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        b.width = 2 * Math.max(cx - b.x, b.x + b.width - cx);
        b.height = 2 * Math.max(cy - b.y, b.y + b.height - cy);
        b.x = cx - b.width / 2;
        b.y = cy - b.height / 2;
      }
      const { width, height } = rfStore.getState();
      if (!width || !height || b.width <= 0 || b.height <= 0) {
        fitBounds(b, { padding: 0.25, duration });
        return;
      }
      const toolbar = toolbarWrapRef.current;
      const pad = Math.max(32, Math.min(width, height) * 0.06);
      const topPad = (toolbar ? toolbar.offsetHeight + 12 : 0) + pad;
      const zoom = Math.min(
        1.25,
        Math.max(
          0.1,
          Math.min(
            (width - pad * 2) / b.width,
            (height - topPad - pad) / b.height,
          ),
        ),
      );
      setViewport(
        {
          x: pad + (width - pad * 2 - b.width * zoom) / 2 - b.x * zoom,
          y: topPad + (height - topPad - pad - b.height * zoom) / 2 - b.y * zoom,
          zoom,
        },
        { duration },
      );
    },
    [rfStore, fitBounds, setViewport],
  );
  // Живой ref для обработчиков, подписанных один раз (highlight-node, клики).
  const focusStateRef = useRef(focusState);
  focusStateRef.current = focusState;

  // Узлы, добавленные в «Фокусе» меню правой кнопки: пока они ни с чем не
  // связаны, в окрестность не попадают — эффект перестройки держит их на
  // экране до выхода из режима, чтобы было что связывать.
  const focusExtraIdsRef = useRef(new Set<string>());

  /**
   * Точка экрана → место в полном графе. В «Фокусе» на экране своя
   * раскладка окрестности, и её координаты в полном графе ничего не значат:
   * новый узел встаёт относительно соседа (anchorId; без него — центра) так
   * же, как стоит относительно него на экране.
   */
  const toGraphPosition = useCallback(
    (screen: { x: number; y: number }, anchorId?: string) => {
      const at = screenToFlowPosition(screen);
      const fs = focusStateRef.current;
      const view = focusViewRef.current;
      if (!fs || !view) return at;
      const id = anchorId ?? fs.focusId;
      const shown = view.nodes.find((n) => n.id === id);
      const real = data.nodes.find((n) => n.id === id);
      if (!shown || !real) return at;
      return { x: at.x - shown.position.x + real.position.x, y: at.y - shown.position.y + real.position.y };
    },
    [screenToFlowPosition, data.nodes],
  );
  // Последний узел, с которым взаимодействовал пользователь (клик, контекстное
  // меню, выбор в поиске, навигация в фокус-режиме). В отличие от
  // selectedNodeId переживает закрытие карточки (closePanel его зануляет) —
  // именно от этого узла отталкивается вход в фокус-режим.
  const lastInteractedNodeIdRef = useRef<string | null>(null);

  // При переключении «только продукты» или выходе из фокус-режима состав
  // холста меняется — переавтоцентрируем граф. Первый рендер пропускаем.
  const viewModeFirstRun = useRef(true);
  useEffect(() => {
    if (viewModeFirstRun.current) {
      viewModeFirstRun.current = false;
      return;
    }
    // В фокус-режиме камерой управляет эффект раскладки окрестности; сюда
    // попадаем при выходе из него (focusOn → false).
    if (focusOn) return;

    // Выход из фокус-режима: вместо разлёта на всё полотно подлетаем к узлу,
    // на котором закончили навигацию, и подсвечиваем его — на большом графе
    // иначе непонятно, откуда вышли. Узел заодно остаётся выделенным.
    const exitId = focusExitNodeIdRef.current;
    focusExitNodeIdRef.current = null;
    if (exitId) {
      const node = nodesRef.current.find((n) => n.id === exitId);
      if (node) {
        const id = requestAnimationFrame(() => {
          const w = node.measured?.width ?? 0;
          const h = node.measured?.height ?? 0;
          setCenter(node.position.x + w / 2, node.position.y + h / 2, {
            zoom: 1.3,
            duration: 600,
          });
          // Подсветка (снимется сама) + выделение, чтобы узел не потерялся
          // после того, как подсветка погаснет.
          window.dispatchEvent(
            new CustomEvent("highlight-node", { detail: exitId }),
          );
          dispatch(
            onNodesChange([
              { id: exitId, type: "select" as const, selected: true },
            ]),
          );
        });
        return () => cancelAnimationFrame(id);
      }
    }

    const id = requestAnimationFrame(() =>
      fitView({ padding: 0.2, duration: 300 }),
    );
    return () => cancelAnimationFrame(id);
  }, [productsOnly, focusOn, fitView, setCenter, dispatch]);

  // Перестройка окрестности фокуса: вход в режим, смена фокуса/глубины или
  // изменение данных графа. Подграф раскладывается заново (dagre/ELK),
  // позиции узлов в store не трогаются.
  const focusFitKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusState) {
      focusAnimRef.current?.cancel();
      focusAnimRef.current = null;
      setFocusView(null);
      focusFitKeyRef.current = null;
      focusExtraIdsRef.current.clear();
      return;
    }
    // Альтернатив в фокус-режиме нет: окрестность — сама цепочка, а
    // фиолетовые варианты шага загромождали её связями во все стороны.
    const chainNodes = data.nodes.filter((n) => n.data?.chainVariant !== "alt");
    const chainIds = new Set(chainNodes.map((n) => n.id));
    const chainEdges = data.edges.filter(
      (e) => chainIds.has(e.source) && chainIds.has(e.target),
    );
    // Фокус-узел мог исчезнуть из store (undo шага и т.п.) — выходим из режима.
    if (!chainIds.has(focusState.focusId)) {
      setFocusState(null);
      return;
    }
    // Любая смена фокуса (клик, «назад», крошки, поиск) — это взаимодействие:
    // повторный вход в режим продолжит с последнего центра.
    lastInteractedNodeIdRef.current = focusState.focusId;
    let cancelled = false;
    (async () => {
      // Предки и потомки — по ходу производства, как раскладывает полотно:
      // сырьё сверху, продукты снизу. По сырому направлению рёбер шаг
      // «вверх» (связи от якоря к сырью) ставил сырьё ниже продукта —
      // «Азот» синтеза аммиака оказывался под «Аммиаком». Пунктир рециклинга
      // в обходе и раскладке не участвует, а на экран возвращается.
      const production = orientByProduction(chainNodes, chainEdges);
      const recycle = orientByTFlow(chainNodes, chainEdges.filter(isRecycleEdge));
      const sub = buildFocusSubgraph(
        chainNodes,
        production,
        focusState.focusId,
        focusScopeDepths(focusScope, focusDepth),
      );
      // Зазоры зависят от охвата: чем больше рангов в окрестности, тем плотнее
      // ставим узлы, иначе камера отъезжает и подписи мельчают.
      const laid = await layoutTree(
        sub.nodes,
        sub.edges,
        focusState.focusId,
        "TB",
        focusLayoutSpacing(sub.nodes, sub.edges),
      );
      if (cancelled) return;
      const laidOut = centerTreeOnRoot(laid.nodes, focusState.focusId);
      // Добавленные в «Фокусе» и ещё не связанные узлы (focusExtraIdsRef) —
      // относительно центра там же, где стоят в полном графе. Связали —
      // окрестность берёт их сама.
      const root = laidOut.find((n) => n.id === focusState.focusId);
      const rootReal = chainNodes.find((n) => n.id === focusState.focusId);
      const extras =
        root && rootReal
          ? chainNodes
              .filter((n) => focusExtraIdsRef.current.has(n.id) && !laidOut.some((c) => c.id === n.id))
              .map((n) => ({
                ...n,
                position: {
                  x: n.position.x - rootReal.position.x + root.position.x,
                  y: n.position.y - rootReal.position.y + root.position.y,
                },
              }))
          : [];
      const centered = extras.length ? [...laidOut, ...extras] : laidOut;
      const inSub = new Set(centered.map((n) => n.id));
      const next: FocusSubgraphResult = {
        nodes: centered,
        // Хэндлы из store соответствуют геометрии полного графа —
        // переназначаем по позициям фокус-раскладки.
        // Только по геометрии: окрестность раскладывается своим деревом, и
        // хэндлы по смыслу связей рисовали бы там обходы.
        edges: applyHandlesByGeometry(
          centered,
          [
            ...sub.edges,
            ...recycle.filter((e) => inSub.has(e.source) && inSub.has(e.target)),
          ],
          { semantic: false },
        ),
      };

      focusAnimRef.current?.cancel();
      focusAnimRef.current = null;

      const prev = focusViewRef.current;
      const reduceMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      // Камера: границы целевой окрестности считаем сами (nodesBounds), не
      // полагаясь на внутренний стор React Flow — иначе fitView до коммита
      // новых нод подгонял бы камеру под старую раскладку. Двигаем только при
      // смене фокуса/охвата/глубины, а не на каждое фоновое обновление данных.
      const fitKey = `${focusState.focusId}::${focusScope}::${focusDepth}`;
      // Правка в самом «Фокусе» добавила узлы (построили шаг, добавили узел) —
      // их тоже надо увидеть: камера стояла на центре, и новый шаг оказывался
      // за краем экрана. Правка карточки или удаление камеру не двигают.
      const prevIds = new Set((prev?.nodes ?? []).map((n) => n.id));
      const grew = !!prev && next.nodes.some((n) => !prevIds.has(n.id));
      const cameraMoves = focusFitKeyRef.current !== fitKey || grew;
      focusFitKeyRef.current = fitKey;

      // Первый показ окрестности (вход в режим) или запрет анимаций в системе —
      // мгновенный показ без анимации узлов.
      if (!prev || reduceMotion) {
        setFocusView(next);
        if (cameraMoves) {
          fitFocusCamera(next.nodes, reduceMotion ? 0 : 400, focusState.focusId);
        }
        return;
      }

      // Переход между окрестностями: остающиеся узлы переезжают, уходящие
      // гаснут, новые расцветают из точки клика. Камера едет к новой
      // окрестности одновременно с узлами.
      if (cameraMoves) {
        fitFocusCamera(next.nodes, FOCUS_TRANSITION_MS, focusState.focusId);
      }
      focusAnimRef.current = animateFocusTransition(prev, next, {
        focusId: focusState.focusId,
        onFrame: (view) => setFocusView(view),
        onDone: () => {
          focusAnimRef.current = null;
          setFocusView(next);
        },
      });
    })();
    return () => {
      cancelled = true;
      // Смена цели во время полёта: текущий кадр остаётся на экране, новый
      // переход подхватит его из focusViewRef как стартовый.
      focusAnimRef.current?.cancel();
      focusAnimRef.current = null;
    };
  }, [
    focusState,
    focusScope,
    focusDepth,
    data.nodes,
    data.edges,
    fitFocusCamera,
  ]);

  // После смены состава фокус-окрестности даём React Flow измерить ноды в DOM
  // и переставляем хэндлы (тот же приём, что для полного графа выше).
  useEffect(() => {
    if (!focusView) return;
    const timer = setTimeout(() => {
      updateNodeInternals(focusView.nodes.map((n) => n.id));
    }, 100);
    return () => clearTimeout(timer);
  }, [focusView, updateNodeInternals]);

  useEffect(() => {
    if (!data.nodes.length) return;
    if (!rootId) return;

    if (source === "new") {
      applyLayout();
      return;
    }

    if (source === "loaded") {
      // Для загруженных графов уважаем сохранённые позиции — не перераскладываем,
      // иначе layoutTree (rankdir BT для root без входящих) переворачивает граф
      // и теряются ручные правки. Layout запускаем только если позиции
      // отсутствуют/нулевые (например, БД отдала граф без позиций).
      const allZero = data.nodes.every(
        (n) => !n.position || (n.position.x === 0 && n.position.y === 0),
      );
      if (allZero) applyLayout();
    }
  }, [source, rootId]);

  const edgeReconnectSuccessful = useRef<boolean>(true);

  // «Определение кодов»: выбор продуктов на полотне (null — режим выключен)
  // и окно запроса. Щелчок по продукту в режиме выбирает его, карточку не
  // открывает (onNodeClick читает режим через ref — обработчик не
  // пересоздаётся).
  const [codesPick, setCodesPick] = useState<string[] | null>(null);
  const [codesModal, setCodesModal] = useState(false);
  const codesPickRef = useRef<string[] | null>(null);
  codesPickRef.current = codesPick;

  // Состояния для панели
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [isPanelOpen, setIsPanelOpen] = useState<boolean>(false);
  /** Сколько раз карточку показали щелчком: каждый показ убирает панель раздела. */
  const [cardShown, setCardShown] = useState(0);
  const [tempNodeLabel, setTempNodeLabel] = useState<string>("");
  const [tempNodeDescription, setTempNodeDescription] = useState<string>("");
  const [initialLabel, setInitialLabel] = useState<string>("");
  const [initialDescription, setInitialDescription] = useState<string>("");

  // Закрытая карточка забывает узел не сразу, а когда доуедет (300 мс), —
  // чтобы не опустеть на глазах. Щелчок по другому узлу за это время снова
  // открывал карточку, а запоздавший сброс опустошал уже её: сброс
  // отменяется, как только карточка открыта.
  const selectionResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetSelectionAfterClose = useCallback(() => {
    if (selectionResetRef.current) clearTimeout(selectionResetRef.current);
    selectionResetRef.current = setTimeout(() => {
      selectionResetRef.current = null;
      setSelectedNodeId(null);
      setTempNodeLabel("");
      setTempNodeDescription("");
      setInitialLabel("");
      setInitialDescription("");
    }, 300);
  }, []);
  useEffect(() => {
    if (!isPanelOpen || !selectionResetRef.current) return;
    clearTimeout(selectionResetRef.current);
    selectionResetRef.current = null;
  }, [isPanelOpen]);
  useEffect(
    () => () => {
      if (selectionResetRef.current) clearTimeout(selectionResetRef.current);
    },
    [],
  );
  // Единый флаг «только чтение»: шар-ссылка ИЛИ включённый режим просмотра
  const readOnly = sharedView || pilotReadOnly;
  const chatAvailable = !sharedView && (viewerGraph || !readOnly);
  // Структурные правки заблокированы: просмотр или «только продукты» (там
  // рёбра синтетические, в store их нет). «Фокус» — тоже проекция, но его
  // узлы и рёбра — настоящие из store: правки идут в полный граф, и
  // окрестность перестраивается сама (эффект перестройки следит за data).
  const structureLocked = readOnly || productsOnly;
  /**
   * Правки самих узлов при фильтре «Только продукты» разрешены.
   *
   * Общий запрет там стоит не зря, но касается он ПРАВКИ рёбер: они в
   * проекции синтетические, их в сторе нет, и менять или отцеплять их
   * нечего. А узлы настоящие — id проекция не подменяет, — поэтому
   * создание, удаление и закладка работают ровно так же, как на полном
   * полотне, и результат виден сразу.
   *
   * Новую связь провести тоже можно: без этого добавленный здесь продукт
   * оставался висеть ни к чему не привязанным, и привязать его было нечем —
   * преобразований на этом полотне нет. Такая связь заводит заглушку, см.
   * handleConnect.
   *
   * В «Фокусе» — так же (с 2026-11-12, по просьбе владельца): своя там
   * только раскладка окрестности, а новые узлы встают в полный граф
   * относительно соседа — см. toGraphPosition.
   */
  const canEditNodes = !readOnly;
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  // Чат с ИИ (PG-MIGRATION.md, этап 4) — панель справа от полотна.
  const [chatOpen, setChatOpen] = useState(false);
  // Задание автопилота чата: скрытый мастер шага (ниже, у FlowPanel).
  const autoRun = useSyncExternalStore(subscribeAutoStep, getAutoStepSnapshot);
  const closeChat = useCallback(() => setChatOpen(false), []);
  // Правки по предложениям чата — переименование, объединение, новый
  // продукт. Им нужны функции, объявленные ниже (saveChanges, проверка дубля,
  // объединение), а слушатель событий — один на всё время: ссылка на свежие
  // версии. Итог (сделано ли, id нового узла) уходит обратно в detail события.
  const chatEditRef = useRef<{
    rename: (nodeId: string, label: string) => boolean;
    merge: (fromId: string, intoId: string) => boolean;
    add: (label: string, nearId?: string, newId?: string) => string | null;
    remove: (ids: string[]) => boolean;
    layout: (signal: AbortSignal) => Promise<boolean>;
    unlayout: () => "all" | "positions" | null;
  } | null>(null);
  // Окно кодов, открытое автопилотом чата: скрыто, подбор запускает само,
  // итог — в чат (codesDoneRef).
  const codesSignal = useRef<AbortSignal | undefined>(undefined);
  const [codesHidden, setCodesHidden] = useState(false);
  const codesDoneRef = useRef<((summary: string) => void) | null>(null);

  // Всплывающая подсказка о сохранении
  const [isSavedToastVisible, setIsSavedToastVisible] = useState(false);
  const savedToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showSavedNotification = useCallback(() => {
    setIsSavedToastVisible(true);
    if (savedToastTimerRef.current) {
      clearTimeout(savedToastTimerRef.current);
    }
    savedToastTimerRef.current = setTimeout(() => {
      setIsSavedToastVisible(false);
    }, 2000);
  }, []);

  // Очистка таймера подсказки при размонтировании
  useEffect(() => {
    return () => {
      if (savedToastTimerRef.current) {
        clearTimeout(savedToastTimerRef.current);
      }
    };
  }, []);

  // Материальный баланс на полотне — пока открыта его вкладка: слева
  // (balanceMode) или в карточке преобразования (balanceCard). Подробнее
  // ниже, у слоя баланса.
  const balanceMode = useAppSelector((s) => s.materialBalance.mode);
  const balanceCard = useAppSelector((s) => s.materialBalance.card);
  const balanceOn = balanceMode || balanceCard !== null;

  // Подсветка цепочки по hover — только для графов, загруженных через
  // вкладку «Объединение графов» (source === "loaded"). При наведении на узел
  // выделяются он сам, все предки и потомки + рёбра между ними; остальное
  // затемняется.
  //
  // Затемняет не каждый узел по отдельности, а класс полотна (chain-hover):
  // узлы и связи цепочки помечены, остальные гаснут через CSS. Иначе каждое
  // наведение пересобирало все узлы и связи, и на графе в сотни узлов курсор,
  // который просто ведут через граф, тормозил его на каждом пересечённом узле.
  const [hoveredChainId, setHoveredChainId] = useState<string | null>(null);
  // Подсветка — когда курсор задержался на узле (и гаснет так же, с
  // задержкой): узлы, через которые курсор только проехал, её не включают, а
  // переход на соседний узел не мигает затемнением.
  const hoverTimerRef = useRef<number | null>(null);
  // Полотно двигают (протяжка, колесо): узлы проезжают под курсором — это не
  // наведение.
  const movingRef = useRef(false);
  const flowWrapRef = useRef<HTMLDivElement>(null);
  const nodeTypeById = useMemo(() => {
    const m = new Map<string, string | undefined>();
    for (const n of data.nodes) m.set(n.id, n.type);
    return m;
  }, [data.nodes]);
  const chainSet = useMemo<Set<string> | null>(() => {
    // В фокус-режиме окрестность и так обрезана — hover-затемнение не нужно.
    // В режиме баланса подсвечено своё — выбранное преобразование и
    // посчитанные пары, — и наведение гасило бы его.
    if (source !== "loaded" || !hoveredChainId || focusOn || balanceOn) return null;
    return findChainNodeIds(
      data.edges,
      hoveredChainId,
      (id) => nodeTypeById.get(id),
    );
  }, [source, hoveredChainId, data.edges, nodeTypeById, focusOn, balanceOn]);

  // Context menu & panel mode
  const [contextMenu, setContextMenu] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  /** Меню по правому клику на связи — удаление связи. */
  const [edgeMenu, setEdgeMenu] = useState<{
    edgeId: string;
    baseVersion: number;
    x: number;
    y: number;
  } | null>(null);

  // Узлы с закладкой — для пункта контекстного меню «убрать/добавить».
  const bookmarks = useAppSelector((s) => s.bookmarks.items);
  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.map((b) => b.nodeId)),
    [bookmarks],
  );
  // Узлы, ожидающие подтверждения удаления (одна нода или группа выделенных).
  const structureVersion = useCallback(() => store.getState().savedGraphs.openedGraphVersion ?? 0, [store]);
  const [pendingDelete, setPendingDelete] = useState<{ ids: string[]; baseVersion: number } | null>(null);
  const pendingDeleteIds = pendingDelete?.ids;
  const setPendingDeleteIds = useCallback((ids: string[] | null) => {
    setPendingDelete(ids && { ids, baseVersion: structureVersion() });
  }, [structureVersion]);

  // ===== Фокус-режим: вход/выход/навигация =====

  // Вход. Центр подбираем от «на чём был фокус пользователя», по приоритету:
  // открытая карточка → выделенный на полотне узел → последний узел, с
  // которым взаимодействовали (переживает закрытие карточки) → корень →
  // первый продукт графа.
  const enterFocusMode = useCallback(() => {
    const nodes = nodesRef.current;
    // Альтернатив в фокус-режиме нет — центром она стать не может.
    const chain = nodes.filter((n) => n.data?.chainVariant !== "alt");
    const isValid = (id: string | null | undefined): id is string =>
      !!id && chain.some((n) => n.id === id);

    const rfSelected =
      chain.find((n) => n.selected && n.type === "product") ??
      chain.find((n) => n.selected);

    let initial: string | undefined;
    if (isValid(selectedNodeId)) initial = selectedNodeId;
    else if (rfSelected) initial = rfSelected.id;
    else if (isValid(lastInteractedNodeIdRef.current))
      initial = lastInteractedNodeIdRef.current;
    else if (isValid(rootId)) initial = rootId;
    else initial = (chain.find((n) => n.type === "product") ?? chain[0])?.id;

    if (!initial) return;

    // Снимаем выделение на полотне: в фокус-режиме select-изменения в store
    // не проходят, и устаревший флаг иначе перебил бы последний центр при
    // повторном входе.
    const currentlySelected = nodes.filter((n) => n.selected);
    if (currentlySelected.length) {
      dispatch(
        onNodesChange(
          currentlySelected.map((n) => ({
            id: n.id,
            type: "select" as const,
            selected: false,
          })),
        ),
      );
    }

    setIsPanelOpen(false);
    setContextMenu(null);
    setFocusState({ focusId: initial, history: [] });
  }, [selectedNodeId, rootId, dispatch]);

  // Выход по кнопке: запоминаем последний центр, чтобы камера подлетела
  // к нему в полном графе (см. эффект переавтоцентровки выше).
  const exitFocusMode = useCallback(() => {
    focusExitNodeIdRef.current = focusStateRef.current?.focusId ?? null;
    setFocusState(null);
  }, []);

  // Сделать узел новым центром (клик по продукту / выбор в поиске).
  // Если узел уже есть в пути (хлебных крошках) — не наращиваем хвост дублями,
  // а откатываем историю к нему, как при клике по крошке: П1→П2→П3, затем
  // шаги по графу обратно в П2 и П1 схлопывают путь до одного «П1». То же
  // при выходе на пройденный продукт другим маршрутом. Дублей в истории при
  // таком инварианте не бывает, indexOf находит единственное вхождение.
  const focusOnNode = useCallback((nodeId: string) => {
    setFocusState((s) => {
      if (!s || s.focusId === nodeId) return s;
      const idx = s.history.indexOf(nodeId);
      if (idx !== -1) {
        return { focusId: nodeId, history: s.history.slice(0, idx) };
      }
      return { focusId: nodeId, history: [...s.history, s.focusId] };
    });
  }, []);

  /**
   * Состояние модалки «Получение преобразования между продуктами».
   *
   * Живёт ОТДЕЛЬНО от признака «открыта»: закрытие во время запроса ничего не
   * отменяет — он идёт минутами, результат ложится на полотно сам, — и, вернувшись,
   * человек должен увидеть тот же запрос, а не пустую форму. Поэтому закрытие
   * гасит только `open`, а сам ход запроса переживает его.
   *
   * Держать это в Flow, а не в сторе, достаточно: полотно смонтировано всегда,
   * «Библиотека» ложится поверх него (см. App.tsx) — уйти со страницы и
   * потерять состояние тут нельзя.
   */
  const [insertTrState, setInsertTrState] = useState<{
    open: boolean;
    nodeId: string;
    productLabel: string;
    neighbors: DirectProductNeighbor[];
    /** Вниз — что получается из продукта; вверх — из чего он сам. */
    direction: ChainDirection;
    loading: boolean;
    error: string | null;
    customSystemPrompt: string;
    isPromptDirty: boolean;
    review?: Parameters<typeof insertTransformationsForNeighbors>[0]["groups"];
  } | null>(null);

  const defaultTransformationsBetweenPrompt = useMemo(
    () => getDefaultTransformationsBetweenPrompt(),
    [],
  );

  // Step-by-step chain
  const stepChainSessions = useAppSelector(
    (s) => s.graph.stepChainSessions,
  );
  const sourcesPool = useAppSelector((s) => s.graph.sourcesPool);
  const needsFreshSources = useAppSelector((s) => s.graph.needsFreshSources);
  const stepSessionKey = (nodeId: string, dir: BuildDirection) =>
    `step::${nodeId}::${dir}`;
  // Ключ пула ОБЯЗАН совпадать с sourcesPoolKey (запись пула в gptSlice).
  // Локальная копия со слабой нормализацией расходилась с записью на именах
  // с дефисами («Олефин-богатый…») — источники «не клались» в продукт.
  const poolKey = sourcesPoolKey;

  const localSourceCounts = useAppSelector((s) => s.localSources.counts);

  // Flow.tsx
  const productsView = useMemo(
    () =>
      productsOnly ? collapseToProductsView(data.nodes, data.edges) : null,
    [productsOnly, data.nodes, data.edges],
  );

  // ─── Материальный баланс ───
  // Пока открыта вкладка «Материальный баланс» левой панели, щелчок по
  // преобразованию выбирает его для расчёта, по продукту открытого расчёта —
  // расчёт этого продукта. Во вкладке карточки преобразования щелчки
  // обычные: открывают карточки. В обоих случаях на узлах — все посчитанные
  // расчёты (продукт сверху, сырьё снизу) в массовых процентах, их связи
  // подсвечены, остальное приглушено (см. utils/materialBalance.ts,
  // balanceLayer).
  const balanceSelection = useAppSelector((s) => s.materialBalance.selection);
  const balanceActive = useAppSelector((s) => s.materialBalance.active);
  const balanceTargets = useAppSelector((s) => s.materialBalance.draft.targets);
  const balanceModeRef = useRef(balanceMode);
  balanceModeRef.current = balanceMode;
  const balance = useMemo(
    () =>
      balanceOn
        ? computeBalanceLayer({
            nodes: data.nodes,
            edges: data.edges,
            selection: balanceSelection,
            active: balanceActive,
            draft: { targets: balanceTargets },
          })
        : null,
    [balanceOn, balanceSelection, balanceActive, balanceTargets, data.nodes, data.edges],
  );
  // Вкладка «Материальный баланс» левой панели: её открывает выбор
  // преобразования (щелчок в режиме, пункт меню). Карточка узла занимает то
  // же место слева — открывая вкладку, её закрываем.
  const openBalancePanel = useCallback(() => {
    saveChangesRef.current();
    setIsPanelOpen(false);
    window.dispatchEvent(
      new CustomEvent("rail-open", { detail: { section: "balance" } }),
    );
  }, []);

  // Узлы для полотна без подсветки цепочки: от наведения они не зависят, и
  // React Flow по тем же объектам не перерисовывает узлы заново.
  const baseFlowNodes = useMemo(
    () =>
      // Приоритет проекций: фокус-режим > «только продукты» > полный граф.
      // Выключенные альтернативы отсекаются последними — от проекции это не
      // зависит, alt-узлы одинаковы во всех.
      (focusView?.nodes ?? productsView?.nodes ?? data.nodes)
        .filter((n) => showAlternatives || n.data?.chainVariant !== "alt")
        .map((n) => {
        const isAlt = n.data?.chainVariant === "alt";
        const isFocusCenter = n.id === focusState?.focusId;

        // Режим баланса: вне выбранного преобразования и открытого расчёта
        // узлы приглушены.
        const balanceMuted =
          !!balance && balance.lit.size > 0 && !balance.lit.has(n.id);

        const cls = [
          n.id === highlightedId ? "node--highlight" : "",
          isAlt ? "node--alt" : "",
          isFocusCenter ? "node--focus" : "",
          balanceMuted ? "node--balance-muted" : "",
        ]
          .filter(Boolean)
          .join(" ");

        // Крупная подпись — только у фокус-проекции: в полном графе и в
        // «только продукты» узлы остаются прежними.
        const compact = !!focusView;
        // Значок закладки — у продукта и у преобразования одинаково. В
        // режиме баланса значков нет: на узлах только баланс.
        const bookmarked = !balance && bookmarkedIds.has(n.id);

        // Бейджи «↑ 📖 N / ↓ 📖 N» рисуем для любого product-узла, у которого
        // есть записи в sourcesPool: пошаговый поиск, восстановленный сейв или
        // объединённый граф. Кладём только в копию data для рендера.
        if (n.type === "product") {
          const lbl = String(n.data?.label ?? "");
          const badge = countProductSourcesByDirection(
            sourcesPool[poolKey(lbl, "down")],
            sourcesPool[poolKey(lbl, "up")],
          );
          const hasBadge = badge.up > 0 || badge.down > 0;
          // Слой ГИСП: число производителей из реестра. Пока продукт не
          // проверен, поля нет — узел бейдж не рисует.
          const gisp = industryResults[industryKey(lbl)];
          // Сколько разделов документов в базе сервера про продукт. Нет
          // таких — значка нет.
          const base = localSourceCounts[industryKey(lbl)];
          const pills = balance?.pills.get(n.id);
          return {
            ...n,
            className: cls,
            data: {
              ...n.data,
              ...(hasBadge ? { sourcesBadge: badge } : {}),
              ...(compact ? { focusCompact: true } : {}),
              ...(bookmarked ? { bookmarked: true } : {}),
              ...(base && base.local > 0
                ? {
                    baseSources: {
                      total: base.local,
                      up: base.localDir?.up ?? 0,
                      down: base.localDir?.down ?? 0,
                    },
                  }
                : {}),
              showIndustryData: industryData,
              ...(balance ? { balanceQuiet: true } : {}),
              ...(pills?.top ? { balanceTop: pills.top } : {}),
              ...(pills?.bottom ? { balanceBottom: pills.bottom } : {}),
              ...(gisp
                ? {
                    gispProducers: gisp.producerCount,
                    gispConfirmed: gisp.found,
                  }
                : {}),
            },
          };
        }

        return compact || bookmarked || balance
          ? {
              ...n,
              className: cls,
              data: {
                ...n.data,
                ...(compact ? { focusCompact: true } : {}),
                ...(bookmarked ? { bookmarked: true } : {}),
                ...(balance ? { balanceQuiet: true } : {}),
              },
            }
          : { ...n, className: cls };
      }),
    [
      data.nodes,
      productsView,
      focusView,
      focusState,
      highlightedId,
      sourcesPool,
      showAlternatives,
      industryData,
      industryResults,
      localSourceCounts,
      bookmarkedIds,
      balance,
    ],
  );

  // Цепочка под курсором: новые объекты — только у её узлов, остальные те
  // же, что в baseFlowNodes.
  // Выбранные для «Определения кодов» — так же: новые объекты только у них.
  const codesPickSet = useMemo(() => (codesPick?.length ? new Set(codesPick) : null), [codesPick]);
  const decoratedFlowNodes = useMemo(
    () =>
      chainSet || codesPickSet
        ? baseFlowNodes.map((n) => {
            const extra = [
              chainSet?.has(n.id) ? "node--chain" : "",
              codesPickSet?.has(n.id) ? "node--code-pick" : "",
            ].filter(Boolean);
            return extra.length ? { ...n, className: [n.className, ...extra].filter(Boolean).join(" ") } : n;
          })
        : baseFlowNodes,
    [baseFlowNodes, chainSet, codesPickSet],
  );
  const flowNodes = useMemo(() => {
    if (!submitLiveEdit || focusOn || !livePositions.size) return decoratedFlowNodes;
    return decoratedFlowNodes.map((node) => {
      const position = livePositions.get(node.id);
      return position ? { ...node, position } : node;
    });
  }, [decoratedFlowNodes, focusOn, livePositions, submitLiveEdit]);

  // Выбранные продукты для окна: название, описание, коды, что сейчас в
  // карточке (подсказка серверу, в какой подгруппе искать), и по графу — во
  // что продукт идёт и из чего его делают: код «Двигателя» автомобиля и
  // самолёта разный, а по одному названию модель его не различит.
  const codesPicked = useMemo<CodesProduct[]>(() => {
    if (!codesPick?.length) return [];
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const labelOf = (id: string) => String(byId.get(id)?.data?.label ?? "").trim();
    return codesPick.flatMap((id) => {
      const n = byId.get(id);
      const label = labelOf(id);
      if (!n || !label) return [];
      const codes = nodeCodes(n.data, industryResults[industryKey(label)]);
      const current = {
        okpd2: codes.find((c) => c.kind === "okpd2")?.code,
        tnved: codes.find((c) => c.kind === "tnved")?.code,
      };
      // Контекст из графа: описание, процессы рядом с техописанием, путь
      // вниз до изделия (src/utils/productContext.ts); usedFor/madeFrom —
      // для старого сервера и для строки в окне.
      const context = productContext(id, data.nodes, data.edges);
      const { usedFor, madeFrom } = contextNeighbours(context, label);
      return [
        {
          id,
          label,
          ...(n.data?.description ? { description: String(n.data.description) } : {}),
          current,
          usedFor,
          madeFrom,
          ...(context ? { context } : {}),
        },
      ];
    });
  }, [codesPick, data.nodes, data.edges, industryResults]);

  const baseFlowEdges = useMemo(() => {
    const base = focusView?.edges ?? productsView?.edges ?? data.edges;
    // Скрытые альтернативы уносят с собой и свои рёбра — иначе связь
    // повисала бы в пустоте.
    const visibleIds = new Set(baseFlowNodes.map((n) => n.id));
    const baseEdges = showAlternatives
      ? base
      : base.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));
    // Режим баланса: связи посчитанных пар и выбранной подсвечены, прочие
    // приглушены (balanceLayer, edges).
    const lit = balance && balance.lit.size > 0 ? balance.lit : null;
    // Связь назад — рециклинг или выход к продукту, который уже стоит выше
    // (тип "loop", в обход), — пунктиром и со стрелкой туда, куда идёт
    // вещество, откуда бы она ни пришла (шаг, файл, объединение графов).
    const recycleStyled = (e: (typeof baseEdges)[number]) => {
      if (!isRecycleEdge(e) && e.type !== "loop") return e;
      const cls = (e.className ?? "").includes("edge--recycle")
        ? e.className
        : [e.className, "edge--recycle"].filter(Boolean).join(" ");
      const at = recycleArrowAt(e, (id) => nodeTypeById.get(id));
      return {
        ...e,
        className: cls,
        ...(at === "end" ? { markerEnd: RECYCLE_ARROW } : { markerStart: RECYCLE_ARROW }),
      };
    };
    // Побочный продукт — точками, тоже по смыслу связи, а не по классу:
    // класс мог не дожить до файла графа. Побочный продукт-предок остаётся
    // пунктиром рециклинга.
    const byproductStyled = (e: (typeof baseEdges)[number]) =>
      isByproductEdge(e) &&
      !isRecycleEdge(e) &&
      !(e.className ?? "").includes("edge--byproduct")
        ? {
            ...e,
            className: [e.className, "edge--byproduct"].filter(Boolean).join(" "),
          }
        : e;
    const styled = (e: (typeof baseEdges)[number]) =>
      recycleStyled(byproductStyled(e));
    if (!lit) return baseEdges.map(styled);
    return baseEdges.map((raw) => {
      const e = styled(raw);
      const tone = balance?.edges.get(balanceEdgeKey(e.source, e.target));
      if (tone === "plain") return e;
      const extra = tone ? `edge--balance-${tone}` : "edge--balance-muted";
      return { ...e, className: [e.className, extra].filter(Boolean).join(" ") };
    });
  }, [data.edges, productsView, focusView, baseFlowNodes, showAlternatives, balance, nodeTypeById]);

  // Связи цепочки под курсором — так же, как её узлы.
  const flowEdges = useMemo(
    () =>
      chainSet
        ? baseFlowEdges.map((e) =>
            chainSet.has(e.source) && chainSet.has(e.target)
              ? { ...e, className: [e.className, "edge--chain"].filter(Boolean).join(" ") }
              : e,
          )
        : baseFlowEdges,
    [baseFlowEdges, chainSet],
  );

  // Просьба извне вписать граф в экран (открытие графа из библиотеки,
  // объединение). Узлы к моменту события ещё не измерены React Flow, а по
  // неизмеренным fitView считает границы неверно — ждём измерения, но не
  // дольше секунды, иначе на пустом графе ждали бы вечно.
  useEffect(() => {
    let raf = 0;

    const fitWhenMeasured = (deadline: number) => {
      const nodes = getNodes();
      const measured =
        nodes.length > 0 && nodes.every((n) => n.measured?.width);
      if (measured || performance.now() > deadline) {
        if (nodes.length) fitView({ padding: 0.2, duration: 400 });
        return;
      }
      raf = requestAnimationFrame(() => fitWhenMeasured(deadline));
    };

    const unsubscribe = onFitViewRequest(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() =>
        fitWhenMeasured(performance.now() + 1000),
      );
    });

    return () => {
      cancelAnimationFrame(raf);
      unsubscribe();
    };
  }, [fitView, getNodes]);

  useEffect(() => {
    const handler = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      // В фокус-режиме найденный в поиске узел может быть вне окрестности —
      // делаем его новым центром, поиск работает как навигация. Если узел уже
      // в центре, просто возвращаем камеру к окрестности (панель поиска
      // успела улететь setCenter'ом к позиции узла в полном графе).
      lastInteractedNodeIdRef.current = id;
      const fs = focusStateRef.current;
      if (fs) {
        if (fs.focusId !== id) {
          focusOnNode(id);
        } else {
          requestAnimationFrame(() =>
            fitView({ padding: 0.25, duration: 400 }),
          );
        }
      }
      setHighlightedId(id);

      setTimeout(() => setHighlightedId(null), 3000);
    };

    window.addEventListener("highlight-node", handler);
    return () => window.removeEventListener("highlight-node", handler);
  }, [focusOnNode, fitView]);

  // Предложения чата (components/chat/chatActions.ts). «Построить шаг»,
  // баланс, техописание: выбрать узел и открыть карточку — мастер шага или
  // вкладку открывает сама карточка, забрав просьбу. «Показать на графе»:
  // камера к узлам, первый подсвечен. Коды — окно «Определить коды» с этими
  // продуктами; переименование и объединение — chatEditRef.
  useEffect(() => {
    const toNode = (id: string) => {
      const fs = focusStateRef.current;
      if (fs && fs.focusId !== id) focusOnNode(id);
      else requestAnimationFrame(() => fitView({ nodes: [{ id }], padding: 0.6, maxZoom: 1.2, duration: 400 }));
    };
    const onStep = (e: Event) => {
      const id = (e as CustomEvent<{ nodeId?: string }>).detail?.nodeId;
      if (!id || !nodesRef.current.some((n) => n.id === id)) return;
      saveChangesRef.current();
      setSelectedNodeId(id);
      setIsPanelOpen(true);
      setCardShown((n) => n + 1);
      setContextMenu(null);
      toNode(id);
    };
    const onShow = (e: Event) => {
      const { ids: requested = [], stepDirection } =
        (e as CustomEvent<{ ids?: string[]; stepDirection?: BuildDirection }>).detail ?? {};
      const ids = [...new Set(requested)];
      // Redux уже применил шаг, но React Flow получит новые узлы при рендере.
      const visibleIds = stepDirection ? ids : ids.filter((id) => nodesRef.current.some((n) => n.id === id));
      if (!visibleIds.length) return;
      if (focusStateRef.current) {
        if (stepDirection) {
          setFocusScope((scope) => scope === (stepDirection === "up" ? "chain-down" : "chain-up") ? "steps" : scope);
          setFocusDepth((depth) => Math.max(1, depth));
          focusOnNode(visibleIds[0]);
        } else {
          toNode(visibleIds[0]);
        }
      } else {
        requestAnimationFrame(() => fitView({ nodes: visibleIds.map((id) => ({ id })), padding: 0.35, maxZoom: 1.2, duration: 500 }));
      }
      setHighlightedId(visibleIds[0]);
      setTimeout(() => setHighlightedId(null), 3000);
    };
    const onCodes = (e: Event) => {
      const d = (e as CustomEvent<{ ids?: string[]; hidden?: boolean; signal?: AbortSignal; onDone?: (s: string) => void; started?: boolean }>)
        .detail;
      const ids = (d?.ids ?? []).filter((id) =>
        nodesRef.current.some((n) => n.id === id && n.type === "product" && n.data?.chainVariant !== "alt"),
      );
      if (!ids.length) return;
      saveChangesRef.current();
      setContextMenu(null);
      codesSignal.current = d?.signal;
      setCodesHidden(!!d?.hidden);
      codesDoneRef.current = d?.onDone ?? null;
      if (d) d.started = true;
      setCodesPick(ids);
      setCodesModal(true);
    };
    const onRename = (e: Event) => {
      const d = (e as CustomEvent<{ nodeId?: string; label?: string; ok?: boolean }>).detail;
      if (d?.nodeId && d.label) d.ok = chatEditRef.current?.rename(d.nodeId, d.label) ?? false;
    };
    const onMerge = (e: Event) => {
      const d = (e as CustomEvent<{ fromId?: string; intoId?: string; ok?: boolean }>).detail;
      if (d?.fromId && d.intoId) d.ok = chatEditRef.current?.merge(d.fromId, d.intoId) ?? false;
    };
    const onAdd = (e: Event) => {
      const d = (e as CustomEvent<{ label?: string; nearId?: string; newId?: string; id?: string | null }>).detail;
      if (d?.label) d.id = chatEditRef.current?.add(d.label, d.nearId, d.newId) ?? null;
    };
    // Автопилот без окон: узел выбран (по нему строит скрытый мастер), камера
    // к нему, карточка и мастер не открываются.
    const onAutoFocus = (e: Event) => {
      const id = (e as CustomEvent<{ nodeId?: string }>).detail?.nodeId;
      if (!id || !nodesRef.current.some((n) => n.id === id)) return;
      saveChangesRef.current();
      setSelectedNodeId(id);
      setContextMenu(null);
      toNode(id);
    };
    const onDelete = (e: Event) => {
      const d = (e as CustomEvent<{ ids?: string[]; ok?: boolean }>).detail;
      if (d?.ids?.length) d.ok = chatEditRef.current?.remove(d.ids) ?? false;
    };
    const onLayout = (e: Event) => {
      const d = (e as CustomEvent<{ signal: AbortSignal; result?: Promise<boolean> }>).detail;
      if (d) d.result = chatEditRef.current?.layout(d.signal);
    };
    const onUnlayout = (e: Event) => {
      const d = (e as CustomEvent<{ result?: "all" | "positions" | null }>).detail;
      if (d) d.result = chatEditRef.current?.unlayout() ?? null;
    };
    const events: [string, (e: Event) => void][] = [
      [CHAT_OPEN_CARD, onStep],
      [CHAT_SHOW_NODES, onShow],
      [CHAT_CODES, onCodes],
      [CHAT_RENAME, onRename],
      [CHAT_MERGE, onMerge],
      [CHAT_ADD, onAdd],
      [CHAT_AUTO_FOCUS, onAutoFocus],
      [CHAT_DELETE, onDelete],
      [CHAT_LAYOUT, onLayout],
      [CHAT_UNLAYOUT, onUnlayout],
    ];
    events.forEach(([name, fn]) => window.addEventListener(name, fn));
    return () => events.forEach(([name, fn]) => window.removeEventListener(name, fn));
  }, [focusOnNode, fitView]);

  // Находим выбранный узел
  const selectedNode = data.nodes?.find(
    (node: Node) => node.id === selectedNodeId,
  );
  const displayedCard = useRef<{ id: string; label: string; description: string } | null>(null);
  const cardDrafts = useRef<Partial<Record<keyof CardFields, { base: string; text: string }>>>({});
  const [cardConflicts, setCardConflicts] = useState<CardFieldConflict[]>([]);
  const [cardDraftResetKey, setCardDraftResetKey] = useState(0);
  const showCardConflict = useCallback((conflict: CardFieldConflict) => {
    setCardConflicts((current) => [
      ...current.filter(({ nodeId, field }) => nodeId !== conflict.nodeId || field !== conflict.field),
      conflict,
    ]);
  }, []);
  // Узел, у которого автопилот чата строит шаг без окна (stepAutopilot.ts).
  const autoNode = autoRun?.headless
    ? data.nodes?.find((node: Node) => node.id === autoRun.nodeId)
    : undefined;

  // При открытии панели устанавливаем текущее значение
  useEffect(() => {
    if (!isPanelOpen || !selectedNodeId) {
      displayedCard.current = null;
      return;
    }
    if (!selectedNode && submitLiveEdit) {
      const previous = displayedCard.current;
      if (previous?.id === selectedNodeId) {
        for (const [field, draft] of Object.entries(cardDrafts.current)) {
          if (draft.text !== draft.base) showCardConflict({
            nodeId: selectedNodeId, nodeName: previous.label, field: field as keyof CardFields, draft: draft.text,
          });
        }
      }
      displayedCard.current = null;
      setIsPanelOpen(false);
      resetSelectionAfterClose();
      return;
    }
    if (selectedNode) {
      const nodeData = selectedNode.data;
      const label = nodeData?.label || "";
      const description = nodeData?.description || "";
      const previous = displayedCard.current;
      displayedCard.current = { id: selectedNodeId, label, description };
      if (previous?.id !== selectedNodeId) cardDrafts.current = {};
      if (submitLiveEdit && previous?.id === selectedNodeId) {
        if (previous.label !== label) {
          setTempNodeLabel((current) => current === previous.label ? label : current);
          setInitialLabel(label);
        }
        if (previous.description !== description) {
          setTempNodeDescription((current) => current === previous.description ? description : current);
          setInitialDescription(description);
        }
        return;
      }
      setTempNodeLabel(label);
      setTempNodeDescription(description);
      setInitialLabel(label);
      setInitialDescription(description);

      // ── Автомиграция старых данных ──
      // Если есть старые sources + buildDirection, но нет per-direction данных
      const oldSources = nodeData?.sources as TechnologySource[] | undefined;
      const oldDir = nodeData?.buildDirection as BuildDirection | undefined;
      const hasNewDown = !!(nodeData?.sourcesDown as TechnologySource[] | undefined)?.length;
      const hasNewUp = !!(nodeData?.sourcesUp as TechnologySource[] | undefined)?.length;

      if (
        oldSources?.length &&
        oldDir &&
        !hasNewDown &&
        !hasNewUp
      ) {
        const dirField = oldDir === "up" ? "sourcesUp" : "sourcesDown";
        const aggField = oldDir === "up" ? "sourcesAggregatedUp" : "sourcesAggregatedDown";
        const descField = oldDir === "up" ? "upDescription" : "downDescription";

        dispatch(
          updateNodeData({
            nodeId: selectedNodeId,
            data: {
              [dirField]: oldSources,
              [aggField]: !!nodeData?.sourcesAggregated,
              // если description был перезаписан агрегацией, используем его
              [descField]: nodeData?.sourcesAggregated ? description : undefined,
            },
          }),
        );
      }
    }
  }, [selectedNodeId, isPanelOpen, selectedNode, submitLiveEdit, resetSelectionAfterClose, dispatch, showCardConflict]);

  // saveChanges объявлен ниже (ему нужны temp-поля), а клик по узлу — здесь:
  // держим ссылку на актуальную версию, чтобы не тасовать порядок хуков.
  const saveChangesRef = useRef<() => boolean>(() => false);

  // Обработчик клика по узлу
  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      // Режим «рука» — только панорамирование: карточку не открываем, иначе
      // она выскакивает при каждой попытке подвинуть холст «за узел».
      if (canvasModeRef.current === "pan") return;
      // При наборе группового выделения (зажат Shift/Ctrl/Cmd) не открываем
      // панель редактирования — пользователь выделяет несколько нод.
      if (event.shiftKey || event.ctrlKey || event.metaKey) return;
      // «Определение кодов»: щелчок по продукту выбирает его или снимает.
      if (codesPickRef.current !== null) {
        if (node.type === "product" && node.data?.chainVariant !== "alt") {
          const id = node.id;
          setCodesPick((prev) =>
            prev === null ? prev : prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
          );
        }
        return;
      }
      lastInteractedNodeIdRef.current = node.id;
      // Открыта вкладка «Материальный баланс» слева: щелчок по
      // преобразованию выбирает его для расчёта, карточка не открывается. По
      // ссылке левой панели нет — там баланс смотрят во вкладке карточки.
      if (balanceModeRef.current && node.type === "transformation") {
        setContextMenu(null);
        dispatch(pickBalanceTransformation(node.id));
        openBalancePanel();
        return;
      }
      // Продукт открытого расчёта — его подробный расчёт во вкладке. Прочие
      // продукты открывают карточку, как обычно.
      if (
        balanceModeRef.current &&
        !readOnly &&
        node.type === "product" &&
        dispatch(focusBalanceProduct(node.id))
      ) {
        setContextMenu(null);
        openBalancePanel();
        return;
      }
      // Фокус-режим: клик по продукту (кроме текущего центра) — шаг
      // навигации, узел становится новым центром. Карточка узла — по клику
      // на сам центр или на преобразование.
      const fs = focusStateRef.current;
      if (fs && node.type === "product" && node.id !== fs.focusId) {
        saveChangesRef.current();
        setIsPanelOpen(false);
        focusOnNode(node.id);
        return;
      }
      // Карточка больше не блокирует полотно, поэтому по клику она может
      // ПЕРЕКЛЮЧИТЬСЯ на другой узел — правки предыдущего фиксируем до смены
      // (blur поля обычно успевает, но на клик мимо полей рассчитывать нельзя).
      if (node.id !== selectedNodeId) saveChangesRef.current();
      setSelectedNodeId(node.id);
      setIsPanelOpen(true);
      setCardShown((n) => n + 1);
      setContextMenu(null);
    },
    [focusOnNode, selectedNodeId, readOnly, dispatch, openBalancePanel],
  );

  // Hover-подсветка цепочки (только для загруженных графов; в фокусе и
  // балансе useMemo сам зануляет chainSet). Узел — через HOVER_CHAIN_DELAY_MS,
  // см. hoverTimerRef.
  const hoverChainLater = useCallback((id: string | null) => {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHoveredChainId(id);
    }, HOVER_CHAIN_DELAY_MS);
  }, []);
  const onNodeMouseEnter = useCallback(
    (_: unknown, node: Node) => {
      if (source !== "loaded" || movingRef.current) return;
      hoverChainLater(node.id);
    },
    [source, hoverChainLater],
  );
  const onNodeMouseLeave = useCallback(() => {
    if (movingRef.current) return;
    hoverChainLater(null);
  }, [hoverChainLater]);
  useEffect(
    () => () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    },
    [],
  );

  // Пока полотно двигают, узлы и связи не ловят указатель (data-moving, см.
  // Flow.module.css): браузер не ищет узел под курсором на каждом кадре и не
  // пересчитывает :hover у проезжающих узлов. Атрибут ставим прямо на
  // обёртку — перерисовывать ради него весь Flow незачем.
  const onMoveStart = useCallback(() => {
    movingRef.current = true;
    flowWrapRef.current?.setAttribute("data-moving", "");
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
    setHoveredChainId(null);
  }, []);
  const onMoveEnd = useCallback(() => {
    movingRef.current = false;
    flowWrapRef.current?.removeAttribute("data-moving");
  }, []);

  // Выделенные узлы (групповое выделение через Shift+рамку / Ctrl+клик).
  const selectedNodes = useMemo(
    () => data.nodes.filter((n) => n.selected),
    [data.nodes],
  );

  // Обработчик правого клика по узлу
  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault();
      lastInteractedNodeIdRef.current = node.id;
      // Вариант 1: ПКМ по ноде вне текущего выделения сбрасывает выделение
      // до этой одной ноды, чтобы подсветка совпадала с целью меню.
      const currentlySelected = data.nodes.filter((n) => n.selected);
      const isNodeSelected = currentlySelected.some((n) => n.id === node.id);
      if (!isNodeSelected) {
        const changes: NodeChange[] = [
          ...currentlySelected.map((n) => ({
            id: n.id,
            type: "select" as const,
            selected: false,
          })),
          { id: node.id, type: "select" as const, selected: true },
        ];
        dispatch(onNodesChange(changes));
      }
      setEdgeMenu(null);
      setPaneMenu(null);
      setContextMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
    },
    [data.nodes, dispatch],
  );

  // Правый клик по связи — меню с удалением. Только там, где связи настоящие:
  // в режиме «Только продукты» они синтетические (проекция через
  // преобразования), в сторе их нет, и удалять там нечего.
  const onEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.preventDefault();
      setContextMenu(null);
      setPaneMenu(null);
      setEdgeMenu({ edgeId: edge.id, baseVersion: structureVersion(), x: event.clientX, y: event.clientY });
    },
    [structureVersion],
  );

  const handleEdgeMenuDelete = useCallback(() => {
    if (!edgeMenu || readOnly) return;
    if (submitLiveEdit) void submitLiveEdit({ kind: "remove_edge", edgeId: edgeMenu.edgeId, baseVersion: edgeMenu.baseVersion });
    else dispatch(removeEdge(edgeMenu.edgeId));
    setEdgeMenu(null);
  }, [edgeMenu, readOnly, submitLiveEdit, dispatch]);

  // Карточка узла и панель раздела (источники, закладки, история) занимают
  // одно место слева, и панель над холстом сдвигается на их ширину. Каркас
  // живёт выше Flow, поэтому состояние карточки уходит ему событием — и при
  // каждом щелчке по узлу (cardShown): карточка могла быть уже открыта под
  // панелью раздела, и без этого панель так и закрывала бы её.
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("node-card-toggle", { detail: { open: isPanelOpen } }),
    );
  }, [isPanelOpen, cardShown]);

  // Открыли другой граф (из библиотеки, из файла): полотно смонтировано
  // всегда, и карточка узла прошлого графа оставалась открытой. Закрываем без
  // сохранения: правки сохраняются при уходе из поля, а узел с тем же id в
  // новом графе получил бы чужие название и описание.
  const loadSeq = useAppSelector((s) => s.graph.loadSeq);
  useEffect(() => {
    dragOrigins.current.clear();
    pendingPositions.current.clear();
    setLivePositions(new Map());
  }, [loadSeq, readOnly, submitLiveEdit]);
  const loadSeqRef = useRef(loadSeq);
  useEffect(() => {
    if (loadSeqRef.current === loadSeq) return;
    loadSeqRef.current = loadSeq;
    setPendingDelete(null);
    edgeReconnectSuccessful.current = true;
    layoutBackupRef.current = null;
    setContextMenu(null);
    setEdgeMenu(null);
    setInsertTrState(null);
    const graph = store.getState().graph;
    if (graph.recoveredLoadSeq === loadSeq && graph.data.nodes.some(({ id }) => id === selectedNodeId)) return;
    if (graph.recoveredLoadSeq !== loadSeq) setCardConflicts([]);
    setIsPanelOpen(false);
    setSelectedNodeId(null);
    setTempNodeLabel("");
    setTempNodeDescription("");
    setInitialLabel("");
    setInitialDescription("");
  }, [loadSeq, selectedNodeId, store]);

  // Клик по пустому пространству — закрыть контекстные меню
  const onPaneClick = useCallback(() => {
    setContextMenu(null);
    setPaneMenu(null);
    setEdgeMenu(null);
    // Щелчок мимо узлов снимает выбор преобразования в режиме баланса.
    if (balanceModeRef.current) dispatch(pickBalanceTransformation(null));
  }, [dispatch]);

  // Правый клик по пустому месту — меню добавления узла. В режиме рамки
  // правая кнопка не занята меню: там ею удобно доводить выделение.
  const onPaneContextMenu = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      if (readOnly || canvasModeRef.current === "marquee") return;
      event.preventDefault();
      setContextMenu(null);
      setEdgeMenu(null);
      setPaneMenu({ x: event.clientX, y: event.clientY });
    },
    [readOnly],
  );

  // Узел появляется там, где вызвали меню, а не в центре экрана.
  const handleAddNodeAt = useCallback(
    (type: "product" | "transformation") => {
      if (!paneMenu || readOnly) return;
      const id = crypto.randomUUID();
      // Ни с чем не связанный узел в окрестность фокуса не попал бы —
      // держим его на экране до выхода из режима, чтобы было что связывать.
      if (focusStateRef.current) focusExtraIdsRef.current.add(id);
      const node = { type, id, position: toGraphPosition({ x: paneMenu.x, y: paneMenu.y }) };
      if (submitLiveEdit) void submitLiveEdit(node);
      else dispatch(addNode(node));
      setPaneMenu(null);
    },
    [paneMenu, readOnly, submitLiveEdit, dispatch, toGraphPosition],
  );

  /** Поставить или снять закладку на узле. */
  const toggleBookmarkFor = useCallback(
    (nodeId: string) => {
      const node = data.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      if (bookmarkedIds.has(node.id)) {
        dispatch(removeBookmark(node.id));
      } else {
        dispatch(
          addBookmark({
            nodeId: node.id,
            label: String(node.data?.label ?? ""),
            kind: node.type === "transformation" ? "transformation" : "product",
          }),
        );
      }
    },
    [data.nodes, bookmarkedIds, dispatch],
  );

  // Закладка узла из контекстного меню.
  const handleToggleBookmark = useCallback(() => {
    if (!contextMenu) return;
    toggleBookmarkFor(contextMenu.nodeId);
    setContextMenu(null);
  }, [contextMenu, toggleBookmarkFor]);

  // Из контекстного меню → показать модалку подтверждения удаления.
  // Если правый клик пришёлся на ноду из группового выделения (>1) — удаляем
  // всю группу, иначе только одну ноду.
  const handleContextDelete = useCallback(() => {
    if (!contextMenu) return;
    const selectedIds = data.nodes
      .filter((n) => n.selected)
      .map((n) => n.id);
    const ids =
      selectedIds.length > 1 && selectedIds.includes(contextMenu.nodeId)
        ? selectedIds
        : [contextMenu.nodeId];
    setPendingDeleteIds(ids);
    setContextMenu(null);
  }, [contextMenu, data.nodes, setPendingDeleteIds]);

  // Из карточки продукта → открыть модалку «Получение преобразования между
  // продуктами» для выбранной ноды.
  const handleOpenFetchTransformations = useCallback(() => {
    if (!selectedNodeId || readOnly) return;
    const node = data.nodes.find((n) => n.id === selectedNodeId);
    if (!node) return;
    const neighbors = getDirectProductNeighbors(
      selectedNodeId,
      data.nodes,
      data.edges,
    );
    if (!neighbors.length) return;

    setInsertTrState((prev) => {
      // Вернулись к тому же продукту — показываем тот же запрос, а не пустую
      // форму: он мог идти всё это время.
      if (prev && prev.nodeId === selectedNodeId) return { ...prev, open: true };
      return {
        open: true,
        nodeId: selectedNodeId,
        productLabel: String(node.data?.label ?? ""),
        neighbors,
        // По умолчанию смотрим вниз — «что из этого получается». Если
        // потомков нет, а предки есть, начинаем с той стороны, где есть что
        // искать: иначе модалка открывалась бы сразу пустой.
        direction: neighbors.some((n) => n.role === "outgoing") ? "down" : "up",
        loading: false,
        error: null,
        customSystemPrompt: defaultTransformationsBetweenPrompt,
        isPromptDirty: false,
      };
    });
  }, [selectedNodeId, data.nodes, data.edges, defaultTransformationsBetweenPrompt, readOnly]);

  /**
   * Что показать в модалке: кто исходный, кто целевой и куда вообще можно
   * смотреть. Сам продукт всегда один, соседи — сколько нашлось; выбирать их
   * нельзя, они просто перечисляются.
   */
  const insertTrPair = useMemo(() => {
    const empty = {
      sources: [] as ModalProduct[],
      targets: [] as ModalProduct[],
      canGoDown: false,
      canGoUp: false,
    };
    if (!insertTrState) return empty;

    const self: ModalProduct = {
      nodeId: insertTrState.nodeId,
      label: insertTrState.productLabel,
    };
    const of = (role: DirectProductNeighbor["role"]) =>
      insertTrState.neighbors
        .filter((n) => n.role === role)
        .map((n) => ({ nodeId: n.neighborNodeId, label: n.neighborLabel }));

    const down = insertTrState.direction === "down";
    const side = of(down ? "outgoing" : "incoming");
    return {
      sources: down ? [self] : side,
      targets: down ? side : [self],
      canGoDown: insertTrState.neighbors.some((n) => n.role === "outgoing"),
      canGoUp: insertTrState.neighbors.some((n) => n.role === "incoming"),
    };
  }, [insertTrState]);

  const handleFetchTransformations = useCallback(async () => {
    if (!insertTrState || readOnly || insertTrState.loading) return;
    const canvas = loadSeqRef.current;
    const anchorId = insertTrState.nodeId;
    const anchor = data.nodes.find((n) => n.id === anchorId);
    if (!anchor) return;

    // Направление решает, с какой стороны стоит сам продукт. Вниз — он сырьё,
    // соседи-потомки продукты; вверх — наоборот. Ребро при этом одно и то же,
    // меняется только то, что мы спрашиваем.
    const wantRole = insertTrState.direction === "down" ? "outgoing" : "incoming";
    const neighbors = getDirectProductNeighbors(anchorId, data.nodes, data.edges);
    const picked = neighbors.filter((n) => n.role === wantRole);
    if (submitLiveEdit) {
      const previous = insertTrState.neighbors.filter((n) => n.role === wantRole);
      const signature = (items: DirectProductNeighbor[]) => JSON.stringify(items.map(({ neighborNodeId, neighborLabel, edgeIds }) =>
        [neighborNodeId, neighborLabel, [...edgeIds].sort()]).sort());
      const productLabel = String(anchor.data?.label ?? "");
      if (productLabel !== insertTrState.productLabel || signature(picked) !== signature(previous)) {
        setInsertTrState((s) => s?.nodeId === anchorId ? {
          ...s, productLabel, neighbors, review: undefined, error: "Связи или названия изменились. Проверьте список и повторите запрос.",
        } : s);
        return;
      }
    }
    if (!picked.length) return;

    const anchorLabel = String(anchor.data?.label ?? "");
    const anchorDesc = anchor.data?.description
      ? String(anchor.data.description)
      : undefined;

    const chain: ChainProductNode[] = [
      {
        "Id узла": anchorId,
        "Тип узла": "Продукт",
        "Продукты": [anchorLabel],
        "Название узла": anchorLabel,
        ...(anchorDesc ? { "Описание продукта": anchorDesc } : {}),
      },
      ...picked.map((n) => {
        const node = data.nodes.find((nd) => nd.id === n.neighborNodeId);
        const desc = node?.data?.description
          ? String(node.data.description)
          : undefined;
        return {
          "Id узла": n.neighborNodeId,
          "Тип узла": "Продукт" as const,
          "Продукты": [n.neighborLabel],
          "Название узла": n.neighborLabel,
          ...(desc ? { "Описание продукта": desc } : {}),
        };
      }),
    ];

    /** Кто из пары сырьё, а кто продукт, — по выбранному направлению. */
    const pairOf = (n: DirectProductNeighbor) =>
      insertTrState.direction === "down"
        ? { fromId: anchorId, fromLabel: anchorLabel, toId: n.neighborNodeId, toLabel: n.neighborLabel }
        : { fromId: n.neighborNodeId, fromLabel: n.neighborLabel, toId: anchorId, toLabel: anchorLabel };

    const links: ChainLink[] = picked.map((n) => {
      const p = pairOf(n);
      return {
        "Откуда": p.fromId,
        "Куда": p.toId,
        "Источник": p.fromLabel,
        "Приемник": p.toLabel,
        "Тип связи": "сырье -> продукт",
      };
    });

    // У прямой связи ребро одно, у связи через заглушку — два, и вместе с
    // ними уходит сама заглушка: найденное преобразование встаёт на её место.
    const edgeIdsByPair = new Map<string, string[]>();
    const stubIdsByPair = new Map<string, string>();
    for (const n of picked) {
      const p = pairOf(n);
      edgeIdsByPair.set(`${p.fromId}->${p.toId}`, n.edgeIds);
      if (n.viaStubId) stubIdsByPair.set(`${p.fromId}->${p.toId}`, n.viaStubId);
    }
    const knownNodeIds = new Set<string>([
      anchorId,
      ...picked.map((n) => n.neighborNodeId),
    ]);

    const runKey = `transformation::${anchorId}`;
    const run = beginGraphBuild(runKey, anchorId, "transformation", "building", insertTrState.direction,
      picked.map((neighbor) => neighbor.neighborNodeId));
    setInsertTrState((s) => (s ? { ...s, loading: true, error: null, review: undefined } : s));
    try {
      const running = dispatch(
        fetchTransformationsForNeighbors({
          direction: insertTrState.direction,
          anchorNodeId: anchorId,
          chain,
          links,
          ...(insertTrState.isPromptDirty
            ? { customSystemPrompt: insertTrState.customSystemPrompt }
            : {}),
        }),
      );
      if (run) run.abort = () => {
        running.abort();
        setInsertTrState(s => s?.nodeId === anchorId ? null : s);
      };
      const result = await running.unwrap();
      if (loadSeqRef.current !== canvas) return;

      // Спрошенные пары «откуда → куда». Модель вправе перепутать стороны и
      // вернуть уксусную кислоту входом, а метанол выходом: тогда технология
      // вставала задом наперёд, а прямая связь оставалась рядом с ней.
      const askedPair = (ins: string[], outs: string[]) =>
        ins.some((i) => outs.some((o) => edgeIdsByPair.has(`${i}->${o}`)));

      const groups = result.transformations
        .map((t) => {
          let inputNodeIds = t.inputNodeIds.filter((id) =>
            knownNodeIds.has(id),
          );
          let outputNodeIds = t.outputNodeIds.filter((id) =>
            knownNodeIds.has(id),
          );
          // Ни одна спрошенная пара не сошлась, а перевёрнутая сходится —
          // значит, стороны перепутаны: разворачиваем в спрошенную сторону.
          if (
            !askedPair(inputNodeIds, outputNodeIds) &&
            askedPair(outputNodeIds, inputNodeIds)
          ) {
            [inputNodeIds, outputNodeIds] = [outputNodeIds, inputNodeIds];
          }
          const removeEdgeIds: string[] = [];
          const removeNodeIds: string[] = [];
          for (const inId of inputNodeIds) {
            for (const outId of outputNodeIds) {
              const key = `${inId}->${outId}`;
              removeEdgeIds.push(...(edgeIdsByPair.get(key) ?? []));
              const stub = stubIdsByPair.get(key);
              if (stub) removeNodeIds.push(stub);
            }
          }
          return {
            name: t.name,
            description: t.description,
            sources: t.sources,
            inputNodeIds,
            outputNodeIds,
            removeEdgeIds,
            removeNodeIds,
          };
        })
        .filter((g) => g.inputNodeIds.length > 0 && g.outputNodeIds.length > 0);

      if (!groups.length) {
        if (run) reportGraphBuild(run, "error");
        setInsertTrState((s) =>
          s
            ? {
                ...s,
                loading: false,
                error: "Сервер не вернул применимых преобразований",
              }
            : s,
        );
        return;
      }

      if (submitLiveEdit) {
        if (run) reportGraphBuild(run, "review");
        setInsertTrState((s) => s?.nodeId === anchorId ? { ...s, loading: false, review: groups } : s);
      } else {
        dispatch(insertTransformationsForNeighbors({ groups }));
        setInsertTrState((s) => s?.nodeId === anchorId ? null : s);
      }
    } catch (err) {
      if (loadSeqRef.current !== canvas) return;
      if (run) reportGraphBuild(run, "error");
      const msg =
        typeof err === "string"
          ? err
          : (err as { message?: string })?.message ||
            "Не удалось получить преобразования";
      setInsertTrState((s) =>
        s ? { ...s, loading: false, error: msg } : s,
      );
    }
  }, [beginGraphBuild, data.edges, data.nodes, dispatch, insertTrState, readOnly, reportGraphBuild, submitLiveEdit]);

  const handleApplyTransformations = useCallback(async () => {
    if (!insertTrState?.review || insertTrState.loading || readOnly || !submitLiveEdit) return;
    const { nodeId, review } = insertTrState;
    setInsertTrState((s) => s?.nodeId === nodeId ? { ...s, loading: true, error: null } : s);
    const accepted = await publishGraphBuild(`transformation::${nodeId}`, insertTransformationsForNeighbors({ groups: review }));
    setInsertTrState((s) => {
      if (s?.nodeId !== nodeId) return s;
      return accepted ? null : { ...s, loading: false, error: "Проверьте текущий граф и повторите запрос." };
    });
  }, [insertTrState, publishGraphBuild, readOnly, submitLiveEdit]);

  // Outgoing-соседи выбранной ноды — для кнопки «Получить преобразования…»
  // в карточке продукта.
  // Годится сосед в ЛЮБУЮ сторону: модалка теперь умеет смотреть и вверх по
  // цепочке, а раньше кнопка пряталась у всего, что стоит в конце ветки.
  const selectedNodeHasProductNeighbors = useMemo(() => {
    if (!selectedNodeId) return false;
    return (
      getDirectProductNeighbors(selectedNodeId, data.nodes, data.edges).length > 0
    );
  }, [selectedNodeId, data.nodes, data.edges]);

  // Подтверждение удаления (одна нода или группа выделенных)
  const handleConfirmDelete = useCallback(() => {
    if (!pendingDeleteIds || pendingDeleteIds.length === 0 || readOnly) return;
    if (submitLiveEdit) {
      void submitLiveEdit({ kind: "remove_nodes", ids: pendingDeleteIds, baseVersion: pendingDelete.baseVersion });
      setPendingDeleteIds(null);
      return;
    }

    for (const id of pendingDeleteIds) {
      for (const dir of ["down", "up"] as const) {
        dispatch(clearStepState({ nodeId: id, direction: dir }));
      }
    }

    dispatch(removeNodes(pendingDeleteIds));

    const removedSelected =
      selectedNodeId !== null && pendingDeleteIds.includes(selectedNodeId);
    setPendingDeleteIds(null);

    if (removedSelected) {
      setIsPanelOpen(false);
      resetSelectionAfterClose();
    }
  }, [pendingDelete, pendingDeleteIds, setPendingDeleteIds, selectedNodeId, readOnly, submitLiveEdit, dispatch, resetSelectionAfterClose]);

  // Удаление выделенных нод клавишей Delete/Backspace (с подтверждением).
  // Игнорируем нажатия в полях ввода, чтобы не удалять ноды при правке текста.
  useEffect(() => {
    if (readOnly || !active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const ids = data.nodes.filter((n) => n.selected).map((n) => n.id);
      if (ids.length === 0) return;
      e.preventDefault();
      setPendingDeleteIds(ids);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, readOnly, data.nodes, setPendingDeleteIds]);

  // Сохранение изменённых полей узла (имя/описание).
  // Возвращает true, если что-то действительно было сохранено.
  // ─── «Такой продукт уже есть на графе» ───
  // Узел продукта назвали так же, как уже стоящий на полотне, или синонимом
  // того же вещества — спрашиваем, не слить ли их (см. findDuplicateProduct).
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    nodeId: string;
    newLabel: string;
    dup: DuplicateProduct;
  } | null>(null);
  // Последнее название, под которое спрошен справочник, — по узлу. Ответ
  // приходит не сразу, и за это время узел могут переименовать ещё раз:
  // тогда старый ответ окна открывать не должен.
  const duplicateAsked = useRef(new Map<string, string>());

  const checkDuplicateProduct = useCallback((nodeId: string, label: string) => {
    duplicateAsked.current.set(nodeId, label);
    void (async () => {
      const dup = await findDuplicateProduct(nodeId, label, nodesRef.current);
      if (!dup || duplicateAsked.current.get(nodeId) !== label) return;
      if (!nodesRef.current.some((n) => n.id === nodeId)) return;
      setDuplicatePrompt({ nodeId, newLabel: label, dup });
    })();
  }, []);

  const pendingCardFields = useRef(new Map<string, Partial<Record<keyof CardFields, { value: string; write: symbol }>>>());
  const commitCardFields = useCallback((nodeId: string, fields: CardFields, expected: CardFields = {}) => {
    if (readOnly) return;
    const node = store.getState().graph.data.nodes.find(({ id }) => id === nodeId);
    const checkName = (label: string) => {
      if (node?.type === "product") checkDuplicateProduct(nodeId, label);
    };
    if (!submitLiveEdit) {
      dispatch(updateNodeData({ nodeId, data: fields }));
      if (fields.label !== undefined) checkName(fields.label);
      return;
    }

    const canvas = store.getState().graph.loadSeq;
    const pending = pendingCardFields.current.get(nodeId) ?? {};
    for (const [field, value] of Object.entries(fields) as [keyof CardFields, string][]) {
      const prior = pending[field];
      if (prior?.value === value) continue;
      const base = expected[field] ?? prior?.value ?? cardDrafts.current[field]?.base ?? String(node?.data[field] ?? "");
      const write = Symbol();
      pending[field] = { value, write };
      pendingCardFields.current.set(nodeId, pending);
      const request = { kind: "edit_card" as const, nodeId, fields: { [field]: value }, expectedFields: { [field]: base } };
      void submitLiveEdit(request, (conflict) => {
        if (store.getState().graph.loadSeq !== canvas) return;
        showCardConflict({
          nodeId, nodeName: String(node?.data.label ?? nodeId), field, draft: value,
          current: "currentFields" in conflict ? conflict.currentFields[field] : undefined,
        });
      }).then((accepted) => {
        const current = pendingCardFields.current.get(nodeId);
        if (current?.[field]?.write === write) {
          delete current[field];
          if (!Object.keys(current).length) pendingCardFields.current.delete(nodeId);
          if (accepted && displayedCard.current?.id === nodeId) {
            const draft = cardDrafts.current[field];
            if (draft?.text === value) delete cardDrafts.current[field];
            else if (draft) draft.base = value;
          }
        }
        if (!accepted) return;
        if (field === "label") checkName(value);
        showSavedNotification();
      });
    }
  }, [checkDuplicateProduct, dispatch, readOnly, showCardConflict, showSavedNotification, store, submitLiveEdit]);

  const cardConflict = cardConflicts[0];
  const finishCardConflict = (keep: boolean) => {
    if (!cardConflict) return;
    const { nodeId, field, draft, current } = cardConflict;
    setCardConflicts((conflicts) => conflicts.slice(1));
    if (keep && current !== undefined) {
      commitCardFields(nodeId, { [field]: draft }, { [field]: current });
    } else if (selectedNodeId === nodeId) {
      const node = store.getState().graph.data.nodes.find(({ id }) => id === nodeId);
      const value = String(node?.data[field] ?? "");
      delete cardDrafts.current[field];
      if (field === "label") setTempNodeLabel(value);
      if (field === "description") setTempNodeDescription(value);
      setCardDraftResetKey((key) => key + 1);
    }
  };

  const saveChanges = useCallback(() => {
    if (!selectedNodeId || readOnly) return false;

    const updatedData: { label?: string; description?: string } = {};
    const pending = submitLiveEdit ? pendingCardFields.current.get(selectedNodeId) : undefined;

    if (tempNodeLabel !== (pending?.label?.value ?? initialLabel)) {
      updatedData.label = tempNodeLabel;
    }

    if (tempNodeDescription !== (pending?.description?.value ?? initialDescription)) {
      updatedData.description = tempNodeDescription;
    }

    if (Object.keys(updatedData).length === 0) return false;

    commitCardFields(selectedNodeId, updatedData);
    if (submitLiveEdit) return false;

    // Обновляем "исходные" значения, чтобы повторный blur/закрытие
    // не сохраняли одно и то же ещё раз.
    setInitialLabel(tempNodeLabel);
    setInitialDescription(tempNodeDescription);

    return true;
  }, [
    selectedNodeId,
    tempNodeLabel,
    tempNodeDescription,
    initialLabel,
    initialDescription,
    commitCardFields,
    readOnly,
    submitLiveEdit,
  ]);

  useEffect(() => {
    saveChangesRef.current = saveChanges;
  }, [saveChanges]);

  // Сохранение при потере фокуса поля имени/описания + всплывающая подсказка
  const handleFieldBlur = useCallback(() => {
    if (saveChanges()) {
      showSavedNotification();
    }
  }, [saveChanges, showSavedNotification]);

  // Закрытие панели с сохранением изменений (на случай, если blur не сработал)
  const closePanel = useCallback(() => {
    saveChanges();

    setIsPanelOpen(false);
    resetSelectionAfterClose();
  }, [saveChanges, resetSelectionAfterClose]);

  // ─── Ссылки на связанные продукты в карточке ───
  // Соседние продукты выбранной ноды (напрямую или через преобразование) —
  // рендерятся в карточке продукта как кликабельные ссылки.
  const linkedProducts = useMemo(
    () =>
      selectedNodeId
        ? getLinkedProducts(selectedNodeId, data.nodes, data.edges)
        : [],
    [selectedNodeId, data.nodes, data.edges],
  );

  // Клик по ссылке-соседу: закрыть карточку текущего продукта (с сохранением
  // правок), перелететь к выбранной ноде, выделить и подсветить её.
  const handleFocusLinkedProduct = useCallback(
    (nodeId: string) => {
      const node = data.nodes.find((n) => n.id === nodeId);
      if (!node) return;

      // Карточку не закрываем, а ПЕРЕКЛЮЧАЕМ на выбранный продукт: переход по
      // ссылке — это продолжение чтения, а не выход из него. saveChanges
      // фиксирует правки текущего узла до смены (закрывать панель незачем).
      saveChanges();
      setSelectedNodeId(nodeId);
      setIsPanelOpen(true);
      lastInteractedNodeIdRef.current = nodeId;

      // «Поймать фокус»: снять выделение с остальных нод, выделить цель.
      const changes: NodeChange[] = [
        ...data.nodes
          .filter((n) => n.selected && n.id !== nodeId)
          .map((n) => ({
            id: n.id,
            type: "select" as const,
            selected: false,
          })),
        { id: nodeId, type: "select" as const, selected: true },
      ];
      dispatch(onNodesChange(changes));

      // Перелёт к ноде: центр с учётом измеренных размеров (как в поиске).
      const w = node.measured?.width ?? 0;
      const h = node.measured?.height ?? 0;
      setCenter(node.position.x + w / 2, node.position.y + h / 2, {
        zoom: 1.3,
        duration: 600,
      });
      window.dispatchEvent(
        new CustomEvent("highlight-node", { detail: nodeId }),
      );
    },
    [data.nodes, dispatch, saveChanges, setCenter],
  );

  // Переход к узлу из уведомления (лента под колокольчиком, всплывающий
  // тост): карточка открывается на этом узле, камера подлетает к нему.
  useEffect(() => {
    const handler = (e: Event) => {
      const nodeId = (e as CustomEvent<unknown>).detail;
      if (typeof nodeId === "string") handleFocusLinkedProduct(nodeId);
    };
    window.addEventListener(OPEN_NODE_CARD_EVENT, handler);
    return () => window.removeEventListener(OPEN_NODE_CARD_EVENT, handler);
  }, [handleFocusLinkedProduct]);

  /**
   * Слить переименованный узел с уже стоящим продуктом.
   *
   * Закладка уходящего узла переезжает на оставшийся, карточка — тоже: она
   * была открыта на узле, которого больше нет.
   */
  const mergeProducts = useCallback(
    (fromId: string, intoId: string, intoLabel: string) => {
      if (bookmarkedIds.has(fromId)) {
        dispatch(removeBookmark(fromId));
        if (!bookmarkedIds.has(intoId)) {
          dispatch(addBookmark({ nodeId: intoId, label: intoLabel, kind: "product" }));
        }
      }
      dispatch(mergeProductNodes({ fromId, intoId }));
      handleFocusLinkedProduct(intoId);
      showToast("success", `Узлы объединены — «${intoLabel}»`);
    },
    [bookmarkedIds, dispatch, handleFocusLinkedProduct],
  );

  const handleMergeDuplicate = useCallback(() => {
    if (!duplicatePrompt) return;
    const { nodeId: fromId, dup } = duplicatePrompt;
    setDuplicatePrompt(null);
    if (!data.nodes.some((n) => n.id === fromId)) return;
    mergeProducts(fromId, dup.nodeId, dup.label);
  }, [duplicatePrompt, data.nodes, mergeProducts]);

  // Переименование и объединение по предложению чата — те же действия, что у
  // человека: правки в карточке сперва сохраняются, новое название продукта
  // проверяется на дубль (окно «Такой продукт уже есть»).
  chatEditRef.current = {
    rename: (nodeId, label) => {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (readOnly || !node) return false;
      saveChangesRef.current();
      dispatch(updateNodeData({ nodeId, data: { label } }));
      showToast("success", `Узел переименован — «${label}»`);
      if (node.type === "product") checkDuplicateProduct(nodeId, label);
      return true;
    },
    merge: (fromId, intoId) => {
      const isProduct = (id: string) => nodesRef.current.find((n) => n.id === id && n.type === "product");
      const into = isProduct(intoId);
      if (readOnly || fromId === intoId || !isProduct(fromId) || !into) return false;
      saveChangesRef.current();
      mergeProducts(fromId, intoId, String(into.data?.label ?? ""));
      return true;
    },
    // Новый продукт — рядом с названным соседом, иначе в середине экрана;
    // камера к нему, как «Показать на графе».
    // id — от сервера, если ИИ в том же ответе строит шаг от нового узла.
    add: (label, nearId, newId) => {
      if (readOnly) return null;
      saveChangesRef.current();
      const near = nearId ? nodesRef.current.find((n) => n.id === nearId) : undefined;
      const base = near
        ? { x: near.position.x + 280, y: near.position.y }
        : screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
      // Свободное место: несколько продуктов одним ответом («добавь бензол,
      // толуол и ксилол») вставали друг на друга (20.11). Узлы этого же
      // ответа ещё не в nodesRef — полотно не успело перерисоваться, —
      // поэтому помним и их места.
      const taken = [...nodesRef.current.map((n) => n.position), ...chatPlacedRef.current];
      const free = (p: { x: number; y: number }) =>
        !taken.some((t) => Math.abs(t.x - p.x) < 240 && Math.abs(t.y - p.y) < 90);
      let position = base;
      for (let k = 1; !free(position) && k < 40; k++) position = { x: base.x, y: base.y + k * 100 };
      chatPlacedRef.current = [...chatPlacedRef.current.slice(-20), position];
      const id = newId && !nodesRef.current.some((n) => n.id === newId) ? newId : crypto.randomUUID();
      dispatch(addNode({ type: "product", label, position, id }));
      showToast("success", `Добавлен продукт «${label}»`);
      setTimeout(() => window.dispatchEvent(new CustomEvent(CHAT_SHOW_NODES, { detail: { ids: [id] } })), 300);
      return id;
    },
    // Чат вызывает удаление после подтверждения действия.
    remove: (ids) => {
      const present = ids.filter((id) => nodesRef.current.some((n) => n.id === id));
      if (readOnly || !present.length) return false;
      saveChangesRef.current();
      for (const id of present) {
        for (const dir of ["down", "up"] as const) dispatch(clearStepState({ nodeId: id, direction: dir }));
      }
      dispatch(removeNodes(present));
      if (selectedNodeId !== null && present.includes(selectedNodeId)) {
        setIsPanelOpen(false);
        resetSelectionAfterClose();
      }
      showToast("success", present.length === 1 ? "Узел удалён" : `Удалено узлов: ${present.length}`);
      return true;
    },
    layout: async (signal) => {
      if (readOnly || focusOn || !nodesRef.current.length) return false;
      return handleRelayout(signal);
    },
    // Прежняя раскладка: граф не меняли — целиком, как был; меняли — только
    // места прежних узлов, новое остаётся где стоит. Отмена одна.
    unlayout: () => {
      const backup = layoutBackupRef.current;
      if (readOnly || !backup) return null;
      layoutBackupRef.current = null;
      saveChangesRef.current();
      const { nodes, edges } = data;
      if (layoutShape(nodes, edges) === backup.laid) {
        // Узлы — нынешние (правки описаний после раскладки не теряются),
        // места и связи — до раскладки (схлопнутые дубли тоже вернутся).
        const now = new Map(nodes.map((n) => [n.id, n]));
        dispatch(
          setGraphData({
            nodes: backup.nodes.map((n) => {
              const cur = now.get(n.id);
              return cur ? { ...cur, position: n.position } : n;
            }),
            edges: backup.edges,
          }),
        );
        requestAnimationFrame(() => fitView({ padding: 0.2, duration: 500 }));
        return "all";
      }
      const was = new Map(backup.nodes.map((n) => [n.id, n.position]));
      dispatch(
        setGraphData({
          nodes: nodes.map((n) => (was.has(n.id) ? { ...n, position: was.get(n.id)! } : n)),
          edges,
        }),
      );
      requestAnimationFrame(() => fitView({ padding: 0.2, duration: 500 }));
      return "positions";
    },
  };

  // Обработчик изменения имени узла
  const handleNodeNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const text = event.target.value;
      if (text === initialLabel) delete cardDrafts.current.label;
      else cardDrafts.current.label = { text, base: cardDrafts.current.label?.base ?? initialLabel };
      setTempNodeLabel(text);
    },
    [initialLabel],
  );

  // Обработчик изменения описания узла
  const handleNodeDescriptionChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const text = event.target.value;
      if (text === initialDescription) delete cardDrafts.current.description;
      else cardDrafts.current.description = { text, base: cardDrafts.current.description?.base ?? initialDescription };
      setTempNodeDescription(text);
    },
    [initialDescription],
  );

  // Коммит markdown-описания (alt-нода): MarkdownEditor отдаёт готовую строку —
  // сразу пишем в node.data.description (минуя blur-путь textarea).
  const handleCommitDescription = useCallback(
    (text: string, previousValue: string) => {
      setTempNodeDescription(text);
      if (!selectedNodeId) return;
      const pending = submitLiveEdit ? pendingCardFields.current.get(selectedNodeId)?.description?.value : undefined;
      if (text !== (pending ?? initialDescription)) {
        commitCardFields(selectedNodeId, { description: text }, { description: previousValue });
        if (!submitLiveEdit) {
          setInitialDescription(text);
          showSavedNotification();
        }
      }
    },
    [selectedNodeId, initialDescription, commitCardFields, showSavedNotification, submitLiveEdit],
  );

  // Коммит обобщённого описания преобразования → node.data.aggregatedDescription.
  const handleCommitAggregatedDescription = useCallback(
    (text: string, previousValue: string) => {
      if (!selectedNodeId) return;
      commitCardFields(selectedNodeId, { aggregatedDescription: text }, { aggregatedDescription: previousValue });
      if (!submitLiveEdit) showSavedNotification();
    },
    [selectedNodeId, commitCardFields, showSavedNotification, submitLiveEdit],
  );

  // Обработчики изменений узлов и ребер
  const handleNodesChange = useCallback(
    (changes: NodeChange[]) => {
      // В фокус-режиме на полотне проекция со своей раскладкой, а id узлов
      // совпадают со store — изменения не применяем вовсе: позиции/выделение
      // затёрли бы полный граф, а замеры размеров (dimensions) меняли бы
      // data.nodes посреди анимации перехода и перезапускали её. React Flow
      // держит замеры во внутреннем сторе, для рендера их достаточно.
      if (focusOn) return;
      if (!submitLiveEdit && !pilotReadOnly) {
        dispatch(onNodesChange(changes));
        return;
      }
      const local = changes.filter((change) => change.type !== "position");
      if (local.length) dispatch(onNodesChange(local));
      if (readOnly || !submitLiveEdit) return;
      const previews = new Map<string, XYPosition>();
      const finished: { id: string; position: XYPosition; expectedPosition: XYPosition }[] = [];
      const origins = dragOrigins.current;
      const pending = pendingPositions.current;
      const nodes = store.getState().graph.data.nodes;
      for (const change of changes) {
        if (change.type !== "position" || !change.position) continue;
        const { id, position } = change;
        previews.set(id, position);
        // Freeze the baseline across incoming WS updates. A rapid second drag
        // starts from the preview of our previous queued move.
        const expectedPosition = origins.get(id) ?? pending.get(id) ?? nodes.find(node => node.id === id)?.position;
        if (!expectedPosition) {
          previews.delete(id);
          continue;
        }
        if (change.dragging) {
          origins.set(id, expectedPosition);
        } else {
          origins.delete(id);
          pending.set(id, position);
          finished.push({ id, position, expectedPosition });
        }
      }
      if (!previews.size) return;
      setLivePositions((current) => new Map([...current, ...previews]));
      if (finished.length) {
        void submitLiveEdit({ kind: "move_nodes", moves: finished }).then(() => {
          for (const { id, position } of finished) {
            if (pending.get(id) === position) pending.delete(id);
          }
          setLivePositions((current) => {
            const next = new Map(current);
            for (const { id, position } of finished) {
              if (next.get(id) === position) next.delete(id);
            }
            return next;
          });
        });
      }
    },
    [dispatch, focusOn, pilotReadOnly, readOnly, store, submitLiveEdit],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      // В режиме «только продукты» на полотне синтетические рёбра, которых нет
      // в сторе — их изменения не применяем. В фокус-режиме рёбра из стора,
      // но режим просмотровый — изменения тоже не применяем.
      if (productsOnly || focusOn) return;
      dispatch(onEdgesChange(changes));
    },
    [dispatch, productsOnly, focusOn],
  );

  const handleConnect: OnConnect = useCallback(
    (params) => {
      if (readOnly) return;
      // В режиме «только продукты» прямая связь продукт→продукт оставила бы
      // продукт вне технологий: в полном графе между ними нет узла, к
      // которому он относится. Поэтому там связь заводит заглушку —
      // пустое преобразование с говорящим названием.
      if (productsOnly) {
        // Пара может быть связана и сейчас: путь через преобразование
        // выглядит на этом полотне такой же стрелкой. Спрашиваем ровно ту
        // проверку, по которой решает и сам редьюсер, — иначе уведомление
        // появлялось бы на связи, которую граф отверг.
        if (
          !params.source ||
          !params.target ||
          areNodesLinked(data.edges, params.source, params.target)
        ) {
          return;
        }
        const notify = () => showToast("info", "Создано преобразование-заглушка — опишите его в режиме технологий");
        if (submitLiveEdit) {
          void submitLiveEdit({ ...params, kind: "connect", viaTransformation: true }).then((accepted) => { if (accepted) notify(); });
        } else {
          dispatch(connectProductsViaStub(params));
          notify();
        }
        return;
      }
      if (submitLiveEdit) void submitLiveEdit({ ...params, kind: "connect" });
      else dispatch(onConnect(params));
    },
    [dispatch, productsOnly, data.edges, readOnly, submitLiveEdit],
  );

  // Связь отпустили не на точке узла. На теле другого узла — связать с ним
  // (попасть в точку на краю узла непросто). На пустом месте — окно
  // «Связать с…»: найти узел по названию, хоть на другом конце полотна,
  // или создать новый там, где отпустили. От нижней точки связь идёт к
  // тому, что из узла получают, от верхней — к тому, из чего его получают.
  const onConnectEnd: OnConnectEnd = useCallback(
    (event, state) => {
      if (state.isValid || state.toNode || !state.fromNode || !state.fromHandle) return;
      const direction = state.fromHandle.type === "source" ? "down" : "up";
      const fromId = state.fromNode.id;
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      const el = document.elementFromPoint(point.clientX, point.clientY);
      const onNode = el?.closest(".react-flow__node")?.getAttribute("data-id");
      if (onNode) {
        if (onNode === fromId) return;
        handleConnect(
          direction === "down"
            ? { source: fromId, target: onNode, sourceHandle: "bottom", targetHandle: "top" }
            : { source: onNode, target: fromId, sourceHandle: "bottom", targetHandle: "top" },
        );
        return;
      }
      if (!el?.closest(".react-flow__pane")) return;
      setContextMenu(null);
      setPaneMenu(null);
      setConnectMenu({ x: point.clientX, y: point.clientY, fromId, direction });
    },
    [handleConnect],
  );

  /** Связать узел окна «Связать с…» с выбранным или новым. */
  const connectFromMenu = useCallback(
    (otherId: string, created: boolean) => {
      const menu = connectMenu;
      if (!menu) return;
      setConnectMenu(null);
      const [a, b] =
        menu.direction === "down" ? [menu.fromId, otherId] : [otherId, menu.fromId];
      const connection = { source: a, target: b, sourceHandle: "bottom", targetHandle: "top" };
      handleConnect(connection);
      if (created || submitLiveEdit) return;
      const label = (id: string) =>
        String(data.nodes.find((n) => n.id === id)?.data?.label ?? "").trim() || "узел";
      showToast("success", `Связь «${label(a)}» → «${label(b)}» добавлена`, undefined, {
        target: { nodeId: otherId, label: label(otherId) },
      });
    },
    [connectMenu, handleConnect, data.nodes, submitLiveEdit],
  );

  const createFromMenu = useCallback(
    (type: "product" | "transformation", label: string) => {
      if (!connectMenu) return;
      const id = crypto.randomUUID();
      const at = toGraphPosition({ x: connectMenu.x, y: connectMenu.y }, connectMenu.fromId);
      const newNode = { type, id, ...(label ? { label } : {}), position: { x: at.x - 100, y: at.y - 25 } };
      if (submitLiveEdit) {
        const [source, target] = connectMenu.direction === "down" ? [connectMenu.fromId, id] : [id, connectMenu.fromId];
        setConnectMenu(null);
        void submitLiveEdit({ kind: "connect", source, target, sourceHandle: "bottom", targetHandle: "top",
          viaTransformation: productsOnly, newNode });
        return;
      }
      // Узел встаёт серединой в точку, где отпустили связь.
      dispatch(addNode(newNode));
      connectFromMenu(id, true);
    },
    [connectMenu, dispatch, toGraphPosition, connectFromMenu, productsOnly, submitLiveEdit],
  );

  const reconnectVersion = useRef(0);
  const onReconnectStart = useCallback(() => {
    reconnectVersion.current = structureVersion();
    edgeReconnectSuccessful.current = false;
  }, [structureVersion]);

  const handleReconnect: OnReconnect = useCallback(
    (oldEdge, newConnection) => {
      edgeReconnectSuccessful.current = true;
      if (submitLiveEdit) void submitLiveEdit({ ...newConnection, kind: "connect", replaceEdgeId: oldEdge.id, baseVersion: reconnectVersion.current });
      else dispatch(onReconnect({ oldEdge, newConnection }));
    },
    [dispatch, submitLiveEdit],
  );

  const onReconnectEnd = useCallback(
    (_: unknown, edge: Edge) => {
      if (!edgeReconnectSuccessful.current) {
        if (submitLiveEdit) void submitLiveEdit({ kind: "remove_edge", edgeId: edge.id, baseVersion: reconnectVersion.current });
        else dispatch(removeEdge(edge.id));
      }
      edgeReconnectSuccessful.current = true;
    },
    [dispatch, submitLiveEdit],
  );

  // ─── Per-direction handlers (factories) ───
  const handleFindSources = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined) =>
      async (opts?: {
        customSystemPrompt?: string;
        maxItems?: number;
        allowedDomains?: string[];
      }) => {
        if (!nodeId || !node) return;
        const productName = String(node.data?.label || "").trim();
        if (!productName) return;

        await dispatch(
          fetchSources({
            nodeId: nodeId,
            productName,
            maxItems: opts?.maxItems ?? 5,
            direction,
            customSystemPrompt: opts?.customSystemPrompt,
            allowedDomains: opts?.allowedDomains,
          }),
        ).unwrap();
      },
    [dispatch],
  );

  const handleAggregateSources = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined) =>
      async (
        customSystemPrompt?: string,
        customUserPrompt?: string,
        selectedSources?: TechnologySource[],
      ) => {
      if (!nodeId || !node) return;
      const productName = String(node.data?.label || "").trim();
      if (!productName) return;

      // sources from node.data per-direction
      const dirSources =
        direction === "up"
          ? (node.data?.sourcesUp as TechnologySource[])
          : (node.data?.sourcesDown as TechnologySource[]);

      // fallback to sourcesSlice
      const sliceKey = sourcesKey(nodeId, direction);
      const sliceState = sourcesByNodeId[sliceKey];
      // Пользователь мог отметить чекбоксами подмножество источников (3.1) —
      // тогда обобщаем только по ним.
      const payloadSources: TechnologySource[] =
        selectedSources && selectedSources.length
          ? selectedSources
          : (dirSources ?? sliceState?.sources ?? []);

      if (!payloadSources.length) return;

      await dispatch(
        aggregateSources({
          nodeId: nodeId,
          productName,
          sources: payloadSources,
          direction,
          customSystemPrompt,
          customUserPrompt,
        }),
      ).unwrap();
    },
    [dispatch, sourcesByNodeId],
  );

  // ─── Chain sessions (multi-session, per-direction) ───
  const chainSessions = useAppSelector((s) => s.graph.chainSessions);

  const handleInitChain = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined) => async (customSystemPrompt?: string) => {
      if (!nodeId || !node) return;

      const descField = direction === "up" ? "upDescription" : "downDescription";
      const techText = String(
        node.data?.[descField] ||
        node.data?.description ||
        "",
      ).trim();

      await dispatch(
        buildChainLevel1({
          nodeId: nodeId,
          productName: String(node.data?.label || "").trim(),
          techText,
          direction,
          customSystemPrompt,
        }),
      ).unwrap();
    },
    [dispatch],
  );

  const handleExpandNext = useCallback(
    (direction: BuildDirection, nodeId: string | null) => async () => {
      if (!nodeId) return;
      const sKey = sourcesKey(nodeId, direction);
      await dispatch(
        expandNextInQueue({ sessionKey: sKey, realRootNodeId: nodeId }),
      ).unwrap();
    },
    [dispatch],
  );

  // ─── Step-by-step chain handlers (new /step/* flow) ───

  const ensureStepSession = useCallback(
    (direction: BuildDirection, nodeId: string | null) => {
      if (!nodeId) return null;
      const sKey = stepSessionKey(nodeId, direction);
      if (!stepChainSessions[sKey]) {
        dispatch(
          initStepChainSession({
            sessionKey: sKey,
            direction,
            rootNodeId: nodeId,
            currentProductNodeId: nodeId,
          }),
        );
      }
      return sKey;
    },
    [dispatch, stepChainSessions],
  );

  const handleAcceptStep = useCallback(
    (direction: BuildDirection, nodeId: string | null, signal?: AbortSignal) =>
      async (
        selectedContinueProductNodeId?: string,
        filteredStep?: import("./store/types").StepChainApiStep,
      ) => {
        if (!nodeId || signal?.aborted || readOnly) return false;
        const sKey = stepSessionKey(nodeId, direction);
        // Якорь шага мог исчезнуть с полотна (удалён, или граф сменился —
        // после объединения у узлов новые id). Шаг тогда класть некуда;
        // редьюсер закроет превью, а причину называем здесь.
        const anchorId = stepChainSessions[sKey]?.currentProductNodeId;
        if (anchorId && !data.nodes.some((n) => n.id === anchorId)) {
          showToast(
            "error",
            "Шаг не принят: продукта, от которого он строился, больше нет на полотне",
          );
        }
        // Обобщённое описание шага продукта-якоря (markdown) — прокинем на
        // создаваемую transformation-ноду (см. stepToFlow / карточка преобразования).
        const anchorAggregatedText =
          sourcesByNodeId[sourcesKey(nodeId, direction)]
            ?.stepAggregatedText ?? null;
        const accepted = await publishGraphBuild(
          sKey,
          acceptPendingStep({
            sessionKey: sKey,
            selectedContinueProductNodeId,
            filteredStep,
            anchorAggregatedText,
          }),
        );
        if (!accepted) return false;
        dispatch(resetStepBuild({ nodeId: nodeId, direction }));
        // stepAggregatedText НЕ чистим: после построения основного пути
        // альтернативы должны остаться видимыми, и useEffect пересоздаст
        // alt-ноды по сохранённому тексту с переиспользованием их позиций.
        return true;
      },
    [dispatch, publishGraphBuild, readOnly, sourcesByNodeId, stepChainSessions, data.nodes],
  );

  // Активные запросы поиска источников — по ключу продукт+направление.
  // Нужны, чтобы прервать долгий поиск: dispatch(thunk) возвращает промис
  // с методом abort().
  const stepSourcesRequestsRef = useRef<
    Record<string, { abort: (reason?: string) => void } & Promise<unknown>>
  >({});

  const handleCancelStepSources = useCallback(
    (direction: BuildDirection, nodeId: string | null) => () => {
      if (!nodeId) return;
      const runKey = sourcesKey(nodeId, direction);
      const running = stepSourcesRequestsRef.current[runKey];
      if (!running) return;
      running.abort("cancelled-by-user");
      delete stepSourcesRequestsRef.current[runKey];
      clearGraphBuild(stepSessionKey(nodeId, direction));
    },
    [clearGraphBuild],
  );

  const handleFetchStepSourcesV2 = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined, signal?: AbortSignal) =>
      (opts?: {
        customSystemPrompt?: string;
        maxItems?: number;
        allowedDomains?: string[];
        provider?: string;
        model?: string;
      }) => {
      if (!nodeId || signal?.aborted) return;
      ensureStepSession(direction, nodeId);
      const sKey = stepSessionKey(nodeId, direction);
      const productName = String(node?.data?.label || "").trim();
      if (!productName) return;

      dispatch(
        setStepChainContinueProduct({
          sessionKey: sKey,
          productNodeId: nodeId,
        }),
      );

      const existingSources =
        sourcesPool[poolKey(productName, direction)]?.sources ?? [];

      const run = beginGraphBuild(sKey, nodeId, "step", "sources", direction);
      const running = dispatch(
        fetchStepSourcesV2({
          claim: run?.ready,
          review: run ? result => reportGraphBuild(run, "review", result) : undefined,
          publishSources: submitLiveEdit,
          nodeId: nodeId,
          productName,
          direction,
          ...(existingSources.length ? { existingSources } : {}),
          ...(opts?.customSystemPrompt ? { customSystemPrompt: opts.customSystemPrompt } : {}),
          ...(opts?.maxItems ? { maxItems: opts.maxItems } : {}),
          ...(opts?.allowedDomains?.length
            ? { allowedDomains: opts.allowedDomains }
            : {}),
          ...(opts?.provider ? { provider: opts.provider } : {}),
          ...(opts?.model ? { model: opts.model } : {}),
        }, { signal }),
      );

      // Держим ссылку на запрос, чтобы его можно было прервать кнопкой.
      // Ключ по продукту+направлению: параллельные поиски не мешают друг другу.
      const runKey = sourcesKey(nodeId, direction);
      if (run) run.abort = running.abort;
      stepSourcesRequestsRef.current[runKey] = running;
      void running.then((result) => {
        if (stepSourcesRequestsRef.current[runKey] === running) {
          delete stepSourcesRequestsRef.current[runKey];
        }
        if (run && fetchStepSourcesV2.rejected.match(result)) reportGraphBuild(run, result.meta.aborted ? "clear" : "error");
      });
    },
    [
      dispatch,
      ensureStepSession,
      sourcesPool,
      submitLiveEdit,
      beginGraphBuild,
      reportGraphBuild,
    ],
  );

  const aggregateBranches = useRef(new Map<string, string>());
  useEffect(() => { aggregateBranches.current.clear(); }, [loadSeq]);
  const handleAggregateStepSources = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined, signal?: AbortSignal) =>
      (
        customSystemPrompt?: string,
        customUserPrompt?: string,
        selectedSources?: TechnologySource[],
        provider?: string,
        model?: string,
      ) => {
      if (!nodeId || signal?.aborted) return;
      const sKey = stepSessionKey(nodeId, direction);
      const productName = String(node?.data?.label || "").trim();
      if (!productName) return;

      dispatch(
        setStepChainContinueProduct({
          sessionKey: sKey,
          productNodeId: nodeId,
        }),
      );

      // Отмеченное чекбоксами подмножество (3.1) имеет приоритет над полным пулом.
      const rawSources =
        selectedSources && selectedSources.length
          ? selectedSources
          : (sourcesPool[poolKey(productName, direction)]?.sources ?? []);
      if (!rawSources.length) return;
      // В пуле из сейва/автосейва лежат только title+url — содержимое
      // подтягиваем из узлов, иначе сервер отвергнет обобщение как «нет ни
      // одного technology_description».
      const poolSources = enrichSourcesFromNodes(rawSources, data.nodes);

      // Цепочка вокруг продукта, а не его описание: описание модель
      // принимала за цепочку и называла им раскрываемый продукт.
      const existingChain = buildStepChainContext(
        nodeId,
        data.nodes,
        data.edges,
        direction,
      );

      aggregateBranches.current.set(sourcesKey(nodeId, direction), branchKey(data, nodeId, direction));
      const run = beginGraphBuild(sKey, nodeId, "step", "aggregate", direction);
      const running = dispatch(
        aggregateStepSources({
          claim: run?.ready,
          review: run ? result => reportGraphBuild(run, "review", result) : undefined,
          nodeId: nodeId,
          productName,
          direction,
          sources: poolSources,
          existingChain,
          ...(customSystemPrompt ? { customSystemPrompt } : {}),
          ...(customUserPrompt ? { customUserPrompt } : {}),
          ...(provider ? { provider } : {}),
          ...(model ? { model } : {}),
        }, { signal }),
      );
      if (run) run.abort = running.abort;
      void running.then((result) => {
        if (run && aggregateStepSources.rejected.match(result)) reportGraphBuild(run, result.meta.aborted ? "clear" : "error");
      });
    },
    [
      dispatch,
      sourcesPool,
      data.nodes,
      data.edges,
      beginGraphBuild,
      reportGraphBuild,
    ],
  );

  // Ручное добавление источника (3.2): пишем и в пул (единый для step-потока и
  // бейджей; addSourcesToPool сам разрулит seq/originProduct — пул становится
  // «своим»), и в node.data.sourcesUp/Down (отображение full-chain потока).
  // Возвращает текст ошибки или null при успехе.
  const handleAddManualSource = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined) =>
      (src: { title: string; url: string; description?: string }): string | null => {
        if (!nodeId || !node) return "Узел не выбран";
        const productName = String(node.data?.label || "").trim();
        if (!productName) return "У узла нет названия";

        const parsed = normalizeSourceUrl(src.url);
        if (!parsed.url) {
          return parsed.error ?? "Укажите ссылку или название сайта";
        }
        const url = parsed.url;
        const title = src.title.trim() || parsed.title || url;

        const dirField = direction === "up" ? "sourcesUp" : "sourcesDown";
        const nodeSources =
          (node.data?.[dirField] as TechnologySource[] | undefined) ?? [];
        const poolSources =
          sourcesPool[poolKey(productName, direction)]?.sources ?? [];
        // Объединяем оба хранилища (могли разойтись), дедуп по адресу.
        const merged: TechnologySource[] = [];
        const seen = new Set<string>();
        for (const s of [...poolSources, ...nodeSources]) {
          const key = sourceUrlKey(String(s.url || ""));
          if (!key || seen.has(key)) continue;
          seen.add(key);
          merged.push(s);
        }

        // Источник хранится в двух местах: в узле и в общем пуле продукта. Они
        // расходятся — например, поиск заново переписал список узла, — и тогда
        // повторный ввод той же ссылки упирался в «уже есть», хотя в списке её
        // не было. Отказываем только если ссылка видна там, куда человек
        // смотрит; в остальных случаях просто возвращаем её на место.
        const key = sourceUrlKey(url);
        const inNode = nodeSources.some(
          (s) => sourceUrlKey(String(s.url || "")) === key,
        );
        if (inNode) return "Этот источник уже в списке";
        if (seen.has(key)) {
          dispatch(
            updateNodeData({
              nodeId: nodeId,
              data: { [dirField]: merged },
            }),
          );
          dispatch(
            addSourcesToPool({ productName, direction, sources: merged }),
          );
          return null;
        }

        const manual: TechnologySource = {
          title,
          url,
          access_hint: "",
          technology_description: src.description?.trim() ?? "",
          inputs_outputs_hint: [],
          evidence_snippets: [],
          // Пометка переживает поиск: fetchSources переносит ручные источники
          // в новый набор, иначе они пропадали из списка узла.
          isManual: true,
        };
        const next = [...merged, manual];

        dispatch(addSourcesToPool({ productName, direction, sources: next }));
        dispatch(
          updateNodeData({
            nodeId: nodeId,
            data: { [dirField]: next },
          }),
        );
        return null;
      },
    [dispatch, sourcesPool],
  );

  const alternativeWrites = useRef(new Map<string, Promise<boolean>>());
  const syncStepAlternatives = useCallback((nodeId: string, direction: BuildDirection,
    alternatives: Parameters<typeof createStepAlternativeNodes>[0]["alternatives"]) => {
    if (readOnly) return;
    const action = alternatives.length ? createStepAlternativeNodes({ nodeId, direction, alternatives })
      : removeStepAlternativeNodes({ nodeId, direction });
    if (!submitLiveEdit) { dispatch(action); return; }
    const key = sourcesKey(nodeId, direction);
    const opened = store.getState();
    const prefix = `step::${nodeId}::${direction}::alt::`;
    const write = (alternativeWrites.current.get(key) ?? Promise.resolve()).then(async () => {
      const current = store.getState();
      const version = current.savedGraphs.openedGraphVersion;
      if (current.graph.loadSeq !== opened.graph.loadSeq || current.savedGraphs.openedGraphId !== opened.savedGraphs.openedGraphId ||
          version == null || !current.graph.data.nodes.some(({ id }) => id === nodeId)) return false;
      const next = graphReducer(current.graph, action);
      const list = (nodes: CustomNode[]) => nodes.filter(({ id }) => id.startsWith(prefix)).map(({ id, data, position }) => ({
        index: Number(id.slice(prefix.length)), label: String(data.label ?? ""), description: String(data.description ?? ""), position,
      }));
      const updated = list(next.data.nodes);
      if (JSON.stringify(updated) === JSON.stringify(list(current.graph.data.nodes))) return true;
      const saved = await submitLiveEdit({ kind: "replace_step_alternatives", anchorId: nodeId, direction, baseVersion: version, alternatives: updated });
      if (saved) aggregateBranches.current.set(key, branchKey(next.data, nodeId, direction));
      return saved;
    }).catch(() => {
      showToast("error", "Не удалось обновить альтернативы общего графа.");
      return false;
    });
    alternativeWrites.current.set(key, write);
    void write.finally(() => {
      if (alternativeWrites.current.get(key) === write) alternativeWrites.current.delete(key);
    });
  }, [dispatch, readOnly, store, submitLiveEdit]);

  const handleBuildStep = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined, signal?: AbortSignal) =>
    async (
      customText?: string,
      customSystemPrompt?: string,
      provider?: string,
      model?: string,
    ) => {
      if (!nodeId || signal?.aborted) return;
      ensureStepSession(direction, nodeId);
      const sKey = stepSessionKey(nodeId, direction);
      const productName = String(node?.data?.label || "").trim();
      if (!productName) return;

      dispatch(
        setStepChainContinueProduct({
          sessionKey: sKey,
          productNodeId: nodeId,
        }),
      );

      const sliceKey = sourcesKey(nodeId, direction);
      const sliceState = sourcesByNodeId[sliceKey];
      const aggregated =
        customText ?? sliceState?.stepAggregatedText ?? "";
      if (!aggregated) return;

      const poolSources =
        sourcesPool[poolKey(productName, direction)]?.sources ?? [];

      const canvas = store.getState().graph.loadSeq;
      // The hidden wizard starts from a child effect. Let Flow register the
      // alternatives from the same render before capturing the build version.
      await Promise.resolve();
      if (await alternativeWrites.current.get(sliceKey) === false) {
        if (signal && getAutoStepSnapshot()?.signal === signal) {
          finishAutoStep({ status: "failed", error: "Не удалось сохранить альтернативы. Проверьте ветку." });
        }
        return;
      }
      const current = store.getState();
      if (signal?.aborted || canvas !== current.graph.loadSeq || current.sources.byNodeId[sliceKey]?.stepBuildStatus === "loading" ||
          !current.graph.data.nodes.some(({ id }) => id === nodeId)) return;
      const original = aggregateBranches.current.get(sliceKey);
      if (current.savedGraphs.openedLiveSync && ((original && original !== branchKey(current.graph.data, nodeId, direction)) ||
          matchesAlternative(current.graph.data, nodeId, direction, aggregated))) {
        const error = "Ветка изменилась или этот вариант уже есть на графе. Откройте альтернативу на полотне или повторите обобщение.";
        showToast("error", error);
        if (signal && getAutoStepSnapshot()?.signal === signal) finishAutoStep({ status: "failed", error });
        return;
      }
      const run = beginGraphBuild(sKey, nodeId, "step", "building", direction);
      const running = dispatch(
        buildStep({
          claim: run?.ready,
          review: run ? result => reportGraphBuild(run, "review", result) : undefined,
          sessionKey: sKey,
          nodeId: nodeId,
          productName,
          direction,
          techText: aggregated,
          existingSources: poolSources.length ? poolSources : undefined,
          ...(customSystemPrompt ? { customSystemPrompt } : {}),
          ...(provider ? { provider } : {}),
          ...(model ? { model } : {}),
        }, { signal }),
      );
      if (run) run.abort = running.abort;
      void running.then((result) => {
        if (run && buildStep.rejected.match(result)) reportGraphBuild(run, result.meta.aborted ? "clear" : "error");
      });
    },
    [
      dispatch,
      sourcesByNodeId,
      sourcesPool,
      ensureStepSession,
      beginGraphBuild,
      reportGraphBuild,
      store,
    ],
  );

  // Достаточный ребёнок: источники унаследованы от родителя → обобщаем их и
  // СРАЗУ строим шаг (без ручного поиска/обобщения). Решение «достаточно»
  // принято на build родителя; запрос на обобщение идёт только сейчас.
  // Тексты обобщений, по которым альтернативы уже разложены (см. эффект ниже).
  const altTextSeen = useRef(new Map<string, string>());

  const handleClearStepState = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined) => () => {
      if (!nodeId) return;
      clearGraphBuild(stepSessionKey(nodeId, direction));
      dispatch(clearStepState({ nodeId: nodeId, direction }));
      syncStepAlternatives(nodeId, direction, []);
      altTextSeen.current.delete(sourcesKey(nodeId, direction));
      // «Начать заново» — значит и найденные источники шага забыть. Раньше они
      // оставались, мастер стоял на том же экране с тем же списком, и кнопка
      // выглядела неработающей. Найденное моделью сохранено в базе сервера:
      // вернуть его можно кнопкой «К источникам из базы».
      const productName = String(node?.data?.label ?? "").trim();
      if (productName) dispatch(clearSourcesPool({ productName, direction }));
    },
    [clearGraphBuild, dispatch, syncStepAlternatives],
  );

  // ─── Create / remove step alternative nodes when aggregate text changes ───
  // Только когда текст обобщения новый (пришёл ответ или его поправили), а не
  // при каждом выборе узла. Раньше выбор продукта раскладывал альтернативы
  // обоих направлений заново: при построении «вверх» под продуктом вставали
  // альтернативы его давнего обобщения «вниз», и удалённые с полотна
  // альтернативы возвращались.
  // Узлы — выбранный и узел автопилота чата: его скрытый мастер обобщает,
  // пока человек смотрит другие узлы, и альтернативы должны встать у него.
  const autoNodeId = autoNode?.id ?? null;
  useEffect(() => {
    for (const nodeId of new Set([selectedNodeId, autoNodeId])) {
    if (!nodeId) continue;
    for (const direction of ["up", "down"] as const) {
      const sKey = sourcesKey(nodeId, direction);
      const sliceState = sourcesByNodeId[sKey];
      const text = sliceState?.stepAggregatedText;
      if (!text) {
        // Нет обобщения (например, свежий поиск источников после цикла) —
        // alt-ноды НЕ трогаем: при цикле основной вариант не строится, и
        // альтернативы — единственный способ продолжить (задача №4). Удаление
        // только явное: «Начать заново» (handleClearStepState) или замена новым
        // обобщением. Следующее обобщение, даже слово в слово такое же,
        // разложим заново.
        altTextSeen.current.delete(sKey);
        continue;
      }
      if (altTextSeen.current.get(sKey) === text) continue;
      altTextSeen.current.set(sKey, text);
      // Схлопываем дубли вариантов: модель иногда возвращает 2 одинаковых по
      // сути альтернативы (тот же набор прекурсоров/продуктов) — оставляем одну.
      const alts = dedupeAlternatives(parseAlternatives(text));
      const original = aggregateBranches.current.get(sKey);
      const canvas = store.getState().graph.data;
      if (submitLiveEdit && ((original && original !== branchKey(canvas, nodeId, direction)) ||
          matchesAlternative(canvas, nodeId, direction, text))) {
        showToast("info", "Существующие альтернативы сохранены. Проверьте варианты на полотне.");
        continue;
      }
      syncStepAlternatives(nodeId, direction, alts.slice(1));
    }
    }
  }, [
    selectedNodeId,
    autoNodeId,
    sourcesByNodeId,
    syncStepAlternatives, store, submitLiveEdit,
  ]);

  // ─── Build DirectionTabProps for each direction ───
  const buildDirectionTab = useCallback(
    (direction: BuildDirection, nodeId: string | null, node: Node | undefined, signal?: AbortSignal): DirectionTabProps => {
      if (!nodeId || !node) {
        return {
          direction,
          sources: [],
        };
      }

      const sKey = sourcesKey(nodeId, direction);
      const sliceState = sourcesByNodeId[sKey];
      const session = chainSessions[sKey];

      // sources from node.data per-direction
      const nodeSources =
        direction === "up"
          ? (node.data?.sourcesUp as TechnologySource[])
          : (node.data?.sourcesDown as TechnologySource[]);

      const effectiveSources: TechnologySource[] =
        nodeSources ?? sliceState?.sources ?? [];

      const hasSources = effectiveSources.length > 0;

      const aggField = direction === "up" ? "sourcesAggregatedUp" : "sourcesAggregatedDown";
      const descField = direction === "up" ? "upDescription" : "downDescription";
      const hasAggregated =
        Boolean(node.data?.[aggField]) ||
        sliceState?.aggregateStatus === "succeeded";

      const chainReady = !!session?.rawChain;
      const chainUiEnabled = !!chainReady;
      const isActiveChainRoot =
        chainUiEnabled && nodeId === nodeId; // root is always the selected node for this session

      const queueLen = chainReady
        ? Math.max(
            0,
            (session.totalSteps ?? 0) - (session.expandedPids?.length ?? 0),
          )
        : 0;
      const queuePid: string | null = chainReady
        ? (session.queue?.[0]?.pid ?? null)
        : null;

      const canInitChainHere =
        hasSources && hasAggregated && (!chainReady || !isActiveChainRoot);

      const chainLoadingForNode =
        (chainBuild?.status === "loading" &&
          chainBuild?.nodeId === nodeId &&
          chainBuild?.direction === direction) ||
        session?.chainStatus === "loading";

      const chainErrorForNode =
        (chainBuild?.status === "failed" &&
          chainBuild?.nodeId === nodeId &&
          chainBuild?.direction === direction
          ? chainBuild?.error
          : null) ||
        (session?.chainStatus === "failed" ? session?.chainError : null);

      const initChainLabel =
        chainReady && !isActiveChainRoot
          ? "Продолжить граф: цепочка от этого продукта"
          : "Получить цепочку (chain)";

      // step-by-step chain
      const sKeyStep = stepSessionKey(nodeId, direction);
      const stepSession = stepChainSessions[sKeyStep];

      const lastStep =
        stepSession?.steps.length
          ? stepSession.steps[stepSession.steps.length - 1]
          : null;

      // Продолжать можно только от продуктов дальней стороны: второе сырьё и
      // попутный продукт шага (sideProductNodeIds) — не продолжение цепочки.
      const continueIds = lastStep
        ? [
            ...lastStep.newProductNodeIds,
            ...lastStep.mergedProductNodeIds,
          ].filter((id) => !lastStep.sideProductNodeIds?.includes(id))
        : [];
      const branchOptions =
        continueIds.length > 1
          ? continueIds.map((id) => ({
              nodeId: id,
              label:
                data.nodes.find((n) => n.id === id)?.data?.label || id,
            }))
          : undefined;

      const baseResult: DirectionTabProps = {
        direction,
        onFindSources: handleFindSources(direction, nodeId, node),
        sourcesLoading: sliceState?.status === "loading",
        sourcesError: sliceState?.error ?? null,
        sources: effectiveSources,

        onAggregateSources: handleAggregateSources(direction, nodeId, node),
        onAddManualSource: handleAddManualSource(direction, nodeId, node),
        aggregateLoading: sliceState?.aggregateStatus === "loading",
        aggregateError: sliceState?.aggregateError ?? null,
        hasAggregated,
        aggregatedDescription:
          (node.data?.[descField] as string) ??
          sliceState?.aggregatedDescription ??
          null,
        onChangeAggregatedDescription: (e) => {
          if (!nodeId) return;
          dispatch(
            updateNodeData({
              nodeId: nodeId,
              data: { [descField]: e.target.value },
            }),
          );
        },
        onChangeStepAggregatedText: (text) => {
          if (!nodeId) return;
          dispatch(
            setStepAggregatedText({
              nodeId: nodeId,
              direction,
              text,
            }),
          );
        },

        productName: String(node.data?.label || "").trim(),

        chainLoading: chainLoadingForNode,
        chainError: chainErrorForNode,
        chainReady,
        chainUiEnabled,
        isActiveChainRoot,
        canInitChainHere,
        initChainLabel,
        onInitChain: handleInitChain(direction, nodeId, node),

        queueLen,
        chainPid: queuePid,
        onExpandNext: handleExpandNext(direction, nodeId),

        // Признак «это окно построения, а не вкладка карточки». Раньше здесь
        // жил выбор режима — «вся цепочка» или «по шагам»; режим остался один,
        // и от поля нужен только сам факт его наличия.
        isBuildContext: true,

        // --- step-by-step chain (session-level state) ---
        stepChainStatus: stepSession?.status ?? "idle",
        stepChainError: stepSession?.error ?? null,
        stepChainStepCount: stepSession?.steps.length ?? 0,

        stepChainCurrentProductLabel: String(node.data?.label || ""),
        stepChainCurrentProductNodeId: nodeId,
        stepChainInsufficientProducts:
          stepSession?.insufficientProducts ?? [],

        onAcceptStep: handleAcceptStep(direction, nodeId, signal),
        onRejectStep: () => {
          clearGraphBuild(sKeyStep);
          dispatch(rejectPendingStep(sKeyStep));
        },
        onForceStepPreview: () => {
          if (!signal?.aborted) dispatch(forceStepPreview(sKeyStep));
        },
        onUndoStep: () => dispatch(undoLastStep(sKeyStep)),

        pendingStep: stepSession?.pendingStep ?? null,
        pendingStepOutcome: stepSession?.pendingStep
          ? previewStepOutcome(stepSession.pendingStep, {
              anchorNodeId: stepSession.currentProductNodeId,
              direction,
              existingNodes: data.nodes,
              existingEdges: data.edges,
            })
          : null,
        // Продукт и его предки по построению: обобщение, ведущее только к
        // ним, — шаг назад по цепочке (см. stepLoopsBack).
        stepLineage: [
          String(node.data?.label || "").trim(),
          ...getAncestorProductLabels(nodeId, data.nodes, data.edges),
        ].filter(Boolean),

        stepChainBranchOptions: branchOptions,
        onSelectBranch: (nodeId: string) =>
          dispatch(
            setStepChainContinueProduct({
              sessionKey: sKeyStep,
              productNodeId: nodeId,
            }),
          ),

        // --- step v2 flow (sources from graph-level pool) ---
        // Always read pool for the panel's own product — panel actions target
        // the selected node, not the chain tip.
        stepSources: (() => {
          const lbl = String(node.data?.label ?? "");
          const poolSrcs = sourcesPool[poolKey(lbl, direction)]?.sources;
          // Fallback на резервное хранилище по nodeId (sourcesSlice) — на
          // случай рассинхрона ключа пула.
          return poolSrcs?.length ? poolSrcs : (sliceState?.sources ?? []);
        })(),
        stepSourcesOrigin: (() => {
          const lbl = String(node.data?.label ?? "");
          const entry = sourcesPool[poolKey(lbl, direction)];
          return entry?.originProduct &&
            poolKey(entry.originProduct, direction) !== poolKey(lbl, direction)
            ? entry.originProduct
            : null;
        })(),
        stepNeedsFreshSources:
          needsFreshSources[
            poolKey(String(node.data?.label ?? ""), direction)
          ] ?? null,
        stepSourcesStatus: sliceState?.stepSourcesStatus ?? "idle",
        stepSourcesError: sliceState?.stepSourcesError ?? null,
        stepSourcesExhausted: sliceState?.stepSourcesExhausted ?? false,
        stepSourcesDropped: sliceState?.stepSourcesDropped ?? [],

        stepAggregatedText: sliceState?.stepAggregatedText ?? null,
        stepAggregateStatus: sliceState?.stepAggregateStatus ?? "idle",
        stepAggregateError: sliceState?.stepAggregateError ?? null,
        stepNeedsSources: sliceState?.stepNeedsSources ?? false,
        stepInsufficientProducts: sliceState?.stepInsufficientProducts ?? [],

        stepBuildResult: sliceState?.stepBuildResult ?? null,
        stepBuildStatus: sliceState?.stepBuildStatus ?? "idle",
        stepBuildError: sliceState?.stepBuildError ?? null,
        stepBuiltFromAggregate: sliceState?.stepBuiltFromAggregate ?? false,

        onFetchStepSources: handleFetchStepSourcesV2(direction, nodeId, node, signal),
        onCancelStepSources: handleCancelStepSources(direction, nodeId),
        onMergeBaseSources: (baseSources: TechnologySource[]) => {
          if (signal?.aborted) return;
          const productName = String(node.data?.label ?? "").trim();
          if (!productName) return;
          dispatch(
            mergeBaseSources({ productName, direction, sources: baseSources }),
          );
        },
        onAggregateStepSources: handleAggregateStepSources(direction, nodeId, node, signal),
        onBuildStep: handleBuildStep(direction, nodeId, node, signal),
        onClearStepState: handleClearStepState(direction, nodeId, node),
      };

      // ── Override for step alternative nodes ──
      const isStepAlt =
        node.data?.chainVariant === "alt" &&
        node.data?.stepAltDirection === direction;

      if (isStepAlt) {
        const rootNodeId = String(node.data?.chainRootNodeId || "");
        const rootNode = data.nodes.find((n) => n.id === rootNodeId);
        if (rootNode) {
          const rootProductName = String(rootNode.data?.label || "").trim();
          const rootSKey = sourcesKey(rootNodeId, direction);
          const rootSliceState = sourcesByNodeId[rootSKey];
          const rootStepSKey = stepSessionKey(rootNodeId, direction);
          const rootStepSession = stepChainSessions[rootStepSKey];
          const altDesc = String(node.data?.description || "");
          // У каждой альтернативы своё построение — статус и превью шага: их
          // строят несколько сразу. Источники и обобщение — продукта, общие;
          // принятый шаг уходит в историю продукта (отмена — там же).
          const altNodeId = node.id;
          const altSliceState =
            sourcesByNodeId[sourcesKey(altNodeId, direction)];
          const altStepSKey = `alt::${altNodeId}::${direction}`;
          const altStepSession = stepChainSessions[altStepSKey];

          baseResult.isAlternativeNode = true;
          baseResult.altDescription = altDesc;
          baseResult.stepChainCurrentProductLabel = rootProductName;

          baseResult.stepSources =
            sourcesPool[poolKey(rootProductName, direction)]?.sources ?? [];
          baseResult.stepSourcesStatus =
            rootSliceState?.stepSourcesStatus ?? "idle";
          baseResult.stepAggregatedText =
            rootSliceState?.stepAggregatedText ?? null;
          baseResult.stepAggregateStatus =
            rootSliceState?.stepAggregateStatus ?? "idle";
          baseResult.stepBuildStatus =
            altSliceState?.stepBuildStatus ?? "idle";
          baseResult.stepBuildError =
            altSliceState?.stepBuildError ?? null;
          baseResult.pendingStep =
            altStepSession?.pendingStep ?? null;
          baseResult.pendingStepOutcome = altStepSession?.pendingStep
            ? previewStepOutcome(altStepSession.pendingStep, {
                anchorNodeId: rootNodeId,
                direction,
                existingNodes: data.nodes,
                existingEdges: data.edges,
              })
            : null;
          baseResult.stepChainStepCount =
            rootStepSession?.steps.length ?? 0;
          baseResult.stepChainStatus =
            altStepSession?.status ?? "idle";

          baseResult.onBuildStep = (
            customText?: string,
            customSystemPrompt?: string,
            provider?: string,
            model?: string,
          ) => {
            if (signal?.aborted) return;
            // Текст, из которого строим (с правкой в окне, если была), —
            // он же ляжет во вкладку «Технологические маршруты» преобразования.
            const altText = customText || altDesc;
            altBuiltText.current.set(altNodeId, altText);
            // Сессия построения этой альтернативы: шаг — от продукта.
            dispatch(
              initStepChainSession({
                sessionKey: altStepSKey,
                direction,
                rootNodeId,
                currentProductNodeId: rootNodeId,
              }),
            );
            const poolSrcs =
              sourcesPool[poolKey(rootProductName, direction)]?.sources ?? [];
            const run = beginGraphBuild(altStepSKey, rootNodeId, "step", "building", direction, [altNodeId]);
            const running = dispatch(
              buildStep({
                sessionKey: altStepSKey,
                nodeId: rootNodeId,
                statusNodeId: altNodeId,
                productName: rootProductName,
                direction,
                techText: altText,
                existingSources: poolSrcs.length ? poolSrcs : undefined,
                ...(customSystemPrompt ? { customSystemPrompt } : {}),
                // Выбор провайдера/модели из панели: раньше override для
                // alt-нод обрезал эти аргументы, и построение альтернативы
                // всегда уходило на дефолтный провайдер.
                ...(provider ? { provider } : {}),
                ...(model ? { model } : {}),
              }, { signal }),
            );
            if (run) run.abort = running.abort;
            void running.then((result) => {
              if (run) reportGraphBuild(run, buildStep.fulfilled.match(result) ? "review" : result.meta.aborted ? "clear" : "error");
            });
          };

          baseResult.onAcceptStep = async (
            selectedContinueProductNodeId?: string,
            filteredStep?: import("./store/types").StepChainApiStep,
          ) => {
            if (signal?.aborted || readOnly) return false;
            const sKey = stepSessionKey(rootNodeId, direction);
            // Шаг принимается в сессию продукта — там история и отмена; у
            // продукта её может ещё не быть, если строили только альтернативы.
            if (!stepChainSessions[sKey]) {
              dispatch(
                initStepChainSession({
                  sessionKey: sKey,
                  direction,
                  rootNodeId,
                  currentProductNodeId: rootNodeId,
                }),
              );
            }
            // Ключ содержимого альтернативы. «Принятой» её пометит сам reducer
            // и ТОЛЬКО если шаг реально материализовался — при dead-end цикла
            // alt-нода должна остаться на полотне (задача №4). Ключ по
            // содержимому, а не индексу: индексы теряют смысл, когда alt-ноды
            // переживают пере-обобщение.
            const altAcceptKey = alternativeKey({
              fullDescription: altDesc,
              title: String(node?.data?.label ?? ""),
            });
            // Описание альтернативы — во вкладку «Технологические маршруты»
            // нового преобразования, как обобщение у обычного шага.
            const routeText = alternativeRouteText(
              String(node?.data?.label ?? ""),
              altBuiltText.current.get(altNodeId) ?? altDesc,
            );
            const accepted = await publishGraphBuild(
              altStepSKey,
              acceptPendingStep({
                sessionKey: sKey,
                pendingFrom: altStepSKey,
                selectedContinueProductNodeId,
                filteredStep,
                isAlternativeFirstStep: true,
                ...(altAcceptKey ? { altAcceptKey } : {}),
                ...(routeText ? { anchorAggregatedText: routeText } : {}),
              }),
            );
            if (!accepted) return false;
            dispatch(resetStepBuild({ nodeId: altNodeId, direction }));
            return true;
          };

          baseResult.onRejectStep = () => {
            clearGraphBuild(altStepSKey);
            dispatch(rejectPendingStep(altStepSKey));
            dispatch(resetStepBuild({ nodeId: altNodeId, direction }));
          };
          baseResult.onForceStepPreview = () => {
            if (!signal?.aborted) dispatch(forceStepPreview(altStepSKey));
          };
        }
      }

      return baseResult;
    },
    [
      sourcesByNodeId,
      chainSessions,
      chainBuild,
      sourcesPool,
      needsFreshSources,
      handleFindSources,
      handleAggregateSources,
      handleAddManualSource,
      handleInitChain,
      handleExpandNext,
      stepChainSessions,
      handleAcceptStep,
      handleFetchStepSourcesV2,
      handleCancelStepSources,
      handleAggregateStepSources,
      handleBuildStep,
      handleClearStepState,
      beginGraphBuild,
      reportGraphBuild,
      publishGraphBuild,
      clearGraphBuild,
      readOnly,
      data.nodes,
      data.edges,
      dispatch,
    ],
  );

  const downTab = useMemo(
    () => buildDirectionTab("down", selectedNodeId, selectedNode),
    [buildDirectionTab, selectedNodeId, selectedNode],
  );
  const upTab = useMemo(
    () => buildDirectionTab("up", selectedNodeId, selectedNode),
    [buildDirectionTab, selectedNodeId, selectedNode],
  );
  // Скрытый мастер автопилота — у своего узла, а не у выбранного: пока шаг
  // строится (минуты), человек смотрит граф и щёлкает по узлам, и щелчок
  // снимал задание («шаг остановлен», 20.11).
  const autoSignal = autoRun?.signal;
  const autoTabs = useMemo(() => {
    if (!autoNode) return null;
    return {
      down: buildDirectionTab("down", autoNode.id, autoNode, autoSignal),
      up: buildDirectionTab("up", autoNode.id, autoNode, autoSignal),
    };
  }, [autoNode, autoSignal, buildDirectionTab]);

  // Группы источников для таблицы: реальные из sourcesPool по всем продуктам.
  // Каждая группа = продукт×направление с пометкой наследования (inheritedFrom)
  // и дедупом источников по url.
  const sourceGroups = useMemo(() => {
    const labels = data.nodes
      .filter((n) => n.type === "product")
      .map((n) => String(n.data?.label ?? ""))
      .filter(Boolean);
    return collectSourceGroups(labels, sourcesPool, poolKey);
  }, [data.nodes, sourcesPool, poolKey]);

  // Продукт, чьи источники подсвечиваются при открытии таблицы из выбранной ноды.
  // Для продукта — он сам; для преобразования/альтернативы — продукт-якорь
  // (источник входящего ребра или chainRootNodeId).
  const sourcesCurrentProduct = useMemo(() => {
    if (!selectedNode) return "";
    if (selectedNode.type === "product")
      return String(selectedNode.data?.label ?? "");
    const incoming = data.edges.find((e) => e.target === selectedNode.id);
    const parent = incoming
      ? data.nodes.find(
          (n) => n.id === incoming.source && n.type === "product",
        )
      : undefined;
    if (parent) return String(parent.data?.label ?? "");
    const rootId = String(selectedNode.data?.chainRootNodeId ?? "");
    const root = rootId
      ? data.nodes.find((n) => n.id === rootId)
      : undefined;
    return root ? String(root.data?.label ?? "") : "";
  }, [selectedNode, data.edges, data.nodes]);

  const buildProductCard = useCallback(
    async (nodeId: string, options?: {
      customSystemPrompt?: string;
      selectedFields?: string[];
      useWebSearch?: boolean;
    }, signal?: AbortSignal) => {
      const node = nodesRef.current.find(({ id }) => id === nodeId);
      if (readOnly || !active || !node) throw new Error("Карточка недоступна для изменения.");
      const canvas = loadSeqRef.current;
      const baseVersion = store.getState().savedGraphs.openedGraphVersion;
      if (submitLiveEdit && !baseVersion) throw new Error("Дождитесь загрузки графа.");
      const expectedLabel = String(node.data?.label ?? "");
      const { data: result } = await dispatch(
        fetchProductCard({
          nodeId,
          loadSeq: canvas,
          publishLive: Boolean(submitLiveEdit),
          customSystemPrompt: options?.customSystemPrompt,
          selectedFields: options?.selectedFields,
          useWebSearch: options?.useWebSearch,
        }, { signal }),
      ).unwrap();
      if (loadSeqRef.current !== canvas) throw new Error("Граф сменился во время запроса.");
      if (!submitLiveEdit) return;
      const { productCard, card_kind } = result;
      const label = node.type === "transformation" ? technologyNameFromCard(productCard) : null;
      const saved = await submitLiveEdit({
        kind: "fill_card", nodeId, baseVersion: baseVersion!, expectedLabel, card: productCard, cardKind: card_kind,
        ...(label && { label }),
      });
      if (saved) return;
      const error = "Не удалось сохранить технологическое описание в общем графе.";
      if (loadSeqRef.current === canvas &&
          nodesRef.current.find(({ id }) => id === nodeId)?.data?.productCardStatus === "loading") {
        dispatch(updateNodeData({ nodeId, data: {
          productCardStatus: "failed",
          productCardError: error,
        }, silent: true }));
      }
      throw new Error(error);
    },
    [active, dispatch, readOnly, store, submitLiveEdit],
  );

  const handleBuildProductCard = useCallback((options?: Parameters<typeof buildProductCard>[1]) => {
    if (selectedNodeId) void buildProductCard(selectedNodeId, options).catch(() => undefined);
  }, [buildProductCard, selectedNodeId]);

  useEffect(() => {
    if (!active) return;
    const fillCard = (event: Event) => {
      const { detail } = event as CustomEvent<{ nodeId: string; signal: AbortSignal; result?: Promise<void> }>;
      detail.result = buildProductCard(detail.nodeId, undefined, detail.signal);
    };
    window.addEventListener(CHAT_FILL_CARD, fillCard);
    return () => window.removeEventListener(CHAT_FILL_CARD, fillCard);
  }, [active, buildProductCard]);

  // ─── Сохранение на сервер (боковая кнопка) ───
  // Та же логика, что у кнопки во вкладке «Сохранённые»: если открыт
  // сохранённый граф — модалка предложит обновить его или сохранить как новый.
  const {
    openedGraphId,
    openedGraphName,
    defaultName: saveDefaultName,
    copyDefaultName,
    saveNew: saveGraphAsNew,
    updateOpened: updateOpenedGraph,
  } = useSaveGraph();
  const filters = useGraphFilters(flowNodes, openedGraphId, loadSeq, active && !balanceOn && codesPick === null, [
    { label: "Только продукты", value: productsOnly, change: setProductsOnly, hidden: focusOn,
      hint: "Скрыть преобразования и соединить продукты напрямую" },
    { label: "Промышленные данные", value: industryData, change: setIndustryData,
      hint: "Показать число производителей по данным ГИСП" },
    { label: "Альтернативы", value: showAlternatives, change: setShowAlternatives, hidden: focusOn,
      hint: "Показать альтернативные пути производства" },
  ]);
  const visibleBookmarks = useMemo(() => filters.onlyBookmarks
    ? new Set(filters.filtered.map(n => n.id)) : null, [filters.onlyBookmarks, filters.filtered]);
  const displayedEdges = useMemo(() => visibleBookmarks
    ? flowEdges.filter(e => visibleBookmarks.has(e.source) && visibleBookmarks.has(e.target))
    : flowEdges, [flowEdges, visibleBookmarks]);
  useEffect(() => {
    if (!visibleBookmarks) return;
    const hiddenSelection = data.nodes.filter(n => n.selected && !visibleBookmarks.has(n.id));
    if (hiddenSelection.length) dispatch(onNodesChange(hiddenSelection.map(n => ({
      type: "select" as const, id: n.id, selected: false,
    }))));
  }, [visibleBookmarks, data.nodes, dispatch]);
  const [showSaveGraphModal, setShowSaveGraphModal] = useState(false);
  const [savingGraph, setSavingGraph] = useState(false);
  const [saveFlash, setSaveFlash] = useState(false);

  // Название графа в панели над холстом: имя сохранённого файла, иначе запрос,
  // которым граф создавали (он же — имя графа, созданного вручную).
  const graphDisplayName = openedGraphName || originalPrompt || "";
  // В режиме рамки протяжка левой кнопкой выделяет, а не панорамирует.
  const marqueeMode = canvasMode === "marquee" && !readOnly && !focusOn;
  const flashSaveButton = useCallback(() => {
    setSaveFlash(true);
    setTimeout(() => setSaveFlash(false), 1500);
  }, []);

  const handleSaveGraphAsNew = useCallback(
    async (name?: string) => {
      setSavingGraph(true);
      try {
        if (await saveGraphAsNew(name)) {
          setShowSaveGraphModal(false);
          flashSaveButton();
        }
      } finally {
        setSavingGraph(false);
      }
    },
    [saveGraphAsNew, flashSaveButton],
  );

  const handleUpdateOpenedGraph = useCallback(async () => {
    setSavingGraph(true);
    try {
      if (await updateOpenedGraph()) {
        setShowSaveGraphModal(false);
        flashSaveButton();
      }
    } finally {
      setSavingGraph(false);
    }
  }, [updateOpenedGraph, flashSaveButton]);

  // Граф сохранил кто-то другой: выбор — в окне конфликта (SaveConflictModal),
  // окно сохранения под ним только мешает.
  const saveConflict = useAppSelector((s) => s.savedGraphs.saveConflict);
  useEffect(() => {
    if (saveConflict) setShowSaveGraphModal(false);
  }, [saveConflict]);

  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [savingBeforeClear, setSavingBeforeClear] = useState(false);

  // Очистка необратима, поэтому при несохранённых правках сначала предлагаем
  // сохранить — тот же вопрос, что перед созданием и открытием графа.
  const clearIsLossy =
    data.nodes.length > 0 &&
    graphSignature(data.nodes, data.edges) !== savedSignature;

  const handleClearCanvas = useCallback(() => {
    clearCanvas(dispatch);
    setShowClearConfirm(false);
  }, [dispatch]);

  const handleSaveThenClear = useCallback(async () => {
    setSavingBeforeClear(true);
    const ok = openedGraphId
      ? await updateOpenedGraph()
      : await saveGraphAsNew(saveDefaultName);
    setSavingBeforeClear(false);
    if (!ok) return; // ошибку показал тост — остаёмся в вопросе
    handleClearCanvas();
  }, [
    openedGraphId,
    updateOpenedGraph,
    saveGraphAsNew,
    saveDefaultName,
    handleClearCanvas,
  ]);

  return (
    <div className={styles.container}>
      {/* Индикатор загрузки */}
      {isLoading && (
        <div className={styles.loadingOverlay}>
          <div className={styles.loadingSpinner}></div>
          <p>Создание графа...</p>
        </div>
      )}

      {/* Индикатор применения layout */}
      {isApplyingLayout && (
        <div className={styles.layoutOverlay}>
          <div className={styles.layoutSpinner}></div>
          <p>Применение layout...</p>
        </div>
      )}

      {/* Индикатор ошибки. Закрывается: без этого сообщение висело до
          следующего успешного построения, а начать его было неоткуда. */}
      {error && (
        <div className={styles.errorOverlay}>
          <p className={styles.errorText}>Ошибка: {error}</p>
          <button
            type="button"
            className={styles.errorDismiss}
            onClick={() => dispatch(clearGraphError())}
          >
            Закрыть
          </button>
        </div>
      )}

      {/* Панель над холстом. Обёртка нужна для замера высоты при подгонке
          камеры в фокус-режиме (см. fitFocusCamera). В просмотре по ссылке
          на ней остаются переключатели представления: они граф не меняют. */}
      <div
        ref={toolbarWrapRef}
        className={styles.toolbarWrap}
        // Чат открыт — чипы фильтров не заходят под его панель.
        style={
          chatOpen && chatAvailable
            ? ({ "--toolbar-right": "calc(var(--chat-right) + var(--w-panel) + var(--s-3))" } as React.CSSProperties)
            : undefined
        }
      >
        <GraphToolbar
          filters={filters.control}
          graphName={graphDisplayName}
          focusOn={focusOn}
          onToggleFocus={() => (focusOn ? exitFocusMode() : enterFocusMode())}
          focusScope={focusScope}
          onFocusScopeChange={setFocusScope}
          focusDepth={focusDepth}
          onFocusDepthChange={setFocusDepth}
          readOnly={sharedView}
        />
      </div>

      <ProductNavigation
        key={loadSeq}
        nodes={data.nodes}
        edges={data.edges}
        canvas={flowWrapRef}
        active={active && !chatOpen && !balanceOn && codesPick === null}
        current={focusState?.focusId ?? (isPanelOpen ? selectedNodeId : null)}
        bookmarks={bookmarkedIds}
        navigate={(id) => {
          if (focusOn) {
            saveChangesRef.current();
            setIsPanelOpen(false);
            focusOnNode(id);
          } else {
            handleFocusLinkedProduct(id);
          }
        }}
      />

      <CanvasTools
        mode={canvasMode}
        onModeChange={setCanvasMode}
        onSave={() => setShowSaveGraphModal(true)}
        canSave={viewerGraph || data.nodes.length > 0}
        saveCopyOnly={viewerGraph}
        onClear={() => setShowClearConfirm(true)}
        // В «Фокусе» граф правят, поэтому «Сохранить» есть; «Разложить» и
        // «Очистить» — про полный граф, которого на экране нет.
        canClear={data.nodes.length > 0 && !focusOn}
        onRelayout={() => void handleRelayout()}
        canRelayout={data.nodes.length > 0 && !focusOn}
        relayouting={isApplyingLayout}
        saveFlash={saveFlash}
        readOnly={readOnly}
        onDetermineCodes={() => {
          if (codesPick !== null) {
            setCodesPick(null);
            setCodesModal(false);
            return;
          }
          // Открытая карточка продукта — уже выбран: чаще всего коды нужны ему.
          const open = selectedNodeId ? data.nodes.find((n) => n.id === selectedNodeId) : undefined;
          setCodesPick(open?.type === "product" ? [open.id] : []);
          setContextMenu(null);
        }}
        codesActive={codesPick !== null}
        canDetermineCodes={data.nodes.some((n) => n.type === "product")}
        onChat={chatAvailable ? () => setChatOpen((v) => !v) : undefined}
        chatOpen={chatOpen}
      />

      <ReactFlow
        ref={flowWrapRef}
        className={[chainSet ? "chain-hover" : "", codesPick !== null ? "codes-pick" : ""].filter(Boolean).join(" ") || undefined}
        nodes={filters.filtered}
        edges={displayedEdges}
        onMoveStart={onMoveStart}
        onMoveEnd={onMoveEnd}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={canEditNodes ? handleConnect : undefined}
        onConnectEnd={canEditNodes ? onConnectEnd : undefined}
        onNodeClick={onNodeClick}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        onNodeContextMenu={canEditNodes ? onNodeContextMenu : undefined}
        onEdgeContextMenu={structureLocked ? undefined : onEdgeContextMenu}
        onPaneClick={onPaneClick}
        onPaneContextMenu={canEditNodes ? onPaneContextMenu : undefined}
        nodesConnectable={canEditNodes}
        // В фокус-режиме позиции задаёт раскладка окрестности — двигать нечего;
        // в режиме «рука» узлы тоже неподвижны, тянется только холст.
        nodesDraggable={!pilotReadOnly && !focusOn && canvasMode !== "pan"}
        connectionLineType={ConnectionLineType.Straight}
        snapToGrid
        // Режим указателя из правого рельса: «рамка» отдаёт протяжку левой
        // кнопкой выделению, остальные два — панорамированию. Shift+протяжка
        // и Ctrl/Cmd+клик работают в любом режиме, как раньше.
        selectionKeyCode={readOnly || focusOn ? null : "Shift"}
        multiSelectionKeyCode={readOnly || focusOn ? null : ["Meta", "Control"]}
        selectionOnDrag={marqueeMode}
        panOnDrag={!marqueeMode}
        onReconnect={structureLocked ? undefined : handleReconnect}
        onReconnectStart={structureLocked ? undefined : onReconnectStart}
        onReconnectEnd={structureLocked ? undefined : onReconnectEnd}
        // Удаление обрабатываем сами (через подтверждение), отключаем нативное.
        deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
        nodeTypes={nodeTypes}
        edgeTypes={EDGE_TYPES}
        edgesFocusable={false}
        nodesFocusable={false}
        minZoom={0.1}
        maxZoom={2}
        defaultEdgeOptions={{
          // sourceHandle/targetHandle тут не задаём: DefaultEdgeOptions их не
          // поддерживает (Omit в типах @xyflow), библиотека их игнорировала;
          // хэндлы рёбрам назначает normalizeEdges/applyHandlesByGeometry.
          type: "straight",
        }}
      >
        {/* Цвет точек — литералом: var() в SVG-атрибуте не раскрывается,
            токен здесь применим только к CSS-свойству фона. */}
        <Background
          gap={22}
          size={1.4}
          color="#c4dcf2"
          style={{ background: "var(--c-canvas)" }}
        />
        {active && remoteCursors && <RemoteCursors {...remoteCursors} focusOn={focusOn} selectedNodeId={isPanelOpen ? selectedNodeId : null} />}
      </ReactFlow>

      {/* Мини-карта — своя, а не штатная: она следит за камерой и показывает
          окрестность кадра, иначе на больших графах узлы неразличимы.
          Живёт вне <ReactFlow>, чтобы её клики не доходили до полотна. */}
      {data.nodes.length > 0 && <CanvasMinimap nodes={filters.onlyBookmarks ? filters.filtered : baseFlowNodes} />}
      {chatOpen && chatAvailable && (
        <ChatPanel onClose={closeChat} selectedNodeId={selectedNodeId} readOnly={readOnly || (pilotGraph && !submitLiveEdit)} submitLiveEdit={submitLiveEdit} />
      )}
      {codesPick !== null && !codesModal && (
        <CodesPickBar
          picked={codesPicked.map((p) => ({ id: p.id, label: p.label }))}
          onRemove={(id) => setCodesPick((prev) => prev?.filter((x) => x !== id) ?? prev)}
          onClear={() => setCodesPick([])}
          onContinue={() => setCodesModal(true)}
          onClose={() => setCodesPick(null)}
        />
      )}
      {codesPick !== null && codesModal && (
        <div hidden={codesHidden} aria-hidden={codesHidden || undefined}>
        <ProductCodesModal
          products={codesPicked}
          onRemove={(id) => setCodesPick((prev) => prev?.filter((x) => x !== id) ?? prev)}
          onChangeSelection={() => setCodesModal(false)}
          onClose={() => {
            setCodesModal(false);
            setCodesPick(null);
            setCodesHidden(false);
          }}
          autoStart={codesHidden}
          signal={codesHidden ? codesSignal.current : undefined}
          onDone={(summary) => {
            const done = codesDoneRef.current;
            codesDoneRef.current = null;
            // Скрытое окно автопилота закрывается само: итог уже в чате.
            if (codesHidden) {
              setCodesModal(false);
              setCodesPick(null);
              setCodesHidden(false);
            }
            done?.(summary);
          }}
        />
        </div>
      )}
      <SaveGraphModal
        isOpen={showSaveGraphModal && (!readOnly || viewerGraph)}
        onClose={() => setShowSaveGraphModal(false)}
        onSave={handleSaveGraphAsNew}
        defaultName={viewerGraph ? copyDefaultName : saveDefaultName}
        title={viewerGraph ? "Сохранить копию в «Мои графы»" : undefined}
        confirmLabel={viewerGraph ? "Сохранить копию" : undefined}
        onUpdate={openedGraphId && !readOnly ? handleUpdateOpenedGraph : undefined}
        openedName={openedGraphName}
        saving={savingGraph}
      />
      {connectMenu &&
        (() => {
          const from = flowNodes.find((n) => n.id === connectMenu.fromId);
          if (!from) return null;
          const shownEdges = productsOnly ? flowEdges : data.edges;
          const linked = new Set(
            shownEdges.flatMap((e) =>
              e.source === from.id ? [e.target] : e.target === from.id ? [e.source] : [],
            ),
          );
          const candidates = flowNodes.filter(
            (n) =>
              (n.type === "product" || n.type === "transformation") &&
              n.data?.chainVariant !== "alt",
          );
          return (
            <ConnectDropMenu
              x={connectMenu.x}
              y={connectMenu.y}
              from={from as CustomNode}
              direction={connectMenu.direction}
              nodes={candidates as CustomNode[]}
              linked={linked}
              productsOnly={productsOnly}
              onPick={(id) => connectFromMenu(id, false)}
              onCreate={createFromMenu}
              onClose={() => setConnectMenu(null)}
            />
          );
        })()}
      {paneMenu && (
        <PaneContextMenu
          x={paneMenu.x}
          y={paneMenu.y}
          onAdd={handleAddNodeAt}
          productsOnly={productsOnly}
          onClose={() => setPaneMenu(null)}
        />
      )}
      {edgeMenu &&
        (() => {
          const edge = data.edges.find((e) => e.id === edgeMenu.edgeId);
          if (!edge) return null;
          const labelOf = (id: string) =>
            String(data.nodes.find((n) => n.id === id)?.data?.label ?? "") || "узел";
          return (
            <EdgeContextMenu
              x={edgeMenu.x}
              y={edgeMenu.y}
              sourceLabel={labelOf(edge.source)}
              targetLabel={labelOf(edge.target)}
              onDelete={handleEdgeMenuDelete}
              onClose={() => setEdgeMenu(null)}
            />
          );
        })()}
      {contextMenu && (
        <NodeContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onDelete={handleContextDelete}
          selectedCount={selectedNodes.length}
          isBookmarked={bookmarkedIds.has(contextMenu.nodeId)}
          onToggleBookmark={
            // Альтернатива живёт внутри шага — отмечать её закладкой незачем.
            data.nodes.find((n) => n.id === contextMenu.nodeId)?.data
              ?.chainVariant === "alt"
              ? undefined
              : handleToggleBookmark
          }
          onMaterialBalance={(() => {
            // Баланс считается у преобразования со входом и выходом;
            // альтернатива висит на одном продукте — ей нечего считать.
            const node = data.nodes.find((n) => n.id === contextMenu.nodeId);
            if (node?.type !== "transformation" || node.data?.chainVariant === "alt") {
              return undefined;
            }
            return () => {
              dispatch(setBalanceMode(true));
              dispatch(pickBalanceTransformation(node.id));
              setContextMenu(null);
              openBalancePanel();
            };
          })()}
          onClose={() => setContextMenu(null)}
        />
      )}
      {active && reviewTask?.direction && closeReview && reportBuildActivity && openedGraphId && (
        <StepReview key={reviewTask.taskId} task={reviewTask} graphId={openedGraphId}
          me={remoteCursors?.currentUserId} participants={remoteCursors?.participants ?? []} close={closeReview}
          sources={sourcesPool[poolKey(String(data.nodes.find(n => n.id === reviewTask.nodeId)?.data.label ?? ""), reviewTask.direction)]?.sources ?? []}
          cancel={async () => {
            const { nodeId, direction, taskId } = reviewTask;
            if (!direction) return false;
            const ok = await reportBuildActivity({ taskId, nodeId, direction, kind: "step", shared: true, stage: "clear" });
            if (ok && store.getState().graph.loadSeq === loadSeq) dispatch(clearStepState({ nodeId, direction }));
            return ok;
          }}
          resume={draft => {
            const { nodeId, direction } = reviewTask;
            if (readOnly || !direction) return;
            const label = String(data.nodes.find(n => n.id === nodeId)?.data.label ?? "");
            const key = sourcesKey(nodeId, direction);
            const branch = branchKey(data, nodeId, direction);
            if (label !== draft.label || (draft.step && branch !== draft.branch)) {
              showToast("error", "Ветка изменилась. Завершите черновик и проверьте продукт.");
              return;
            }
            const sessionKey = ensureStepSession(direction, nodeId);
            if (!sessionKey) return;
            resumeGraphBuild(reviewTask, draft);
            aggregateBranches.current.set(key, branch);
            altTextSeen.current.set(key, draft.text);
            dispatch(clearStepState({ nodeId, direction }));
            dispatch(restoreStepReview({ nodeId, direction, text: draft.text, preview: !!draft.step }));
            dispatch(restoreStepPreview({ sessionKey, nodeId, step: draft.step, insufficientProducts: draft.insufficientProducts }));
            closeReview();
            openStepDraft(nodeId, label, direction);
          }} />
      )}
      {/* Автопилот чата: мастер шага без окна — скрытым, у узла задания;
          ход виден в чате. Щелчки по другим узлам его не трогают; узел
          удалили или открыли другой граф — мастер исчезает, и задание
          снимается (PanelBuildView отменяет его при уходе). */}
      {autoRun?.headless && autoNode && autoTabs && (
        <div hidden aria-hidden="true">
          <PanelBuildView
            key={`${autoRun.nodeId}:${autoRun.direction}`}
            productName={String(autoNode.data?.label ?? "")}
            downTab={autoTabs.down}
            upTab={autoTabs.up}
            auto={{ direction: autoRun.direction, until: autoRun.until }}
          />
        </div>
      )}
      {active && cardConflict && <CardFieldConflictDialog
        conflict={cardConflict}
        onAccept={() => finishCardConflict(false)}
        onKeep={!readOnly ? () => finishCardConflict(true) : undefined}
      />}
      <ProductEditContext.Provider value={submitLiveEdit}>
      <FlowPanel
        cardDraftResetKey={cardDraftResetKey}
        onMarkdownDraftChange={(field, text, base) => {
          if (text === base) delete cardDrafts.current[field];
          else cardDrafts.current[field] = { base, text };
        }}
        onClose={closePanel}
        isOpen={active && isPanelOpen}
        value={tempNodeLabel}
        onChangeValue={handleNodeNameChange}
        descriptionValue={tempNodeDescription}
        onChangeDescription={handleNodeDescriptionChange}
        onFieldBlur={handleFieldBlur}
        nodeType={selectedNode?.type}
        transformationSources={
          selectedNode?.data?.transformationSources as string[] | undefined
        }
        onBuildProductCard={handleBuildProductCard}
        productCardStatus={selectedNode?.data?.productCardStatus}
        productCardError={selectedNode?.data?.productCardError}
        productCard={selectedNode?.data?.productCard}
        downTab={downTab}
        upTab={upTab}
        hasProductNeighbors={selectedNodeHasProductNeighbors}
        onFetchTransformations={readOnly ? undefined : handleOpenFetchTransformations}
        linkedProducts={linkedProducts}
        onFocusLinkedProduct={handleFocusLinkedProduct}
        readOnly={structureLocked}
        lockReason={readOnly ? "shared" : productsOnly ? "productsOnly" : null}
        onUnlock={
          readOnly
            ? undefined
            : productsOnly
              ? () => setProductsOnly(false)
              : undefined
        }
        nodeId={selectedNodeId}
        sourceGroups={sourceGroups}
        sourcesCurrentProduct={sourcesCurrentProduct}
        isAltNode={selectedNode?.data?.chainVariant === "alt"}
        isBookmarked={selectedNodeId ? bookmarkedIds.has(selectedNodeId) : false}
        onToggleBookmark={
          // Закладка и удаление — по canEditNodes, а не по structureLocked:
          // узлы при фильтре «Только продукты» настоящие, и с полотна их
          // правым кликом и удаляют, и кладут в закладки. Карточка же
          // запрещала это заодно с правкой рёбер — и в том режиме её меню
          // «…» оставалось вовсе без пунктов, то есть открывало пустоту.
          selectedNodeId && canEditNodes
            ? () => toggleBookmarkFor(selectedNodeId)
            : undefined
        }
        onDeleteNode={
          selectedNodeId && canEditNodes
            ? () => setPendingDeleteIds([selectedNodeId])
            : undefined
        }
        isUnfilledUserProduct={
          selectedNode?.data?.isUserAdded === true &&
          !String(selectedNode?.data?.description ?? "").trim()
        }
        altDirection={
          selectedNode?.data?.stepAltDirection as BuildDirection | undefined
        }
        aggregatedDescription={
          selectedNode?.data?.aggregatedDescription as string | undefined
        }
        onCommitDescription={handleCommitDescription}
        onCommitAggregatedDescription={handleCommitAggregatedDescription}
      />

      <Notification
        message="Изменения сохранены"
        isVisible={isSavedToastVisible}
      />

      </ProductEditContext.Provider>
      {duplicatePrompt && (
        <DuplicateProductModal
          open
          newLabel={duplicatePrompt.newLabel}
          existingLabel={duplicatePrompt.dup.label}
          by={duplicatePrompt.dup.by}
          onMerge={handleMergeDuplicate}
          onKeep={() => setDuplicatePrompt(null)}
        />
      )}

      {pendingDeleteIds &&
        pendingDeleteIds.length > 0 &&
        (pendingDeleteIds.length === 1 ? (
          <ConfirmDeleteModal
            nodeName={
              data.nodes.find((n) => n.id === pendingDeleteIds[0])?.data
                ?.label || ""
            }
            onConfirm={handleConfirmDelete}
            onCancel={() => setPendingDeleteIds(null)}
          />
        ) : (
          <ConfirmDeleteModal
            nodeName=""
            title={`Удалить выбранные узлы (${pendingDeleteIds.length})?`}
            description="Все выбранные узлы и связанные с ними связи будут удалены. Это действие нельзя отменить."
            onConfirm={handleConfirmDelete}
            onCancel={() => setPendingDeleteIds(null)}
          />
        ))}
      {showClearConfirm &&
        (clearIsLossy ? (
          <ConfirmUnsavedModal
            open
            action="очисткой полотна"
            confirmLabel="Сохранить и очистить"
            saving={savingBeforeClear}
            onCancel={() => setShowClearConfirm(false)}
            onDiscard={handleClearCanvas}
            onSave={handleSaveThenClear}
          />
        ) : (
          <ConfirmDeleteModal
            nodeName=""
            title="Очистить полотно?"
            description="Все узлы и связи будут удалены. Это действие нельзя отменить."
            confirmLabel="Очистить"
            onConfirm={handleClearCanvas}
            onCancel={() => setShowClearConfirm(false)}
          />
        ))}
      {insertTrState?.open && !readOnly && (
        <TransformationBetweenModal
          sources={insertTrPair.sources}
          targets={insertTrPair.targets}
          direction={insertTrState.direction}
          onChangeDirection={(direction) =>
            setInsertTrState((s) => (s ? { ...s, direction, error: null } : s))
          }
          canGoDown={insertTrPair.canGoDown}
          canGoUp={insertTrPair.canGoUp}
          loading={insertTrState.loading}
          error={insertTrState.error}
          review={insertTrState.review}
          reviewRequired={Boolean(submitLiveEdit)}
          defaultSystemPrompt={defaultTransformationsBetweenPrompt}
          customSystemPrompt={insertTrState.customSystemPrompt}
          isPromptDirty={insertTrState.isPromptDirty}
          onChangeCustomSystemPrompt={(value) =>
            setInsertTrState((s) =>
              s
                ? {
                    ...s,
                    customSystemPrompt: value,
                    isPromptDirty: value !== defaultTransformationsBetweenPrompt,
                  }
                : s,
            )
          }
          onResetSystemPrompt={() =>
            setInsertTrState((s) =>
              s
                ? {
                    ...s,
                    customSystemPrompt: defaultTransformationsBetweenPrompt,
                    isPromptDirty: false,
                  }
                : s,
            )
          }
          onConfirm={insertTrState.review ? handleApplyTransformations : handleFetchTransformations}
          onRetry={insertTrState.review ? handleFetchTransformations : undefined}
          // Закрытие во время запроса ничего не отменяет: он идёт минутами,
          // результат ляжет на полотно и при закрытой модалке, о готовности
          // скажет уведомление. Поэтому гасим только видимость — вернувшись,
          // человек увидит тот же запрос. А когда ждать нечего, состояние
          // выбрасываем: незачем хранить форму, которую никто не открывал.
          onClose={() => {
            if (insertTrState.review && !insertTrState.loading) {
              clearGraphBuild(`transformation::${insertTrState.nodeId}`);
              setInsertTrState(null);
            } else {
              setInsertTrState((s) => s && (s.loading || s.error) ? { ...s, open: false } : null);
            }
          }}
        />
      )}
    </div>
  );
};
