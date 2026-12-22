import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import {
  type Edge,
  type Connection,
  type NodeChange,
  type EdgeChange,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  reconnectEdge,
  Position,
} from "@xyflow/react";

import {
  normalizeEdges,
  filterConflictingEdges,
  applyHandlesByGeometry,
} from "../../utils/normalize-edges";
import { normalizeNodes } from "../../utils/normalize-nodes";
import { collapseDuplicateTransformations } from "../../utils/collapseDuplicateTransformations";
import {
  withoutProspectiveInNodes,
  withoutProspectiveInPool,
} from "../../utils/prospectiveSources";
import {
  buildChainLevel1,
  continueGraph,
  expandChainOneLevel,
  getGraphData,
} from "../api/graph-api";

import type { CustomNode, CustomNodeData } from "../../types";
import type {
  DataI,
  InitialGraphStateI,
  SourcesPoolEntry,
  StepChainApiStep,
} from "../types";
import {
  buildStep,
  fetchChainStep,
  fetchStepSources,
} from "../api/step-chain-api";
import { nudgeStepPlaceholders, stepToFlow } from "../../utils/stepToFlow";
import { pushAsideX } from "../../utils/resolveChainOverlap";
import { normalizeProductName } from "../../utils/normalizeProductName";
import { sourceUrlKey } from "../../utils/sourceUrl";
import { isOwnBaseSource, localFirst } from "../../utils/sourceOrigin";

import {
  areNodesLinked,
  STUB_TRANSFORMATION_PREFIX,
} from "../../utils/getDirectProductNeighbors";
import { findRootNodeId } from "../../utils/findRootNodeId";
import { getLeafNodes } from "../../utils/getLeafNodes";
import type { GeneratedChange } from "../liveGraphOperations";
import { fetchProductCard } from "../api/product-card-api";
import { fetchTechDescription } from "../api/tech-description-api";
import { parseAlternatives, alternativeKey } from "../../utils/parseAlternatives";
import { countStepsFromDescription, getMainTransformationIds } from "../../utils/rawChainLevel";
import {
  colorForPresentations,
  prunePresentationColors,
  reconstructPresentationColors,
} from "../../utils/presentationColors";
import { reconstructSourcesPool } from "../../utils/reconstructSourcesPool";
import { sourcesKey } from "./sourcesSlice";

/**
 * Название технологии из карточки преобразования — или null, если модель его
 * не дала: пусто, «нет данных», абзац вместо названия.
 */
export function technologyNameFromCard(card: unknown): string | null {
  const raw = (card as Record<string, unknown> | null)?.technology_name;
  if (typeof raw !== "string") return null;
  // Точку снимаем и до, и после кавычек: модель пишет и «Название».,
  // и «Название.»
  const name = raw
    .split("\n")[0]
    .trim()
    .replace(/\.$/, "")
    .replace(/^[«"“]+|[»"”]+$/g, "")
    .replace(/\.$/, "")
    .trim();
  if (!name || name.length > 160) return null;
  if (/^(нет данных|не указано|неизвестно|н\/д|—|-|\.\.\.|…)$/i.test(name)) return null;
  return name;
}

const initialState: InitialGraphStateI = {
  data: {
    nodes: [],
    edges: [],
  },
  rootId: null,
  isLoading: false,
  isError: false,
  error: null,
  hasMore: false,
  leafNodes: [],
  originalPrompt: null,
  source: null,
  loadSeq: 0,
  recoveredLoadSeq: -1,
  chainBuild: { status: "idle", error: null, nodeId: null, direction: null },
  chainSessions: {},
  stepChainSessions: {},
  sourcesPool: {},
  needsFreshSources: {},
  sourcesSeqCounter: { up: 0, down: 0 },
  acceptedStepAlternatives: {},
  presentationColors: {},
};

export const sourcesPoolKey = (
  productName: string,
  direction: "up" | "down",
) => `${normalizeProductName(productName)}::${direction}`;

/** Что приходит в acceptPendingStep. */
type AcceptStepPayload = {
  operationNamespace?: string;
  sessionKey: string;
  selectedContinueProductNodeId?: string;
  filteredStep?: StepChainApiStep;
  // Принимается ПЕРВЫЙ шаг альтернативы: его новые продукты НЕ наследуют
  // пул корня, а помечаются «нужны свежие источники» (reason: alternative),
  // чтобы альтернатива не реюзала источники основного пути и не сходилась
  // к его продуктам.
  isAlternativeFirstStep?: boolean;
  // Обобщённое описание шага (markdown) продукта-якоря — кладём на
  // создаваемую transformation-ноду (карточка: тумблер «Обобщённое»).
  anchorAggregatedText?: string | null;
  // Ключ содержимого принимаемой альтернативы (alternativeKey). Пометка
  // «принята» и снятие alt-ноды с полотна происходят ТОЛЬКО если шаг
  // реально материализовался — при dead-end цикла альтернатива остаётся
  // доступной (задача №4).
  altAcceptKey?: string;
};

