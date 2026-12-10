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
