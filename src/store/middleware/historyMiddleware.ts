import { getPilotSession } from "../api/pilot-auth";
import type { Middleware } from "@reduxjs/toolkit";

import type { RootState } from "../store";
import type { CustomNode } from "../../types";
import {
  CODE_LABEL,
  readCodeOverrides,
} from "../../components/industry/codeOverrides";
import { getGraphData } from "../api/graph-api";
import {
  pushHistory,
  clearHistory,
  type HistoryEntry,
} from "../slices/historySlice";

type Entry = Omit<HistoryEntry, "id" | "at">;

/** Подпись узла по id — для читаемых записей вроде «Удалён узел «Этилен»». */
function labelOf(nodes: CustomNode[], id: string): string {
  const node = nodes.find((n) => n.id === id);
  const label = node?.data?.label;
  return typeof label === "string" && label.trim() ? label : id;
}

/** «Этилен», «Этилен и ещё 3» — короткая сводка по списку узлов. */
function summarize(nodes: CustomNode[], ids: string[]): string {
  if (!ids.length) return "";
  const first = labelOf(nodes, ids[0]);
  return ids.length === 1 ? `«${first}»` : `«${first}» и ещё ${ids.length - 1}`;
}

/** Действия, после которых история текущего полотна теряет смысл. */
function resetsHistory(type: string, before: RootState, after: RootState) {
  if (type === "graph/loadGraphFromFile") return true;
  if (getGraphData.fulfilled.type === type) return true;
  // setGraphData с пустым графом — это очистка полотна; раскладка тем же
  // экшеном узлы не теряет, её сбрасывать не надо.
  return (
    type === "graph/setGraphData" &&
    after.graph.data.nodes.length === 0 &&
    before.graph.data.nodes.length > 0
  );
}

/**
 * Подробности принятого шага: какое преобразование, из чего — во что, и
 * новые узлы. По ним в «Истории» видно, что за шаг, а чат с ИИ («построй
 * дальше») продолжает от его новых продуктов.
 */
function acceptedStep(before: RootState, after: RootState, added: number, addedEdges: number) {
  const prevIds = new Set(before.graph.data.nodes.map((n) => n.id));
  const nodes = after.graph.data.nodes;
  const fresh = nodes.filter((n) => !prevIds.has(n.id));
  const name = (id: string) => `«${String(nodes.find((n) => n.id === id)?.data?.label ?? "")}»`;
  const t = fresh.find((n) => n.type === "transformation" && n.data?.chainVariant !== "alt");
  const count = added > 0 ? `новых узлов: ${added}, связей: ${Math.max(addedEdges, 0)}` : "";
  if (!t) return { details: count || undefined, nodeIds: fresh.length ? fresh.map((n) => n.id) : undefined };
  const edges = after.graph.data.edges;
  const ins = edges.filter((e) => e.target === t.id).map((e) => name(e.source));
  const outs = edges.filter((e) => e.source === t.id).map((e) => name(e.target));
  const products = fresh.filter((n) => n.type === "product").map((n) => name(n.id));
  return {
    details: [
      `${name(t.id)}: ${ins.join(" + ")} → ${outs.join(", ")}`,
      products.length ? `новые продукты ${products.join(", ")}` : "",
      count,
    ]
      .filter(Boolean)
      .join("; "),
    nodeIds: fresh.map((n) => n.id),
  };
}

/**
 * Что записать в историю по этому действию. null — действие неинтересное.
 *
 * Состояние до и после нужно обоим концам: имена удаляемых узлов читаются
 * только из «до», а количество добавленных — только из разницы.
 */
