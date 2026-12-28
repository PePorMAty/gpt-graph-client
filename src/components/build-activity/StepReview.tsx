import axios from "axios";
import { useEffect, useRef, useState } from "react";
import type { BuildActivity, LiveParticipant, StepDraft } from "../../store/liveGraphOperations";
import type { TechnologySource } from "../../store/types";
import styles from "./StepReview.module.css";


type Props = {
  graphId: string;
  task: BuildActivity;
  me?: string;
  participants: LiveParticipant[];
  sources: TechnologySource[];
  close: () => void;
  resume: (draft: StepDraft) => void;
  cancel: () => Promise<boolean>;
};

export function StepReview({ graphId, task, me, participants, sources, close, resume, cancel }: Props) {
  const startedOutside = useRef(false);
  function outside(e: React.MouseEvent<HTMLDialogElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return e.target === e.currentTarget && (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom);
  }
  const ref = useRef<HTMLDialogElement>(null);
  const [snapshot, setSnapshot] = useState<{ revision: number; draft: StepDraft }>();
  const [error, setError] = useState("");
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const url = `${import.meta.env.VITE_API_URL}/graph-files/${encodeURIComponent(graphId)}/live-step/${task.taskId}`;
  const draft = snapshot?.revision === task.revision ? snapshot?.draft : undefined;
  const editors = participants.filter(p => p.userId !== me && p.role !== "viewer");
  const controls = task.actorId === me && task.stage === "review" && participants.some(p => p.userId === me && p.role !== "viewer");

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    setError("");
    if (!task.result) return;
    const controller = new AbortController();
    axios.get(url, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setSnapshot(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Не удалось загрузить результат этапа.");
    });
    return () => controller.abort();
  }, [url, task.result, task.revision, retry]);

  async function act(transfer: boolean) {
    setBusy(true);
    try {
      if (transfer) await axios.post(url, { recipient, revision: task.revision }, { timeout: 10000 });
      else if (!await cancel()) throw new Error();
      close();
    } catch {
      setError("Управление не изменилось. Проверьте доступ и текущий этап.");
    } finally { setBusy(false); }
  }
  const step = draft?.step;
  return <dialog ref={ref} className={styles.review} onCancel={close}
    onPointerDown={e => { startedOutside.current = outside(e); }}
    onClick={e => { if (startedOutside.current && outside(e)) close(); startedOutside.current = false; }} onKeyDown={e => e.stopPropagation()} aria-labelledby="shared-step-title">
    <header><strong>Совместное построение</strong><button onClick={close} aria-label="Закрыть">×</button></header>
    <h2 id="shared-step-title">Шаг {task.direction === "up" ? "вверх" : "вниз"}{draft && ` от «${draft.label}»`}</h2>
    <p>Ведёт {task.actorName} · {task.stage === "review" ? "Результат готов" : task.stage === "done" ? "Добавлено в граф" :
      task.stage === "error" ? "Запрос завершился с ошибкой" : "Выполняется запрос…"}</p>
    <details open={!task.result || task.result === "sources"}>
      <summary>Источники продукта ({sources.length})</summary>
      <ul>{sources.map(s => <li key={s.url}>{/^https?:\/\//i.test(s.url) ?
        <a href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a> : s.title}</li>)}</ul>
    </details>
    {draft?.text && <details open={!step}><summary>Обобщение</summary><p className={styles.text}>{draft.text}</p></details>}
    {step && <section>
      <h3>Превью · {step.transformation.name}</h3>
      <p>{step.transformation.description}</p>
      <strong>Сырьё</strong><p>{step.inputProducts.map(p => p.name).join(", ")}</p>
      <strong>Продукты</strong><p>{step.outputProducts.map(p => p.name).join(", ")}</p>
      {!!step.byproducts?.length && <p>Побочные продукты · {step.byproducts.map(p => p.name).join(", ")}</p>}
    </section>}
    {error && <p role="alert">{error} <button onClick={() => setRetry(n => n + 1)}>Обновить</button></p>}
    {controls && <>
      <p>Черновик доступен 15 минут после последнего этапа. Передаются готовые результаты без локальных правок.</p>
      <footer>
        <button disabled={busy || !draft} className={styles.primary} onClick={() => draft && resume(draft)}>Продолжить в мастере</button>
        <button disabled={busy} onClick={() => { if (window.confirm("Закрыть общий шаг и удалить черновик? Источники останутся в графе.")) void act(false); }}>Завершить без добавления</button>
      </footer>
      {editors.length > 0 && <footer>
        <select aria-label="Кому передать шаг" value={recipient} onChange={event => setRecipient(event.target.value)}>
          <option value="">Выберите редактора</option>
          {editors.map(p => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
        <button disabled={busy || !draft || !editors.some(p => p.userId === recipient)} onClick={() => void act(true)}>Передать управление</button>
      </footer>}
    </>}
  </dialog>;
}
