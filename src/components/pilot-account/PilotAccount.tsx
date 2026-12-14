import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  acceptPilotInvite, inviteToPilotGraph, signIn, signOut, usePilotSession,
} from "../../store/api/pilot-auth";
import { useAppDispatch } from "../../store/hooks";
import { fetchSavedGraphsThunk } from "../../store/slices/savedGraphSlice";
import { showToast } from "../toast/toastStore";
import styles from "./PilotAccount.module.css";

export function InviteForm({ graphId }: { graphId: string }) {
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  const [link, setLink] = useState("");
  const [notified, setNotified] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLink("");
    setNotified(false);
    setStatus("");
    setBusy(true);
    try {
      const { link } = await inviteToPilotGraph(graphId, String(new FormData(event.currentTarget).get("email")), role);
      if (link) setLink(link);
      else setNotified(true);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось создать приглашение.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className={styles.form} onSubmit={submit}>
      <label>Почта участника <input name="email" type="email" required maxLength={254} /></label>
      <label>Доступ <select value={role} onChange={(event) => setRole(event.target.value as typeof role)}>
        <option value="viewer">Наблюдатель</option>
        <option value="editor">Редактор</option>
      </select></label>
      <button className={styles.primary} disabled={busy}>Создать приглашение</button>
      {link && <label>Одноразовая ссылка на 3 дня <input readOnly value={link} onFocus={(event) => event.currentTarget.select()} /></label>}
      {notified && <p role="status">Приглашение отправлено в уведомления участника.</p>}
      {status && <p role="alert">{status}</p>}
    </form>
  );
}

export function PilotAccount({ invite, onClose, onSignedOut }: {
  invite: string;
  onClose: () => void;
  onSignedOut: () => void;
}) {
  const dispatch = useAppDispatch();
  const { user } = usePilotSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const [register, setRegister] = useState(Boolean(invite));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setStatus("");
    setBusy(true);
    try { await action(); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Запрос не выполнен."); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email"));
    const password = String(fields.get("password"));
    void run(async () => {
      const name = String(fields.get("name") ?? "").trim();
      if (register && !name) throw new Error("Введите имя.");
      await signIn({ email, password, ...(register ? { name, invite } : {}) });
      if (register) showToast("success", "Граф доступен в библиотеке");
      if (register || !invite) onClose();
    });
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="pilot-account-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className={styles.header}>
        <h2 id="pilot-account-title">{user ? "Аккаунт" : register ? "Регистрация по приглашению" : "Вход"}</h2>
        <button type="button" onClick={onClose} aria-label="Закрыть">×</button>
      </header>
      {user ? (
        <div className={styles.form}>
          <p>{user.name} · {user.email}{user.siteRole === "admin" ? " · Администратор" : ""}</p>
          {invite && <button type="button" className={styles.primary} disabled={busy} onClick={() => void run(async () => {
            await acceptPilotInvite(invite);
            void dispatch(fetchSavedGraphsThunk());
            showToast("success", "Граф доступен в библиотеке");
            onClose();
          })}>Принять приглашение</button>}
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            await signOut();
            onSignedOut();
            onClose();
          })}>Выйти</button>
        </div>
      ) : (
        <form className={styles.form} onSubmit={submit}>
          {register && <label>Имя <input name="name" autoComplete="name" required maxLength={100} /></label>}
          <label>Почта <input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
          <label>Пароль <input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={12} maxLength={128} required /></label>
          <button className={styles.primary} disabled={busy}>{register ? "Создать аккаунт" : "Войти"}</button>
          {invite && <button type="button" onClick={() => { setRegister(!register); setStatus(""); }}>{register ? "У меня уже есть аккаунт" : "Зарегистрироваться по приглашению"}</button>}
        </form>
      )}
      {status && <p role="alert" className={styles.error}>{status}</p>}
    </dialog>
  );
}
