import { useAppSelector } from "../../store/hooks";
import type { HistoryEntry } from "../../store/types";

function signature(entry: HistoryEntry) {
  return `${entry.author?.name || "Автор неизвестен"} · ${new Date(entry.at).toLocaleString("ru-RU")}`;
}

export function NodeHistory({ id }: { id: string }) {
  const entries = useAppSelector((s) => s.history.entries).filter((e) =>
    e.nodeIds?.includes(id),
  );
  const created = entries.find((e) => e.kind === "add" || e.kind === "step");
  return (
    <section style={{ overflowWrap: "anywhere" }}>
      <strong>Создание</strong>
      <p>{created ? signature(created) : "Нет записи о создании"}</p>
      {entries.length > 0 && (
        <>
          <strong>Последнее действие</strong>
          <p>{signature(entries[0])}</p>
        </>
      )}
      <small>
        Показаны действия с узлом из последних 300 записей истории графа.
      </small>
      {entries.map((e) => (
        <article
          key={e.id}
          style={{ padding: "12px 0", borderTop: "1px solid var(--c-border)" }}
        >
          <small>{signature(e)}</small>
          <div>
            <strong>{e.title}</strong>
          </div>
          {e.details}
        </article>
      ))}
    </section>
  );
}
