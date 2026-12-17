import { useEffect, useMemo, useState } from "react";
import {
  useEdges,
  useNodes,
  useReactFlow,
  useStore,
  useViewport,
} from "@xyflow/react";

import { useAppSelector } from "../../store/hooks";
import type { CustomNode } from "../../types";
import { computeViewportStats } from "../../utils/viewportStats";
import { graphSignature } from "../../utils/graphSignature";
import { plural } from "../../utils/plural";
import {
  ChainLengthIcon,
  FitViewIcon,
  LinkIcon,
  NodesCountIcon,
  ShieldCheckIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "../icons";
import styles from "./StatusBar.module.css";
import type { LiveGraphStatus } from "../../hooks/useLiveGraph";

const liveLabels = {
  connecting: "Подключение…",
  ready: "Совместная работа",
  offline: "Восстанавливаем связь…",
  recovering: "Синхронизируем граф…",
  conflict: "На сервере новая версия. Ваш черновик открыт.",
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

interface StatusBarProps {
  /**
   * Просмотр по ссылке: граф чужой, сохранять нечего — остаются счётчики и
   * масштаб, без строки о сохранении.
   */
  readOnly?: boolean;
  liveStatus?: LiveGraphStatus;
  liveSaving?: boolean;
  resolveLiveConflict?: () => void;
}

/**
 * Нижняя строка состояния: счётчики по видимой области, масштаб и состояние
 * сохранения. Кнопки масштаба переехали сюда с правого рельса полотна.
 *
 * Счётчики намеренно считаются по видимой области, а не по всему графу:
 * на объединённых графах в несколько сотен узлов «всего узлов» ни о чём не
 * говорит, а «сколько сейчас на экране» — говорит.
 */
export const StatusBar = ({ readOnly = false, liveStatus, liveSaving, resolveLiveConflict }: StatusBarProps) => {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const viewport = useViewport();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);

  // Считаем то, что нарисовано, а не граф целиком: «Только продукты»,
  // выключенные альтернативы и фокус-режим — проекции графа, и по самому
  // графу строка числила бы и скрытые ими узлы.
  const shownNodes = useNodes<CustomNode>();
  const shownEdges = useEdges();

  const { nodes, edges } = useAppSelector((s) => s.graph.data);
  const { savedAt, savedSignature } = useAppSelector((s) => s.savedGraphs);
  const industryResults = useAppSelector((s) => s.industry.results);

  // Продукты, найденные в реестре. Считаем здесь, а не в узлах: слой ГИСП
  // производный и в сохранённый граф попадать не должен.
  const confirmedNames = useMemo(
    () =>
      new Set(
        Object.entries(industryResults)
          .filter(([, info]) => info.found)
          .map(([key]) => key),
      ),
    [industryResults],
  );

  // Пересчёт счётчиков отложен: панорамирование даёт десятки кадров в
  // секунду, а обход графа на каждом из них заметно тормозит холст.
  const [view, setView] = useState({ ...viewport, width, height });
  useEffect(() => {
    const id = setTimeout(
      () => setView({ ...viewport, width, height }),
      120,
    );
    return () => clearTimeout(id);
  }, [viewport, width, height]);

  const stats = useMemo(
    () => computeViewportStats(shownNodes, shownEdges, view, confirmedNames),
    [shownNodes, shownEdges, view, confirmedNames],
  );

  const zoomPercent = Math.round(viewport.zoom * 100);

  // Пустое полотно «грязным» не считаем: сохранять нечего. Сохраняется сам
  // граф, а не проекция, — поэтому подпись по данным графа.
  const signature = useMemo(
    () => (readOnly ? "" : graphSignature(nodes, edges)),
    [readOnly, nodes, edges],
  );
  const dirty = nodes.length > 0 && signature !== savedSignature;
  const waitingForSync = Boolean(liveStatus && liveStatus !== "ready");
  const saveLabel = liveSaving ? "Сохраняем изменения…" : dirty ? "Изменения не сохранены" : "Все изменения сохранены";
  const savedTime = savedAt ? formatTime(savedAt) : null;

  return (
    <footer className={styles.bar}>
      <div className={styles.stats}>
        <span className={styles.stat} title="Узлов в видимой области">
          <NodesCountIcon size={15} className={styles.statIcon} />
          Показано узлов: <b className={styles.statValue}>{stats.nodes}</b>
        </span>
        <span className={styles.stat} title="Связей между видимыми узлами">
          <LinkIcon size={15} className={styles.statIcon} />
          Связей: <b className={styles.statValue}>{stats.edges}</b>
        </span>
        <span
          className={styles.stat}
          title="Самая длинная цепочка в видимой области, в шагах: шаг — переход от продукта к продукту через преобразование"
        >
          <ChainLengthIcon size={15} className={styles.statIcon} />
          Длина цепочек:{" "}
          <b className={styles.statValue}>
            {stats.chainSteps} {plural(stats.chainSteps, "шаг", "шага", "шагов")}
          </b>
        </span>
        <span
          className={styles.stat}
          title="Продукты в видимой области, найденные в реестре ГИСП"
        >
          <ShieldCheckIcon size={15} className={styles.statIconSuccess} />
          Подтверждено в ГИСП:{" "}
          <b className={styles.statValue}>{stats.confirmed}</b>
        </span>
      </div>

      <div className={styles.right}>
        <div className={styles.zoom}>
          <button
            type="button"
            className={styles.zoomButton}
            onClick={() => zoomOut({ duration: 150 })}
            aria-label="Уменьшить масштаб"
          >
            <ZoomOutIcon size={18} />
          </button>
          <button
            type="button"
            className={styles.zoomValue}
            onClick={() => fitView({ duration: 300, padding: 0.15 })}
            title="Вписать граф в экран"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className={styles.zoomButton}
            onClick={() => zoomIn({ duration: 150 })}
            aria-label="Увеличить масштаб"
          >
            <ZoomInIcon size={18} />
          </button>
          <button
            type="button"
            className={styles.zoomButton}
            onClick={() => fitView({ duration: 300, padding: 0.15 })}
            aria-label="Вписать граф в экран"
          >
            <FitViewIcon size={18} />
          </button>
        </div>

        {liveStatus && <span className={styles.liveStatus} role="status">{liveLabels[liveStatus]}</span>}
        {liveStatus === "conflict" && <button type="button" className={styles.liveStatus} onClick={resolveLiveConflict}>
          Разрешить конфликт
        </button>}
        {!readOnly && (!waitingForSync || dirty || liveSaving) && (
          <span
            className={`${styles.save} ${dirty ? styles.saveDirty : ""}`}
            title={
              liveSaving ? "Ждём подтверждения и обновления полотна" : dirty
                ? "На полотне есть правки, которых нет в сохранённом графе"
                : "Полотно совпадает с сохранённым графом"
            }
          >
            <span className={styles.saveDot} aria-hidden />
            {saveLabel}
            {!dirty && savedTime && (
              <span className={styles.saveTime}>{savedTime}</span>
            )}
          </span>
        )}
      </div>
    </footer>
  );
};
