import { useEffect, useRef, useState } from "react";
import {
  listTrash,
  restoreGraph,
  usePilotSession,
  type DeletedGraph,
} from "../../store/api/pilot-auth";
import { useAppDispatch } from "../../store/hooks";
import { fetchSavedGraphsThunk } from "../../store/slices/savedGraphSlice";
import styles from "./LibraryScreen.module.css";

export function Trash() {
  const { user, revision } = usePilotSession();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Корзина
      </button>
      {open && <TrashDialog key={revision} close={() => setOpen(false)} />}
    </>
  );
}

function TrashDialog({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const dispatch = useAppDispatch();
  const [rows, setRows] = useState<DeletedGraph[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
    let active = true;
    listTrash()
      .then((data) => {
        if (active) setRows(data);
      })
      .catch(() => {
        if (active) setError("Не удалось загрузить корзину.");
      });
    return () => {
      active = false;
    };
  }, []);
  async function restore(id: string) {
    setBusy(true);
    setError("");
    try {
      await restoreGraph(id);
      setRows((old) => old?.filter((g) => g.id !== id));
      void dispatch(fetchSavedGraphsThunk());
    } catch {
      setError("Не удалось восстановить граф. Откройте корзину заново.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      aria-label="Корзина графов"
      ref={ref}
      onClose={close}
      className={styles.trash}
    >
      <button type="button" style={{ float: "right" }} onClick={close}>
        Закрыть
      </button>
      <h2>Корзина</h2>
      {error && <p role="alert">{error}</p>}
      {!rows && !error && <p>Загрузка…</p>}
      {rows?.length === 0 && <p>Корзина пуста</p>}
      {!!rows?.length && (
        <p>
          После восстановления участники снова получат прежний доступ к графу.
        </p>
      )}
      {rows?.map((g) => (
        <section key={g.id}>
          <div>
            <strong>{g.name || g.id}</strong>
            <br />
            Удалён {new Date(g.deletedAt).toLocaleString("ru-RU")}
          </div>
          <button type="button" disabled={busy} onClick={() => restore(g.id)}>
            Восстановить
          </button>
        </section>
      ))}
    </dialog>
  );
}
