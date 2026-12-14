import { useEffect, useRef, useState } from "react";
import { listGraphMembers, type GraphMember } from "../../store/api/pilot-auth";
import { InviteForm } from "../pilot-account/PilotAccount";
import styles from "../pilot-account/PilotAccount.module.css";

const roles = { owner: "Владелец", editor: "Редактор", viewer: "Наблюдатель" };

export function GraphShareDialog({ graphId, onClose }: { graphId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [members, setMembers] = useState<GraphMember[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    listGraphMembers(graphId).then(
      (items) => { if (active) setMembers(items); },
      (reason) => { if (active) setError(reason instanceof Error ? reason.message : "Не удалось загрузить список участников."); },
    );
    return () => { active = false; };
  }, [graphId]);

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="graph-share-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className={styles.header}>
        <h2 id="graph-share-title">Поделиться графом</h2>
        <button type="button" aria-label="Закрыть" onClick={onClose}>×</button>
      </header>
      <div className={styles.form}>
        <h3>У кого есть доступ</h3>
        {error ? <p role="alert">{error}</p> : members ? (
          <ul className={styles.graphs}>
            {members.map((member) => <li key={member.id}>
              <div><strong>{member.name}</strong><small>{member.email}</small></div>
              <small>{roles[member.role]}</small>
            </li>)}
          </ul>
        ) : <p>Загружаю участников…</p>}
        <InviteForm graphId={graphId} />
      </div>
    </dialog>
  );
}
