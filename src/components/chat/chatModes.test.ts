import { afterEach, describe, expect, it, vi } from "vitest";
import { historyFor, loadChatMode } from "./chatStore";
import { streamChat, type ChatRequest } from "../../store/api/chat-api";

afterEach(() => vi.unstubAllGlobals());
describe("режимы чата", () => {
  it.each([[null, "info"], ["confirm", "info"], ["unexpected", "info"], ["auto", "auto"]])(
    "читает сохранённый режим %s как %s", (stored, mode) => {
      vi.stubGlobal("localStorage", { getItem: () => stored, setItem: vi.fn() });
      expect(loadChatMode()).toBe(mode);
    },
  );

  it("передаёт в информационную историю текст и ссылки без команд автопилота", () => {
    expect(historyFor([
      { id: "1", role: "assistant", content: "См. [ИТС](https://example.org)", proposals: [{ kind: "layout" }] },
      { id: "2", role: "user", auto: true, content: "Автопилот: продолжай" },
    ], "info")).toEqual([{ role: "assistant", content: "См. [ИТС](https://example.org)" }]);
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
