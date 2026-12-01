import { afterEach, describe, expect, it, vi } from "vitest";
import { historyFor, informationalReply, loadChatMode, messagesForMode, type ChatMessage } from "./chatStore";
import { streamChat, type ChatRequest } from "../../store/api/chat-api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("режимы чата", () => {
  it.each([[null, "info"], ["confirm", "info"], ["unexpected", "info"], ["auto", "auto"]])(
    "читает сохранённый режим %s как %s", (stored, mode) => {
      vi.stubEnv("VITE_CHAT_AUTOPILOT", "true");
      vi.stubGlobal("localStorage", { getItem: () => stored, setItem: vi.fn() });
      expect(loadChatMode()).toBe(mode);
    },
  );

  it("открывает информационный режим при скрытом автопилоте и сохраняет прежний выбор", () => {
    vi.stubEnv("VITE_CHAT_AUTOPILOT", "");
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => "auto", setItem });
    expect(loadChatMode()).toBe("info");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("отделяет результаты автопилота и старые имитации действий от справочной истории", () => {
    const reference = { id: "1", role: "assistant", content: "См. [ИТС](https://example.org)" } as const;
    const messages: ChatMessage[] = [
      reference,
      { id: "2", role: "user", auto: true, content: "Автопилот: продолжай" },
      { id: "3", role: "assistant", content: "Готово", proposals: [{ kind: "layout" }] },
      { id: "4", role: "assistant", content: "Строю шаг.\n\n(действия этого ответа: step — выполнено)" },
      { id: "5", role: "assistant", mode: "auto", content: "Итог переписки." },
    ];
    expect(messagesForMode(messages, "info")).toEqual([reference]);
    expect(historyFor(messages, "info")).toEqual([{ role: "assistant", content: reference.content }]);
    expect(messagesForMode(messages, "auto")).toEqual(messages);
  });

  it("заменяет имитацию действия в новом ответе старого API", () => {
    expect(informationalReply("Строю шаг вверх от аммиака.")).toMatch(/Информационный чат не меняет граф/);
    expect(informationalReply("Аммиак получают из азота и водорода.")).toBe("Аммиак получают из азота и водорода.");
  });

  it("в информационном режиме игнорирует действия старого сервера в потоке и ответе", async () => {
    const proposal = { kind: "layout" };
    const reply = "См. [ИТС](https://example.org)";
    const events = [{ type: "proposal", proposal }, { type: "done", proposals: [proposal], reply }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(events.map(e => JSON.stringify(e)).join("\n"))));
    const receive = vi.fn();
    const done = await streamChat({ mode: "info" } as ChatRequest, receive);
    expect(done.reply).toBe(reply);
    expect(done.proposals).toEqual([]);
    expect(receive.mock.calls.map(([e]) => e)).toEqual([{ ...events[1], proposals: [] }]);
  });
});
