import { useCallback, useId, useRef, useState } from "react";

import type { FocusScope } from "../../utils/focusSubgraph";
import { useDismiss } from "../../hooks/useDismiss";
import {
  ChevronDownIcon,
  FocusIcon,
} from "../icons";
import { GraphNameMenu } from "./GraphNameMenu";
import styles from "./GraphToolbar.module.css";

const SCOPE_OPTIONS: Array<{ value: FocusScope; label: string; hint: string }> = [
  { value: "steps", label: "Шаги", hint: "Окрестность узла на 1–3 шага в обе стороны" },
  { value: "chain", label: "Вся цепочка", hint: "Все предки и потомки узла целиком" },
  { value: "chain-up", label: "Только вверх", hint: "Все входящие связи до конца" },
  { value: "chain-down", label: "Только вниз", hint: "Все исходящие связи до конца" },
];

const DEPTH_OPTIONS = [1, 2, 3];

export interface GraphToolbarProps {
  filters?: React.ReactNode;
  graphName: string;

  focusOn: boolean;
  onToggleFocus: () => void;
  focusScope: FocusScope;
  onFocusScopeChange: (scope: FocusScope) => void;
  focusDepth: number;
  onFocusDepthChange: (depth: number) => void;

  /**
   * Просмотр по ссылке: только переключатели «Только продукты»,
   * «Промышленные данные» и «Альтернативы». Меню
   * графа (в нём правка легенды) и фокус-режим остаются рабочему месту.
   */
  readOnly?: boolean;
}

/**
 * Панель над холстом: название графа и переключатели представления.
 * Заменила вертикальную панель Controls из React Flow — там эти же режимы
 * были безымянными иконками. Действия над самим графом (сохранение,
 * очистка) живут в правом рельсе.
 */
export const GraphToolbar = ({
  filters,
  graphName,
  focusOn,
  onToggleFocus,
  focusScope,
  onFocusScopeChange,
  focusDepth,
  onFocusDepthChange,
  readOnly = false,
}: GraphToolbarProps) => {
  const [expanded, setExpanded] = useState(true);
  const controlsId = useId();
  const [focusMenuOpen, setFocusMenuOpen] = useState(false);
  const focusRef = useRef<HTMLDivElement>(null);
  const closeFocusMenu = useCallback(() => setFocusMenuOpen(false), []);
  useDismiss(focusRef, closeFocusMenu, focusMenuOpen);

  return (
    <div className={styles.bar}>
      <button
        type="button"
        className={`${styles.chip} ${styles.collapse}`}
        aria-expanded={expanded}
        aria-controls={controlsId}
        aria-label="Настройки графа"
        title={expanded ? "Свернуть настройки графа" : "Показать настройки графа"}
        onClick={() => {
          setExpanded(!expanded);
          if (expanded) closeFocusMenu();
        }}
      >
        <ChevronDownIcon size={16} className={expanded ? styles.expandedArrow : undefined} />
      </button>
      <div id={controlsId} className={styles.controls} hidden={!expanded}>
        {expanded && (
          <>
            {!readOnly && <GraphNameMenu name={graphName} />}
            {filters}

            {/* Фокус-режим: сама кнопка включает режим, стрелка открывает
                настройки охвата — раньше они жили в плашке поверх полотна. */}
            {!readOnly && (
              <div className={styles.focusGroup} ref={focusRef}>
                <button
                  type="button"
                  className={`${styles.chip} ${styles.chipSplit} ${
                    focusOn ? styles.chipActive : ""
                  }`}
                  onClick={onToggleFocus}
                  aria-pressed={focusOn}
                  title="Показать только окрестность выбранного узла"
                >
                  <FocusIcon size={16} className={styles.chipIcon} />
                  Фокус
                </button>
                <button
                  type="button"
                  className={`${styles.chipCaret} ${focusOn ? styles.chipActive : ""} ${
                    focusMenuOpen ? styles.chipCaretOpen : ""
                  }`}
                  onClick={() => setFocusMenuOpen((v) => !v)}
                  aria-label="Настройки фокус-режима"
                  aria-expanded={focusMenuOpen}
                >
                  <ChevronDownIcon size={14} />
                </button>

                {focusMenuOpen && (
                  <div className={styles.focusMenu}>
                    <div className={styles.focusMenuHead}>Что показывать вокруг узла</div>
                    {SCOPE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`${styles.focusOption} ${
                          focusScope === opt.value ? styles.focusOptionActive : ""
                        }`}
                        onClick={() => onFocusScopeChange(opt.value)}
                      >
                        <span className={styles.focusOptionLabel}>{opt.label}</span>
                        <span className={styles.focusOptionHint}>{opt.hint}</span>
                      </button>
                    ))}

                    {focusScope === "steps" && (
                      <div className={styles.depthRow}>
                        <span className={styles.depthLabel}>Глубина</span>
                        <div className={styles.depthButtons}>
                          {DEPTH_OPTIONS.map((d) => (
                            <button
                              key={d}
                              type="button"
                              className={`${styles.depthButton} ${
                                d === focusDepth ? styles.depthButtonActive : ""
                              }`}
                              onClick={() => onFocusDepthChange(d)}
                              aria-pressed={d === focusDepth}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
