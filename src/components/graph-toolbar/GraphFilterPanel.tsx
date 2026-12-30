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
export type DisplayOption = {
  label: string;
  hint: string;
  value: boolean;
  change: (value: boolean) => void;
  hidden?: boolean;
};

export function Panel({
  display,
  nodes,
  storage,
  initial,
  close,
  apply,
}: {
  display: DisplayOption[];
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
  const onlyBookmarks = q.flags.includes("bookmarked");
  const bookmarkCount = onlyBookmarks ? nodes.filter(n => n.data.bookmarked).length : 0;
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
      <section className={s.display} aria-label="Отображение графа">
        <strong>Отображение графа</strong>
        {display.filter(option => !option.hidden).map(option => (
          <button type="button" key={option.label} role="switch" aria-checked={option.value}
            title={option.hint} onClick={() => option.change(!option.value)}>
            {option.label}
            <span className={option.value ? s.switchOn : s.switch} aria-hidden="true">
              <span className={s.switchKnob} />
            </span>
          </button>
        ))}
      </section>
      <strong>Поиск и выделение узлов</strong>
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
      {onlyBookmarks && found.length === 0 && (
        <div role="alert">
          {bookmarkCount ? (
            <>
              <p>Закладки есть, но ни одна не подходит под выбранный тип узла и остальные условия.</p>
              <button type="button" onClick={() => set({...empty, flags: ["bookmarked"]})}>
                Показать все закладки ({bookmarkCount})
              </button>
            </>
          ) : (
            <p>В текущем виде графа нет закладок. Проверьте режим отображения или добавьте узел в закладки через правую кнопку мыши.</p>
          )}
        </div>
      )}
      <footer>
        <strong role="status">
          Найдено {found.length} из {nodes.length}
        </strong>
        <button onClick={() => apply(empty)}>Сбросить</button>
        <button className={s.apply} disabled={onlyBookmarks && !found.length} onClick={() => apply(q)}>
          {onlyBookmarks ? "Только закладки на графе" : "Выделить на графе"}
        </button>
      </footer>
    </dialog>
  );
}
