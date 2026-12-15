import { useMemo } from "react";

import { useFocusNode } from "../../hooks/useFocusNode";
import { useAppSelector } from "../../store/hooks";
import type { BuildActivity, BuildStage } from "../../store/liveGraphOperations";
import styles from "./BuildActivityList.module.css";

const STAGES: Record<BuildStage, string> = {
  sources: "ищет источники",
  aggregate: "обобщает источники",
  building: "строит по запросу",
  review: "просматривает результат перед добавлением",
  applying: "сохраняет в общем графе",
  done: "добавил результат",
  error: "запрос требует внимания",
};

export function BuildActivityList({ tasks }: { tasks: BuildActivity[] }) {
  const nodes = useAppSelector((state) => state.graph.data.nodes);
  const focusNode = useFocusNode();
  const names = useMemo(() => new Map(nodes.map(({ id, data }) => [id, String(data.label || id)])), [nodes]);

  return (
    <ul className={styles.list} aria-label="Запросы на графе" aria-live="polite">
      {tasks.map(({ taskId, nodeId, actorName, kind, direction, relatedNodeIds, stage }) => {
        const anchor = names.get(nodeId);
        const related = (relatedNodeIds ?? []).map((id) => names.get(id)).filter(Boolean);
        const product = anchor ? `«${anchor}»` : nodeId;
        const others = related.map((name) => `«${name}»`).join(", ");
        const path = kind === "transformation" && others
          ? (direction === "up" ? `${others} → ${product}` : `${product} → ${others}`)
          : [direction === "up" ? "вверх от" : direction === "down" ? "вниз от" : "", product].filter(Boolean).join(" ");
        const subject = `${kind === "step" ? "Шаг" : "Преобразование"} ${path}${kind === "step" && others ? ` · ${others}` : ""}`;
        const status = STAGES[stage];
        const title = `${actorName} · ${subject} · ${status}`;
        return (
          <li key={taskId} className={styles.item} title={title}>
            <strong>{actorName}</strong> · {anchor
              ? <button className={styles.node} type="button" onClick={() => focusNode(nodeId)}>{subject}</button>
              : subject} · {status}
          </li>
        );
      })}
    </ul>
  );
}