function describe(
  type: string,
  payload: unknown,
  before: RootState,
  after: RootState,
): Entry | null {
  const prevNodes = before.graph.data.nodes;
  const nextNodes = after.graph.data.nodes;
  const added = nextNodes.length - prevNodes.length;
  const addedEdges = after.graph.data.edges.length - before.graph.data.edges.length;

  switch (type) {
    case "graph/loadGraphFromFile":
      return {
        kind: "open",
        title: "Граф открыт",
        details: `${nextNodes.length} узлов, ${after.graph.data.edges.length} связей`,
      };

    case getGraphData.fulfilled.type:
      return {
        kind: "create",
        title: "Граф построен по запросу",
        details: after.graph.originalPrompt ?? undefined,
      };

    case "graph/mergeGraphFromFile":
      return {
        kind: "merge",
        title: "Присоединён граф",
        details: `добавлено узлов: ${Math.max(added, 0)}`,
      };

    case "graph/setGraphData":
      if (nextNodes.length === 0 && prevNodes.length > 0) {
        return { kind: "clear", title: "Полотно очищено" };
      }
      return null;

    case "graph/addNode": {
      const node = nextNodes[nextNodes.length - 1];
      const p = payload as { type?: string; label?: string } | undefined;
      return {
        kind: "add",
        title: p?.type === "transformation" ? "Добавлено преобразование" : "Добавлен продукт",
        details: p?.label ? `«${p.label}»` : undefined,
        nodeIds: node ? [node.id] : undefined,
      };
    }

    case "graph/removeNode": {
      const id = payload as string;
      return {
        kind: "remove",
        title: "Узел удалён",
        details: `«${labelOf(prevNodes, id)}»`,
      };
    }

    case "graph/removeNodes": {
      const ids = (payload as string[]) ?? [];
      if (!ids.length) return null;
      return {
        kind: "remove",
        title: ids.length === 1 ? "Узел удалён" : `Удалено узлов: ${ids.length}`,
        details: summarize(prevNodes, ids),
      };
    }

    case "graph/updateNodeData": {
      const p = payload as
        | { nodeId: string; data: Record<string, unknown> }
        | undefined;
      if (!p) return null;
      const was = prevNodes.find((n) => n.id === p.nodeId);
      // Коды продукта, заданные вручную во вкладке «Промышленное знание»: что
      // поменялось, видно по кодам до и после.
      if ("codeOverrides" in p.data) {
        const before = readCodeOverrides(was?.data);
        const after = readCodeOverrides({
          codeOverrides: p.data.codeOverrides as CustomNode["data"]["codeOverrides"],
        });
        const changes = (["okpd2", "tnved"] as const)
          .filter((k) => before[k]?.code !== after[k]?.code)
          .map((k) => `${CODE_LABEL[k]} — ${after[k]?.code ?? "код реестра"}`);
        if (changes.length) {
          return {
            kind: "edit",
            title: "Изменены коды продукта",
            details: `«${labelOf(prevNodes, p.nodeId)}»: ${changes.join(", ")}`,
            nodeIds: [p.nodeId],
          };
        }
      }
      // Коды, определённые моделью («Определение кодов»): какие легли на узел.
      if ("modelCodes" in p.data) {
        const after = (p.data.modelCodes ?? {}) as NonNullable<CustomNode["data"]["modelCodes"]>;
        const parts = (["okpd2", "tnved"] as const)
          .filter((k) => after[k])
          .map((k) => `${CODE_LABEL[k]} — ${after[k]!.display ?? after[k]!.code}`);
        return {
          kind: "edit",
          title: "Определены коды продукта моделью",
          details: `«${labelOf(prevNodes, p.nodeId)}»: ${parts.length ? parts.join(", ") : "коды не определены"}`,
          nodeIds: [p.nodeId],
        };
      }
      // Расчёты материального баланса: пришёл новый (посчитан или взят из
      // базы), убран или в нём поправили проценты вручную. Готовые расчёты,
      // подтянутые при открытии графа (silent), — не событие: их никто не
      // делал.
      if ("materialBalances" in p.data) {
        if ((p as { silent?: boolean }).silent) return null;
        type Calc = {
          record?: {
            id?: number;
            kind?: string;
            refs?: Array<{ ref: string; name: string; role: string }>;
          };
          fromCache?: boolean;
          nodeIds?: Record<string, string>;
          shares?: Record<string, number>;
        };
        const list = (v: unknown) => (Array.isArray(v) ? (v as Calc[]) : []);
        const before = list(was?.data?.materialBalances);
        const after = list(p.data.materialBalances);
        const idsOf = (l: Calc[]) => new Set(l.map((c) => c.record?.id));
        const added = after.filter((c) => !idsOf(before).has(c.record?.id));
        const removed = before.filter((c) => !idsOf(after).has(c.record?.id));
        // Расчёт преобразования — «→ продукты»; прежний расчёт пары — пара.
        const pair = (c: Calc) =>
          c.record?.kind === "transformation"
            ? `→ ${(c.record.refs ?? [])
                .filter((r) => r.role === "target")
                .map((r) => labelOf(prevNodes, c.nodeIds?.[r.ref] ?? "") || r.name)
                .join(", ")}`
            : `${labelOf(prevNodes, c.nodeIds?.P1 ?? "")} → ${labelOf(prevNodes, c.nodeIds?.P2 ?? "")}`;
        const changed = added[0] ?? removed[0];
        if (!changed) {
          const sharesOf = (c: Calc | undefined) => JSON.stringify(c?.shares ?? {});
          const edited = after.find(
            (c) => sharesOf(c) !== sharesOf(before.find((b) => b.record?.id === c.record?.id)),
          );
          if (!edited) return null;
          const count = Object.keys(edited.shares ?? {}).length;
          return {
            kind: "edit",
            title: "Поправлены проценты материального баланса",
            details: `«${labelOf(prevNodes, p.nodeId)}»: ${pair(edited)} — ${
              count ? `правок вручную: ${count}` : "все проценты — как у модели"
            }`,
            nodeIds: [p.nodeId],
          };
        }
        return {
          kind: "edit",
          title: added.length
            ? changed.fromCache
              ? "Материальный баланс взят из базы"
              : "Рассчитан материальный баланс"
            : "Расчёт материального баланса убран",
          details: `«${labelOf(prevNodes, p.nodeId)}»: ${pair(changed)}`,
          nodeIds: [p.nodeId],
        };
      }
      // Пишем только смысловые правки: подпись и описание. Прочие поля
      // (источники, техописание, флаги) приходят пачками и залили бы историю.
      if (typeof p.data.label === "string" && p.data.label !== was?.data?.label) {
        return {
          kind: "edit",
          title: "Узел переименован",
          details: `«${was?.data?.label ?? "—"}» → «${p.data.label}»`,
          nodeIds: [p.nodeId],
        };
      }
      if (
        typeof p.data.description === "string" &&
        p.data.description !== was?.data?.description
      ) {
        return {
          kind: "edit",
          title: "Изменено описание узла",
          details: `«${labelOf(prevNodes, p.nodeId)}»`,
          nodeIds: [p.nodeId],
        };
      }
      return null;
    }

    case "graph/setGraphName":
      return {
        kind: "edit",
        title: "Граф переименован",
        details: after.graph.originalPrompt ?? undefined,
      };

    case "graph/onConnect": {
      const p = payload as { source?: string; target?: string } | undefined;
      if (!p?.source || !p?.target) return null;
      return {
        kind: "link",
        title: "Добавлена связь",
        details: `«${labelOf(nextNodes, p.source)}» → «${labelOf(nextNodes, p.target)}»`,
        nodeIds: [p.source, p.target],
      };
    }

    case "graph/removeEdge": {
      const edge = before.graph.data.edges.find((e) => e.id === payload);
      return edge
        ? {
            kind: "link",
            title: "Связь удалена",
            details: `«${labelOf(prevNodes, edge.source)}» → «${labelOf(prevNodes, edge.target)}»`,
            nodeIds: [edge.source, edge.target],
          }
        : { kind: "link", title: "Связь удалена" };
    }

    case "graph/acceptPendingStep":
      // Шаг, который уже стоит на графе или замкнул бы петлю, граф не меняет:
      // «Шаг принят» в истории тогда был бы неправдой.
      if (added === 0 && addedEdges <= 0) {
        return {
          kind: "step",
          title: "Шаг не добавлен",
          details: "граф не изменился: такой шаг уже есть или он замкнул бы петлю",
        };
      }
      return { kind: "step", title: "Шаг принят", ...acceptedStep(before, after, added, addedEdges) };

    case "graph/rejectPendingStep":
      return { kind: "step", title: "Шаг отклонён" };

    case "graph/undoLastStep":
      return {
        kind: "step",
        title: "Последний шаг отменён",
        details: added < 0 ? `убрано узлов: ${-added}` : undefined,
      };

    case "graph/createStepAlternativeNodes": {
      const p = payload as
        | { nodeId: string; alternatives?: unknown[] }
        | undefined;
      return {
        kind: "add",
        title: "Добавлены альтернативы",
        details: `${p?.alternatives?.length ?? 0} для «${labelOf(prevNodes, p?.nodeId ?? "")}»`,
        nodeIds: p?.nodeId ? [p.nodeId] : undefined,
      };
    }

    case "graph/removeStepAlternativeNodes": {
      const p = payload as { nodeId: string } | undefined;
      return {
        kind: "remove",
        title: "Альтернативы убраны",
        details: p?.nodeId ? `«${labelOf(prevNodes, p.nodeId)}»` : undefined,
        nodeIds: p?.nodeId ? [p.nodeId] : undefined,
      };
    }

    case "graph/insertTransformationBetween":
    case "graph/insertTransformationsForNeighbors":
      return {
        kind: "add",
        title: "Вставлено преобразование",
        details: added > 0 ? `новых узлов: ${added}` : undefined,
      };

    case "savedGraphs/markGraphSaved":
      // Снятие пометки «не сохранено» после открытия графа сохранением не
      // является: иначе у каждого открытого графа в истории заводилась запись
      // «Граф сохранён», которой не соответствует никакая запись на сервер.
      if ((payload as { opened?: boolean })?.opened) return null;
      return {
        kind: "save",
        title: "Граф сохранён",
        details: after.savedGraphs.openedGraphName ?? undefined,
      };

    default:
      return null;
  }
}

/**
 * История действий над графом (раздел «История» левого рельса).
 *
 * Живёт в middleware, а не в компонентах: действия приходят из карточки узла,
 * контекстных меню, полотна и библиотеки — собрать их в одном месте можно
 * только на уровне стора. Записи читаются и из «до», и из «после», поэтому
 * состояние снимается по обе стороны от next().
 */
export const historyMiddleware: Middleware =
  (store) => (next) => (action) => {
    const type = (action as { type?: string }).type;
    if (typeof type !== "string" || type.startsWith("history/")) {
      return next(action);
    }

    if ((action as { meta?: { skipLocalHistory?: boolean } }).meta?.skipLocalHistory) return next(action);

    const before = store.getState() as RootState;
    const result = next(action);
    const after = store.getState() as RootState;

    // Смена графа обнуляет историю: она про то, что делали с этим полотном.
    if (resetsHistory(type, before, after)) {
      store.dispatch(clearHistory());
    }

    const entry = describe(
      type,
      (action as { payload?: unknown }).payload,
      before,
      after,
    );
    if (entry) {
      const { user } = getPilotSession();
      store.dispatch(pushHistory({ ...entry, ...(user && { author: { userId: user.id, name: user.name } }) }));
    }

    return result;
  };
