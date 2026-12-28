import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useDismiss } from "../../hooks/useDismiss";
import { useGoToNode } from "../../hooks/useGoToNode";
import { useAppDispatch, useAppSelector } from "../../store/hooks";
import { acceptInviteNotification, getPilotSession, listInviteNotifications, usePilotSession, type InviteNotification } from "../../store/api/pilot-auth";
import { fetchSavedGraphsThunk } from "../../store/slices/savedGraphSlice";
import {
  clearNotificationHistory,
  showToast,
  useNotificationHistory,
} from "../toast/toastStore";
import {
  getSoundVolume,
  isSoundEnabled,
  setSoundEnabled,
  setSoundVolume,
} from "../toast/chime";
import { BellIcon } from "../icons";
import { Button } from "../ui/Button";
import styles from "./NotificationsMenu.module.css";

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Колокольчик в шапке: лента завершённых операций и настройка звука.
 *
 * Лента нужна потому, что запросы к моделям идут минутами: всплывающий тост
 * успевает погаснуть до того, как пользователь вернётся к вкладке. Здесь тот
 * же поток уведомлений, но со временем и без автоскрытия.
 */
export const NotificationsMenu = () => {
  const [open, setOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(isSoundEnabled);
  const [volume, setVolume] = useState(getSoundVolume);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const dispatch = useAppDispatch();
  const { user, revision } = usePilotSession();
  const userId = user?.id;
  const [inbox, setInbox] = useState<{ revision: number; items: InviteNotification[]; failed: boolean } | null>(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const requestId = useRef(0);
  const currentInbox = userId && inbox?.revision === revision ? inbox : null;
  const invites = currentInbox?.items ?? [];

  const refreshInvites = useCallback(async () => {
    if (!userId) return;
    const request = ++requestId.current;
    const isCurrent = () => getPilotSession().revision === revision && request === requestId.current;
    try {
      const items = await listInviteNotifications();
      if (isCurrent()) setInbox({ revision, items, failed: false });
    } catch {
      if (isCurrent()) setInbox((previous) => ({ revision, items: previous?.revision === revision ? previous.items : [], failed: true }));
    }
  }, [revision, userId]);

  useEffect(() => {
    if (!userId) return;
    let lastCheck = -Infinity;
    let pending = false;
    const refresh = () => {
      if (document.hidden || pending || performance.now() - lastCheck < 5000) return;
      lastCheck = performance.now();
      pending = true;
      void refreshInvites().finally(() => { pending = false; });
    };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      requestId.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [refreshInvites, userId]);

  const accept = async (id: string) => {
    setAcceptingId(id);
    try {
      await acceptInviteNotification(id);
      if (getPilotSession().revision !== revision) return;
      void dispatch(fetchSavedGraphsThunk());
      showToast("success", "Приглашение принято. Граф доступен в «Совместных».");
    } catch (error) {
      if (getPilotSession().revision === revision) {
        showToast("error", error instanceof Error ? error.message : "Не удалось принять приглашение.");
      }
    } finally {
      if (getPilotSession().revision === revision) void refreshInvites();
      setAcceptingId(null);
    }
  };

  const history = useNotificationHistory();
  const close = useCallback(() => setOpen(false), []);
  // По уведомлению о узле переходят к нему — если узел ещё на полотне.
  const goToNode = useGoToNode();
  const nodes = useAppSelector((s) => s.graph.data.nodes);
  const nodeIds = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);
  useDismiss(menuRef, close, open);

  // Непрочитанное — уведомления новее последнего увиденного. Считаем по
  // номеру, а не по длине ленты: лента у каждого графа своя, и после смены
  // графа счёт по длине переставал зажигать точку.
  const [seenUpTo, setSeenUpTo] = useState(0);
  const unread = history.filter((r) => r.id > seenUpTo).length;
  const pendingInvites = invites.filter(({ status }) => status === "pending").length;

  const toggleOpen = () => {
    if (!open) void refreshInvites();
    setOpen((v) => {
      if (!v) setSeenUpTo(Math.max(seenUpTo, ...history.map((r) => r.id)));
      return !v;
    });
  };

  return (
    <div className={styles.wrap} ref={menuRef}>
      <button
        type="button"
        className={`${styles.trigger} ${open ? styles.triggerOpen : ""}`}
        onClick={toggleOpen}
        aria-label={
          pendingInvites ? `Уведомления: приглашений ${pendingInvites}` : unread ? `Уведомления: новых ${unread}` : "Уведомления"
        }
        aria-expanded={open}
      >
        <BellIcon size={18} />
        {(unread > 0 || pendingInvites > 0) && <span className={styles.dot} aria-hidden />}
      </button>

      {open && (
        <div className={styles.menu}>
          <div className={styles.head}>
            <span className={styles.headTitle}>Уведомления</span>
            <div className={styles.headActions}>
              {history.length > 0 && (
                <button
                  type="button"
                  className={styles.headBtn}
                  onClick={() => clearNotificationHistory()}
                >
                  Очистить
                </button>
              )}
              <button
                type="button"
                className={styles.headBtn}
                onClick={() => setSettingsOpen((v) => !v)}
                aria-expanded={settingsOpen}
              >
                {settingsOpen ? "Скрыть звук" : "Звук"}
              </button>
            </div>
          </div>

          {settingsOpen && (
            <div className={styles.settings}>
              <label className={styles.row}>
                <span className={styles.rowLabel}>
                  Звук по завершении операции
                </span>
                <input
                  type="checkbox"
                  className={styles.switch}
                  checked={soundOn}
                  onChange={(e) => {
                    setSoundOn(e.target.checked);
                    setSoundEnabled(e.target.checked);
                  }}
                />
              </label>

              <div className={styles.row}>
                <span className={styles.rowLabel}>Громкость</span>
                <span className={styles.volumeValue}>
                  {Math.round(volume * 100)}%
                </span>
              </div>
              <input
                type="range"
                className={styles.range}
                min={0}
                max={100}
                value={Math.round(volume * 100)}
                disabled={!soundOn}
                onChange={(e) => {
                  const next = Number(e.target.value) / 100;
                  setVolume(next);
                  setSoundVolume(next);
                }}
                aria-label="Громкость уведомлений"
              />
            </div>
          )}

          <div className={styles.feed}>
            {currentInbox?.failed && <p className={styles.empty} role="status">Не удалось загрузить приглашения.</p>}
            {invites.length > 0 && (
              <section aria-label="Приглашения в графы">
                <h3 className={styles.sectionTitle}>Приглашения в графы</h3>
                <ul className={styles.list}>
                  {invites.map(({ id, graphName, senderName, role, status, createdAt }) => (
                    <li key={id} className={styles.item}>
                      <div className={styles.itemBody}>
                        <strong className={styles.itemText}>{graphName}</strong>
                        <span className={styles.itemDetail}>{senderName} · {role === "editor" ? "Редактор" : "Наблюдатель"}</span>
                        <span className={styles.itemTime}>{new Date(createdAt).toLocaleDateString("ru-RU")}</span>
                      </div>
                      {status === "pending" ? (
                        <Button variant="primary" size="s" disabled={acceptingId !== null} onClick={() => void accept(id)}>
                          {acceptingId === id ? "Принимаю…" : "Принять"}
                        </Button>
                      ) : <span className={styles.itemDetail}>{status === "accepted" ? "Принято" : "Истекло"}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {history.length === 0 && invites.length === 0 ? (
              <div className={styles.empty}>
                Здесь появятся результаты запросов по этому графу: поиск
                источников, обобщение, построение шагов. По уведомлению о продукте
                можно перейти к его узлу.
              </div>
            ) : history.length > 0 && (
              <ul className={styles.list}>
                {history.map((item) => {
                  // Узел, о котором уведомление, — если он ещё на полотне.
                  const target =
                    item.target && nodeIds.has(item.target.nodeId) ? item.target : null;
                  const content = (
                    <>
                      <span
                        className={`${styles.marker} ${styles[`marker_${item.kind}`]}`}
                        aria-hidden
                      />
                      <span className={styles.itemBody}>
                        <span className={styles.itemText}>{item.text}</span>
                        {/* Пояснение и техническая причина: в тост не помещаются,
                            а разбирают отказ именно здесь. */}
                        {item.detail && (
                          <span className={styles.itemDetail}>{item.detail}</span>
                        )}
                        {target && (
                          <span className={styles.itemGo}>
                            Перейти к узлу{target.label ? ` «${target.label}»` : ""} →
                          </span>
                        )}
                      </span>
                      <span className={styles.itemTime}>{formatTime(item.at)}</span>
                    </>
                  );
                  return (
                    <li key={item.id}>
                      {target ? (
                        <button
                          type="button"
                          className={`${styles.item} ${styles.itemLink}`}
                          onClick={() => {
                            setOpen(false);
                            goToNode(target.nodeId);
                          }}
                        >
                          {content}
                        </button>
                      ) : (
                        <div className={styles.item}>{content}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
