import { Handle, Position } from "@xyflow/react";
import React from "react";
import type { ProductNodeProps } from "../../types";
import { BookmarkBadge } from "./BookmarkBadge";
import { BalancePill } from "./BalancePill";
import { nodeBoxStyle } from "./nodeBox";

const DEFAULT_BORDER = "#2196f3";

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const num = parseInt(m[1], 16);
  return {
    r: (num >> 16) & 0xff,
    g: (num >> 8) & 0xff,
    b: num & 0xff,
  };
}

function mixWithWhite(hex: string, t: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return "#e3f2fd";
  const mix = (c: number) => Math.round(c + (255 - c) * t);
  return `rgb(${mix(rgb.r)}, ${mix(rgb.g)}, ${mix(rgb.b)})`;
}

function hexToRgba(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(33, 150, 243, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

/**
 * Бейдж источников по одному направлению: стрелка (↑/↓) + книга + число
 * продуктов-источников. Направление = для какого построения (вверх/вниз) найдены
 * источники; число приходит из data.sourcesBadge (см. Flow.tsx / sourcesBadge.ts).
 */
const SourcesPill: React.FC<{
  direction: "up" | "down";
  count: number;
  color: string;
}> = ({ direction, count, color }) => (
  <div
    title={`Источники для построения ${
      direction === "up" ? "вверх" : "вниз"
    }: ${count} продукт(ов)`}
    style={{
      display: "flex",
      alignItems: "center",
      gap: 2,
      padding: "2px 6px",
      borderRadius: 999,
      background: color,
      color: "#fff",
      fontSize: 11,
      fontWeight: 700,
      lineHeight: 1,
      boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
      pointerEvents: "none",
      whiteSpace: "nowrap",
    }}
  >
    {/* стрелка направления построения */}
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {direction === "up" ? (
        <>
          <line x1="12" y1="19" x2="12" y2="5" />
          <polyline points="5 12 12 5 19 12" />
        </>
      ) : (
        <>
          <line x1="12" y1="5" x2="12" y2="19" />
          <polyline points="19 12 12 19 5 12" />
        </>
      )}
    </svg>
    {/* книга */}
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </svg>
    {count}
  </div>
);

/**
 * Бейдж слоя «Промышленные данные»: сколько производителей продукта нашлось
 * в реестре ГИСП. Поле проставляется только после проверки — у непроверенного
 * продукта бейджа нет, и это отличается от «проверен, но не найден» (там 0).
 */
const GispPill: React.FC<{ count: number }> = ({ count }) => (
  <div
    title={`Найдено производителей в ГИСП: ${count}`}
    style={{
      display: "flex",
      alignItems: "center",
      gap: 3,
      padding: "2px 6px",
      borderRadius: 999,
      background: "#10b981",
      color: "#fff",
      fontSize: 11,
      fontWeight: 700,
      lineHeight: 1,
      boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
      pointerEvents: "none",
      whiteSpace: "nowrap",
    }}
  >
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 19V13M10 19V7M15 19v-4M20 19V10" />
    </svg>
    {count}
  </div>
);

/**
 * Значок базы источников: сколько разделов документов на сервере про
 * продукт — где его получают и где он сырьё. Сами разделы — в карточке
 * продукта и в окне построения шага.
 */
const BasePill: React.FC<{ total: number; up: number; down: number }> = ({
  total,
  up,
  down,
}) => (
  <div
    title={`В базе источников: ${total} — как получают: ${up}, что получают из него: ${down}. Список — в карточке продукта`}
    style={{
      display: "flex",
      alignItems: "center",
      gap: 3,
      padding: "2px 6px",
      borderRadius: 999,
      background: "#475569",
      color: "#fff",
      fontSize: 11,
      fontWeight: 700,
      lineHeight: 1,
      boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
      pointerEvents: "none",
      whiteSpace: "nowrap",
    }}
  >
    {/* цилиндр базы данных */}
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <ellipse cx="12" cy="5.5" rx="7.5" ry="3" />
      <path d="M4.5 5.5v13c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-13" />
      <path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />
    </svg>
    {total}
  </div>
);

export const ProductNode: React.FC<ProductNodeProps> = ({ data }) => {
  const color =
    typeof data.presentationColor === "string" && data.presentationColor
      ? data.presentationColor
      : DEFAULT_BORDER;
  const background = mixWithWhite(color, 0.85);
  const shadow = hexToRgba(color, 0.2);

  // Бейджи источников по направлениям (↑/↓ + книга + число) — вычисляются в
  // Flow.tsx и приходят в data.sourcesBadge. Показываем оба, если есть и те и те.
  const badge =
    data.sourcesBadge && typeof data.sourcesBadge === "object"
      ? (data.sourcesBadge as { up?: number; down?: number })
      : null;
  const upCount = typeof badge?.up === "number" ? badge.up : 0;
  const downCount = typeof badge?.down === "number" ? badge.down : 0;

  // Бейдж ГИСП — только при включённом слое и только если данные пришли.
  const gispCount =
    data.showIndustryData === true && typeof data.gispProducers === "number"
      ? data.gispProducers
      : 0;

  // Разделы документов в базе сервера про продукт (см. Flow.tsx).
  const base =
    data.baseSources && typeof data.baseSources === "object"
      ? (data.baseSources as { total: number; up: number; down: number })
      : null;
  const baseCount = base?.total ?? 0;

  // Продукт добавлен вручную (в превью шага или на полотне) и ещё не описан. Пометку не храним
  // отдельным флагом: как только описание заполнено (в карточке узла), она
  // снимается сама.
  const description =
    typeof data.description === "string" ? data.description.trim() : "";
  const isUnfilled = data.isUserAdded === true && !description;

  const box = nodeBoxStyle(data.focusCompact === true);
  // Режим баланса: на узле только баланс — прочие значки не рисуем.
  const missing = [
    !description && "описание",
    !(baseCount || upCount || downCount || data.sources?.length || data.sourcesUp?.length || data.sourcesDown?.length) && "источники",
    !data.codeOverrides?.okpd2?.code && !data.modelCodes?.okpd2?.code && "ОКПД2",
    !data.codeOverrides?.tnved?.code && !data.modelCodes?.tnved?.code && "ТН ВЭД",
  ].filter(Boolean);
  const completeness = `Карточка заполнена на ${4 - missing.length} из 4 (описание, источники, ОКПД2, ТН ВЭД). ` + (missing.length ? "Не заполнено в карточке — " + missing.join(", ") : "Описание, источники и оба кода заполнены");
  const quiet = data.balanceQuiet === true;
  const showBadges = !quiet && (upCount > 0 || downCount > 0 || gispCount > 0 || baseCount > 0);

  return (
    <div
      title={isUnfilled ? "Продукт добавлен вручную, описание не заполнено" : undefined}
      style={{
        background,
        padding: box.padding,
        borderRadius: "8px",
        // Незаполненный ручной продукт — пунктирная янтарная рамка: видно
        // прямо на полотне, что узел ждёт описания.
        border: isUnfilled ? "2px dashed #d97706" : `2px solid ${color}`,
        minWidth: box.minWidth,
        maxWidth: box.maxWidth,
        textAlign: "center",
        boxShadow: `0 2px 8px ${shadow}`,
        position: "relative", // Важно для правильного позиционирования
        zIndex: 10,
      }}
    >
      <Handle
        id="top"
        type="target"
        position={Position.Top}
        style={{ background: color, width: 8, height: 8 }}
      />
      <Handle
        id="top-source"
        type="source"
        position={Position.Top}
        style={{ opacity: 0, width: 8, height: 8, pointerEvents: "none" }}
      />

      {showBadges && (
        <div
          style={{
            position: "absolute",
            top: -10,
            right: -10,
            display: "flex",
            alignItems: "center",
            gap: 4,
            zIndex: 11,
          }}
        >
          {upCount > 0 && (
            <SourcesPill direction="up" count={upCount} color={color} />
          )}
          {downCount > 0 && (
            <SourcesPill direction="down" count={downCount} color={color} />
          )}
          {gispCount > 0 && <GispPill count={gispCount} />}
          {base && baseCount > 0 && (
            <BasePill total={base.total} up={base.up} down={base.down} />
          )}
        </div>
      )}

      {isUnfilled && (
        <div
          style={{
            position: "absolute",
            top: -9,
            left: -9,
            display: "flex",
            alignItems: "center",
            gap: 3,
            padding: "2px 7px",
            borderRadius: 999,
            background: "#d97706",
            color: "#fff",
            fontSize: 10,
            fontWeight: 700,
            lineHeight: 1.2,
            boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
            pointerEvents: "none",
            whiteSpace: "nowrap",
            zIndex: 11,
          }}
        >
          ✎ не заполнен
        </div>
      )}

      {data.bookmarked === true && !quiet && <BookmarkBadge />}

      {data.balanceTop && (
        <BalancePill text={data.balanceTop.text} tone={data.balanceTop.tone} position="top" />
      )}
      {data.balanceBottom && (
        <BalancePill text={data.balanceBottom.text} tone={data.balanceBottom.tone} position="bottom" />
      )}

      {!quiet && data.chainVariant !== "alt" && <span title={completeness} aria-label={completeness}
        style={{position:"absolute",left:5,bottom:3,fontSize:10,lineHeight:1,color:missing.length ? "#935100" : "#057456",background:"white",borderRadius:4,padding:"1px 3px"}}>
        {4 - missing.length}/4
      </span>}
      <div style={{ fontSize: box.fontSize, lineHeight: box.lineHeight }}>
        {data.label}
      </div>

      <Handle
        id="bottom"
        type="source"
        position={Position.Bottom}
        style={{ background: color, width: 8, height: 8 }}
      />
      <Handle
        id="bottom-target"
        type="target"
        position={Position.Bottom}
        style={{ opacity: 0, width: 8, height: 8, pointerEvents: "none" }}
      />
    </div>
  );
};