/** Принять построенный шаг сессии sessionKey: шаг ложится на полотно, запись — в её историю. */
function acceptStepInto(state: InitialGraphStateI, payload: AcceptStepPayload) {
  const {
    sessionKey,
    selectedContinueProductNodeId,
    filteredStep,
    isAlternativeFirstStep,
    anchorAggregatedText,
    altAcceptKey,
    operationNamespace,
  } = payload;
  const session = state.stepChainSessions[sessionKey];
  if (!session || !session.pendingStep) return;
  if (filteredStep) {
    session.pendingStep = filteredStep;
  }

  const anchor = state.data.nodes.find(
    (n) => n.id === session.currentProductNodeId,
  );
  // Продукта, от которого строился шаг, на полотне больше нет: его удалили
  // или полотно сменилось (открытие другого графа, объединение — там id
  // получают новый префикс). Класть шаг некуда, но и оставлять сессию с
  // pendingStep нельзя: превью висело бы с нерабочей кнопкой «Принять».
  if (!anchor) {
    session.pendingStep = null;
    session.status = "idle";
    session.accumulatedSources = [];
    return;
  }

  const stepNumber = session.steps.length + 1;

  const { nodes, edges, stepRecord } = stepToFlow(session.pendingStep, {
    sessionKey,
    idNamespace: operationNamespace,
    rootNodeId: session.rootNodeId,
    direction: session.direction,
    anchorNodeId: session.currentProductNodeId,
    anchorX: anchor.position.x,
    anchorY: anchor.position.y,
    stepNumber,
    existingNodes: state.data.nodes,
    existingEdges: state.data.edges,
    anchorAggregatedText: anchorAggregatedText ?? null,
  });

  // Тупик: шаг свёлся бы только к петле(ям) на предка или целиком уже
  // стоит на графе → граф НЕ трогаем, помечаем продукт «нужны свежие
  // источники» (тот же канал, что и серверный insufficientProducts) и
  // закрываем превью.
  if (stepRecord.isDeadEnd) {
    const deadEndLabel =
      anchor.data?.label ||
      (anchor as unknown as { label?: string }).label ||
      "";
    if (deadEndLabel) {
      const onGraph = stepRecord.alreadyOnGraph;
      state.needsFreshSources[
        sourcesPoolKey(deadEndLabel, session.direction)
      ] = onGraph
        ? {
            fromProduct: deadEndLabel,
            reason: "exists",
            loopOn: onGraph.products,
            transformation: onGraph.transformation,
          }
        : {
            fromProduct: deadEndLabel,
            reason: "cycle",
            loopOn: stepRecord.cycleProductNames ?? [],
          };
    }
    session.pendingStep = null;
    session.status = "idle";
    session.accumulatedSources = [];
    return;
  }

  // Add nodes (dedup by id)
  const existingNodeIds = new Set(state.data.nodes.map((n) => n.id));
  state.data.nodes.push(...nodes.filter((n) => !existingNodeIds.has(n.id)));

  // Add edges (dedup by id)
  const existingEdgeIds = new Set(state.data.edges.map((e) => e.id));
  state.data.edges.push(...edges.filter((e) => !existingEdgeIds.has(e.id)));

  // Заготовки альтернатив якоря стоят там, куда лёг шаг: отодвигаем их в
  // стороны, чтобы шаг встал под якорем, а не уезжал от них вбок.
  for (const { id, position } of nudgeStepPlaceholders(
    nodes,
    state.data.nodes,
    session.currentProductNodeId,
  )) {
    const holder = state.data.nodes.find((n) => n.id === id);
    if (holder) holder.position = position;
  }

  // Наследование легенды: новые продукты шага получают презентации
  // родителя-якоря и красятся в цвет его дерева (у общего родителя набор
  // презентаций > 1 → потомки тоже общие/серые). Существующий узел, в
  // который сошёлся шаг из другого дерева, получает объединение
  // презентаций — и тем самым общий цвет. Якорь без презентаций (обычный
  // step-граф без легенды) ничего не меняет.
  const anchorPresentations = Array.isArray(anchor.data?.presentations)
    ? (anchor.data.presentations as string[]).filter(
        (p) => typeof p === "string" && p.trim(),
      )
    : [];
  if (anchorPresentations.length > 0) {
    for (const nid of stepRecord.newProductNodeIds) {
      const node = state.data.nodes.find((n) => n.id === nid);
      if (!node) continue;
      const label =
        typeof node.data?.label === "string" ? node.data.label : "";
      node.data = {
        ...node.data,
        presentations: [...anchorPresentations],
        presentationColor: colorForPresentations(
          anchorPresentations,
          state.presentationColors,
        ),
        ...(label
          ? {
              labelsByPresentation: Object.fromEntries(
                anchorPresentations.map((p) => [p, label]),
              ),
            }
          : {}),
      };
    }

    const recolored: NonNullable<
      typeof stepRecord.recoloredMergedNodes
    > = [];
    for (const nid of stepRecord.mergedProductNodeIds) {
      const node = state.data.nodes.find((n) => n.id === nid);
      if (!node || node.type !== "product") continue;
      const prev = Array.isArray(node.data?.presentations)
        ? (node.data.presentations as string[])
        : [];
      const union = Array.from(
        new Set([...prev, ...anchorPresentations]),
      );
      if (union.length === prev.length) continue;
      recolored.push({
        nodeId: nid,
        presentations: prev,
        presentationColor:
          typeof node.data?.presentationColor === "string"
            ? node.data.presentationColor
            : undefined,
      });
      node.data = {
        ...node.data,
        presentations: union,
        presentationColor: colorForPresentations(
          union,
          state.presentationColors,
        ),
      };
    }
    if (recolored.length) stepRecord.recoloredMergedNodes = recolored;
  }

  // Альтернатива материализовалась в реальный шаг — только теперь помечаем
  // её «принятой» (по содержимому) и снимаем alt-ноду с полотна. При
  // dead-end выше сюда не доходим — alt-нода остаётся.
  if (isAlternativeFirstStep && altAcceptKey) {
    const accKey = `${session.rootNodeId}::${session.direction}`;
    const arr = state.acceptedStepAlternatives[accKey] ?? [];
    if (!arr.includes(altAcceptKey)) arr.push(altAcceptKey);
    state.acceptedStepAlternatives[accKey] = arr;
    // Запоминаем ключ в записи шага: undo вернёт альтернативу на полотно.
    stepRecord.altAcceptKey = altAcceptKey;
    if (operationNamespace) {
      const transformation = state.data.nodes.find(({ id }) => id === stepRecord.transformationNodeId);
      if (transformation) transformation.data.acceptedAlternativeKey = altAcceptKey;
    }

    const altPrefix = `step::${session.rootNodeId}::${session.direction}::alt::`;
    const matched = state.data.nodes.filter(
      (n) =>
        n.id.startsWith(altPrefix) &&
        alternativeKey({
          fullDescription: String(n.data?.description ?? ""),
          title: String(n.data?.label ?? ""),
        }) === altAcceptKey,
    );
    const removedAlt: DataI = { nodes: [], edges: [] };
    for (const altNode of matched) {
      const idx = altNode.id.slice(altPrefix.length);
      const altEdgeId = `step::${session.rootNodeId}::${session.direction}::alt-edge::${idx}`;
      removedAlt.nodes.push(altNode);
      removedAlt.edges.push(
        ...state.data.edges.filter((e) => e.id === altEdgeId),
      );
      state.data.nodes = state.data.nodes.filter(
        (n) => n.id !== altNode.id,
      );
      state.data.edges = state.data.edges.filter(
        (e) => e.id !== altEdgeId,
      );
    }
    if (removedAlt.nodes.length) stepRecord.removedAlt = removedAlt;
  }

  session.steps.push(stepRecord);

  // Продукты стороны якоря — второе сырьё шага «вниз» и попутный продукт
  // шага «вверх»: цепочка от них дальше не идёт, и источники якоря им не
  // подходят — те описывают передел самого якоря.
  const sideIds = new Set(stepRecord.sideProductNodeIds ?? []);

  // Update current product node for next step
  if (selectedContinueProductNodeId) {
    session.currentProductNodeId = selectedContinueProductNodeId;
  } else {
    session.currentProductNodeId =
      stepRecord.newProductNodeIds.find((id) => !sideIds.has(id)) ??
      stepRecord.mergedProductNodeIds.find((id) => !sideIds.has(id)) ??
      session.currentProductNodeId;
  }

  // Унаследование источников от родителя в новые потомки:
  // - копируем pool родителя только в те новые product-ноды, которых НЕТ
  //   в insufficientProducts (для них модель явно сказала, что текущих
  //   источников недостаточно — нужно искать заново);
  // - не трогаем pool потомка, если у него уже есть собственный pool;
  // - переиск источников у конкретного продукта (addSourcesToPool)
  //   затирает старый pool ТОЛЬКО у этого продукта, не у братьев/детей.
  const anchorLabel =
    anchor.data?.label || (anchor as { label?: string }).label || "";
  if (anchorLabel) {
    const anchorPoolKey = sourcesPoolKey(anchorLabel, session.direction);
    const anchorPool = state.sourcesPool[anchorPoolKey];
    const insufficient = new Set(
      (session.insufficientProducts ?? []).map((p: string) =>
        normalizeProductName(p),
      ),
    );
    const allNewNodeIds = [
      ...stepRecord.newProductNodeIds,
      ...stepRecord.mergedProductNodeIds,
    ].filter((id) => !sideIds.has(id));
    for (const nid of allNewNodeIds) {
      const newNode = state.data.nodes.find((n) => n.id === nid);
      const newLabel =
        newNode?.data?.label ||
        (newNode as unknown as { label?: string })?.label ||
        "";
      if (!newLabel) continue;
      const normalized = normalizeProductName(newLabel);
      const newKey = sourcesPoolKey(newLabel, session.direction);
      if (insufficient.has(normalized)) {
        // Сервер на build родителя пометил: источников для этого ребёнка
        // не хватает. Пул не наследуем + ставим маркер, чтобы панель
        // ребёнка показала плашку «нужен свежий поиск». Свежий поиск
        // получит следующий глобальный номер.
        state.needsFreshSources[newKey] = { fromProduct: anchorLabel };
        continue;
      }
      if (newNode?.data?.isUserAdded === true) {
        // Продукт добавлен пользователем вручную: он не выведен из
        // источников родителя (назвать его можно как угодно), поэтому
        // наследовать их нельзя — иначе обобщение следующего шага пошло бы
        // по материалу, который об этом продукте ничего не говорит.
        // Маркер ставим, только если своих источников ещё нет: продукт мог
        // попасть в шаг повторно (схождение) уже после собственного поиска.
        const own = state.sourcesPool[newKey];
        const hasOwnSources =
          !!own &&
          own.sources.length > 0 &&
          normalizeProductName(own.originProduct ?? "") === normalized;
        if (!hasOwnSources) {
          state.needsFreshSources[newKey] = {
            fromProduct: anchorLabel,
            reason: "manual",
          };
        }
        continue;
      }
      if (
        isAlternativeFirstStep &&
        stepRecord.newProductNodeIds.includes(nid)
      ) {
        // Первый шаг альтернативы: НЕ наследуем источники основного пути в
        // новые продукты — иначе альтернатива обобщала бы по тем же
        // источникам и сходилась к маршруту основного шага. Просим свежие.
        // (Слитые/существующие продукты — mergedProductNodeIds — не трогаем:
        // у них уже свой пул.)
        state.needsFreshSources[newKey] = {
          fromProduct: anchorLabel,
          reason: "alternative",
        };
        continue;
      }
      if (
        anchorPool &&
        anchorPool.sources.length > 0 &&
        !state.sourcesPool[newKey]
      ) {
        state.sourcesPool[newKey] = {
          sources: [...anchorPool.sources],
          product: newLabel,
          // Источники взяты «взаймы» — сохраняем истинное происхождение
          // (исходный продукт-предок, а не ребёнка).
          originProduct: anchorPool.originProduct ?? anchorLabel,
          // Номер бейджа наследуется от предка (счётчик не трогаем) —
          // унаследованный продукт показывает номер своего источника.
          seq: anchorPool.seq,
          lastFetchedAt: new Date().toISOString(),
        };
      }
    }
  }

  // Alt-ноды у anchor НЕ трогаем: пользователь мог принять основной шаг,
  // оставив альтернативы как опции для последующего построения.
  // Удаляются alt-ноды только при accept конкретной альтернативы — это
  // делает caller отдельно (см. baseResult.onAcceptStep в Flow.tsx).

  session.pendingStep = null;
  session.status = "idle";
  session.accumulatedSources = [];
}

