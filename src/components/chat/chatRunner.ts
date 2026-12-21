// Выполнить предложение ИИ (PG-MIGRATION.md, этапы 4.4–4.6).
//
// Автопилот выполняет действия по очереди и возвращает итоги в разговор.

import type { SubmitLiveEdit } from "../../store/liveGraphOperations";
import type { Store } from "@reduxjs/toolkit";

import type { AppDispatch, RootState } from "../../store/store";
import type { ChatProposal } from "../../store/api/chat-api";
import {
  pickBalanceTransformation,
  runMaterialBalance,
  setBalanceKnownData,
  setDraftBasis,
} from "../../store/slices/materialBalanceSlice";
import { STATUS_TEXT, statusReason, type MaterialBalanceCalc } from "../../utils/materialBalance";
import { setGraphData, updateNodeData } from "../../store/slices/gptSlice";
import { pushHistory } from "../../store/slices/historySlice";
import { loadSavedGraph } from "../../store/api/saved-graph-api";
import { importChain } from "../../utils/importChain";
import { lastUndoable, takeBefore } from "./chatUndo";
import { addBookmark, removeBookmark } from "../../store/slices/bookmarksSlice";
import { cancelAutoStep, startAutoStep, type AutoStepUntil } from "../flow-panel/stepAutopilot";
import {
  requestAdd,
  requestAutoFocus,
  requestCardTab,
  requestDelete,
  requestFillCard,
  requestLayout,
  requestMerge,
  requestRename,
  requestUnlayout,
  runCodesHidden,
  showNodes,
} from "./chatActions";

export type AppStore = Store<RootState> & { dispatch: AppDispatch };

/** Итог действия: ok — сделано (или открыто человеку), text — что вышло. */
export interface ProposalOutcome {
  ok: boolean;
  text: string;
  needsEvidence?: boolean;
}

/**
 * Действия, которые меняют граф, — перед первым из них чат запоминает граф
 * (chatUndo.ts), чтобы их можно было отменить.
 */
export const UNDOABLE: ChatProposal["kind"][] = [
  "step",
  "add",
  "rename",
  "merge",
  "delete",
  "alternatives",
  "layout",
  "unlayout",
  "describe",
  "fillcard",
  "import",
];

/**
 * Не действия: план ждёт кнопки человека, отчёт — это сам ответ. Автопилот
 * их не выполняет, у карточек остаются кнопки.
 */
export const NOT_ACTIONS: ChatProposal["kind"][] = ["plan", "report"];

const DIR = { up: "вверх", down: "вниз" } as const;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const q = (s: string) => `«${s}»`;

/** Дождаться условия: состояние меняется после событий окна и перерисовки. */
async function waitFor(test: () => boolean, ms: number, signal: AbortSignal): Promise<boolean> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(100)) {
    signal.throwIfAborted();
    if (test()) return true;
  }
  signal.throwIfAborted();
  return test();
}

export const sharedKinds: ChatProposal["kind"][] = [
  "add", "rename", "delete", "step", "sources", "show", "tech", "layout", "plan", "report", "describe", "fillcard",
];

export type SharedRound = {
  graphId: string;
  loadSeq: number;
  version: number;
  submit: SubmitLiveEdit;
};

