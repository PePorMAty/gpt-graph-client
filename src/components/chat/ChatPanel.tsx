// Чат с ИИ в открытом графе (PG-MIGRATION.md, этап 4) — панель справа от
// полотна, рядом с карточкой узла (та открывается слева).
//
// Что делает модель: смотрит базу (карточка продукта, поиск по ИТС, расчёты
// баланса) и открытый граф, отвечает со ссылками и называет действия: шаг,
// показ, коды, баланс, описание, переименование, объединение, новый продукт.
// Каждое действие ведёт в то, что на сайте уже есть (chatRunner.ts).
//
// Два режима (4.4), переключаются в панели:
// - информационный — ответы со ссылками;
// - автопилот — действия ответа выполняются сразу, по очереди; итог уходит
//   модели («Автопилот: …»), и она продолжает задачу, пока не выполнит её
//   или не упрётся в пределы (MAX_AUTO_ROUNDS, MAX_AUTO_STEPS). «Стоп»
//   останавливает всё, вместе с мастером шага.
//
// Граф читается из хранилища только при отправке (store.getState): панель не
// подписана на узлы, и граф на сотни узлов из-за неё не перерисовывается.

import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore, type FC } from "react";
import { useStore } from "react-redux";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import type { RootState } from "../../store/store";
import { useAppSelector } from "../../store/hooks";
import { AI_MODELS, useAiConfig } from "../../hooks/useAiConfig";
import { sourceHref } from "../../store/api/local-sources-api";
import { buildChatSlice } from "../../utils/chatSlice";
import { sourcesPoolKey } from "../../store/slices/gptSlice";
import {
  CHAT_PROPOSAL_KINDS,
  ChatUnavailableError,
  isKnownProposal,
  streamChat,
  type ChatDone,
  type ChatMode,
  type ChatProposal,
} from "../../store/api/chat-api";
import { plural } from "../../utils/plural";
import { showToast } from "../toast/toastStore";
import { ChatIcon, CloseIcon, SendIcon, TrashIcon } from "../icons";
import { getAutoStepSnapshot, subscribeAutoStep } from "../flow-panel/stepAutopilot";
import {
  DEFAULT_CHAT_MODEL,
  addRequestsToday,
  conversationKey,
  historyFor,
  informationalReply,
  messagesForMode,
  isUnsavedKey,
  loadChatMode,
  isChatAutopilotEnabled,
  loadChatModel,
  loadConversation,
  requestsToday,
  saveChatMode,
  saveChatModel,
  saveConversation,
  type ChatMessage,
} from "./chatStore";
import type { SubmitLiveEdit } from "../../store/liveGraphOperations";
import { sharedKinds, executeProposal, NOT_ACTIONS, UNDOABLE, type AppStore, type ProposalOutcome } from "./chatRunner";
import { canUndo, forgetUndo, getUndoVersion, rememberBefore, subscribeUndo, takeBefore } from "./chatUndo";
import { showNodes } from "./chatActions";
import { graphProductHref, graphProductLinks } from "./graphProductLinks";
import { setGraphData } from "../../store/slices/gptSlice";
import { pushHistory } from "../../store/slices/historySlice";
import styles from "./ChatPanel.module.css";

function ChatAnswer({ message, store }: { message: ChatMessage; store: AppStore }) {
  const products = message.graphProducts ?? [];
  const components: Components = {
    a({ href, children, title }) {
      const product = products.find(({ id }) => graphProductHref(id) === href);
      if (!product) {
        const localPdf = href && /^local-sources\/documents\/[1-9]\d*\/file(?:\?section=[1-9]\d*)?(?:#page=[1-9]\d*)?$/.test(href);
        return localPdf
          ? <a href={sourceHref(href)} title={title} target="_blank" rel="noopener noreferrer">{children}</a>
          : <a href={href} title={title}>{children}</a>;
      }
      return <a href={href} title="Показать продукт на графе" onClick={(event) => {
        event.preventDefault();
        const available = store.getState().graph.data.nodes.some((node) => node.type === "product" && node.id === product.id);
        if (available) showNodes([product.id]);
        else showToast("info", `Узла «${product.label}» больше нет на полотне.`);
      }}>{children}</a>;
    },
  };
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, [graphProductLinks, products]]} components={components} disallowedElements={["img"]}>
      {message.content}
    </ReactMarkdown>
  );
}

