import { useId, useRef, useState } from "react";

import { useDismiss } from "../../hooks/useDismiss";
import type { LiveParticipant } from "../../store/liveGraphOperations";
import { participantColor } from "../../utils/participantColor";
import styles from "./GraphParticipants.module.css";

const roles: Record<LiveParticipant["role"], string> = {
  owner: "Владелец",
  editor: "Редактор",
  viewer: "Наблюдатель",
};

function Avatar({ name, userId }: LiveParticipant) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase();
  return <span className={styles.avatar} style={{ backgroundColor: participantColor(userId), color: "#fff" }} aria-hidden="true">{initials || "?"}</span>;
}

export function GraphParticipants({ participants, currentUserId }: { participants: LiveParticipant[]; currentUserId?: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const titleId = useId();
  useDismiss(wrap, () => {
    if (wrap.current?.contains(document.activeElement)) trigger.current?.focus();
    setOpen(false);
  }, open);

  const ordered = [...participants].sort((a, b) =>
    Number(b.userId === currentUserId) - Number(a.userId === currentUserId) || a.name.localeCompare(b.name, "ru"));

  return (
    <div className={styles.wrap} ref={wrap}>
      <button type="button" className={styles.trigger} ref={trigger}
        aria-label={`Участники графа (${ordered.length})`}
        aria-expanded={open} aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}>
        <span className={styles.stack}>
          {ordered.slice(0, 2).map((person) => <Avatar key={person.userId} {...person} />)}
        </span>
        <span className={styles.count} aria-hidden="true">{ordered.length}</span>
      </button>
      {open && (
        <section className={styles.panel} id={panelId} aria-labelledby={titleId}>
          <h2 className={styles.title} id={titleId}>Подключены к графу</h2>
          <ul className={styles.list}>
            {ordered.map((person) => (
              <li className={styles.person} key={person.userId}>
                <Avatar {...person} />
                <div className={styles.details}>
                  <strong className={styles.name}>{person.name}{person.userId === currentUserId && <span> (вы)</span>}</strong>
                  <span className={styles.role}>{roles[person.role]}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