export async function executeProposal(p: ChatProposal, store: AppStore, signal: AbortSignal, shared?: SharedRound): Promise<ProposalOutcome> {
  signal.throwIfAborted();
  const nodes = () => store.getState().graph.data.nodes;
  const exists = (id: string) => nodes().some((n) => n.id === id);
  const gone = (label: string): ProposalOutcome => ({ ok: false, text: `узла ${q(label)} уже нет на графе` });

  const { graph, savedGraphs } = store.getState();
  if (shared || savedGraphs?.openedLiveSync) {
    const role = savedGraphs?.openedAccess?.role;
    if (!shared || !savedGraphs?.openedLiveSync || savedGraphs.openedGraphId !== shared.graphId ||
        graph.loadSeq !== shared.loadSeq || savedGraphs.openedGraphVersion !== shared.version ||
        (role !== "editor" && role !== "owner")) {
      return { ok: false, text: "Граф или права изменились. Проверьте граф и повторите поручение." };
    }
    const result = async (accepted: Promise<boolean>, text: string) => await accepted
      ? { ok: true, text }
      : { ok: false, text: "Сервер не подтвердил изменение. Проверьте общий граф." };
    const baseVersion = shared.version;
    switch (p.kind) {
      case "add": {
        const label = p.label.trim();
        if (!p.id || !label || nodes().some(n => n.id === p.id ||
          (n.type === "product" && String(n.data.label).trim().toLowerCase() === label.toLowerCase()))) {
          return { ok: false, text: "Продукт уже существует или не указан его идентификатор." };
        }
        const near = nodes().find(n => n.id === p.nearId);
        if (p.nearId && !near) return gone(p.nearLabel ?? p.nearId);
        const origin = near ?? nodes().reduce<(typeof graph.data.nodes)[number] | undefined>((right, n) =>
          !right || right.position.x < n.position.x ? n : right, undefined);
        const position = origin ? { x: origin.position.x + 280, y: origin.position.y } : { x: 0, y: 0 };
        while (nodes().some(n => Math.abs(n.position.x - position.x) < 240 && Math.abs(n.position.y - position.y) < 90)) {
          position.y += 100;
        }
        return result(shared.submit({ id: p.id, type: "product", label, position, baseVersion }), `добавлен продукт ${q(label)}`);
      }
      case "rename":
        if (!exists(p.nodeId)) return gone(p.label);
        return result(shared.submit({ kind: "edit_card", nodeId: p.nodeId, expectedFields: { label: p.label },
          fields: { label: p.newLabel } }), `${q(p.label)} переименован в ${q(p.newLabel)}`);
      case "delete":
        return result(shared.submit({ kind: "remove_nodes", ids: p.nodes.map(n => n.id), baseVersion }),
          `удалены со связями: ${p.nodes.map(n => q(n.label)).join(", ")}`);
      case "layout":
        return result(requestLayout(signal), "общий граф разложен заново");
      case "describe": {
        const node = nodes().find(item => item.id === p.nodeId);
        if (!node) return gone(p.label);
        const fields = {
          description: p.description,
          ...(p.industry && { industry: p.industry }),
          ...(p.mainPurpose && { mainPurpose: p.mainPurpose }),
        };
        const expectedFields = Object.fromEntries(Object.keys(fields).map(key => [key, String(node.data[key] ?? "")]));
        return result(shared.submit({ kind: "edit_card", nodeId: p.nodeId, fields, expectedFields }),
          `описание ${q(p.label)} записано`);
      }
      case "fillcard":
      case "sources":
      case "step":
      case "tech":
      case "show":
        break;
      default:
        return { ok: false, text: "Эта команда недоступна на совместном графе." };
    }
  }

  switch (p.kind) {
    case "show":
    case "codes": {
      const present = p.nodes.filter((n) => exists(n.id));
      if (!present.length) return { ok: false, text: "этих узлов уже нет на графе" };
      const names = present.map((n) => q(n.label)).join(", ");
      if (p.kind === "show") {
        showNodes(present.map((n) => n.id));
        return { ok: true, text: `показаны на графе: ${names}` };
      }
      // Автопилот: окно кодов скрыто и само подбирает — это запросы к модели.
      const summary = await runCodesHidden(present.map((n) => n.id), signal);
      return summary ? { ok: true, text: `${names}: ${summary}` } : { ok: false, text: `коды для ${names} не подбирались` };
    }

    case "add": {
      const id = requestAdd(p.label, p.nearId, p.id);
      return id ? { ok: true, text: `добавлен продукт ${q(p.label)}${p.nearLabel ? ` рядом с ${q(p.nearLabel)}` : ""}` } : { ok: false, text: `продукт ${q(p.label)} не добавлен` };
    }

    case "rename":
      if (!exists(p.nodeId)) return gone(p.label);
      return requestRename(p.nodeId, p.newLabel)
        ? { ok: true, text: `${q(p.label)} переименован в ${q(p.newLabel)}` }
        : { ok: false, text: `${q(p.label)} не переименован (граф только для чтения?)` };

    case "merge":
      if (!exists(p.fromId)) return gone(p.fromLabel);
      if (!exists(p.intoId)) return gone(p.intoLabel);
      return requestMerge(p.fromId, p.intoId)
        ? { ok: true, text: `${q(p.fromLabel)} объединён с ${q(p.intoLabel)}` }
        : { ok: false, text: `${q(p.fromLabel)} и ${q(p.intoLabel)} не объединены` };

    case "tech":
      if (!exists(p.nodeId)) return gone(p.label);
      requestCardTab(p.nodeId, "tech");
      return { ok: true, text: `открыто технологическое описание ${q(p.label)}` };

    case "balance":
      return runBalance(p, store, exists, signal);

    case "step":
      return runStep(p, store, exists, signal);

    case "sources":
      return runSources(p, exists, signal);

    case "alternatives":
      return runAlternatives(p, store, exists, signal);

    case "delete": {
      const present = p.nodes.filter((n) => exists(n.id));
      if (!present.length) return { ok: false, text: "этих узлов уже нет на графе" };
      const names = present.map((n) => q(n.label)).join(", ");
      return requestDelete(present.map((n) => n.id))
        ? { ok: true, text: `удалены со связями: ${names}` }
        : { ok: false, text: `не удалены: ${names} (граф только для чтения?)` };
    }

    case "layout":
      return await requestLayout(signal)
        ? { ok: true, text: "граф разложен заново (вернуть прежнюю раскладку можно)" }
        : { ok: false, text: "граф не разложен: в «Фокусе» и на пустом графе раскладки нет" };

    case "unlayout": {
      const r = requestUnlayout();
      if (r === "all") return { ok: true, text: "раскладка возвращена, как была до последней «Разложить»" };
      if (r === "positions") {
        return { ok: true, text: "узлы возвращены на прежние места; то, что добавили после раскладки, осталось где было" };
      }
      return { ok: false, text: "вернуть нечего: раскладку в этом графе ещё не меняли" };
    }

    case "describe": {
      if (!exists(p.nodeId)) return gone(p.label);
      store.dispatch(
        updateNodeData({
          nodeId: p.nodeId,
          data: {
            description: p.description,
            ...(p.industry ? { industry: p.industry } : {}),
            ...(p.mainPurpose ? { mainPurpose: p.mainPurpose } : {}),
          },
        }),
      );
      return { ok: true, text: `описание ${q(p.label)} записано` };
    }

    case "fillcard": {
      if (!exists(p.nodeId)) return gone(p.label);
      try {
        await requestFillCard(p.nodeId, signal);
      } catch (e) {
        return { ok: false, text: `карточка ${q(p.label)} не заполнена: ${e instanceof Error ? e.message : String(e)}` };
      }
      return { ok: true, text: `карточка ${q(p.label)} заполнена — вкладка «Технологическое описание»` };
    }

    case "undo": {
      const msgId = lastUndoable();
      const before = msgId ? takeBefore(msgId) : null;
      if (!before) return { ok: false, text: "отменять нечего: после открытия графа ИИ ничего на нём не менял" };
      store.dispatch(setGraphData(before));
      store.dispatch(pushHistory({ kind: "edit", title: "Отменены действия ИИ", details: "граф — как до ответа чата" }));
      return { ok: true, text: "действия ИИ отменены — граф, каким был до них" };
    }

    case "import":
      return runImport(p, store, exists, signal);

    case "plan":
      return { ok: true, text: `план «${p.title}» — ждёт «Выполнить план»` };

    case "report":
      return { ok: true, text: `отчёт «${p.title}» — его можно скачать` };

    case "bookmark": {
      const present = p.nodes.filter((n) => exists(n.id));
      if (!present.length) return { ok: false, text: "этих узлов уже нет на графе" };
      for (const n of present) {
        if (p.remove) store.dispatch(removeBookmark(n.id));
        else {
          const node = nodes().find((x) => x.id === n.id);
          store.dispatch(addBookmark({ nodeId: n.id, label: n.label, kind: node?.type === "transformation" ? "transformation" : "product" }));
        }
      }
      const names = present.map((n) => q(n.label)).join(", ");
      return { ok: true, text: p.remove ? `убраны из закладок: ${names}` : `в закладках: ${names}` };
    }
  }
}

