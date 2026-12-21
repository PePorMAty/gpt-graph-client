import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  acceptPilotInvite, inviteToPilotGraph, signOut, updatePilotProfile, usePilotSession,
} from "../../store/api/pilot-auth";
import { useAppDispatch } from "../../store/hooks";
import { fetchSavedGraphsThunk } from "../../store/slices/savedGraphSlice";
import { showToast } from "../toast/toastStore";
import { formatProfileText } from "./AuthPage";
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
      {link && !notified && <p role="status">Передайте ссылку лично получателю. Уведомление в сервисе не отправлено.</p>}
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
  const [editing, setEditing] = useState(false);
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

  if (!user) return null;
  const displayDate = (value: string) => new Date(value).toLocaleDateString("ru-RU");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = formatProfileText(String(fields.get("name")));
    const organization = formatProfileText(String(fields.get("organization")));
    void run(async () => {
      if (!name) throw new Error("Введите имя.");
      await updatePilotProfile({ name, organization });
      setEditing(false);
      showToast("success", "Профиль обновлён");
    });
  }

  return (
    <dialog ref={dialog} className={`${styles.dialog} ${styles.profile}`} aria-labelledby="pilot-account-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className={styles.header}>
        <h2 id="pilot-account-title">Профиль аккаунта</h2>
        <button type="button" onClick={onClose} aria-label="Закрыть">×</button>
      </header>

      <div className={styles.profileCard}>
        <div className={styles.identity}>
          <div className={styles.avatar} aria-hidden="true">{Array.from(user.name.trim())[0]?.toUpperCase() ?? "?"}</div>
          <div className={styles.identityText}>
            <strong>{user.name}</strong>
            <span>{user.email}</span>
            <span className={styles.badge}>{user.siteRole === "admin" ? "Администратор" : "Пользователь"}</span>
          </div>
        </div>
        <dl className={styles.profileDetails}>
          <div><dt>Организация</dt><dd>{user.organization || "Не указана"}</dd></div>
          {user.createdAt && <div><dt>Зарегистрирован</dt><dd>{displayDate(user.createdAt)}</dd></div>}
          {user.lastLoginAt && <div><dt>Последний вход</dt><dd>{displayDate(user.lastLoginAt)}</dd></div>}
        </dl>
      </div>

      {editing ? (
        <form className={styles.form} onSubmit={submit}>
          <label>Имя пользователя <input name="name" autoComplete="name" required maxLength={100} defaultValue={user.name} autoFocus /></label>
          <label>Организация <input name="organization" autoComplete="organization" maxLength={160} defaultValue={user.organization ?? ""} /></label>
          <div className={styles.profileActions}>
            <button type="button" disabled={busy} onClick={() => { setEditing(false); setStatus(""); }}>Отмена</button>
            <button className={styles.primary} disabled={busy}>Сохранить</button>
          </div>
        </form>
      ) : (
        <div className={styles.profileActions}>
          {invite && <button type="button" className={styles.primary} disabled={busy} onClick={() => void run(async () => {
            await acceptPilotInvite(invite);
            void dispatch(fetchSavedGraphsThunk());
            showToast("success", "Граф доступен в библиотеке");
            onClose();
          })}>Принять приглашение</button>}
          <button type="button" className={styles.primary} disabled={busy} onClick={() => { setEditing(true); setStatus(""); }}>Редактировать профиль</button>
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            await signOut();
            onSignedOut();
            onClose();
          })}>Выйти</button>
        </div>
      )}
      {status && <p role="alert" className={styles.error}>{status}</p>}
    </dialog>
  );
}
