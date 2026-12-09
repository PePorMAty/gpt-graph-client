import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useAppDispatch, useAppSelector } from "../../store/hooks";
import { updateNodeData } from "../../store/slices/gptSlice";
import { listLocalDocuments, listLocalSections, sourceHref, type LocalDocument, type LocalSection } from "../../store/api/local-sources-api";
import {
  PROCESS_FACT_EXCERPT_LIMIT,
  PROCESS_FACT_KINDS,
  PROCESS_FACT_LIMIT,
  PROCESS_FACT_STATEMENT_LIMIT,
  PROCESS_FACT_STATUSES,
  processFactSource,
  readProcessFacts,
  summarizeProcessFacts,
  type ProcessFact,
  type ProcessFactKind,
  type ProcessFactStatus,
} from "../../utils/processFacts";
import styles from "./NodeCard.module.css";
import css from "./ProcessFactsPanel.module.css";

type Catalog<T> = { items: T[]; status: "loading" | "ready" | "error" };

function FactEditor({ fact, onSave, onCancel }: { fact?: ProcessFact; onSave: (fact: ProcessFact) => void; onCancel: () => void }) {
  const saved = fact?.source;
  const [kind, setKind] = useState<ProcessFactKind>(fact?.kind ?? "input");
  const [statement, setStatement] = useState(fact?.statement ?? "");
  const [status, setStatus] = useState<ProcessFactStatus>(fact?.status ?? "pending");
  const [excerpt, setExcerpt] = useState(fact?.excerpt ?? "");
  const [documentId, setDocumentId] = useState(saved?.documentId ?? 0);
  const [sectionId, setSectionId] = useState(saved?.sectionId ?? 0);
  const [pdfPage, setPdfPage] = useState(String(saved?.pdfPage ?? ""));
  const [docs, setDocs] = useState<Catalog<LocalDocument>>({ items: [], status: "loading" });
  const [sections, setSections] = useState<Catalog<LocalSection>>({ items: [], status: "loading" });
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listLocalDocuments().then(
      (items) => { if (active) setDocs({ items, status: "ready" }); },
      () => { if (active) setDocs({ items: [], status: "error" }); },
    );
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!documentId) return;
    let active = true;
    listLocalSections(documentId).then(
      (items) => { if (active) setSections({ items, status: "ready" }); },
      () => { if (active) setSections({ items: [], status: "error" }); },
    );
    return () => { active = false; };
  }, [documentId]);

  const doc = docs.items.find((item) => item.id === documentId);
  const section = sections.items.find((item) => item.id === sectionId);

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!statement.trim()) return setError("Запишите, какой факт нужно подтвердить.");
    const page = Number(pdfPage);
    const source = doc && section && Number.isSafeInteger(page) && page >= section.pageFrom && page <= section.pageTo
      ? { documentId, sectionId, title: `${doc.shortTitle || doc.title} · ${section.title}`, pages: section.pages, pdfPage: page }
      : saved?.documentId === documentId && saved.sectionId === sectionId && saved.pdfPage === page ? saved : undefined;
    if (documentId && !source) return setError("Выберите раздел ИТС и страницу PDF внутри раздела.");
    if (status !== "pending" && (!source || !excerpt.trim())) return setError("Для подтверждения выберите раздел ИТС и добавьте выдержку.");
    const [normalized] = readProcessFacts([{ id: fact?.id ?? crypto.randomUUID(), kind, statement, status, excerpt, source }]);
    if (normalized) onSave(normalized);
  };

  return (
    <form className={css.editor} onSubmit={save} onChange={() => setError("")}>
      <label>Тип факта
        <select value={kind} onChange={(event) => setKind(event.target.value as ProcessFactKind)}>
          {Object.entries(PROCESS_FACT_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>Утверждение
        <textarea value={statement} onChange={(event) => setStatement(event.target.value)} maxLength={PROCESS_FACT_STATEMENT_LIMIT} rows={2} required />
      </label>
      <label>Статус
        <select value={status} onChange={(event) => setStatus(event.target.value as ProcessFactStatus)}>
          {Object.entries(PROCESS_FACT_STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>Документ ИТС
        <select value={documentId} onChange={(event) => {
          setDocumentId(Number(event.target.value));
          setSectionId(0);
          setPdfPage("");
          setSections({ items: [], status: "loading" });
        }}>
          <option value={0}>{docs.status === "loading" ? "Загрузка документов…" : "Выбрать документ"}</option>
          {!!documentId && !doc && <option value={documentId}>Сохранённый документ</option>}
          {docs.items.map((item) => <option key={item.id} value={item.id}>{item.shortTitle || item.title}</option>)}
        </select>
      </label>
      {docs.status === "error" && <p className={css.muted}>Не удалось загрузить список документов ИТС.</p>}
      {!!documentId && (
        <label>Раздел ИТС
          <select value={sectionId} onChange={(event) => {
            const id = Number(event.target.value);
            setSectionId(id);
            setPdfPage(String(sections.items.find((item) => item.id === id)?.pageFrom ?? ""));
          }}>
            <option value={0}>{sections.status === "loading" ? "Загрузка разделов…" : "Выбрать раздел"}</option>
            {!!sectionId && !section && <option value={sectionId}>{saved?.title}</option>}
            {sections.items.map((item) => <option key={item.id} value={item.id}>{item.title} ({item.pages})</option>)}
          </select>
        </label>
      )}
      {!!documentId && sections.status === "error" && <p className={css.muted}>Не удалось загрузить разделы ИТС.</p>}
      {!!sectionId && (
        <label>Страница PDF{section ? ` (${section.pageFrom}–${section.pageTo})` : ""}
          <input type="number" min={section?.pageFrom ?? 1} max={section?.pageTo} step={1} value={pdfPage} onChange={(event) => setPdfPage(event.target.value)} required />
        </label>
      )}
      <label>Выдержка из источника
        <textarea value={excerpt} onChange={(event) => setExcerpt(event.target.value)} maxLength={PROCESS_FACT_EXCERPT_LIMIT} rows={3} />
      </label>
      {error && <p role="alert" className={css.muted}>{error}</p>}
      <div className={css.actions}>
        <button type="submit" className={styles.blockAction}>Сохранить факт</button>
        <button type="button" className={styles.blockAction} onClick={onCancel}>Отмена</button>
      </div>
    </form>
  );
}

export function ProcessFactsPanel({ nodeId, readOnly }: { nodeId: string; readOnly: boolean }) {
  const dispatch = useAppDispatch();
  const raw = useAppSelector((state) => state.graph.data.nodes.find((node) => node.id === nodeId)?.data?.processFacts);
  const facts = useMemo(() => readProcessFacts(raw), [raw]);
  const [editId, setEditId] = useState<string | null>(null);
  const fact = facts.find((item) => item.id === editId);
  const counts = summarizeProcessFacts(facts);
  const update = (next: ProcessFact[]) => {
    if (readOnly) return;
    dispatch(updateNodeData({ nodeId, data: { processFacts: next } }));
    setEditId(null);
  };

  return (
    <section className={css.panel} aria-label="Подтверждения фактов">
      {facts.length > 0 ? (
        <p className={css.muted}>Подтверждено {counts.confirmed} из {facts.length} записанных фактов. Частично — {counts.partial}. Требуют проверки — {counts.pending}.</p>
      ) : <p className={css.muted}>Подтверждений по этому преобразованию пока нет.</p>}
      {!readOnly && editId !== null && (
        <FactEditor key={editId} fact={fact} onCancel={() => setEditId(null)} onSave={(item) => update(
          fact ? facts.map((existing) => existing.id === item.id ? item : existing) : [...facts, item].slice(0, PROCESS_FACT_LIMIT),
        )} />
      )}
      {!readOnly && editId === null && facts.length < PROCESS_FACT_LIMIT && (
        <div><button className={styles.blockAction} type="button" onClick={() => setEditId("")}>Добавить факт</button></div>
      )}
      {facts.map((item) => (
        <article className={css.fact} key={item.id}>
          <div className={css.muted}>{PROCESS_FACT_KINDS[item.kind]} · {PROCESS_FACT_STATUSES[item.status]}</div>
          <strong>{item.statement}</strong>
          {item.excerpt && <blockquote>{item.excerpt}</blockquote>}
          {item.source && (
            <a href={sourceHref(processFactSource(item.source))} target="_blank" rel="noopener noreferrer">
              {item.source.title} ({item.source.pages})
            </a>
          )}
          {!readOnly && editId === null && (
            <div className={css.actions}>
              <button className={styles.blockAction} type="button" onClick={() => setEditId(item.id)}>Редактировать</button>
              <button className={styles.blockAction} type="button" onClick={() => update(facts.filter(({ id }) => id !== item.id))}>Удалить</button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