const gptSlice = createSlice({
  name: "graph",
  initialState,
  reducers: {
    /**
     * Расчёты баланса, записанные на сервере после сохранения графа (см.
     * openGraphExtras): список узла заменяет то, что лежит в файле, — в нём
     * могут быть и пришедшие позже расчёты, и убранные. Узлов, которых на
     * полотне нет, не касается.
     */
    restoreMaterialBalances: (
      state,
      action: PayloadAction<Record<string, unknown[]>>,
    ) => {
      for (const node of state.data.nodes) {
        if (node.type !== "transformation") continue;
        const calcs = action.payload[node.id];
        if (!Array.isArray(calcs)) continue;
        node.data = { ...node.data, materialBalances: calcs };
      }
    },

    updateNodeData: (
      state,
      action: PayloadAction<{
        nodeId: string;
        data: Partial<CustomNodeData>;
        /** Не писать в историю: правка не от человека (готовый расчёт из базы). */
        silent?: boolean;
      }>,
    ) => {
      const { nodeId, data } = action.payload;
      const node = state.data.nodes.find((node) => node.id === nodeId);
      if (!node) return;

      // Переименовали продукт — идентификатор, выведенный из ПРЕЖНЕГО имени,
      // протух.
      //
      // Без этого узел, переименованный из «Кумола» в «Толуол», оставался с
      // идентификатором «Изопропилбензол» и при объединении графов сливался с
      // изопропилбензолом — ровно та беда, от которой идентификаторы и
      // заводились, только наоборот. Найдено замером трафика: переименование
      // не поднимало ни одного запроса к справочнику, хотя имя стало другим.
      //
      // Снимаем только «из справочника»: он и есть функция от имени. Заданный
      // человеком вручную не трогаем — его выбор не отменяется переименованием
      // подписи, и восстановить его нам будет неоткуда.
      const renamed =
        typeof data.label === "string" && data.label !== node.data?.label;
      const derived = node.data?.productIdSource === "dictionary";
      // Отметка «справочник спрошен» у узла без идентификатора — тоже про
      // прежнее имя.
      if (renamed && !node.data?.productId && node.data?.productIdVersion) {
        const { productIdVersion, ...rest } = node.data;
        void productIdVersion;
        node.data = { ...rest, ...data };
        return;
      }
      if (renamed && derived) {
        const { productId, productIdSource, productIdVersion, ...rest } =
          node.data ?? {};
        void productId;
        void productIdSource;
        void productIdVersion;
        node.data = { ...rest, ...data };
        return;
      }

      node.data = { ...node.data, ...data };
    },
    removeNode: (state, action: PayloadAction<string>) => {
      const nodeId = action.payload;
      state.data.nodes = state.data.nodes.filter((node) => node.id !== nodeId);
      state.data.edges = state.data.edges.filter(
        (edge) => edge.source !== nodeId && edge.target !== nodeId,
      );

      for (const [sKey, session] of Object.entries(
        state.stepChainSessions,
      )) {
        if (!session) continue;
        if (session.currentProductNodeId === nodeId) {
          session.currentProductNodeId = session.rootNodeId;
          session.pendingStep = null;
          session.status = "idle";
          session.steps = session.steps.filter(
            (s) =>
              !s.newProductNodeIds.includes(nodeId) &&
              s.transformationNodeId !== nodeId,
          );
        }
        if (session.rootNodeId === nodeId) {
          delete state.stepChainSessions[sKey];
        }
      }
    },
    // Батч-удаление нескольких узлов (групповое выделение). Удаляет сами узлы,
    // связанные с ними рёбра и чистит step-сессии — так же, как removeNode.
    removeNodes: (state, action: PayloadAction<string[]>) => {
      const ids = new Set(action.payload);
      if (ids.size === 0) return;

      state.data.nodes = state.data.nodes.filter((node) => !ids.has(node.id));
      state.data.edges = state.data.edges.filter(
        (edge) => !ids.has(edge.source) && !ids.has(edge.target),
      );

      for (const nodeId of ids) {
        for (const [sKey, session] of Object.entries(
          state.stepChainSessions,
        )) {
          if (!session) continue;
          if (session.currentProductNodeId === nodeId) {
            session.currentProductNodeId = session.rootNodeId;
            session.pendingStep = null;
            session.status = "idle";
            session.steps = session.steps.filter(
              (s) =>
                !s.newProductNodeIds.includes(nodeId) &&
                s.transformationNodeId !== nodeId,
            );
          }
          if (session.rootNodeId === nodeId) {
            delete state.stepChainSessions[sKey];
          }
        }
      }
    },
    /**
     * Слить узел продукта в другой: это один и тот же продукт.
     *
     * Нужно, когда человек назвал узел так же, как уже стоящий на полотне,
     * или синонимом того же вещества. Остаётся узел, который был раньше: у
     * него свои источники и история. Связи уходящего переезжают на него
     * (без петель и повторов), а пустые описания дополняются из уходящего —
     * чтобы слияние ничего не теряло.
     */
    mergeProductNodes: (
      state,
      action: PayloadAction<{ fromId: string; intoId: string }>,
    ) => {
      const { fromId, intoId } = action.payload;
      if (fromId === intoId) return;
      const from = state.data.nodes.find((n) => n.id === fromId);
      const into = state.data.nodes.find((n) => n.id === intoId);
      if (!from || !into || from.type !== "product" || into.type !== "product") {
        return;
      }

      for (const key of ["description", "upDescription", "downDescription"] as const) {
        const mine = String(into.data?.[key] ?? "").trim();
        const theirs = String(from.data?.[key] ?? "").trim();
        if (!mine && theirs) into.data = { ...into.data, [key]: theirs };
      }

      const keyOf = (s: string, t: string) => `${s}->${t}`;
      const seen = new Set(
        state.data.edges
          .filter((e) => e.source !== fromId && e.target !== fromId)
          .map((e) => keyOf(e.source, e.target)),
      );
      const edges: Edge[] = [];
      for (const e of state.data.edges) {
        if (e.source !== fromId && e.target !== fromId) {
          edges.push(e);
          continue;
        }
        const source = e.source === fromId ? intoId : e.source;
        const target = e.target === fromId ? intoId : e.target;
        if (source === target || seen.has(keyOf(source, target))) continue;
        seen.add(keyOf(source, target));
        edges.push({ ...e, source, target });
      }

      state.data.nodes = state.data.nodes.filter((n) => n.id !== fromId);
      state.data.edges = applyHandlesByGeometry(state.data.nodes, edges);
      state.leafNodes = state.leafNodes.filter((id) => id !== fromId);
    },
    onNodesChange: (state, action: PayloadAction<NodeChange[]>) => {
      state.data.nodes = applyNodeChanges(
        action.payload,
        state.data.nodes,
      ) as CustomNode[];
    },
    onEdgesChange: (state, action: PayloadAction<EdgeChange[]>) => {
      state.data.edges = applyEdgeChanges(action.payload, state.data.edges);
    },
    onConnect: (state, action: PayloadAction<Connection>) => {
      const { source, target } = action.payload;
      if (!source || !target) return;
      if (source === target) return;

      const exists = state.data.edges.some(
        (e) =>
          (e.source === source && e.target === target) ||
          (e.source === target && e.target === source),
      );
      if (exists) return;

      // Ручная связь продукта с преобразованием: продукт выше — сырьё, ниже —
      // выход (см. edgeFlow.ts). Так её поймёт и раскладка.
      const src = state.data.nodes.find((n) => n.id === source);
      const tgt = state.data.nodes.find((n) => n.id === target);
      const tr = src?.type === "transformation" ? src : tgt?.type === "transformation" ? tgt : null;
      const pr = src?.type === "product" ? src : tgt?.type === "product" ? tgt : null;
      const flow =
        tr && pr ? ((pr.position?.y ?? 0) <= (tr.position?.y ?? 0) ? "in" : "out") : null;

      state.data.edges = normalizeEdges(
        addEdge(
          { ...action.payload, type: "straight", ...(flow ? { data: { tFlow: flow } } : {}) },
          state.data.edges,
        ),
      );
    },
    /**
     * Связать продукт с преобразованием, когда смысл связи известен (tFlow):
     * поток материального баланса, поставленный на граф из таблицы, —
     * сырьё или выход, где бы ни стоял узел. Связь уже есть — ничего.
     */
    connectWithFlow: (
      state,
      action: PayloadAction<{
        productId: string;
        transformationId: string;
        flow: "in" | "out";
        /**
         * Чем продукт приходится преобразованию в материальном балансе:
         * реагент или побочный продукт. Лежит на связи (balanceRole): тот же
         * продукт у другого преобразования может быть основным.
         */
        balanceRole?: "reagent" | "byproduct";
      }>,
    ) => {
      const { productId, transformationId, flow, balanceRole } = action.payload;
      if (productId === transformationId) return;
      const existing = state.data.edges.find(
        (e) =>
          (e.source === productId && e.target === transformationId) ||
          (e.source === transformationId && e.target === productId),
      );
      if (existing) {
        if (balanceRole) existing.data = { ...(existing.data ?? {}), balanceRole };
        return;
      }
      const [source, target] =
        flow === "in" ? [productId, transformationId] : [transformationId, productId];
      state.data.edges = normalizeEdges(
        addEdge(
          {
            source,
            target,
            sourceHandle: null,
            targetHandle: null,
            type: "straight",
            data: { tFlow: flow, ...(balanceRole ? { balanceRole } : {}) },
          },
          state.data.edges,
        ),
      );
    },
    /**
     * Связать два продукта в режиме «только продукты» — через заглушку.
     *
     * На том полотне преобразований нет, и прямая связь продукт→продукт
     * означала бы в полном графе продукт, не привязанный ни к какой
     * технологии: в режиме технологий он стоял бы в стороне от цепочки.
     * Поэтому связь заводит между продуктами узел-преобразование — пустой,
     * с говорящим названием. Человек допишет его сам или заменит найденным
     * через «Получить преобразование».
     *
     * Проекция «только продукты» схлопнет заглушку обратно, и на экране
     * останется ровно та стрелка, которую провели.
     */
    connectProductsViaStub: (state, action: PayloadAction<Connection>) => {
      const { source, target } = action.payload;
      if (!source || !target || source === target) return;

      const src = state.data.nodes.find((n) => n.id === source);
      const tgt = state.data.nodes.find((n) => n.id === target);
      // Заглушка — про пару продуктов. На этом полотне другого и нет, но
      // молча городить преобразование к преобразованию всё же не стоит.
      if (src?.type !== "product" || tgt?.type !== "product") return;

      // Та же проверка, что и на полотне перед вызовом, — одной функцией:
      // разойдясь, они соврали бы пользователю (см. areNodesLinked).
      if (areNodesLinked(state.data.edges, source, target)) return;

      const name = String(tgt.data?.label ?? "").trim();
      // Префикс — не украшение: по нему поиск соседей узнаёт, что технологии
      // между продуктами ещё нет, и предлагает её найти.
      const trId = `${STUB_TRANSFORMATION_PREFIX}${crypto.randomUUID()}`;

      state.data.nodes.push({
        id: trId,
        type: "transformation",
        position: {
          x: (src.position.x + tgt.position.x) / 2,
          y: (src.position.y + tgt.position.y) / 2,
        },
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: {
          label: name
            ? `Преобразование к новому продукту (${name})`
            : "Преобразование к новому продукту",
          description: "",
        },
      });

      state.data.edges.push(
        ...normalizeEdges([
          {
            id: `${trId}::in`,
            source,
            target: trId,
            sourceHandle: "bottom",
            targetHandle: "top",
            type: "straight",
            data: { tFlow: "in" },
          },
          {
            id: `${trId}::out`,
            source: trId,
            target,
            sourceHandle: "bottom",
            targetHandle: "top",
            type: "straight",
            data: { tFlow: "out" },
          },
        ]),
      );
    },
    onReconnect: (
      state,
      action: PayloadAction<{ oldEdge: Edge; newConnection: Connection }>,
    ) => {
      const { oldEdge, newConnection } = action.payload;

      let updatedEdges = reconnectEdge(
        oldEdge,
        newConnection,
        state.data.edges,
      );

      // Добавляем smoothstep всем новым рёбрам
      updatedEdges = updatedEdges.map((e) => ({
        ...e,
        type: "straight",
      }));

      state.data.edges = normalizeEdges(updatedEdges);
    },
    removeEdge: (state, action: PayloadAction<string>) => {
      state.data.edges = state.data.edges.filter(
        (edge) => edge.id !== action.payload,
      );
    },
    // Экшен для обновления всего графа (например, после применения layout)
    /** Название графа в панели над холстом.
     *  Для графа, созданного вручную (без запроса к модели), название вводит
     *  пользователь; для графа по запросу его ставит сам запрос. */
    setGraphName: (state, action: PayloadAction<string>) => {
      state.originalPrompt = action.payload.trim() || null;
    },
    /**
     * Убрать сообщение об ошибке построения.
     *
     * Раньше оно снималось только следующим успешным запросом, а закрывало
     * собой полотно — начать этот запрос было неоткуда, и оставалось
     * перезагружать страницу.
     */
    clearGraphError: (state) => {
      state.isError = false;
      state.error = null;
    },
    setGraphData: (
      state,
      action: PayloadAction<{ nodes: CustomNode[]; edges: Edge[] }>,
    ) => {
      const { nodes, edges } = action.payload;
      state.data = {
        nodes,
        edges: applyHandlesByGeometry(nodes, edges),
      };
      // Легенда (реестр презентация → цвет) тоже переживала смену набора узлов:
      // после очистки полотна и создания нового графа в ней оставались
      // источники прежнего. Оставляем только те, что есть на полотне.
      state.presentationColors = prunePresentationColors(
        state.presentationColors,
        nodes,
      );
      // Пул источников label-keyed и переживал смену набора узлов (сброс полотна,
      // загрузка из localStorage). Из-за этого новая нода с именем ранее удалённого
      // продукта подхватывала его «призрачные» источники. Оставляем в пуле только
      // записи продуктов, реально присутствующих в новом наборе узлов.
      const presentKeys = new Set<string>();
      for (const n of nodes) {
        if (n.type !== "product") continue;
        const lbl = typeof n.data?.label === "string" ? n.data.label : "";
        if (!lbl) continue;
        presentKeys.add(sourcesPoolKey(lbl, "up"));
        presentKeys.add(sourcesPoolKey(lbl, "down"));
      }
      for (const k of Object.keys(state.sourcesPool)) {
        if (!presentKeys.has(k)) delete state.sourcesPool[k];
      }
      for (const k of Object.keys(state.needsFreshSources)) {
        if (!presentKeys.has(k)) delete state.needsFreshSources[k];
      }
      // Счётчик номеров — максимум среди оставшихся записей по направлениям, чтобы
      // дальнейшие поиски не выдавали номер, уже занятый в пуле (а сброс полотна,
      // где записей не осталось, обнуляет нумерацию).
      const maxSeq = { up: 0, down: 0 };
      for (const [k, e] of Object.entries(state.sourcesPool)) {
        const dir: "up" | "down" = k.endsWith("::up") ? "up" : "down";
        if (e.seq != null && e.seq > maxSeq[dir]) maxSeq[dir] = e.seq;
      }
      state.sourcesSeqCounter = maxSeq;
    },
    addNode: (
      state,
      action: PayloadAction<{
        type: "product" | "transformation";
        label?: string;
        position: { x: number; y: number }; // ← добавили позицию (обязательна)
        /** Свой id — чтобы сразу связать новый узел (окно «Связать с…»). */
        id?: string;
      }>,
    ) => {
      const id = action.payload.id || crypto.randomUUID();
      const { type, position, label } = action.payload;

      const newNode: CustomNode = {
        id,
        type,
        position: position, // ← используем переданную позицию
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: {
          label:
            label ||
            (type === "product" ? "Новый продукт" : "Новое преобразование"),
          description: "",
          // Продукт, созданный руками, помечается «не заполнен», пока у него
          // нет описания, — как свой продукт из превью шага. Раньше пометку
          // получали только те: созданный на полотне узел ничем не
          // отличался от заполненного.
          ...(type === "product" ? { isUserAdded: true } : {}),
        },
      };

      state.data.nodes.push(newNode);
    },
    appendLiveNodes(state, { payload }: PayloadAction<CustomNode[]>) {
      const existing = new Set(state.data.nodes.map((node) => node.id));
      const additions = payload.filter((node) => !existing.has(node.id));
      state.data.nodes.push(...additions);
    },
    applyLiveConnection(state, { payload }: PayloadAction<{ addedNodes: CustomNode[]; addedEdges: Edge[]; removedEdges: string[] }>) {
      state.data.nodes.push(...payload.addedNodes);
      state.data.edges = applyEdgeChanges([
        ...payload.removedEdges.map((id) => ({ type: "remove" as const, id })),
        ...payload.addedEdges.map((item) => ({ type: "add" as const, item })),
      ], state.data.edges);
    },
    applyGeneratedChange(state, { payload }: PayloadAction<GeneratedChange>) {
      const removed = new Set(payload.removedNodes);
      const removedEdges = new Set(payload.removedEdges);
      const updates = new Map(payload.updatedNodes.map((update) => [update.id, update]));
      state.data.nodes = state.data.nodes.filter(({ id }) => !removed.has(id)).map((node) => {
        const update = updates.get(node.id);
        if (!update) return node;
        return {
          ...node, ...(update.position && { position: update.position }),
          ...(update.data && { data: { ...node.data, ...update.data } }),
        };
      });
      state.data.nodes.push(...payload.addedNodes);
      state.data.edges = state.data.edges.filter(({ id, source, target }) =>
        !removedEdges.has(id) && !removed.has(source) && !removed.has(target));
      state.data.edges.push(...payload.addedEdges);
    },
    completeGeneratedStep(state, { payload }: PayloadAction<Pick<InitialGraphStateI,
      "stepChainSessions" | "sourcesPool" | "needsFreshSources" | "acceptedStepAlternatives">>) {
      Object.assign(state.stepChainSessions, payload.stepChainSessions);
      Object.assign(state.sourcesPool, payload.sourcesPool);
      Object.assign(state.needsFreshSources, payload.needsFreshSources);
      Object.assign(state.acceptedStepAlternatives, payload.acceptedStepAlternatives);
    },
    refreshLiveLeaves(state) {
      state.leafNodes = getLeafNodes(state.data.nodes, state.data.edges);
    },
    loadGraphFromFile: (
      state,
      action: PayloadAction<{
        nodes: CustomNode[];
        edges: Edge[];
        leafNodes: string[];
        hasMore: boolean;
        originalPrompt: string | null;
        /** Реестр презентация → цвет. Если передан — сбрасывает текущий. */
        presentationColors?: Record<string, string>;
        recovering?: boolean;
        /** Пул источников + счётчики бейджа. Если не переданы — реконструируем из узлов. */
        sourcesPool?: Record<string, SourcesPoolEntry>;
        sourcesSeqCounter?: { up: number; down: number };
      }>,
    ) => {
      // Источники из разделов о перспективных технологиях — не источник
      // (prospectiveSources.ts); в графах, сохранённых раньше, они ещё лежат.
      const normNodes = withoutProspectiveInNodes(
        normalizeNodes(action.payload.nodes),
      );
      const normEdges = normalizeEdges(action.payload.edges);
      state.data = {
        nodes: normNodes,
        edges: applyHandlesByGeometry(normNodes, normEdges),
      };
      // Восстанавливаем пул источников и номера бейджа: из переданного блока
      // (новые сейвы) либо реконструируем из понодовых sourcesUp/Down (старые сейвы).
      const restored =
        action.payload.sourcesPool && action.payload.sourcesSeqCounter
          ? {
              pool: action.payload.sourcesPool,
              seqCounter: action.payload.sourcesSeqCounter,
            }
          : reconstructSourcesPool(normNodes);
      state.sourcesPool = withoutProspectiveInPool(restored.pool);
      state.sourcesSeqCounter = restored.seqCounter;

      state.leafNodes = action.payload.leafNodes;
      state.hasMore = action.payload.hasMore;
      state.originalPrompt = action.payload.originalPrompt;
      // Если presentationColors не передан явно (например, открытие
      // сохранённого графа из «Сохранённые»), восстанавливаем реестр
      // по узлам — у них в data сохранён presentationColor.
      state.presentationColors =
        action.payload.presentationColors ??
        reconstructPresentationColors(state.data.nodes);

      state.source = "loaded";
      state.loadSeq += 1;
      if (action.payload.recovering) state.recoveredLoadSeq = state.loadSeq;

      state.rootId =
        state.data.nodes.length > 0
          ? findRootNodeId(state.data.nodes, state.data.edges)
          : null;

      state.isError = false;
      state.error = null;
    },
    mergeGraphFromFile: (
      state,
      action: PayloadAction<{
        nodes: CustomNode[];
        edges: Edge[];
        presentationColors: Record<string, string>;
        /** Объединённый (перенумерованный) пул источников + счётчики бейджа. */
        sourcesPool?: Record<string, SourcesPoolEntry>;
        sourcesSeqCounter?: { up: number; down: number };
      }>,
    ) => {
      const normNodes = withoutProspectiveInNodes(
        normalizeNodes(action.payload.nodes),
      );
      const normEdges = normalizeEdges(action.payload.edges);
      state.data = {
        nodes: normNodes,
        edges: applyHandlesByGeometry(normNodes, normEdges),
      };
      // Источники слитого графа: берём переданный объединённый блок (с
      // перенумерацией по направлениям) либо реконструируем из узлов.
      const restored =
        action.payload.sourcesPool && action.payload.sourcesSeqCounter
          ? {
              pool: action.payload.sourcesPool,
              seqCounter: action.payload.sourcesSeqCounter,
            }
          : reconstructSourcesPool(normNodes);
      state.sourcesPool = withoutProspectiveInPool(restored.pool);
      state.sourcesSeqCounter = restored.seqCounter;
      state.presentationColors = action.payload.presentationColors;
      // Источник = "loaded": UploadGraphTab уже выполнил applyAutoLayout("TB"),
      // позиции корректны. Если поставить "new", Flow перезапустит свой
      // applyLayout без direction и перевернёт граф обратно в BT.
      state.source = "loaded";
      // Узел открытой карточки мог слиться с другим — карточку закрываем.
      state.loadSeq += 1;
      state.rootId =
        state.data.nodes.length > 0
          ? findRootNodeId(state.data.nodes, state.data.edges)
          : state.rootId;
      state.isError = false;
      state.error = null;
    },
    /**
     * Проставить продуктам идентификаторы, полученные от справочника.
     *
     * Одним действием на весь граф, а не updateNodeData на каждый узел: на
     * графе в шестьсот продуктов это шестьсот действий, шестьсот проходов
     * middleware и столько же перерисовок.
     *
     * Ставим только там, где идентификатора НЕТ. Заданный человеком или
     * взятый из другого источника трогать нельзя — он может быть точнее.
     */
    setProductIds: (
      state,
      action: PayloadAction<
        Record<string, { productId?: string; productIdVersion?: string }>
      >,
    ) => {
      const byNodeId = action.payload;
      for (const node of state.data.nodes) {
        const answer = byNodeId[node.id];
        if (!answer) continue;
        // Прежний ответ справочника заменяем — он мог устареть (см.
        // resolveProductIds). Заданное иначе не трогаем: пока справочник
        // отвечал, человек мог вписать идентификатор руками.
        if (
          typeof node.data?.productId === "string" &&
          node.data.productId.trim() &&
          node.data.productIdSource !== "dictionary"
        ) {
          continue;
        }
        node.data = {
          ...node.data,
          // Без идентификатора — только отметка «справочник этой версии
          // спрошен» (он названия не знает или ответ не изменился).
          ...(answer.productId
            ? { productId: answer.productId, productIdSource: "dictionary" as const }
            : {}),
          ...(answer.productIdVersion
            ? { productIdVersion: answer.productIdVersion }
            : {}),
        };
      }
    },

    /**
     * Открыт сохранённый граф — положить в узлы идентификаторы, записанные
     * рядом с ним после сохранения (graph-files/:id/product-ids): иначе при
     * каждом открытии справочник спрашивали обо всех продуктах заново.
     *
     * Записанное для другого названия не берём: узел переименовали, а граф
     * не сохранили — в файле прежнее название. Заданный иначе, чем
     * справочником, идентификатор узла главнее записанного.
     */
    restoreProductIds: (
      state,
      action: PayloadAction<
        Record<
          string,
          {
            productId?: string;
            productIdSource?: "manual" | "tnved" | "cas" | "dictionary";
            productIdVersion?: string;
            productIdLabel?: string;
          }
        >
      >,
    ) => {
      const stored = action.payload;
      for (const node of state.data.nodes) {
        if (node.type !== "product") continue;
        const entry = stored[node.id];
        if (!entry || (!entry.productId && !entry.productIdVersion)) continue;
        const label = String(node.data?.label ?? "").trim();
        if (entry.productIdLabel && entry.productIdLabel !== label) continue;
        const own =
          typeof node.data?.productId === "string" &&
          node.data.productId.trim() &&
          node.data.productIdSource !== "dictionary";
        if (own) continue;
        node.data = {
          ...node.data,
          // Записи без идентификатора — «справочник этой версии названия не
          // знает»: только отметка версии.
          ...(entry.productId
            ? {
                productId: entry.productId,
                productIdSource: entry.productIdSource ?? "dictionary",
              }
            : {}),
          ...(entry.productIdVersion
            ? { productIdVersion: entry.productIdVersion }
            : {}),
        };
      }
    },

    setProducerForPid: (
      state,
      action: PayloadAction<{
        rootNodeId: string;
        pid: string;
        transformationId: string | null;
      }>,
    ) => {
      const { rootNodeId, pid, transformationId } = action.payload;
      const session = state.chainSessions[rootNodeId];
      if (!session) return;

      const built = session.expandedProducerByPid?.[pid] || [];
      if (transformationId && built.includes(transformationId)) return;

      if (!transformationId) {
        delete session.producerByPid[pid];
      } else {
        session.producerByPid[pid] = transformationId;
      }
    },
    popQueueHead: (state, action: PayloadAction<string>) => {
      const session = state.chainSessions[action.payload];
      if (!session) return;
      session.queue = session.queue.slice(1);
    },

    // ── Step-by-step chain reducers ──

    initStepChainSession: (
      state,
      action: PayloadAction<{
        sessionKey: string;
        direction: "up" | "down";
        rootNodeId: string;
        currentProductNodeId: string;
      }>,
    ) => {
      const { sessionKey, direction, rootNodeId, currentProductNodeId } =
        action.payload;
      state.stepChainSessions[sessionKey] = {
        direction,
        rootNodeId,
        currentProductNodeId,
        steps: [],
        status: "idle",
        pendingStep: null,
        error: null,
        insufficientProducts: [],
        accumulatedSources: [],
      };
    },

    /**
     * Принять построенный шаг. pendingFrom — сессия, где шаг строился, если
     * не та, что принимает: у каждой альтернативы своя сессия построения (их
     * строят одновременно), а принимается шаг в сессию продукта — там история
     * шагов и «Отменить последний шаг». Якорь — продукт той сессии, где шаг
     * строился. Непринятое превью самого продукта, если было, остаётся.
     */
    acceptPendingStep: (
      state,
      action: PayloadAction<AcceptStepPayload & { pendingFrom?: string }>,
    ) => {
      const { pendingFrom, ...payload } = action.payload;
      const staging = pendingFrom
        ? state.stepChainSessions[pendingFrom]
        : undefined;
      const session = state.stepChainSessions[payload.sessionKey];
      if (!staging || staging === session) {
        acceptStepInto(state, payload);
        return;
      }
      if (!session || !staging.pendingStep) return;
      const kept = {
        pendingStep: session.pendingStep,
        insufficientProducts: session.insufficientProducts,
        status: session.status,
        currentProductNodeId: session.currentProductNodeId,
      };
      session.pendingStep = staging.pendingStep;
      session.insufficientProducts = staging.insufficientProducts;
      session.currentProductNodeId = staging.currentProductNodeId;
      staging.pendingStep = null;
      staging.status = "idle";
      staging.error = null;
      acceptStepInto(state, payload);
      if (kept.pendingStep) {
        session.pendingStep = kept.pendingStep;
        session.insufficientProducts = kept.insufficientProducts;
        session.status = kept.status;
        session.currentProductNodeId = kept.currentProductNodeId;
      }
    },

    rejectPendingStep: (state, action: PayloadAction<string>) => {
      const session = state.stepChainSessions[action.payload];
      if (!session) return;
      session.pendingStep = null;
      session.status = "idle";
    },

    // Принудительно открыть превью шага, построенного при insufficient
    // (конечный/рециклинговый продукт): пользователь решает сам — принять,
    // отфильтровать или отклонить через штатную модалку.
    forceStepPreview: (state, action: PayloadAction<string>) => {
      const session = state.stepChainSessions[action.payload];
      if (!session || !session.pendingStep) return;
      session.status = "preview";
    },

    undoLastStep: (state, action: PayloadAction<string>) => {
      const session = state.stepChainSessions[action.payload];
      if (!session || !session.steps.length) return;

      const lastStep = session.steps.pop()!;

      // Remove nodes created by this step
      const removeNodeIds = new Set(lastStep.newProductNodeIds);
      // Реюзнутое преобразование существовало до шага — его не трогаем,
      // удалятся только добавленные шагом рёбра.
      if (!lastStep.transformationReused) {
        removeNodeIds.add(lastStep.transformationNodeId);
      }
      state.data.nodes = state.data.nodes.filter(
        (n) => !removeNodeIds.has(n.id),
      );

      // Remove edges created by this step
      const removeEdgeIds = new Set(lastStep.addedEdgeIds);
      state.data.edges = state.data.edges.filter(
        (e) => !removeEdgeIds.has(e.id),
      );

      // Вернуть презентации/цвет узлам, перекрашенным этим шагом в общий цвет.
      for (const rec of lastStep.recoloredMergedNodes ?? []) {
        const node = state.data.nodes.find((n) => n.id === rec.nodeId);
        if (!node) continue;
        node.data = {
          ...node.data,
          presentations: rec.presentations,
          presentationColor: rec.presentationColor,
        };
      }

      // Откат первого шага альтернативы → снимаем пометку «принята» и
      // возвращаем alt-ноду на полотно — её можно построить снова.
      if (lastStep.altAcceptKey) {
        const accKey = `${session.rootNodeId}::${session.direction}`;
        state.acceptedStepAlternatives[accKey] = (
          state.acceptedStepAlternatives[accKey] ?? []
        ).filter((k) => k !== lastStep.altAcceptKey);
        const { nodes = [], edges = [] } = lastStep.removedAlt ?? {};
        const hasNode = new Set(state.data.nodes.map((n) => n.id));
        const hasEdge = new Set(state.data.edges.map((e) => e.id));
        state.data.nodes.push(...nodes.filter((n) => !hasNode.has(n.id)));
        // Связь — только если оба конца на полотне (продукт могли удалить).
        hasNode.clear();
        for (const n of state.data.nodes) hasNode.add(n.id);
        state.data.edges.push(
          ...edges.filter(
            (e) =>
              !hasEdge.has(e.id) &&
              hasNode.has(e.source) &&
              hasNode.has(e.target),
          ),
        );
      }

      session.currentProductNodeId = lastStep.fromProductNodeId;
      session.status = "idle";
      session.pendingStep = null;
    },

    restoreStepPreview(state, { payload }: PayloadAction<{
      sessionKey: string; nodeId: string; step?: StepChainApiStep | null; insufficientProducts?: string[];
    }>) {
      const session = state.stepChainSessions[payload.sessionKey];
      if (!session) return;
      session.currentProductNodeId = payload.nodeId;
      session.pendingStep = payload.step ? { ...payload.step, restoredPreview: true } : null;
      session.insufficientProducts = payload.insufficientProducts ?? [];
      session.status = payload.step ? "preview" : "idle";
      session.error = null;
    },
    setStepChainContinueProduct: (
      state,
      action: PayloadAction<{ sessionKey: string; productNodeId: string }>,
    ) => {
      const session =
        state.stepChainSessions[action.payload.sessionKey];
      if (!session) return;
      session.currentProductNodeId = action.payload.productNodeId;
    },

    receiveSharedSources(state, { payload }: PayloadAction<{ key: string; entry: SourcesPoolEntry; direction: "up" | "down" }>) {
      const { key, entry, direction } = payload;
      const urls = new Set(entry.sources.map(s => sourceUrlKey(s.url)));
      const local = (state.sourcesPool[key]?.sources ?? []).filter(s =>
        (s.isManual || isOwnBaseSource(s, entry.product)) && !urls.has(sourceUrlKey(s.url)));
      state.sourcesPool[key] = { ...entry, sources: localFirst([...entry.sources, ...local]) };
      state.sourcesSeqCounter[direction] = Math.max(state.sourcesSeqCounter[direction], entry.seq ?? 0);
      delete state.needsFreshSources[key];
    },
    addSourcesToPool: (
      state,
      action: PayloadAction<{
        productName: string;
        direction: "up" | "down";
        sources: import("../../store/types").TechnologySource[];
      }>,
    ) => {
      // Найденное ДОБАВЛЯЕТСЯ к тому, что у продукта уже есть: к разделам
      // документов из базы и к прошлым находкам модель «добирает» новые, и в
      // сумме источников бывает больше пяти. Pool братьев / предков /
      // потомков не трогается — у них другие ключи.
      // Заменяются только источники, взятые взаймы у предка: они про предка,
      // а не про этот продукт, — и разделы документов тоже. Своё продукта —
      // взятое из базы для него самого, добавленное вручную — остаётся и
      // тогда (ручное поиск не вправе удалять: иначе ссылка пропадала из
      // списка, но продолжала ловиться проверкой дублей как «URL уже есть»).
      const { productName, direction } = action.payload;
      const key = sourcesPoolKey(productName, direction);
      const prev = state.sourcesPool[key];
      // Номер бейджа — глобальный сквозной (per-direction). Присваивается при
      // ПЕРВОМ собственном поиске продукта; повторный поиск/добор того же
      // продукта (у него уже свой номер) номер НЕ меняет. Унаследованный пул
      // (originProduct ≠ продукт) своим не считается — первый поиск такого
      // продукта получает следующий номер.
      const owned =
        prev?.seq != null &&
        normalizeProductName(prev.originProduct ?? "") ===
          normalizeProductName(productName);
      const kept = (prev?.sources ?? []).filter(
        (s) => owned || s.isManual || isOwnBaseSource(s, productName),
      );
      // Новое — раньше прежнего; при совпадении адреса берём свежую запись.
      const seen = new Set<string>();
      const sources = localFirst(
        [...action.payload.sources, ...kept].filter((s) => {
          const k = sourceUrlKey(String(s.url || ""));
          if (!k || seen.has(k)) return false;
          seen.add(k);
          return true;
        }),
      );
      // По умолчанию сохраняем прежний номер. Новый номер выдаём только если
      // источники реально найдены и это не «своё» (иначе пустой/повторный поиск
      // съедал бы номер и создавал дыры в нумерации).
      // Считаем именно НАЙДЕННОЕ (payload), а не итоговый набор: перенесённые
      // ручные источники не должны выдавать номер пустому поиску.
      let seq = prev?.seq;
      if (action.payload.sources.length > 0 && !owned) {
        state.sourcesSeqCounter[direction] += 1;
        seq = state.sourcesSeqCounter[direction];
      }
      state.sourcesPool[key] = {
        sources,
        product: prev?.product || productName,
        // Свежий поиск — источники «родные» для этого продукта.
        originProduct: productName,
        seq,
        lastFetchedAt: new Date().toISOString(),
      };
      // Свежий поиск снимает маркер «нужны свежие источники».
      delete state.needsFreshSources[key];
    },

    /**
     * Источники продукта из базы сервера — разделы документов и найденное
     * моделью раньше — в список источников шага. Разделы встают первыми.
     *
     * Только добавляет: что уже в списке, остаётся как есть. Исключение —
     * запись без текста (граф сохранён облегчённым): её текст берём из базы,
     * иначе обобщать было бы нечего.
     */
    mergeBaseSources: (
      state,
      action: PayloadAction<{
        productName: string;
        direction: "up" | "down";
        sources: import("../../store/types").TechnologySource[];
      }>,
    ) => {
      const { productName, direction } = action.payload;
      if (!action.payload.sources.length) return;
      const key = sourcesPoolKey(productName, direction);
      const prev = state.sourcesPool[key];
      const list = [...(prev?.sources ?? [])];
      const at = new Map(list.map((s, i) => [sourceUrlKey(String(s.url || "")), i]));
      // Пометка «взят для этого продукта»: унаследованный список несёт и разделы
      // предка, а свои у продукта — только эти.
      const baseFor = normalizeProductName(productName);
      let added = 0;
      for (const s of action.payload.sources) {
        const k = sourceUrlKey(String(s.url || ""));
        if (!k) continue;
        const i = at.get(k);
        if (i === undefined) {
          at.set(k, list.length);
          list.push({ ...s, baseFor });
          added += 1;
        } else if (!String(list[i].technology_description || "").trim()) {
          list[i] = {
            ...s,
            baseFor,
            ...(list[i].isManual ? { isManual: true } : {}),
          };
        } else if (list[i].baseFor !== baseFor) {
          // Тот же документ пришёл от предка — но база говорит, что он и
          // про этот продукт: теперь он свой.
          list[i] = { ...list[i], baseFor };
        }
      }
      const sources = localFirst(list);
      if (prev && prev.sources.length > 0) {
        // Номер и происхождение не трогаем: у своего пула они и так верные,
        // а у взятого взаймы источники предка по-прежнему в списке.
        prev.sources = sources;
      } else {
        // Пула не было (или он пуст) — источники из базы становятся своими
        // для продукта, с номером, как после поиска.
        state.sourcesSeqCounter[direction] += 1;
        state.sourcesPool[key] = {
          sources,
          product: prev?.product || productName,
          originProduct: productName,
          seq: state.sourcesSeqCounter[direction],
          lastFetchedAt: new Date().toISOString(),
        };
      }
      // Появилось новое своё — «нужны свежие источники» больше не про него.
      // Если всё из базы уже было в списке, маркер (петля, нехватка) верен.
      if (added > 0) delete state.needsFreshSources[key];
    },

    /**
     * Переименование презентации (пункта легенды). Имя презентации хранится не
     * только в реестре цветов, но и в каждом узле (data.presentations и ключи
     * data.labelsByPresentation), поэтому правим всё разом — иначе узлы
     * ссылались бы на исчезнувшее имя и выпадали из легенды.
     * Цвет сохраняется за переименованным пунктом.
     */
    renamePresentation: (
      state,
      action: PayloadAction<{ from: string; to: string }>,
    ) => {
      const from = action.payload.from.trim();
      const to = action.payload.to.trim();
      if (!from || !to || from === to) return;
      if (!(from in state.presentationColors)) return;
      // Слияние с существующим именем не делаем — оно потеряло бы цвет одной
      // из презентаций и смешало бы источники; такое переименование отклоняем.
      if (to in state.presentationColors) return;

      // Реестр: сохраняем порядок ключей, чтобы легенда не перетасовывалась.
      state.presentationColors = Object.fromEntries(
        Object.entries(state.presentationColors).map(([name, color]) =>
          name === from ? [to, color] : [name, color],
        ),
      );

      for (const node of state.data.nodes) {
        const pres = node.data?.presentations;
        if (Array.isArray(pres) && pres.includes(from)) {
          node.data.presentations = pres.map((p) => (p === from ? to : p));
        }
        const labels = node.data?.labelsByPresentation as
          | Record<string, string>
          | undefined;
        if (labels && from in labels) {
          const { [from]: moved, ...rest } = labels;
          node.data.labelsByPresentation = { ...rest, [to]: moved };
        }
      }
    },

    clearSourcesPool: (
      state,
      action: PayloadAction<{
        productName: string;
        direction: "up" | "down";
      }>,
    ) => {
      const key = sourcesPoolKey(
        action.payload.productName,
        action.payload.direction,
      );
      delete state.sourcesPool[key];
      delete state.needsFreshSources[key];
    },

    createStepAlternativeNodes: (
      state,
      action: PayloadAction<{
        nodeId: string;
        direction: "up" | "down";
        alternatives: { title: string; firstStepName: string; fullDescription: string }[];
      }>,
    ) => {
      const { nodeId, direction, alternatives } = action.payload;
      const prefix = `step::${nodeId}::${direction}::alt::`;
      const edgePrefix = `step::${nodeId}::${direction}::alt-edge::`;
      const acceptedKey = `${nodeId}::${direction}`;
      const acceptedSet = new Set(
        state.acceptedStepAlternatives[acceptedKey] ?? [],
      );
      for (const { data } of state.data.nodes) {
        if (data.chainRootNodeId === nodeId && data.chainDirection === direction && data.acceptedAlternativeKey) {
          acceptedSet.add(data.acceptedAlternativeKey);
        }
      }

      // Сохраняем позиции уже существующих alt-нод (пользователь мог их перетащить).
      // При пересоздании по тому же altNodeId переиспользуем сохранённые координаты.
      const existingPositions = new Map();
      for (const n of state.data.nodes) {
        if (n.id.startsWith(prefix) && n.position) {
          existingPositions.set(n.id, { x: n.position.x, y: n.position.y });
        }
      }

      state.data.nodes = state.data.nodes.filter((n) => !n.id.startsWith(prefix));
      state.data.edges = state.data.edges.filter((e) => !e.id.startsWith(edgePrefix));

      const root = state.data.nodes.find((n) => n.id === nodeId);
      if (!root || alternatives.length === 0) return;

      const rx = root.position?.x ?? 0;
      const ry = root.position?.y ?? 0;
      const sign = direction === "down" ? 1 : -1;
      const stepY = 180;
      const stepY2 = 220;
      const spacingX = 300;

      alternatives.forEach((alt, idx) => {
        // Пропускаем альтернативы, которые пользователь уже построил — они
        // «материализовались» в реальный шаг, дублировать не нужно. Сравнение
        // по СОДЕРЖИМОМУ (alternativeKey), а не по индексу: alt-ноды переживают
        // пере-обобщение, и индексы нового списка со старыми не связаны.
        const altKey = alternativeKey(alt);
        if (altKey && acceptedSet.has(altKey)) return;
        const altNodeId = `${prefix}${idx}`;
        const side =
          idx % 2 === 0
            ? -(Math.floor(idx / 2) + 1)
            : Math.floor(idx / 2) + 1;
        const defaultX = rx + side * spacingX;
        const defaultY = ry + sign * (stepY + stepY2);
        const saved = existingPositions.get(altNodeId);
        // Новая альтернатива не ложится на узел, который там уже стоит:
        // отходит в свою сторону до свободного места.
        const position =
          saved ??
          pushAsideX(
            { x: defaultX, y: defaultY },
            state.data.nodes,
            side < 0 ? -1 : 1,
          );

        state.data.nodes.push({
          id: altNodeId,
          type: "transformation",
          position,
          data: {
            label: alt.title,
            description: alt.fullDescription,
            chainVariant: "alt",
            chainRootNodeId: nodeId,
            stepAltDirection: direction,
          },
        });

        state.data.edges.push({
          id: `${edgePrefix}${idx}`,
          source: nodeId,
          target: altNodeId,
          sourceHandle: direction === "down" ? "bottom" : "top-source",
          targetHandle: direction === "down" ? "top" : "bottom-target",
          type: "straight",
          className: "edge--alt",
          // Альтернатива шага «вниз» перерабатывает продукт, шага «вверх» —
          // производит его (см. edgeFlow.ts). Без пометки раскладка уводила
          // альтернативы шага «вверх» вниз.
          data: { tFlow: direction === "down" ? "in" : "out" },
        });
      });
    },

    removeStepAlternativeNodes: (
      state,
      action: PayloadAction<{
        nodeId: string;
        direction: "up" | "down";
      }>,
    ) => {
      const { nodeId, direction } = action.payload;
      const prefix = `step::${nodeId}::${direction}::alt::`;
      const edgePrefix = `step::${nodeId}::${direction}::alt-edge::`;
      state.data.nodes = state.data.nodes.filter((n) => !n.id.startsWith(prefix));
      state.data.edges = state.data.edges.filter((e) => !e.id.startsWith(edgePrefix));
      // Полная зачистка альтернатив этого продукта → accepted-список тоже не нужен.
      delete state.acceptedStepAlternatives[`${nodeId}::${direction}`];
    },

    insertTransformationBetween: (
      state,
      action: PayloadAction<{
        edgeId: string;
        fromNodeId: string;
        toNodeId: string;
        transformation: { name: string; description?: string };
      }>,
    ) => {
      const { edgeId, fromNodeId, toNodeId, transformation } = action.payload;

      const fromNode = state.data.nodes.find((n) => n.id === fromNodeId);
      const toNode = state.data.nodes.find((n) => n.id === toNodeId);
      if (!fromNode || !toNode) return;

      const trId = `tr-between::${crypto.randomUUID()}`;
      const midX = (fromNode.position.x + toNode.position.x) / 2;
      const midY = (fromNode.position.y + toNode.position.y) / 2;

      state.data.edges = state.data.edges.filter((e) => e.id !== edgeId);

      state.data.nodes.push({
        id: trId,
        type: "transformation",
        position: { x: midX, y: midY },
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: {
          label: transformation.name,
          description: transformation.description ?? "",
        },
      });

      const inEdgeId = `${trId}::in::${fromNodeId}`;
      const outEdgeId = `${trId}::out::${toNodeId}`;

      const newEdges: Edge[] = [
        {
          id: inEdgeId,
          source: fromNodeId,
          target: trId,
          sourceHandle: "bottom",
          targetHandle: "top",
          type: "straight",
          data: { tFlow: "in" },
        },
        {
          id: outEdgeId,
          source: trId,
          target: toNodeId,
          sourceHandle: "bottom",
          targetHandle: "top",
          type: "straight",
          data: { tFlow: "out" },
        },
      ];

      const existingIds = new Set(state.data.edges.map((e) => e.id));
      state.data.edges.push(
        ...normalizeEdges(newEdges.filter((e) => !existingIds.has(e.id))),
      );
    },

    insertTransformationsForNeighbors: (
      state,
      action: PayloadAction<{
        groups: Array<{
          name: string;
          description?: string;
          sources?: string[];
          inputNodeIds: string[];
          outputNodeIds: string[];
          removeEdgeIds: string[];
          /** Заглушки, на место которых встаёт найденное преобразование. */
          removeNodeIds?: string[];
        }>;
      }>,
    ) => {
      const { groups } = action.payload;
      if (!groups.length) return;

      const edgesToRemove = new Set<string>();
      const nodesToRemove = new Set<string>();
      for (const g of groups) {
        for (const eid of g.removeEdgeIds) edgesToRemove.add(eid);
        for (const nid of g.removeNodeIds ?? []) nodesToRemove.add(nid);
        // Прямую связь между продуктами, которые теперь соединило найденное
        // преобразование, убираем в любом случае — не только ту, что
        // ожидали. Модель вправе назвать вход и выход иначе, чем их спросили
        // (поменять местами), и тогда ожидаемое ребро не находилось:
        // прямая связь оставалась рядом с найденной технологией, а в
        // карточке продукта так и висела кнопка «Получить преобразование».
        const ins = new Set(g.inputNodeIds);
        const outs = new Set(g.outputNodeIds);
        for (const e of state.data.edges) {
          if (
            (ins.has(e.source) && outs.has(e.target)) ||
            (outs.has(e.source) && ins.has(e.target))
          ) {
            edgesToRemove.add(e.id);
          }
        }
      }
      if (edgesToRemove.size) {
        state.data.edges = state.data.edges.filter(
          (e) => !edgesToRemove.has(e.id),
        );
      }
      // Заглушку убираем вместе со всем, что к ней ещё вело: найденное
      // преобразование встаёт на её место, и оставить её значило бы
      // нарисовать рядом две технологии между одной парой продуктов.
      if (nodesToRemove.size) {
        state.data.nodes = state.data.nodes.filter(
          (n) => !nodesToRemove.has(n.id),
        );
        state.data.edges = state.data.edges.filter(
          (e) => !nodesToRemove.has(e.source) && !nodesToRemove.has(e.target),
        );
      }

      const newNodes: CustomNode[] = [];
      const newEdges: Edge[] = [];

      groups.forEach((g, groupIdx) => {
        const inputs = g.inputNodeIds
          .map((id) => state.data.nodes.find((n) => n.id === id))
          .filter((n): n is CustomNode => !!n);
        const outputs = g.outputNodeIds
          .map((id) => state.data.nodes.find((n) => n.id === id))
          .filter((n): n is CustomNode => !!n);
        if (!inputs.length || !outputs.length) return;

        const all = [...inputs, ...outputs];
        const avgX = all.reduce((s, n) => s + n.position.x, 0) / all.length;
        const avgY = all.reduce((s, n) => s + n.position.y, 0) / all.length;

        const trId = `tr-between::${crypto.randomUUID()}`;

        newNodes.push({
          id: trId,
          type: "transformation",
          position: { x: avgX, y: avgY + groupIdx * 24 },
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
          data: {
            label: g.name,
            description: g.description ?? "",
            ...(g.sources && g.sources.length
              ? { transformationSources: g.sources }
              : {}),
          },
        });

        for (const inp of inputs) {
          newEdges.push({
            id: `${trId}::in::${inp.id}`,
            source: inp.id,
            target: trId,
            sourceHandle: "bottom",
            targetHandle: "top",
            type: "straight",
            data: { tFlow: "in" },
          });
        }
        for (const out of outputs) {
          newEdges.push({
            id: `${trId}::out::${out.id}`,
            source: trId,
            target: out.id,
            sourceHandle: "bottom",
            targetHandle: "top",
            type: "straight",
            data: { tFlow: "out" },
          });
        }
      });

      state.data.nodes.push(...newNodes);
      const existingIds = new Set(state.data.edges.map((e) => e.id));
      state.data.edges.push(
        ...normalizeEdges(newEdges.filter((e) => !existingIds.has(e.id))),
      );
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(getGraphData.pending, (state) => {
        state.isLoading = true;
        state.isError = false;
        state.error = null;
      })
      .addCase(getGraphData.fulfilled, (state, action) => {
        if (!action.payload) {
          state.isLoading = false;
          state.isError = true;
          state.error = "Пустой ответ от сервера";
          return;
        }

        const { data } = action.payload;

        if (!data || !data.nodes) {
          state.isLoading = false;
          state.isError = true;
          state.error = "Некорректные данные от сервера";
          return;
        }

        // Одинаковые преобразования, которые модель расписала отдельными
        // узлами, — один узел (collapseDuplicateTransformations).
        const same = collapseDuplicateTransformations(
          normalizeNodes(data.nodes),
          normalizeEdges(data.edges) || [],
        );
        const normNodes = same.nodes;
        state.data = {
          nodes: normNodes,
          edges: applyHandlesByGeometry(normNodes, same.edges),
        };

        if (!state.rootId && action.payload.data.nodes.length > 0) {
          state.rootId = action.payload.data.nodes[0].id;
        }

        state.isLoading = false;
        state.hasMore = data.has_more || false;
        state.leafNodes = data.leaf_nodes || [];
        state.originalPrompt = action.meta.arg.promptValue;
        state.source = "new";
        // Новый граф — новая легенда: реестр прежнего графа к его узлам
        // отношения не имеет.
        state.presentationColors = reconstructPresentationColors(normNodes);
      })
      .addCase(getGraphData.rejected, (state, action) => {
        state.isLoading = false;
        state.isError = true;
        state.error = (action.payload as string) || "Неизвестная ошибка";
      });
    builder
      .addCase(continueGraph.pending, (state) => {
        state.isLoading = true;
      })
      .addCase(continueGraph.fulfilled, (state, action) => {
        const { nodes, edges } = action.payload;

        const newNodes = normalizeNodes(nodes);
        const newEdges = normalizeEdges(edges);

        const existingNodeIds = new Set(state.data.nodes.map((n) => n.id));
        const filteredNodes = newNodes.filter(
          (n) => !existingNodeIds.has(n.id),
        );

        const existingEdgeIds = new Set(state.data.edges.map((e) => e.id));
        const filteredEdges = newEdges.filter(
          (e) => !existingEdgeIds.has(e.id),
        );

        state.data.nodes.push(...filteredNodes);
        state.data.edges.push(
          ...filterConflictingEdges(filteredEdges, state.data.edges),
        );

        // пересчитываем handles по геометрии для всех edges (новые ноды
        // могут изменить относительные позиции у существующих связей)
        state.data.edges = applyHandlesByGeometry(
          state.data.nodes,
          state.data.edges,
        );

        // 🔥 ВАЖНО: пересчитываем ВСЕ leaf-ноды
        state.leafNodes = getLeafNodes(state.data.nodes, state.data.edges);
        state.isLoading = false;
        state.source = "continued";
      })
      .addCase(continueGraph.rejected, (state) => {
        state.isLoading = false;
        state.isError = true;
      })
      .addCase(buildChainLevel1.pending, (state, action) => {
        state.chainBuild.status = "loading";
        state.chainBuild.error = null;
        state.chainBuild.nodeId = action.meta.arg.nodeId;
        state.chainBuild.direction = action.meta.arg.direction;
      })
      .addCase(buildChainLevel1.fulfilled, (state, action) => {
        const { nodeId, raw, techText, direction } = action.payload;
        const sKey = sourcesKey(nodeId, direction);

        const root = state.data.nodes.find((n) => n.id === nodeId);

        // помечаем выбранный узел как root новой цепочки
        if (root) {
          root.data.chainPid = "Продукт1";
          root.data.chainRootNodeId = nodeId;
          root.data.chainBuiltRoot = true;
          root.data.chainDirection = direction;
        }

        // стартуем новую chain-сессию с составным ключом
        const steps = countStepsFromDescription(techText);
        state.chainSessions[sKey] = {
          rawChain: raw.chain,
          mainTrIds: getMainTransformationIds(raw.chain, steps),
          direction,
          totalSteps: steps,
          rootX: root?.position?.x ?? 0,
          chainStatus: "idle",
          chainError: null,
          pidToNodeId: { Продукт1: nodeId },
          expandedPids: [],
          producerByPid: {},
          expandedProducerByPid: {},
          queue: [{ pid: "Продукт1" }],
        };

        // --- Альтернативы: парсим из techText и создаём ноды ---
        const altPrefix = `chain::${nodeId}::${direction}::alt::`;
        state.data.nodes = state.data.nodes.filter(
          (n) => !n.id.startsWith(altPrefix),
        );
        state.data.edges = state.data.edges.filter(
          (e) => !e.id.startsWith(`chain::${nodeId}::${direction}::alt-edge::`),
        );

        const alternatives = parseAlternatives(techText);
        if (root && alternatives.length > 0) {
          const rx = root.position?.x ?? 0;
          const ry = root.position?.y ?? 0;
          const dir = direction;
          const sign = dir === "down" ? 1 : -1;
          const stepY = 180;
          const stepY2 = 220;
          const spacingX = 300;

          alternatives.forEach((alt, idx) => {
            const altNodeId = `chain::${nodeId}::${direction}::alt::${idx}`;

            // Чередуем лево/право: 0→лево, 1→право, 2→дальше лево, ...
            const side =
              idx % 2 === 0
                ? -(Math.floor(idx / 2) + 1)
                : Math.floor(idx / 2) + 1;
            const x = rx + side * spacingX;
            const y = ry + sign * (stepY + stepY2);

            state.data.nodes.push({
              id: altNodeId,
              type: "transformation",
              position: { x, y },
              data: {
                label: alt.title,
                description: alt.fullDescription,
                chainVariant: "alt",
                chainRootNodeId: nodeId,
              },
            });

            state.data.edges.push({
              id: `chain::${nodeId}::${direction}::alt-edge::${idx}`,
              source: nodeId,
              target: altNodeId,
              sourceHandle: dir === "down" ? "bottom" : "top-source",
              targetHandle: dir === "down" ? "top" : "bottom-target",
              type: "straight",
              className: "edge--alt",
            });
          });
        }

        state.chainBuild.status = "succeeded";
        state.chainBuild.error = null;
        state.chainBuild.nodeId = null;
        state.chainBuild.direction = null;
      })
      .addCase(expandChainOneLevel.pending, (state, action) => {
        const targetNodeId = action.meta.arg.targetNodeId;
        const anchor = state.data.nodes.find((n) => n.id === targetNodeId);
        const rootNodeId =
          (anchor?.data?.chainRootNodeId as string) || targetNodeId;
        const chainDir = (anchor?.data?.chainDirection as "up" | "down") ?? "down";
        const sKey = sourcesKey(rootNodeId, chainDir);
        const session = state.chainSessions[sKey];
        if (session) session.chainStatus = "loading";
      })
      .addCase(expandChainOneLevel.fulfilled, (state, action) => {
        const {
          rootNodeId: sessionKey,
          targetNodeId,
          nodes,
          edges,
          pidToNodeIdNext,
          nextPids,
          usedTrId,
        } = action.payload;

        const targetNode = state.data.nodes.find((n) => n.id === targetNodeId);
        const targetPid = targetNode?.data?.chainPid || null;

        if (!targetPid) return;

        // --- 1) удаляем только уровень этого pid ---
        /*  const lvlPrefix = `chain::${rootNodeId}::lvl::${targetPid}::${usedTrId}`;
        state.data.nodes = state.data.nodes.filter(
          (n) => !n.id.startsWith(lvlPrefix),
        ); */
        // --- 1) удаляем старые edges этого преобразования ---
        const trFlowId = `chain::${sessionKey}::tr::${usedTrId}`;

        state.data.edges = state.data.edges.filter(
          (e) => !e.id.includes(trFlowId),
        );

        // --- 2) добавляем новое (dedupe) ---
        const newNodes = normalizeNodes(nodes);
        const newEdges = normalizeEdges(edges);

        const existingNodeIds = new Set(state.data.nodes.map((n) => n.id));
        state.data.nodes.push(
          ...newNodes.filter((n) => !existingNodeIds.has(n.id)),
        );

        const existingEdgeIds = new Set(state.data.edges.map((e) => e.id));
        const dedupedEdges = newEdges.filter((e) => !existingEdgeIds.has(e.id));
        state.data.edges.push(
          ...filterConflictingEdges(dedupedEdges, state.data.edges),
        );

        // --- 3) обновляем сессию ---
        const session = state.chainSessions[sessionKey];
        if (!session) return;

        session.pidToNodeId = pidToNodeIdNext;

        // --- 4) помечаем pid раскрытым ---
        if (!session.expandedPids.includes(targetPid)) {
          session.expandedPids.push(targetPid);
        }

        // --- 5) очередь: убираем текущий pid + добавляем nextPids ---
        session.queue = session.queue.filter((x) => x.pid !== targetPid);

        for (const pid of nextPids) {
          const alreadyExpanded = session.expandedPids.includes(pid);
          const alreadyQueued = session.queue.some((x) => x.pid === pid);
          if (!alreadyExpanded && !alreadyQueued) {
            session.queue.push({ pid });
          }
        }

        state.leafNodes = getLeafNodes(state.data.nodes, state.data.edges);
        const arr = session.expandedProducerByPid[targetPid] || [];
        if (!arr.includes(usedTrId)) arr.push(usedTrId);
        session.expandedProducerByPid[targetPid] = arr;
        session.chainStatus = "succeeded";
        session.chainError = null;
      })
      .addCase(expandChainOneLevel.rejected, (state, action) => {
        // "already expanded" можно не считать ошибкой
        const msg = (action.payload as string) || "expandChainOneLevel failed";
        if (msg === "already expanded") return;

        const targetNodeId = action.meta.arg.targetNodeId;
        const anchor = state.data.nodes.find((n) => n.id === targetNodeId);
        const rootNodeId =
          (anchor?.data?.chainRootNodeId as string) || targetNodeId;
        const chainDir = (anchor?.data?.chainDirection as "up" | "down") ?? "down";
        const sKey = sourcesKey(rootNodeId, chainDir);
        const session = state.chainSessions[sKey];
        if (session) {
          session.chainStatus = "failed";
          session.chainError = msg;
        }
      });
    builder
      .addCase(fetchProductCard.pending, (state, action) => {
        if (state.loadSeq !== action.meta.arg.loadSeq) return;
        const nodeId = action.meta.arg.nodeId;
        const node = state.data.nodes.find((n) => n.id === nodeId);
        if (node) {
          node.data.productCardStatus = "loading";
          node.data.productCardError = null;
        }
      })
      .addCase(fetchProductCard.fulfilled, (state, action) => {
        if (state.loadSeq !== action.meta.arg.loadSeq || action.meta.arg.publishLive) return;
        const { nodeId, data } = action.payload;
        const node = state.data.nodes.find((n) => n.id === nodeId);
        if (node) {
          node.data.productCard = data.productCard;
          node.data.productCardKind = data.card_kind;
          node.data.productCardStatus = "succeeded";
          node.data.productCardError = null;
          // Преобразование получает название технологии из карточки (решение
          // заказчика): при построении шага модель называет его коротко
          // («Переработка полиамида-6 в нити и пленки»), а карточка — тем
          // именем, под которым технологию знают. У продукта название не
          // трогаем: по нему продукт опознаётся и ищется в реестре.
          if (node.type === "transformation") {
            const name = technologyNameFromCard(data.productCard);
            if (name) node.data.label = name;
          }
        }
      })
      .addCase(fetchProductCard.rejected, (state, action) => {
        if (state.loadSeq !== action.meta.arg.loadSeq) return;
        const nodeId = action.meta.arg.nodeId;
        const node = state.data.nodes.find((n) => n.id === nodeId);
        if (node) {
          node.data.productCardStatus = "failed";
          node.data.productCardError =
            (action.payload as string) || "product-card failed";
        }
      });
    // ── Технологическое описание шага (карточка преобразования) ──
    builder
      .addCase(fetchTechDescription.pending, (state, action) => {
        const node = state.data.nodes.find(
          (n) => n.id === action.meta.arg.nodeId,
        );
        if (node) {
          const up = action.meta.arg.direction === "up";
          node.data[up ? "techDescriptionStatusUp" : "techDescriptionStatusDown"] =
            "loading";
          node.data[up ? "techDescriptionErrorUp" : "techDescriptionErrorDown"] =
            null;
        }
      })
      .addCase(fetchTechDescription.fulfilled, (state, action) => {
        const { nodeId, techDescription, direction } = action.payload;
        const node = state.data.nodes.find((n) => n.id === nodeId);
        if (node) {
          const up = direction === "up";
          // Пишем в поле своего направления: у «вверх» и «вниз» разные продукты,
          // и общее поле затирало бы описание соседней вкладки.
          node.data[up ? "techDescriptionUp" : "techDescriptionDown"] =
            techDescription;
          node.data[up ? "techDescriptionStatusUp" : "techDescriptionStatusDown"] =
            "succeeded";
          node.data[up ? "techDescriptionErrorUp" : "techDescriptionErrorDown"] =
            null;
        }
      })
      .addCase(fetchTechDescription.rejected, (state, action) => {
        const node = state.data.nodes.find(
          (n) => n.id === action.meta.arg.nodeId,
        );
        if (node) {
          const up = action.meta.arg.direction === "up";
          node.data[up ? "techDescriptionStatusUp" : "techDescriptionStatusDown"] =
            "failed";
          node.data[up ? "techDescriptionErrorUp" : "techDescriptionErrorDown"] =
            (action.payload as string) || "tech-description failed";
        }
      });
    // ── Step-by-step chain ──
    builder
      .addCase(fetchChainStep.pending, (state, action) => {
        const session =
          state.stepChainSessions[action.meta.arg.sessionKey];
        if (session) {
          session.status = "loading";
          session.error = null;
        }
      })
      .addCase(fetchChainStep.fulfilled, (state, action) => {
        const { sessionKey, response } = action.payload;
        const session = state.stepChainSessions[sessionKey];
        if (!session) return;

        if (response.sourcesStatus === "insufficient") {
          session.status = "needs-sources";
          session.insufficientProducts =
            response.insufficientProducts ?? [];
          session.pendingStep = response.step;
          return;
        }

        session.pendingStep = response.step;
        session.status = "preview";
        session.error = null;
      })
      .addCase(fetchChainStep.rejected, (state, action) => {
        const session =
          state.stepChainSessions[action.meta.arg.sessionKey];
        if (session) {
          session.status = "failed";
          session.error =
            (action.payload as string) || "step chain request failed";
        }
      });
    // ── Step sources fetch ──
    builder
      .addCase(fetchStepSources.pending, (state, action) => {
        const session =
          state.stepChainSessions[action.meta.arg.sessionKey];
        if (session) {
          session.status = "fetching-sources";
          session.error = null;
        }
      })
      .addCase(fetchStepSources.fulfilled, (state, action) => {
        const { sessionKey, sources } = action.payload;
        const session = state.stepChainSessions[sessionKey];
        if (!session) return;
        session.accumulatedSources.push(...sources);
        session.status = "idle";
      })
      .addCase(fetchStepSources.rejected, (state, action) => {
        const session =
          state.stepChainSessions[action.meta.arg.sessionKey];
        if (session) {
          session.status = "needs-sources";
          session.error =
            (action.payload as string) || "sources fetch failed";
        }
      });
    // ── Step build (new /step/build route) ──
    builder
      .addCase(buildStep.pending, (state, action) => {
        const session = state.stepChainSessions[action.meta.arg.sessionKey];
        if (session) {
          session.status = "loading";
          session.error = null;
        }
      })
      .addCase(buildStep.fulfilled, (state, action) => {
        const { sessionKey, step, insufficientProducts } = action.payload;
        const session = state.stepChainSessions[sessionKey];
        if (!session) return;

        // Шаг родителя ВСЕГДА валиден (он построил детей) — показываем превью,
        // не блокируем. insufficientProducts здесь — это ДЕТИ без forward-
        // источников: используются в acceptPendingStep для маркеров «нужны
        // свежие источники», но построение шага родителя не блокируют.
        session.pendingStep = step;
        session.insufficientProducts = insufficientProducts;
        session.status = "preview";
        session.error = null;
      })
      .addCase(buildStep.rejected, (state, action) => {
        const session = state.stepChainSessions[action.meta.arg.sessionKey];
        if (session) {
          session.status = action.meta.aborted ? "idle" : "failed";
          session.error = action.meta.aborted
            ? null
            : (action.payload as string) || "step/build request failed";
        }
      });
  },
});

export const {
  appendLiveNodes,
  applyLiveConnection,
  applyGeneratedChange,
  completeGeneratedStep,
  refreshLiveLeaves,
  restoreMaterialBalances,
  connectWithFlow,
  updateNodeData,
  forceStepPreview,
  onNodesChange,
  onEdgesChange,
  onConnect,
  connectProductsViaStub,
  onReconnect,
  removeEdge,
  removeNode,
  removeNodes,
  setGraphData,
  setGraphName,
  clearGraphError,
  addNode,
  loadGraphFromFile,
  mergeGraphFromFile,
  setProductIds,
  restoreProductIds,
  setProducerForPid,
  popQueueHead,
  restoreStepPreview,
  initStepChainSession,
  acceptPendingStep,
  rejectPendingStep,
  undoLastStep,
  setStepChainContinueProduct,
  receiveSharedSources,
  addSourcesToPool,
  mergeBaseSources,
  clearSourcesPool,
  renamePresentation,
  createStepAlternativeNodes,
  removeStepAlternativeNodes,
  insertTransformationBetween,
  insertTransformationsForNeighbors,
  mergeProductNodes,
} = gptSlice.actions;
export default gptSlice.reducer;
