import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  acceptPilotInvite, inviteToPilotGraph, listPilotGraphs, signIn, signOut, usePilotSession, type PilotGraph,
} from "../../store/api/pilot-auth";
import { useAppDispatch } from "../../store/hooks";
import { fetchSavedGraphsThunk } from "../../store/slices/savedGraphSlice";
import styles from "./PilotAccount.module.css";

const roles = { owner: "Владелец", editor: "Редактор", viewer: "Наблюдатель" };

export function InviteForm({ graphId }: { graphId: string }) {
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  const [link, setLink] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLink("");
    setStatus("");
    setBusy(true);
    try {
      setLink(await inviteToPilotGraph(graphId, String(new FormData(event.currentTarget).get("email")), role));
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
      {status && <p role="alert">{status}</p>}
    </form>
  );
}

export function PilotAccount({ invite, onClose, onOpenGraph, onSignedOut }: {
  invite: string;
  onClose: () => void;
  onOpenGraph: (graph: PilotGraph) => Promise<boolean>;
  onSignedOut: () => void;
}) {
  const dispatch = useAppDispatch();
  const { user } = usePilotSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const [register, setRegister] = useState(Boolean(invite));
  const [listing, setListing] = useState<{ accountId: string; graphs: PilotGraph[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [usingInvite, setUsingInvite] = useState(Boolean(invite));
  const [inviteGraph, setInviteGraph] = useState<string | null>(null);
  const accountId = user?.id;
  const graphs = listing?.accountId === accountId ? (listing?.graphs ?? []) : [];

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    if (accountId) void listPilotGraphs().then(
      (items) => { if (active) setListing({ accountId, graphs: items }); },
      () => { if (active) setStatus("Не удалось загрузить совместные графы."); },
    );
    return () => { active = false; };
  }, [accountId]);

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
      if (register) setUsingInvite(false);
      if (!invite) onClose();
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
          {usingInvite && <button type="button" className={styles.primary} disabled={busy} onClick={() => void run(async () => {
            await acceptPilotInvite(invite);
            setUsingInvite(false);
            void dispatch(fetchSavedGraphsThunk());
            setListing({ accountId: user.id, graphs: await listPilotGraphs() });
          })}>Принять приглашение</button>}
          <h3>Доступные графы</h3>
          <ul className={styles.graphs}>
            {graphs.map((graph) => <li key={graph.id}>
              <div><strong>{graph.name}</strong><small>{roles[graph.pilotRole]}</small></div>
              <button type="button" disabled={busy} onClick={() => void run(async () => { if (await onOpenGraph(graph)) onClose(); })}>Открыть</button>
              {graph.pilotRole === "owner" && <button type="button" onClick={() => setInviteGraph(inviteGraph === graph.id ? null : graph.id)}>Пригласить</button>}
            </li>)}
          </ul>
          {inviteGraph && <InviteForm key={inviteGraph} graphId={inviteGraph} />}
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