const EXAMPLES = [
  "Что это за продукт и где его производят?",
  "Из чего ещё можно получить этот продукт?",
  "Что делают из этого продукта дальше?",
];

/** Кругов «модель → действия → итог модели» на одно сообщение человека в автопилоте. */
const MAX_AUTO_ROUNDS = 4;
/** Шагов на одно сообщение в автопилоте: шаг — 5–10 запросов к модели. */
const MAX_AUTO_STEPS = 6;
/** Предел шагов и кругов одобренного плана. */
const MAX_PLAN = 20;
/** Карточек узлов, которые автопилот заполняет одновременно. */
const FILLCARD_AT_ONCE = 3;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const DIR = { up: "вверх", down: "вниз" } as const;
const q = (s: string) => `«${s}»`;
const needsConfirmation = (p: ChatProposal) => p.kind === "delete" || p.kind === "merge";

interface PendingConfirmation {
  messageId: string;
  index: number;
  answer: (approved: boolean) => void;
}

/**
 * Как показать предложение. keep — карточка остаётся видимой после действия,
 * к ней можно вернуться; сделанная правка из разговора уходит.
 */
function proposalView(p: ChatProposal): {
  title: string;
  note?: string;
  action: string;
  keep: boolean;
} {
  switch (p.kind) {
    case "step":
      return { title: `Шаг ${DIR[p.direction]} от ${q(p.label)}`, action: "Построить шаг", keep: false };
    case "show":
      return { title: `Показать на графе: ${p.nodes.map((n) => q(n.label)).join(", ")}`, action: "Показать", keep: true };
    case "codes":
      return {
        title: `Коды ОКПД2 и ТН ВЭД: ${p.nodes.map((n) => q(n.label)).join(", ")}`,
        action: "Открыть окно кодов",
        keep: true,
      };
    case "balance":
      return {
        title: `Материальный баланс: ${q(p.label)}${p.basisLabel ? ` на 1 т ${q(p.basisLabel)}` : ""}`,
        note:
          [p.knownData && `Известные данные: ${p.knownData}`, p.force && "Посчитать заново, не брать готовый расчёт из базы."]
            .filter(Boolean)
            .join("\n") || undefined,
        action: "Рассчитать",
        keep: true,
      };
    case "tech":
      return { title: `Технологическое описание: ${q(p.label)}`, action: "Открыть описание", keep: true };
    case "rename":
      return { title: `Переименовать ${q(p.label)} → ${q(p.newLabel)}`, action: "Переименовать", keep: false };
    case "merge":
      return {
        title: `Объединить ${q(p.fromLabel)} с ${q(p.intoLabel)}`,
        note: `Связи ${q(p.fromLabel)} перейдут к ${q(p.intoLabel)}, узел ${q(p.fromLabel)} исчезнет.`,
        action: "Объединить",
        keep: false,
      };
    case "add":
      return {
        title: `Добавить продукт ${q(p.label)}${p.nearLabel ? ` рядом с ${q(p.nearLabel)}` : ""}`,
        action: "Добавить",
        keep: false,
      };
    case "sources":
      return {
        title: `Источники для ${q(p.label)} ${DIR[p.direction]}${p.web ? " — поиск в интернете" : ""}`,
        note: p.web ? "Поиск моделью идёт минуты и стоит запросов." : "Сначала разделы базы, нет их — поиск в интернете.",
        action: "Найти источники",
        keep: true,
      };
    case "delete":
      return {
        title: `Удалить: ${p.nodes.map((n) => q(n.label)).join(", ")}`,
        note: "Узлы исчезнут вместе со связями.",
        action: "Удалить",
        keep: false,
      };
    case "layout":
      return { title: "Разложить граф заново", action: "Разложить", keep: false };
    case "unlayout":
      return { title: "Вернуть прежнюю раскладку", action: "Вернуть", keep: false };
    case "alternatives":
      return {
        title: `Альтернативы ${q(p.label)} — ${p.direction === "up" ? "способы получения" : "пути переработки"}`,
        note: "Без построения шага: мастер найдёт источники и обобщит их, варианты встанут на граф фиолетовыми.",
        action: "Найти альтернативы",
        keep: false,
      };
    case "describe":
      return {
        title: `Описание ${q(p.label)}`,
        note: [p.description, p.industry && `Отрасль: ${p.industry}`, p.mainPurpose && `Назначение: ${p.mainPurpose}`]
          .filter(Boolean)
          .join("\n"),
        action: "Записать",
        keep: false,
      };
    case "fillcard":
      return {
        title: `Заполнить карточку ${q(p.label)}`,
        note: "«Технологическое описание» заполняет модель отдельным запросом.",
        action: "Заполнить",
        keep: false,
      };
    case "bookmark":
      return {
        title: `${p.remove ? "Убрать из закладок" : "В закладки"}: ${p.nodes.map((n) => q(n.label)).join(", ")}`,
        action: p.remove ? "Убрать" : "Добавить",
        keep: false,
      };
    case "undo":
      return {
        title: "Отменить действия ИИ",
        note: "Граф вернётся, каким был до действий прошлого ответа чата.",
        action: "Отменить",
        keep: false,
      };
    case "plan":
      return {
        title: `План: ${p.title}`,
        note: [
          ...p.steps.map((x, i) => `${i + 1}. ${x}`),
          p.requests ? `Примерно ${p.requests} ${plural(p.requests, "запрос", "запроса", "запросов")} к модели.` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        action: "Выполнить план",
        keep: false,
      };
    case "import":
      return {
        title: `Из графа ${q(p.graphName)}: ${p.direction === "up" ? "как получают" : "что делают из"} ${q(p.label)}`,
        note: `Готовые шаги библиотеки (${p.depth} ${plural(p.depth, "уровень", "уровня", "уровней")}) встанут у продукта — без запросов к модели. Продукты, что уже есть на графе, не дублируются.`,
        action: "Взять",
        keep: false,
      };
    case "report":
      return { title: `Отчёт: ${p.title}`, action: "Скачать .md", keep: true };
  }
}

/** Ответ-отчёт — файлом .md: его отправляют и открывают где угодно. */
function downloadReport(title: string, markdown: string) {
  const name = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "Отчёт"}.md`;
  const url = URL.createObjectURL(new Blob([`# ${title}\n\n${markdown}\n`], { type: "text/markdown;charset=utf-8" }));
  // Ссылка — в документе: без этого браузер берёт не имя файла, а «download».
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface ChatPanelProps {
  onClose: () => void;
  selectedNodeId: string | null;
  readOnly?: boolean;
  submitLiveEdit?: SubmitLiveEdit;
}

export const ChatPanel: FC<ChatPanelProps> = memo(({ onClose, selectedNodeId, readOnly = false, submitLiveEdit }) => {
  const store = useStore<RootState>() as AppStore;
  const graphId = useAppSelector((s) => s.savedGraphs.openedGraphId);
  const graphUserId = useAppSelector((s) => s.savedGraphs.openedAccess?.userId);
  const graphName = useAppSelector((s) => s.savedGraphs.openedGraphName) ?? "";
  // Первый узел — имя черновика (chatStore.conversationKey); строка, а не
  // массив узлов: перетаскивание панель не перерисовывает.
  const firstNodeId = useAppSelector((s) => s.graph.data.nodes[0]?.id ?? null);
  const key = conversationKey(graphId && graphUserId ? `${graphUserId}:${graphId}` : graphId, firstNodeId);
  // Подпись выбранного узла — только строка: панель не перерисовывается от
  // перетаскивания узлов.
  const selectedLabel = useAppSelector((s) => {
    if (!selectedNodeId) return null;
    const n = s.graph.data.nodes.find((x) => x.id === selectedNodeId);
    return n?.type === "product" ? String(n.data?.label ?? "") || null : null;
  });
  // Автопилот всё делает сам — на графе только для чтения его нет.
  const [chosenMode, setChosenMode] = useState<ChatMode>(loadChatMode);
  const showAutopilot = !!submitLiveEdit || isChatAutopilotEnabled();
  useEffect(() => {
    if (submitLiveEdit) setChosenMode("info");
    return () => { abortRef.current?.abort(); };
  }, [graphId, submitLiveEdit]);
  const mode: ChatMode = readOnly || !showAutopilot ? "info" : chosenMode;
  const { config } = useAiConfig();
  // Модель чата — своя (chatStore.DEFAULT_CHAT_MODEL): провайдер общий с
  // построением шагов, модель выбирается здесь, под полем ввода.
  const chatModels = AI_MODELS[config.provider] ?? [];
  const [chosenModel, setChosenModel] = useState(loadChatModel);
  const chatModel =
    chatModels.find((m) => m.value === chosenModel)?.value ??
    (chatModels.some((m) => m.value === DEFAULT_CHAT_MODEL) ? DEFAULT_CHAT_MODEL : config.model);
  const chooseModel = (m: string) => {
    setChosenModel(m);
    saveChatModel(m);
  };
  // Задание автопилота мастеру шага — этап виден строкой хода.
  const autoRun = useSyncExternalStore(subscribeAutoStep, getAutoStepSnapshot);

  const [messages, setMessages] = useState<ChatMessage[]>(() => loadConversation(key));
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<string[]>([]);
  // Ответ, чьи действия автопилот сейчас выполняет: у его карточек вместо
  // кнопок — «в работе» (20.11: «Построить шаг» висела, пока шаг строился).
  const [autoMsgId, setAutoMsgId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  // Сколько узлов выделено на полотне: ИИ видит их списком («для всех
  // выделенных»). Число, а не узлы: панель не перерисовывается от перетаскивания.
  const selectedCount = useAppSelector((s) => s.graph.data.nodes.reduce((k, n) => k + (n.selected ? 1 : 0), 0));
  // Какие ответы можно отменить (снимки графа до их действий, chatUndo.ts).
  useSyncExternalStore(subscribeUndo, getUndoVersion);
  const [today, setToday] = useState(requestsToday);
  const abortRef = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);
  const chooseMode = (next: ChatMode) => {
    if (next === mode || readOnly || !showAutopilot) return;
    stop();
    setLive([]);
    setChosenMode(next);
    if (!submitLiveEdit) saveChatMode(next);
  };
  useEffect(() => {
    if (mode === "info") stop();
  }, [mode, stop]);
  const listRef = useRef<HTMLDivElement>(null);
  // Выбранный узел — на момент каждого запроса: автопилот сам выбирает узлы.
  const selectedRef = useRef(selectedNodeId);
  selectedRef.current = selectedNodeId;

  // Другой граф — свой разговор.
  const loadedFor = useRef(key);
  // Растёт, когда на панели другой разговор: ответ, пришедший к прежнему,
  // в новый не дописывается.
  const generation = useRef(0);
  useEffect(() => {
    const prev = loadedFor.current;
    if (prev === key) return;
    loadedFor.current = key;
    const stored = loadConversation(key);
    // Первый узел пустого черновика и сохранение черновика меняют ключ
    // хранения того же разговора. Автопилот должен продолжить работу.
    const firstProductAdded = !graphId && !!firstNodeId && prev === conversationKey(null, null);
    const draftSaved = !!graphId && isUnsavedKey(prev) && prev === conversationKey(null, firstNodeId);
    if (firstProductAdded || (draftSaved && !stored.length)) {
      saveConversation(key, messagesRef.current);
      saveConversation(prev, []);
      return;
    }
    generation.current++;
    stop();
    forgetUndo();
    setMessages(stored);
  }, [key, graphId, firstNodeId, stop]);

  useEffect(() => {
    saveConversation(loadedFor.current, messages);
  }, [messages]);

  // Новое сообщение и ход работы — в поле зрения.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, live]);

  // Панель закрыли посреди ответа — запрос к модели больше не нужен.
  useEffect(() => stop, [stop]);

  /**
   * Сообщение человека — и, в автопилоте, круги «действия → итог модели»,
   * пока модель называет действия, меняющие граф. Разговор копится в convo:
   * следующему кругу нужна история с итогами, а setMessages применится
   * только после перерисовки.
   */
  const send = useCallback(
    async (text: string, opts: { planSteps?: number } = {}) => {
      const message = text.trim();
      if (!message || abortRef.current) return;
      // Одобренный план — пределы автопилота по его пунктам: «построй
      // цепочку до фенола» — это больше шести шагов и четырёх кругов.
      const maxSteps = Math.min(MAX_PLAN, Math.max(MAX_AUTO_STEPS, (opts.planSteps ?? 0) + 2));
      const maxRounds = Math.min(MAX_PLAN, Math.max(MAX_AUTO_ROUNDS, (opts.planSteps ?? 0) + 2));
      const gen = generation.current;
      const runMode = mode;
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setInput("");
      setBusy(true);
      let convo = messagesRef.current;
      let ask: ChatMessage = { id: newId(), role: "user", content: message };
      let steps = 0;
      const descriptions = new Set<string>();
      const show = (next: ChatMessage[]) => {
        convo = next;
        if (generation.current === gen) setMessages(next);
      };
      const stopped = () => ctrl.signal.aborted || generation.current !== gen;
      const confirm = (messageId: string, index: number) => new Promise<boolean>((resolve) => {
        const answer = (approved: boolean) => {
          ctrl.signal.removeEventListener("abort", cancel);
          setConfirmation(null);
          resolve(approved);
        };
        const cancel = () => answer(false);
        ctrl.signal.addEventListener("abort", cancel, { once: true });
        setConfirmation({ messageId, index, answer });
      });

      try {
        for (let round = 0; ; round++) {
          const history = historyFor(convo, runMode);
          show([...convo, ask]);
          setLive([]);
          const snapshot = store.getState();
          const { nodes, edges } = snapshot.graph.data;
          const shared = submitLiveEdit ? {
            graphId: graphId ?? "", loadSeq: snapshot.graph.loadSeq,
            version: snapshot.savedGraphs.openedGraphVersion ?? 0, submit: submitLiveEdit,
          } : undefined;
          // Последние изменения графа (его история, новые сверху): «построй
          // дальше» модель продолжает от последнего шага.
          const recent = store
            .getState()
            .history.entries.slice(0, 8)
            .map((e) => ({ title: e.title, details: e.details }));
          const pool = store.getState().graph.sourcesPool;
          const graph = buildChatSlice(nodes, edges, {
            name: graphName,
            selectedNodeId: selectedRef.current,
            recent,
            sourcesOf: (label, dir) => pool[sourcesPoolKey(label, dir)]?.sources,
          });
          let reply: ChatMessage;
          let done: ChatDone | null = null;
          try {
            done = await streamChat(
              {
                message: ask.content,
                history,
                graph,
                ...(graphId && { graphId }),
                proposals: runMode === "auto" ? (shared ? sharedKinds : CHAT_PROPOSAL_KINDS) : [],
                mode: runMode,
                ...(ask.auto ? { continuation: true, originalTask: message } : {}),
                ...(config.provider ? { provider: config.provider } : {}),
                ...(chatModel ? { model: chatModel } : {}),
              },
              (e) => {
                if (e.type === "tool") setLive((l) => [...l, e.summary]);
              },
              ctrl.signal,
            );
            addRequestsToday(done.usage.requests);
            const content = done.reply || "Модель ничего не ответила — спросите иначе.";
            reply = {
              id: newId(),
              role: "assistant",
              mode: runMode,
              content: runMode === "info" ? informationalReply(content) : content,
              graphProducts: done.graphProducts,
              tools: done.tools.map((t) => t.summary),
              proposals: done.proposals,
              requests: done.usage.requests,
            };
          } catch (e) {
            reply = {
              id: newId(),
              role: "assistant",
              content: ctrl.signal.aborted
                ? "Остановлено."
                : e instanceof ChatUnavailableError
                  ? e.message
                  : `Не получилось: ${e instanceof Error ? e.message : String(e)}`,
              error: true,
            };
          }
          if (generation.current !== gen) break;
          show([...convo, reply]);
          setToday(requestsToday());
          if (!done?.proposals.length || runMode !== "auto" || stopped()) break;

          // ── Автопилот: действия ответа — по очереди, итог — под карточкой ──
          const results: string[] = [];
          let needsEvidence = false;
          let attemptedAction = false;
          setAutoMsgId(reply.id);
          const record = (i: number, outcome: { ok: boolean; text: string }) => {
            results.push(outcome.text);
            show(convo.map((m) => (m.id === reply.id ? { ...m, results: { ...m.results, [i]: outcome } } : m)));
          };
          const run = async (p: ChatProposal): Promise<ProposalOutcome> => {
            const key = p.kind === "describe" || p.kind === "fillcard" ? `${p.kind}:${p.nodeId}` : null;
            if (key && descriptions.has(key)) {
              return { ok: false, text: "повтор пропущен: этот вид описания уже запрашивался в текущем поручении" };
            }
            if (key) descriptions.add(key);
            attemptedAction = true;
            if (!shared && UNDOABLE.includes(p.kind)) rememberBefore(reply.id, store.getState().graph.data);
            try {
              const outcome = await executeProposal(p, store, ctrl.signal, shared);
              // Only advance past a single acknowledged write from this answer.
              if (shared && outcome.ok && ["add", "rename", "delete", "layout", "step", "describe", "fillcard"].includes(p.kind)) shared.version++;
              return outcome;
            } catch (e) {
              return { ok: false, text: `не вышло: ${e instanceof Error ? e.message : String(e)}` };
            }
          };
          const list = done.proposals;
          for (let i = 0; i < list.length; ) {
            if (stopped()) break;
            const p = list[i];
            // Карточки многих узлов («для всех выделенных») — по FILLCARD_AT_ONCE
            // сразу: каждая — запрос к модели на десятки секунд, по одной 25
            // узлов заполнялись бы четверть часа.
            if (!shared && p.kind === "fillcard") {
              let j = i;
              while (j < list.length && list[j].kind === "fillcard") j++;
              const queue = list.slice(i, j).map((x, k) => [i + k, x] as const);
              let done = 0;
              const total = queue.length;
              setLive([`Автопилот: карточки — 0 из ${total}…`]);
              const worker = async () => {
                for (let next = queue.shift(); next; next = queue.shift()) {
                  if (stopped()) return;
                  const result = await run(next[1]);
                  if (stopped()) return;
                  record(next[0], result);
                  setLive([`Автопилот: карточки — ${++done} из ${total}…`]);
                }
              };
              await Promise.all(Array.from({ length: Math.min(FILLCARD_AT_ONCE, total) }, worker));
              i = j;
              continue;
            }
            let outcome: ProposalOutcome;
            // План и отчёт — не действия: план ждёт кнопки человека.
            if (NOT_ACTIONS.includes(p.kind)) {
              i++;
              continue;
            }
            if (needsConfirmation(p)) {
              setLive([]);
              const approved = await confirm(reply.id, i);
              if (stopped()) break;
              if (!approved) {
                record(i++, { ok: false, text: "действие отклонено" });
                continue;
              }
            }
            if (p.kind === "step" && steps >= maxSteps) {
              outcome = { ok: false, text: `шаг от ${q(p.label)} пропущен: на одно сообщение не больше ${maxSteps} шагов` };
            } else {
              if (p.kind === "step") steps++;
              setLive([`Автопилот: ${proposalView(p).title}…`]);
              outcome = await run(p);
            }
            if (stopped()) break;
            record(i, outcome);
            if (shared && !outcome.ok) {
              needsEvidence = true;
              break;
            }
            if (outcome.needsEvidence) needsEvidence = true;
            i++;
          }
          setAutoMsgId(null);
          if (needsEvidence || !attemptedAction || !results.length || stopped()) break;
          if (round + 1 >= maxRounds) {
            show([
              ...convo,
              {
                id: newId(),
                role: "user",
                auto: true,
                content: `Автопилот: ${results.join("; ")}. Остановился: не больше ${maxRounds} кругов на одно сообщение — напишите «дальше».`,
              },
            ]);
            break;
          }
          // Итог — модели: следующий шаг она строит от того, что получилось.
          ask = { id: newId(), role: "user", auto: true, content: `Автопилот: ${results.join("; ")}.` };
        }
      } finally {
        abortRef.current = null;
        setLive([]);
        setAutoMsgId(null);
        setBusy(false);
      }
    },
    [graphId, graphName, mode, store, config.provider, chatModel, submitLiveEdit],
  );

  const closeProposal = (msgId: string, index: number) =>
    setMessages((list) =>
      list.map((m) => (m.id === msgId ? { ...m, closed: [...(m.closed ?? []), index] } : m)),
    );

  const runProposal = async (msgId: string, index: number, p: ChatProposal) => {
    if (mode !== "auto" || abortRef.current) return;
    if (p.kind === "plan") {
      closeProposal(msgId, index);
      void send(`Выполняй план «${p.title}»:\n${p.steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}`, { planSteps: p.steps.length });
      return;
    }
    if (p.kind === "report") {
      downloadReport(p.title, messagesRef.current.find((m) => m.id === msgId)?.content ?? "");
      return;
    }
    if (submitLiveEdit) return;
    if (!proposalView(p).keep) closeProposal(msgId, index);
    if (UNDOABLE.includes(p.kind)) rememberBefore(msgId, store.getState().graph.data);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    try {
      const result = await executeProposal(p, store, ctrl.signal);
      if (!ctrl.signal.aborted && !result.ok) showToast("error", result.text);
    } catch (e) {
      if (!ctrl.signal.aborted) showToast("error", e instanceof Error ? e.message : String(e));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  /** Граф — как до действий ответа; модели — что человек их отменил. */
  const undoReply = (msgId: string) => {
    if (mode !== "auto" || abortRef.current) return;
    const before = takeBefore(msgId);
    if (!before) return;
    store.dispatch(setGraphData(before));
    store.dispatch(pushHistory({ kind: "edit", title: "Отменены действия ИИ", details: "граф — как до ответа чата" }));
    showToast("success", "Действия ИИ отменены");
    setMessages((list) => [
      ...list,
      { id: newId(), role: "user", auto: true, content: "Человек отменил действия ответа чата: граф — каким был до них." },
    ]);
  };

  const clear = () => {
    generation.current++;
    stop();
    forgetUndo();
    setMessages([]);
  };

  const conversationRequests = messages.reduce((n, m) => n + (m.requests ?? 0), 0);
  const visibleMessages = messagesForMode(messages, mode);

  return (
    <aside className={styles.panel} aria-label="Чат с ИИ">
      <header className={styles.header}>
        <span className={styles.avatar}>
          <ChatIcon size={20} />
        </span>
        <div className={styles.headerText}>
          <div className={styles.title}>Чат с ИИ</div>
          <div className={styles.subtitle}>{graphName ? `Граф «${graphName}»` : "Несохранённый граф"}</div>
        </div>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={clear}
          disabled={!messages.length && !busy}
          aria-label="Новый разговор"
          data-tooltip="Новый разговор"
        >
          <TrashIcon size={18} />
        </button>
        <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Закрыть чат">
          <CloseIcon size={18} />
        </button>
      </header>

      {showAutopilot && (
        <div className={styles.modes} role="group" aria-label="Режим чата">
          <button
            type="button"
            className={`${styles.mode} ${mode === "info" ? styles.modeOn : ""}`}
            aria-pressed={mode === "info"}
            onClick={() => chooseMode("info")}
            data-tooltip="Ответы о продуктах и технологиях со ссылками на источники"
          >
            Информационный
          </button>
          <button
            type="button"
            className={`${styles.mode} ${mode === "auto" ? styles.modeOn : ""}`}
            aria-pressed={mode === "auto"}
            onClick={() => chooseMode("auto")}
            disabled={readOnly}
            data-tooltip={readOnly ? "Граф только для чтения" : "ИИ сам строит шаги и правит граф, пока не выполнит задачу"}
          >
            Автопилот
          </button>
        </div>
      )}

      <div className={styles.list} ref={listRef}>
        {!visibleMessages.length && !busy && (
          <div className={styles.empty}>
            <p>
              Спросите о продуктах и технологиях — ИИ посмотрит открытый граф и справочники ИТС
              и ответит со ссылками.
            </p>
            <p className={styles.hint}>
              {mode === "auto"
                ? submitLiveEdit
                  ? "Изменения видят все участники. Автопилот добавляет и переименовывает продукты, заполняет карточки, ищет источники и строит шаги. Удаление требует подтверждения."
                  : `Автопилот строит до ${MAX_AUTO_STEPS} шагов на сообщение. Удаление и объединение узлов нужно подтвердить. «Стоп» останавливает работу.`
                : "Информационный режим отвечает на вопросы по графу и базе справочников."}
            </p>
            {selectedLabel &&
              EXAMPLES.map((q) => (
                <button key={q} type="button" className={styles.example} onClick={() => setInput(q)}>
                  {q}
                </button>
              ))}
            {!selectedLabel && <p className={styles.hint}>Выберите продукт на графе — вопросы «об этом продукте» будут о нём.</p>}
          </div>
        )}

        {visibleMessages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className={m.auto ? styles.autoNote : styles.user}>
              {m.content}
            </div>
          ) : (
            <div key={m.id} className={`${styles.assistant} ${m.error ? styles.error : ""}`}>
              {!!m.tools?.length && (
                <details className={styles.tools}>
                  <summary>Что смотрел ИИ ({m.tools.length})</summary>
                  <ul>
                    {m.tools.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </details>
              )}
              <div className={styles.markdown}>
                <ChatAnswer message={m} store={store} />
              </div>
              {mode === "auto" && m.proposals?.map((p, i) => {
                // Индекс — номер в ответе (closed хранит номера), поэтому
                // незнакомое предложение пропускается здесь, а не фильтром.
                if (m.closed?.includes(i) || !isKnownProposal(p)) return null;
                if (submitLiveEdit && !NOT_ACTIONS.includes(p.kind) && !m.results?.[i] && autoMsgId !== m.id) return null;
                const v = proposalView(p);
                const why = "why" in p ? p.why : undefined;
                const result = m.results?.[i];
                const pending = confirmation?.messageId === m.id && confirmation.index === i ? confirmation : null;
                return (
                  <div key={i} className={styles.proposal}>
                    <div className={styles.proposalTitle}>{v.title}</div>
                    {v.note && !result && <div className={styles.proposalWhy}>{v.note}</div>}
                    {why && <div className={styles.proposalWhy}>{why}</div>}
                    {/* Автопилот уже выполнил — вместо кнопок итог. */}
                    {result ? (
                      <div className={result.ok ? styles.resultOk : styles.resultFail}>
                        {result.ok ? "✓ " : "✗ "}
                        {result.text}
                      </div>
                    ) : pending ? (
                      <div className={styles.proposalActions}>
                        <button type="button" className={styles.primary} onClick={() => pending.answer(true)}>
                          {v.action}
                        </button>
                        <button type="button" className={styles.secondary} onClick={() => pending.answer(false)}>
                          Отклонить
                        </button>
                      </div>
                    ) : autoMsgId === m.id && !NOT_ACTIONS.includes(p.kind) ? (
                      <div className={styles.proposalWhy}>автопилот: в работе или в очереди…</div>
                    ) : (
                      <div className={styles.proposalActions}>
                        <button
                          type="button"
                          className={styles.primary}
                          onClick={() => void runProposal(m.id, i, p)}
                          disabled={busy}
                        >
                          {v.action}
                        </button>
                        <button type="button" className={styles.secondary} disabled={busy} onClick={() => closeProposal(m.id, i)}>
                          {v.keep ? "Скрыть" : "Отклонить"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {!submitLiveEdit && mode === "auto" && canUndo(m.id) && !busy && (
                <button type="button" className={styles.undo} onClick={() => undoReply(m.id)}>
                  ↶ Отменить действия этого ответа
                </button>
              )}
              {!!m.requests && (
                <div className={styles.meta}>
                  {m.requests} {plural(m.requests, "запрос", "запроса", "запросов")} к модели
                </div>
              )}
            </div>
          ),
        )}

        {busy && (
          <div className={`${styles.assistant} ${styles.pending}`} aria-live="polite">
            {live.map((t, i) => (
              <div key={i} className={styles.liveLine}>
                {t}
              </div>
            ))}
            {/* Скрытый мастер шага автопилота — его этап. */}
            {mode === "auto" && autoRun?.headless && <div className={styles.liveLine}>мастер шага: {autoRun.stage}</div>}
            <div className={styles.thinking}>
              {mode === "auto" && (confirmation || autoRun?.headless)
                ? confirmation ? "Жду подтверждения…" : "Работаю…"
                : "Думаю…"}
            </div>
          </div>
        )}
      </div>

      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        {selectedCount > 1 ? (
          <div className={styles.context}>
            Выделено на графе: {selectedCount} {plural(selectedCount, "узел", "узла", "узлов")} — ИИ видит их списком
          </div>
        ) : (
          selectedLabel && <div className={styles.context}>О выбранном узле: «{selectedLabel}»</div>
        )}
        <div className={styles.inputRow}>
          <textarea
            className={styles.input}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter — отправить, Shift+Enter — новая строка.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }}
            placeholder={mode === "auto" ? "Спросите о продукте или попросите достроить цепочку" : "Спросите о продукте или технологии"}
            rows={2}
            aria-label="Сообщение для ИИ"
          />
          {busy ? (
            <button type="button" className={styles.stop} onClick={stop}>
              Стоп
            </button>
          ) : (
            <button type="submit" className={styles.send} disabled={!input.trim()} aria-label="Отправить">
              <SendIcon size={18} />
            </button>
          )}
        </div>
        <div className={styles.footnote}>
          {chatModels.length > 0 ? (
            <select
              className={styles.modelSelect}
              value={chatModel}
              onChange={(e) => chooseModel(e.target.value)}
              disabled={busy}
              aria-label="Модель чата"
              title="Модель чата — своя, шаги строит модель из настроек построения"
            >
              {chatModels.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          ) : (
            chatModel || config.provider
          )}{" "}
          · запросов к модели: в разговоре {conversationRequests},
          сегодня {today}
        </div>
      </form>
    </aside>
  );
});

ChatPanel.displayName = "ChatPanel";
