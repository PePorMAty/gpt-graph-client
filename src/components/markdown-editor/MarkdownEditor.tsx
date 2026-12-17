import { useEffect, useState, type FC } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import styles from "./MarkdownEditor.module.css";

interface MarkdownEditorProps {
  value: string;
  /**
   * Текст для «Превью», если показывать нужно не исходник (например, из
   * обобщённого описания в карточке преобразования прячем служебные разделы).
   * Редактор всё равно правит и сохраняет полный `value`.
   */
  previewValue?: string;
  /** Вызывается при коммите правки (blur или переключение на «Превью»). */
  onChange?: (value: string, previousValue: string) => void;
  preserveDraft?: boolean;
  onDraftChange?: (text: string, previousValue: string) => void;
  rows?: number;
  placeholder?: string;
  /** Только просмотр: показываем превью без переключателя и правки. */
  readOnly?: boolean;
}

type Mode = "preview" | "edit";

export const MarkdownEditor: FC<MarkdownEditorProps> = ({
  value,
  previewValue,
  onChange,
  preserveDraft = false,
  onDraftChange,
  rows = 8,
  placeholder = "Введите текст (Markdown)",
  readOnly = false,
}) => {
  const [mode, setMode] = useState<Mode>("preview");
  const [draft, setDraft] = useState({ text: value, base: value });

  useEffect(() => {
    setDraft((current) => !preserveDraft || current.text === current.base || current.text === value ? { text: value, base: value } : current);
  }, [preserveDraft, value]);

  const commit = () => {
    if (draft.text !== draft.base && draft.text !== value) {
      onChange?.(draft.text, draft.base);
    }
  };

  const switchToPreview = () => {
    commit();
    setMode("preview");
  };

  const edit = () => {
    setMode("edit");
  };

  const previewText = previewValue ?? value ?? "";
  const hasContent = previewText.trim().length > 0;

  // В режиме просмотра редактор не предлагаем: правка всё равно не сохранится.
  const editable = !readOnly;
  const showEditor = editable && mode === "edit";

  return (
    <div className={styles.wrapper}>
      {editable && (
        <div className={styles.toolbar}>
          <button
            type="button"
            className={`${styles.tab} ${mode === "preview" ? styles.tabActive : ""}`}
            onClick={switchToPreview}
          >
            Превью
          </button>
          <button
            type="button"
            className={`${styles.tab} ${mode === "edit" ? styles.tabActive : ""}`}
            onClick={mode === "edit" ? undefined : edit}
          >
            Редактор
          </button>
        </div>
      )}

      {!showEditor ? (
        <div
          className={styles.preview}
          onDoubleClick={editable ? edit : undefined}
        >
          {hasContent ? (
            <div className={styles.markdownBody}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {previewText}
              </ReactMarkdown>
            </div>
          ) : (
            <div className={styles.empty}>{placeholder}</div>
          )}
        </div>
      ) : (
        <textarea
          value={draft.text}
          onChange={(event) => {
            const text = event.target.value;
            onDraftChange?.(text, draft.base);
            setDraft({ text, base: draft.base });
          }}
          onBlur={commit}
          className={styles.textarea}
          placeholder={placeholder}
          rows={rows}
          autoFocus
        />
      )}
    </div>
  );
};
