// Разговор чата — в браузере, у открытого графа (PG-MIGRATION.md, этап 4: на
// этапе 5 переедет в базу, к пользователю). Ключ — conversationKey: номер
// сохранённого графа, у черновика — его первый узел. Черновик в браузере
// один, и разговор держится только у него.
//
// localStorage может быть недоступен (приватный режим, переполнен) — тогда
// разговор живёт до перезагрузки страницы, чат работает.

import type { ChatMode, ChatProposal, NodeRef } from "../../store/api/chat-api";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode?: ChatMode;
  graphProducts?: NodeRef[];
  /** Что модель смотрела — строки для человека. */
  tools?: string[];
  proposals?: ChatProposal[];
  /** Номера отклонённых или выполненных предложений. */
  closed?: number[];
  /** Итоги выполненных предложений по номеру — вместо кнопок карточки. */
  results?: Record<number, { ok: boolean; text: string }>;
  /** Сообщение «Автопилот: …» — итог действий для модели, а не слова человека. */
  auto?: boolean;
  requests?: number;
  error?: boolean;
}

/** Сообщений разговора храним — не больше. */
const KEEP = 60;
/** Реплик разговора — в запрос модели (сервер берёт не больше 12). */
export const HISTORY_TURNS = 12;

const PREFIX = "chat:v1:";
/** Без двоеточия: так находится и общий черновик первой версии чата. */
const UNSAVED = "unsaved";

/**
 * Ключ разговора. Сохранённый граф — по номеру. Несохранённый — по первому
 * узлу: черновик переживает перезагрузку страницы вместе с узлами, а новый
 * граф начинается с нового узла, и чат прежнего черновика в нём не
 * всплывает. Удалили первый узел — разговор начнётся заново.
 */
export function conversationKey(graphId: string | null, firstNodeId: string | null): string {
  return graphId || `${UNSAVED}:${firstNodeId ?? ""}`;
}

export const isUnsavedKey = (key: string) => key.startsWith(UNSAVED);

const keyOf = (key: string) => PREFIX + key;

export function loadConversation(key: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(keyOf(key));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveConversation(key: string, messages: ChatMessage[]): void {
  try {
    if (!messages.length) {
      localStorage.removeItem(keyOf(key));
      return;
    }
    localStorage.setItem(keyOf(key), JSON.stringify(messages.slice(-KEEP)));
    // Разговоры прежних черновиков — уже ни к чему: их графы заменены.
    if (isUnsavedKey(key)) {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith(PREFIX + UNSAVED) && k !== keyOf(key)) localStorage.removeItem(k);
      }
    }
  } catch {
    // нет места или запрещено — разговор останется до перезагрузки
  }
}

const actionNotePattern = /(?:^|\n)\s*\(действия этого ответа:/iu;
const stepProgressPattern = /^(?:[*_]+)?\s*(?:я\s+)?(?:строю|достраиваю|построил[а]?|запускаю|запустил[а]?)\s+(?:построение\s+)?шаг/iu;

// Старые сохранённые ответы могут содержать служебную пометку или текст
// об изменении графа, даже если у них ещё нет метки режима.
function isActionNarration(content: string): boolean {
  return actionNotePattern.test(content) || stepProgressPattern.test(content.trim());
}

export function messagesForMode(messages: ChatMessage[], mode: ChatMode): ChatMessage[] {
  return mode === "auto" ? messages : messages.filter((message) =>
    !message.auto && (message.role === "user" ||
      (message.mode !== "auto" && !message.proposals?.length && !message.results &&
        !isActionNarration(message.content))),
  );
}

export function informationalReply(content: string): string {
  return isActionNarration(content)
    ? "Информационный чат не меняет граф. Могу объяснить, как построить шаг вручную."
    : content;
}

/** Реплики для модели: только текст, без ошибок, последние HISTORY_TURNS. */
export function historyFor(messages: ChatMessage[], mode: ChatMode): { role: "user" | "assistant"; content: string }[] {
  return messagesForMode(messages, mode)
    .filter((m) => !m.error && m.content.trim())
    .slice(-HISTORY_TURNS)
    .map((m) => ({ role: m.role, content: mode === "auto" ? m.content + actionsNote(m) : m.content }));
}

/**
 * Какие действия были в ответе и чем кончились — модели в истории. Без
 * этого она видела только свои слова «Альтернативы ищутся…» и повторяла
 * их, не вызывая действия (20.11): по тексту не понять, был ли вызов.
 * Сервер ловит эту пометку, если модель напишет её сама, без вызова.
 */
function actionsNote(m: ChatMessage): string {
  if (m.role !== "assistant" || !m.proposals?.length) return "";
  const list = m.proposals.map((p, i) => {
    const what =
      "label" in p && typeof p.label === "string"
        ? ` «${p.label}»`
        : "nodes" in p && Array.isArray(p.nodes)
          ? ` ${p.nodes.map((n) => `«${n.label}»`).join(", ")}`
          : "";
    const r = m.results?.[i];
    const state = r ? `${r.ok ? "выполнено" : "не вышло"}: ${r.text}` : m.closed?.includes(i) ? "закрыто" : "ждёт кнопки";
    return `${p.kind}${what} — ${state}`;
  });
  return `\n\n(действия этого ответа: ${list.join("; ")})`;
}

// ---------- режим чата ----------

const MODE_KEY = "chat:mode";

// Временно скрыт на сайте. VITE_CHAT_AUTOPILOT=true возвращает переключатель.
export const isChatAutopilotEnabled = () => import.meta.env.VITE_CHAT_AUTOPILOT === "true";

/** Режим, выбранный последним: информационный, пока автопилот не включали. */
export function loadChatMode(): ChatMode {
  try {
    const stored = localStorage.getItem(MODE_KEY);
    if (stored === "confirm") saveChatMode("info");
    return stored === "auto" && isChatAutopilotEnabled() ? "auto" : "info";
  } catch {
    return "info";
  }
}

export function saveChatMode(mode: ChatMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // режим — удобство, а не данные
  }
}

// ---------- модель чата ----------

const MODEL_KEY = "chat:model";

/**
 * Модель чата — своя, не та, что строит шаги: чату нужна модель, которая
 * надёжно вызывает инструменты. qwen3.8-flash (20.11) на автопилоте чаще
 * отвечала словами «Готово: добавил», ничего не вызвав; шаги же flash
 * строит быстро и дёшево.
 */
export const DEFAULT_CHAT_MODEL = "qwen3.7-plus";

export function loadChatModel(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}

export function saveChatModel(model: string): void {
  try {
    localStorage.setItem(MODEL_KEY, model);
  } catch {
    // выбор модели — удобство, а не данные
  }
}

// ---------- запросы к модели за день ----------

const dayKey = () => `chat:requests:${new Date().toISOString().slice(0, 10)}`;

export function requestsToday(): number {
  try {
    return Number(localStorage.getItem(dayKey())) || 0;
  } catch {
    return 0;
  }
}

export function addRequestsToday(n: number): void {
  try {
    localStorage.setItem(dayKey(), String(requestsToday() + n));
  } catch {
    // счётчик — подсказка, а не учёт
  }
}
