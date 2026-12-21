import { useEffect, useRef } from "react";
import type { CardFields } from "../../store/liveGraphOperations";
import styles from "./CardFieldConflictDialog.module.css";

export type CardFieldConflict = {
  nodeId: string;
  nodeName: string;
  field: keyof CardFields;
  draft: string;
  current?: string;
};

const fieldNames: Record<keyof CardFields, string> = {
  label: "Название",
  industry: "Отрасль",
  mainPurpose: "Основное назначение",
  description: "Описание",
  aggregatedDescription: "Обобщённое описание",
};

export function CardFieldConflictDialog({ conflict, onKeep, onAccept }: {
  conflict: CardFieldConflict;
  onKeep?: () => void;
  onAccept: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mine = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const removed = conflict.current === undefined;
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="card-conflict-title"
      onCancel={(event) => {
        event.preventDefault();
        mine.current?.focus();
      }}
    >
      <h2 id="card-conflict-title">{removed ? "Узел удалён" : "Поле изменили во время редактирования"}</h2>
      <p>{conflict.nodeName} · {fieldNames[conflict.field]}</p>
      <div className={styles.fields}>
        <label>Мой вариант
          <textarea ref={mine} readOnly rows={5} value={conflict.draft} />
        </label>
        {!removed && <label>Версия графа
          <textarea readOnly rows={5} value={conflict.current} />
        </label>}
      </div>
      <div className={styles.actions}>
        <button type="button" onClick={onAccept}>{removed ? "Закрыть" : "Принять версию графа"}</button>
        {!removed && onKeep && <button type="button" className={styles.primary} onClick={onKeep}>
          Сохранить мой вариант
        </button>}
      </div>
    </dialog>
  );
}
