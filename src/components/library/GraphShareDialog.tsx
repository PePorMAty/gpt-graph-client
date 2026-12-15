import { useEffect, useRef, useState } from "react";
import {
  changeGraphMember, getGraphSharing, revokeGraphSharing, setGraphLiveSync, type GraphLiveSyncSettings, type GraphMember,
} from "../../store/api/pilot-auth";
import { useAppDispatch } from "../../store/hooks";
import { fetchSavedGraphsThunk, setOpenedLiveSync } from "../../store/slices/savedGraphSlice";
import { InviteForm } from "../pilot-account/PilotAccount";
import { showToast } from "../toast/toastStore";
import styles from "../pilot-account/PilotAccount.module.css";

const roles = { owner: "Владелец", editor: "Редактор", viewer: "Наблюдатель" };

export function GraphShareDialog({ graphId, onClose }: { graphId: string; onClose: () => void }) {
  const dispatch = useAppDispatch();
  const dialog = useRef<HTMLDialogElement>(null);
  const [members, setMembers] = useState<GraphMember[] | null>(null);
  const [liveSync, setLiveSync] = useState<GraphLiveSyncSettings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<GraphMember | "all" | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    getGraphSharing(graphId).then(
      ({ data, liveSync }) => {
        if (!active) return;
        setMembers(data);
        setLiveSync(liveSync);
      },
      (reason) => { if (active) setError(reason instanceof Error ? reason.message : "Не удалось загрузить список участников."); },
    );
    return () => { active = false; };
  }, [graphId]);

  async function toggleLiveSync(enabled: boolean) {
    setBusy(true);
    setError("");
    try {
      const settings = await setGraphLiveSync(graphId, enabled);
      setLiveSync(settings);
      dispatch(setOpenedLiveSync({ id: graphId, enabled: settings.enabled && settings.available }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить настройку синхронизации.");
    } finally {
      setBusy(false);
    }
  }

  async function changeAccess(member: GraphMember | "all", role: "editor" | "viewer" | null) {
    setBusy(true);
    setError("");
    try {
      if (member === "all") {
        await revokeGraphSharing(graphId);
        showToast("success", "Общий доступ закрыт. Граф сохранён в вашей библиотеке.");
        onClose();
      } else {
        await changeGraphMember(graphId, member.id, role);
        setMembers((previous) => role
          ? previous?.map((item) => item.id === member.id ? { ...item, role } : item) ?? null
          : previous?.filter((item) => item.id !== member.id) ?? null);
        showToast("success", role ? "Роль участника изменена" : "Доступ участника отозван");
        setConfirm(null);
      }
      void dispatch(fetchSavedGraphsThunk());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить доступ.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="graph-share-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <header className={styles.header}>
        <h2 id="graph-share-title">Доступ к графу</h2>
        <button type="button" aria-label="Закрыть" onClick={onClose} disabled={busy}>×</button>
      </header>
      {confirm ? <div className={styles.form}>
        <h3>{confirm === "all" ? "Закрыть общий доступ?" : `Отозвать доступ у «${confirm.name}»?`}</h3>
        <p>{confirm === "all"
          ? "Участники потеряют доступ, а непринятые приглашения перестанут действовать. Граф останется в «Моих графах»."
          : "Участник потеряет доступ к графу. Чтобы вернуть доступ, можно пригласить его снова."}</p>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <button type="button" className={styles.primary} disabled={busy} onClick={() => void changeAccess(confirm, null)}>
          {confirm === "all" ? "Закрыть общий доступ" : "Отозвать доступ"}
        </button>
        <button type="button" disabled={busy} onClick={() => { setConfirm(null); setError(""); }}>Отмена</button>
      </div> : <div className={styles.form}>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {liveSync && <div className={styles.liveSetting}>
          <label>
            <input type="checkbox" role="switch" checked={liveSync.enabled && liveSync.available}
              disabled={busy || !liveSync.available} aria-describedby="graph-live-sync-description"
              onChange={(event) => void toggleLiveSync(event.target.checked)} />
            Синхронизация в реальном времени
          </label>
          <p id="graph-live-sync-description">{liveSync.available
            ? "Добавленные через контекстное меню продукты и преобразования сразу видны участникам."
            : "Синхронизация временно отключена на сервере."}</p>
        </div>}
        <h3>У кого есть доступ</h3>
        {members ? (
          <ul className={styles.graphs}>
            {members.map((member) => <li key={member.id}>
              <div><strong>{member.name}</strong><small>{member.email}</small></div>
              {member.role === "owner" ? <small>{roles.owner}</small> : <>
                <select aria-label={`Роль участника «${member.name}»`} value={member.role} disabled={busy}
                  onChange={(event) => void changeAccess(member, event.target.value === "editor" ? "editor" : "viewer")}>
                  <option value="editor">{roles.editor}</option>
                  <option value="viewer">{roles.viewer}</option>
                </select>
                <button type="button" disabled={busy} aria-label={`Отозвать доступ у «${member.name}»`}
                  onClick={() => { setConfirm(member); setError(""); }}>Отозвать</button>
              </>}
            </li>)}
          </ul>
        ) : !error && <p>Загружаем участников…</p>}
        <InviteForm graphId={graphId} />
        {members && <button type="button" disabled={busy} onClick={() => { setConfirm("all"); setError(""); }}>
          Закрыть общий доступ
        </button>}
      </div>}
    </dialog>
  );
}