/**
 * Скрытый мастер шага выбирает узел и подводит к нему камеру.
 */
async function startStepWizard(
  nodeId: string,
  label: string,
  direction: "up" | "down",
  until: AutoStepUntil,
  signal: AbortSignal,
  web = false,
) {
  signal.throwIfAborted();
  const result = startAutoStep(nodeId, direction, until, { web, headless: true, signal });
  signal.addEventListener("abort", cancelAutoStep, { once: true });
  try {
    requestAutoFocus(nodeId, label, direction);
    return await result;
  } finally {
    signal.removeEventListener("abort", cancelAutoStep);
  }
}

/**
 * Кусок цепочки из графа библиотеки: граф загружается с сервера, нужные шаги
 * встают у продукта (utils/importChain.ts). Без запросов к модели.
 */
async function runImport(
  p: Extract<ChatProposal, { kind: "import" }>,
  store: AppStore,
  exists: (id: string) => boolean,
  signal: AbortSignal,
): Promise<ProposalOutcome> {
  if (!exists(p.nodeId)) return { ok: false, text: `узла ${q(p.label)} уже нет на графе` };
  let library;
  try {
    library = await loadSavedGraph(p.graphId, signal);
  } catch (e) {
    return { ok: false, text: `граф ${q(p.graphName)} не загрузился: ${e instanceof Error ? e.message : String(e)}` };
  }
  signal.throwIfAborted();
  const graph = store.getState().graph.data;
  const r = importChain(graph, library.graph ?? { nodes: [], edges: [] }, {
    anchorId: p.nodeId,
    libraryNodeId: p.libraryNodeId,
    direction: p.direction,
    depth: p.depth,
    newId: () => `lib-${crypto.randomUUID()}`,
  });
  if (!r) return { ok: false, text: `в графе ${q(p.graphName)} нет ${q(p.label)}` };
  if (!r.addedIds.length) return { ok: true, text: `из ${q(p.graphName)}: всё это уже есть на графе` };
  store.dispatch(setGraphData({ nodes: r.nodes, edges: r.edges }));
  const what = [
    r.transformations.length ? `шаги ${r.transformations.map(q).join(", ")}` : "",
    r.newProducts.length ? `новые продукты ${r.newProducts.map(q).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  store.dispatch(pushHistory({ kind: "merge", title: `Взято из графа «${p.graphName}»`, details: what }));
  showNodes(r.addedIds);
  return { ok: true, text: `из ${q(p.graphName)} ${DIR[p.direction]} от ${q(p.label)}: ${what}` };
}

/**
 * Баланс — как кнопка «Рассчитать» у выбранного для расчёта преобразования.
 * Автопилот считает баланс без открытия карточки. Данные
 * от модели (на тонну какого сырья, «Известные данные») ложатся в черновик
 * расчёта, как если бы их вписал человек. Готовый расчёт из базы приходит
 * за секунды — ждём его; новый идёт минуты — не держим чат, итог придёт
 * уведомлением.
 *
 * Итог — по самому расчёту, а не по числу расчётов: новый расчёт тех же
 * продуктов заменяет прежний, и повтор из чата назывался «нет сырья или
 * продуктов» (20.11), хотя расчёт пришёл.
 */
async function runBalance(
  p: Extract<ChatProposal, { kind: "balance" }>,
  store: AppStore,
  exists: (id: string) => boolean,
  signal: AbortSignal,
): Promise<ProposalOutcome> {
  const { nodeId, label } = p;
  if (!exists(nodeId)) return { ok: false, text: `узла ${q(label)} уже нет на графе` };
  const busy = () =>
    Object.values(store.getState().materialBalance.jobs).some(
      (j) => j.transformationId === nodeId && (j.status === "running" || j.status === "starting"),
    );
  if (busy()) return { ok: true, text: `расчёт баланса ${q(label)} уже идёт — итог придёт уведомлением` };
  store.dispatch(pickBalanceTransformation(nodeId));
  const picked = await waitFor(() => store.getState().materialBalance.selection?.transformationId === nodeId, 5000, signal);
  if (!picked) return { ok: false, text: `баланс ${q(label)}: преобразование не выбралось для расчёта` };
  // Выбор преобразования начинает черновик заново — данные чата после него.
  const isInput = (id: string) =>
    store.getState().graph.data.edges.some((e) => e.source === id && e.target === nodeId);
  if (p.basisId && isInput(p.basisId)) store.dispatch(setDraftBasis(p.basisId));
  if (p.knownData) store.dispatch(setBalanceKnownData(p.knownData));
  const latest = () =>
    (store.getState().graph.data.nodes.find((n) => n.id === nodeId)?.data?.materialBalances as MaterialBalanceCalc[] | undefined)?.[0];
  const before = latest();
  const failedBefore = new Set(
    Object.entries(store.getState().materialBalance.jobs)
      .filter(([, j]) => j.transformationId === nodeId && j.status === "failed")
      .map(([k]) => k),
  );
  await store.dispatch(runMaterialBalance({ force: p.force, signal }));
  signal.throwIfAborted();
  const after = latest();
  if (after && (!before || after.addedAt !== before.addedAt || after.record.id !== before.record.id)) {
    const r = after.record;
    const reason = r.status === "calculated" ? null : statusReason(r);
    return {
      ok: r.status === "calculated" || r.status === "partial",
      text: `баланс ${q(label)}: ${STATUS_TEXT[r.status].toLowerCase()}${after.fromCache ? " (готовый расчёт из базы — заново: recalc)" : ""}${reason ? ` — ${reason.replace(/\s+/g, " ").slice(0, 400)}` : ""}`,
    };
  }
  const failed = Object.entries(store.getState().materialBalance.jobs).find(
    ([k, j]) => j.transformationId === nodeId && j.status === "failed" && !failedBefore.has(k),
  );
  if (failed) return { ok: false, text: `баланс ${q(label)} не рассчитан: ${failed[1].error ?? "ошибка"}` };
  return { ok: false, text: `баланс ${q(label)} не запущен: у преобразования нет сырья или продуктов` };
}

/**
 * Шаг: скрытый мастер у узла проходит этапы и добавляет шаг.
 */
async function runStep(
  p: Extract<ChatProposal, { kind: "step" }>,
  store: AppStore,
  exists: (id: string) => boolean,
  signal: AbortSignal,
): Promise<ProposalOutcome> {
  if (!exists(p.nodeId)) return { ok: false, text: `узла ${q(p.label)} уже нет на графе` };
  const what = `шаг ${DIR[p.direction]} от ${q(p.label)}`;
  const sessionKey = `step::${p.nodeId}::${p.direction}`;
  const previousStep = store.getState().graph.stepChainSessions[sessionKey]?.steps.at(-1);
  const r = await startStepWizard(p.nodeId, p.label, p.direction, "add", signal);
  if (r.status === "preview") return { ok: true, text: `превью: ${what} — посмотрите и нажмите «Добавить шаг»` };
  if (r.status === "cancelled") return { ok: false, text: `${what} остановлен` };
  if (r.status === "needs-evidence") {
    return { ok: false, needsEvidence: true, text: `${what} не добавлен: ${r.error}` };
  }
  if (r.status !== "added") return { ok: false, text: `${what} не построен: ${r.error ?? "мастер не добавил преобразование"}` };
  signal.throwIfAborted();
  const graph = store.getState().graph;
  const step = graph.stepChainSessions[sessionKey]?.steps.at(-1);
  const transformation = graph.data.nodes.find(
    (node) => node.type === "transformation" && node.id === step?.transformationNodeId,
  );
  if (!step || step === previousStep || step.fromProductNodeId !== p.nodeId || !transformation) {
    return { ok: false, text: `${what} не добавлен: на графе не появилось нового преобразования или связей` };
  }

  const connectedIds = new Set<string>();
  for (const edge of graph.data.edges) {
    if (edge.source === transformation.id) connectedIds.add(edge.target);
    if (edge.target === transformation.id) connectedIds.add(edge.source);
  }
  const products = graph.data.nodes.filter((node) => node.type === "product" && connectedIds.has(node.id));
  const otherProducts = products.filter((node) => node.id !== p.nodeId);
  if (!connectedIds.has(p.nodeId) || !otherProducts.length) {
    return { ok: false, text: `${what} не добавлен: преобразование не связано с исходным и следующим продуктами` };
  }

  showNodes([p.nodeId, transformation.id, ...otherProducts.map((node) => node.id)], p.direction);
  const newIds = new Set(step.newProductNodeIds);
  const newProducts = products.filter((node) => newIds.has(node.id)).map((node) => q(String(node.data?.label ?? "")));
  const parts = [
    `преобразование ${q(String(transformation.data?.label ?? ""))}`,
    newProducts.length ? `новые продукты ${newProducts.join(", ")}` : "",
  ].filter(Boolean);
  const result = `${what} добавлен — ${parts.join("; ")}`;
  return { ok: true, text: r.partial ? `${result}. Состав шага подтверждён частично.` : result };
}

/**
 * Источники: мастер у продукта проходит только первый этап — база, а нет её
 * (или просили интернет) — поиск моделью. Шаг не строится: найденное ждёт в
 * мастере, «Построить шаг» его возьмёт.
 */
async function runSources(
  p: Extract<ChatProposal, { kind: "sources" }>,
  exists: (id: string) => boolean,
  signal: AbortSignal,
): Promise<ProposalOutcome> {
  if (!exists(p.nodeId)) return { ok: false, text: `узла ${q(p.label)} уже нет на графе` };
  const what = `источники для ${q(p.label)} (${DIR[p.direction]}${p.web ? ", поиск в интернете" : ""})`;
  const r = await startStepWizard(p.nodeId, p.label, p.direction, "sources", signal, !!p.web);
  if (r.status === "cancelled") return { ok: false, text: `поиск: ${what} — остановлен` };
  if (r.status !== "sources") return { ok: false, text: `${what}: ${r.error ?? "не нашлись"}` };
  const list = (r.sources ?? []).map(q).join("; ");
  return { ok: true, text: `${what}: ${r.sourcesCount ?? 0} — ${list} (в мастере шага; шаг из них — «Построить шаг»)` };
}

/**
 * Альтернативы без шага: мастер — до обобщения, по нему фиолетовые
 * варианты встают на граф (Flow, createStepAlternativeNodes). Окон нет ни
 * в каком режиме: смотреть есть на что — на сами узлы.
 */
async function runAlternatives(
  p: Extract<ChatProposal, { kind: "alternatives" }>,
  store: AppStore,
  exists: (id: string) => boolean,
  signal: AbortSignal,
): Promise<ProposalOutcome> {
  if (!exists(p.nodeId)) return { ok: false, text: `узла ${q(p.label)} уже нет на графе` };
  const what = `альтернативы ${q(p.label)} (${p.direction === "up" ? "способы получения" : "пути переработки"})`;
  const r = await startStepWizard(p.nodeId, p.label, p.direction, "aggregate", signal);
  if (r.status === "cancelled") return { ok: false, text: `${what}: остановлено` };
  if (r.status !== "aggregate") return { ok: false, text: `${what}: ${r.error ?? "не нашлись"}` };
  const alts = () =>
    store
      .getState()
      .graph.data.nodes.filter(
        (n) => n.data?.chainVariant === "alt" && n.data?.chainRootNodeId === p.nodeId && n.data?.stepAltDirection === p.direction,
      );
  // Узлы альтернатив Flow ставит по обобщению следом.
  await waitFor(() => alts().length > 0, 1500, signal);
  const found = alts();
  if (!found.length) return { ok: true, text: `${what}: в источниках один способ — альтернатив нет` };
  showNodes(found.map((n) => n.id));
  return { ok: true, text: `${what} на графе: ${found.map((n) => q(String(n.data?.label ?? ""))).join("; ")}` };
}
