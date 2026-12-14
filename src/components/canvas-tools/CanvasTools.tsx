import type { FC } from "react";

import {
  AutoLayoutIcon,
  BarcodeIcon,
  ChatIcon,
  CursorIcon,
  HandIcon,
  MarqueeIcon,
  ResetCanvasIcon,
  SaveIcon,
  type IconProps,
} from "../icons";
import styles from "./CanvasTools.module.css";

/** Режим работы указателя на полотне. */
export type CanvasMode = "select" | "pan" | "marquee";

interface ModeItem {
  id: CanvasMode;
  Icon: FC<IconProps>;
  title: string;
}

const MODES: ModeItem[] = [
  { id: "select", Icon: CursorIcon, title: "Взаимодействие с графом" },
  { id: "pan", Icon: HandIcon, title: "Панорамирование" },
  { id: "marquee", Icon: MarqueeIcon, title: "Выделение области" },
];

interface CanvasToolsProps {
  mode: CanvasMode;
  onModeChange: (mode: CanvasMode) => void;
  onSave: () => void;
  canSave: boolean;
  saveCopyOnly?: boolean;
  onClear: () => void;
  canClear: boolean;
  /** Пересчитать раскладку узлов по ярусам. */
  onRelayout: () => void;
  canRelayout: boolean;
  /** Раскладка считается: кнопка занята, повторный клик ни к чему. */
  relayouting?: boolean;
  /** Подсветка кнопки сохранения после успешной записи. */
  saveFlash?: boolean;
  /** Режим просмотра без инструментов редактирования графа. */
  readOnly?: boolean;
  /** «Определение кодов»: включить (или выключить) выбор продуктов. */
  onDetermineCodes?: () => void;
  /** Выбор продуктов для определения кодов включён. */
  codesActive?: boolean;
  canDetermineCodes?: boolean;
  /** Чат с ИИ: открыть или закрыть панель. */
  onChat?: () => void;
  chatOpen?: boolean;
}

/**
 * Правый рельс холста: режим указателя, сохранение и очистка полотна.
 * Масштаб и вписывание графа живут в нижней строке состояния, публикация по
 * ссылке — в меню «Экспорт», а узел добавляется правым кликом по полотну.
 */
export const CanvasTools = ({
  mode,
  onModeChange,
  onSave,
  canSave,
  saveCopyOnly = false,
  onClear,
  canClear,
  onRelayout,
  canRelayout,
  relayouting = false,
  saveFlash = false,
  readOnly = false,
  onDetermineCodes,
  codesActive = false,
  canDetermineCodes = false,
  onChat,
  chatOpen = false,
}: CanvasToolsProps) => (
  <div className={styles.rail}>
    <div className={styles.group}>
      {MODES.map(({ id, Icon, title }) => (
        <button
          key={id}
          type="button"
          className={`${styles.button} ${mode === id ? styles.buttonActive : ""}`}
          onClick={() => onModeChange(id)}
          aria-pressed={mode === id}
          aria-label={title}
          data-tooltip={title}
        >
          <Icon size={18} />
        </button>
      ))}
    </div>

    {onChat && (
      <div className={styles.group}>
        <button
          type="button"
          className={`${styles.button} ${chatOpen ? styles.buttonActive : ""}`}
          onClick={onChat}
          aria-pressed={chatOpen}
          aria-label="Чат с ИИ"
          data-tooltip={chatOpen ? "Закрыть чат" : "Чат с ИИ"}
        >
          <ChatIcon size={18} />
        </button>
      </div>
    )}

    {(!readOnly || saveCopyOnly) && (
      <div className={styles.group}>
        {/* Раскладка — действие над графом, а не режим указателя, поэтому
            стоит в той же группе, что сохранение и очистка. */}
        {!readOnly && <button
          type="button"
          className={`${styles.button} ${relayouting ? styles.buttonBusy : ""}`}
          onClick={onRelayout}
          disabled={!canRelayout || relayouting}
          aria-label="Рассчитать раскладку"
          aria-busy={relayouting}
          data-tooltip={
            relayouting ? "Считаем раскладку…" : "Рассчитать раскладку"
          }
        >
          <AutoLayoutIcon size={18} />
        </button>}
        <button
          type="button"
          className={`${styles.button} ${saveFlash ? styles.buttonFlash : ""}`}
          onClick={onSave}
          disabled={!canSave}
          aria-label={saveCopyOnly ? "Сохранить копию в «Мои графы»" : "Сохранить граф"}
          data-tooltip={saveCopyOnly ? "Сохранить копию в «Мои графы»" : "Сохранить граф"}
        >
          <SaveIcon size={18} />
        </button>
        {!readOnly && onDetermineCodes && (
          <button
            type="button"
            className={`${styles.button} ${codesActive ? styles.buttonActive : ""}`}
            onClick={onDetermineCodes}
            disabled={!canDetermineCodes && !codesActive}
            aria-pressed={codesActive}
            aria-label="Определение кодов"
            data-tooltip={codesActive ? "Выйти из выбора продуктов" : "Определение кодов"}
          >
            <BarcodeIcon size={18} />
          </button>
        )}
        {!readOnly && <button
          type="button"
          className={`${styles.button} ${styles.buttonDanger}`}
          onClick={onClear}
          disabled={!canClear}
          aria-label="Очистить полотно"
          data-tooltip="Очистить полотно"
        >
          <ResetCanvasIcon size={18} />
        </button>}
      </div>
    )}
  </div>
);
