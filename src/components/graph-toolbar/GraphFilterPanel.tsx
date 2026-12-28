import { useMemo, useState, useRef, useEffect } from "react";
import type { CustomNode } from "../../types";
import {
  checks,
  keys,
  empty,
  load,
  select,
  type Query,
  type Saved,
} from "./graphFilterModel";
import s from "./GraphFilters.module.css";
export function Panel({
  nodes,
  storage,
  initial,
  close,
  apply,
}: {
  nodes: CustomNode[];
  storage: string;
  initial: Query;
  close: () => void;
  apply: (q: Query) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [q, set] = useState(initial);
  const [saved, save] = useState(() => (storage ? load(storage) : []));
  const [name, rename] = useState("");
  const [error, warn] = useState("");
  const found = useMemo(() => select(nodes, q), [nodes, q]);
  function write(next: Saved[]) {
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      save(next);
      warn("");
      rename("");
    } catch {
      warn("Браузер не смог сохранить подборки.");
    }
  }
  return (
    <dialog
      ref={ref}
      className={s.panel}
      aria-label="Фильтры графа"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (
          e.target === e.currentTarget &&
          (e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom)
        )
          close();
      }}
    >
      <header>
        <h2>Фильтры графа</h2>
        <button onClick={close} aria-label="Закрыть фильтры">
          ×
        </button>
      </header>
      <input
        type="search"
        autoFocus
        aria-label="Поиск по карточкам"
        placeholder="Название, описание, отрасль или код"
        value={q.text}
        onChange={(e) => set({ ...q, text: e.target.value })}
      />
      <select
        aria-label="Тип узла"
        value={q.type}
        onChange={(e) => set({ ...q, type: e.target.value })}
      >
        <option value="">Все типы узлов</option>
        <option value="product">Продукты</option>
        <option value="transformation">Преобразования</option>
      </select>
      <strong>Все отмеченные условия одновременно</strong>
      <div className={s.grid}>
        {keys.map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={q.flags.includes(k)}
              onChange={(e) =>
                set({
                  ...q,
                  flags: e.target.checked
                    ? [...q.flags, k]
                    : q.flags.filter((f) => f !== k),
                })
              }
            />
            {checks[k]}
          </label>
        ))}
      </div>
      <small>
        Источники, коды и ГИСП проверяются только у продуктов. Непроверенные
        продукты тоже попадают в «Нет подтверждения ГИСП».
      </small>
      {storage ? (
        <>
          <strong>Мои подборки в этом браузере</strong>
          {saved.map((r) => (
            <div key={r.name} className={s.row}>
              <button onClick={() => set(r.query)}>{r.name}</button>
              <button
                aria-label={"Удалить подборку " + r.name}
                onClick={() => write(saved.filter((x) => x !== r))}
              >
                ×
              </button>
            </div>
          ))}
          <div className={s.row}>
            <input
              placeholder="Название подборки"
              maxLength={70}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
            <button
              disabled={!name.trim()}
              onClick={() =>
                saved.some((r) => r.name === name.trim())
                  ? warn("Такое название уже есть.")
                  : write([...saved, { name: name.trim(), query: q }])
              }
            >
              Сохранить
            </button>
          </div>
          {error && <small role="alert">{error}</small>}
        </>
      ) : (
        <small>
          Для сохранения подборок откройте граф из библиотеки под своим
          аккаунтом.
        </small>
      )}
      <footer>
        <strong role="status">
          Найдено {found.length} из {nodes.length}
        </strong>
        <button onClick={() => apply(empty)}>Сбросить</button>
        <button className={s.apply} onClick={() => apply(q)}>
          Выделить на графе
        </button>
      </footer>
    </dialog>
  );
}
