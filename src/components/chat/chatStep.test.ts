import { afterEach, describe, expect, it, vi } from "vitest";
import { executeProposal, type AppStore } from "./chatRunner";
import * as wizard from "../flow-panel/stepAutopilot";
import * as actions from "./chatActions";

afterEach(() => vi.restoreAllMocks());

const proposal = { kind: "step", nodeId: "methionine", label: "метионин", direction: "down" } as const;

function setup(applyStep: boolean) {
  vi.spyOn(actions, "requestAutoFocus").mockImplementation(() => {});
  const show = vi.spyOn(actions, "showNodes").mockImplementation(() => {});
  const steps: unknown[] = [];
  const nodes = [{ id: "methionine", type: "product", data: { label: "метионин" } }];
  const edges: Array<{ source: string; target: string }> = [];
  const graph = { stepChainSessions: { "step::methionine::down": { steps } }, data: { nodes, edges } };
  const store = { getState: () => ({ graph }) } as unknown as AppStore;
  vi.spyOn(wizard, "startAutoStep").mockImplementation(async () => {
    if (applyStep) {
      nodes.push(
        { id: "process", type: "transformation", data: { label: "Производство комбикорма" } },
        { id: "feed", type: "product", data: { label: "комбикорм" } },
      );
      edges.push({ source: "methionine", target: "process" }, { source: "process", target: "feed" });
      steps.push({ fromProductNodeId: "methionine", transformationNodeId: "process", newProductNodeIds: ["feed"] });
    }
    return { status: "added" };
  });
  return { store, show };
}

describe("результат шага автопилота", () => {
  it("отклоняет ответ мастера «добавлено», если граф не получил шага", async () => {
    const { store, show } = setup(false);
    const outcome = await executeProposal(proposal, store, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: false });
    expect(show).not.toHaveBeenCalled();
  });

  it("показывает фактически добавленные преобразование и продукт", async () => {
    const { store, show } = setup(true);
    const outcome = await executeProposal(proposal, store, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: true, text: expect.stringContaining("«комбикорм»") });
    expect(show).toHaveBeenCalledWith(["methionine", "process", "feed"], "down");
  });
});

describe("совместный автопилот", () => {
  function sharedGraph() {
    const savedGraphs = { openedGraphId: "graph", openedLiveSync: true, openedGraphVersion: 7, openedAccess: { role: "editor" } };
    const graph = { loadSeq: 4, data: { nodes: [{ id: "n", type: "product", data: { label: "А" }, position: { x: 0, y: 0 } }] } };
    const store = { getState: () => ({ graph, savedGraphs }), dispatch: vi.fn() } as unknown as AppStore;
    const shared = { graphId: "graph", loadSeq: 4, version: 7, submit: vi.fn(async () => true) };
    return { store, shared, savedGraphs, signal: new AbortController().signal };
  }

  it("добавление и переименование идут через сервер без локальной записи", async () => {
    const { store, shared, signal } = sharedGraph();
    await executeProposal({ kind: "add", id: "new", label: "Б" }, store, signal, shared);
    expect(shared.submit).toHaveBeenCalledWith({ id: "new", type: "product", label: "Б", position: { x: 280, y: 0 }, baseVersion: 7 });
    shared.submit.mockResolvedValue(false);
    const result = await executeProposal({ kind: "rename", nodeId: "n", label: "А", newLabel: "В" }, store, signal, shared);
    expect(result.ok).toBe(false);
    expect(shared.submit).toHaveBeenLastCalledWith({ kind: "edit_card", nodeId: "n", expectedFields: { label: "А" }, fields: { label: "В" } });
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("запрещает откат снимка, смену графа, устаревшее удаление и правки наблюдателя", async () => {
    const { store, shared, savedGraphs, signal } = sharedGraph();
    const remove = { kind: "delete", nodes: [{ id: "n", label: "А" }] } as const;
    expect((await executeProposal({ kind: "undo" }, store, signal, shared)).ok).toBe(false);
    for (const change of [{ graphId: "other" }, { version: 6 }, { loadSeq: 5 }]) {
      expect((await executeProposal({ ...remove, nodes: [...remove.nodes] }, store, signal, { ...shared, ...change })).ok).toBe(false);
    }
    savedGraphs.openedAccess.role = "viewer";
    expect((await executeProposal(proposal, store, signal, shared)).ok).toBe(false);
    expect((await executeProposal(proposal, store, signal)).ok).toBe(false);
    expect(shared.submit).not.toHaveBeenCalled();
    expect(store.dispatch).not.toHaveBeenCalled();
  });
});

it("публикует описание и ключевые поля общей карточки одной операцией", async () => {
  const savedGraphs = { openedGraphId: "g", openedLiveSync: true, openedGraphVersion: 3, openedAccess: { role: "owner" } };
  const graph = { loadSeq: 5, data: { nodes: [{ id: "n", data: { label: "А", description: "Было" } }] } };
  const store = { getState: () => ({ graph, savedGraphs }), dispatch: vi.fn() } as unknown as AppStore;
  const shared = { graphId: "g", loadSeq: 5, version: 3, submit: vi.fn(async () => true) };
  const fields = { description: "Стало", mainPurpose: "Тест", industry: "Химия" };
  const result = await executeProposal({ kind: "describe", nodeId: "n", label: "А", ...fields }, store, new AbortController().signal, shared);
  expect(result.ok).toBe(true);
  expect(shared.submit).toHaveBeenCalledWith({ kind: "edit_card", nodeId: "n", fields,
    expectedFields: { description: "Было", mainPurpose: "", industry: "" } });
  expect(store.dispatch).not.toHaveBeenCalled();
});
