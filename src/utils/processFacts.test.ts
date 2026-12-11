import { afterEach, describe, expect, it, vi } from "vitest";
import { processFactSource, readProcessFacts, summarizeProcessFacts } from "./processFacts";
import { buildSaveGraphPayload } from "./buildSaveGraphPayload";
import { buildChatSlice } from "./chatSlice";
import { graphSignature } from "./graphSignature";
import { parseGraphJson } from "./parseGraphJson";
import type { CustomNode } from "../types";

const source = { documentId: 17, sectionId: 60, title: "ИТС 31 · Сырьё", pages: "стр. 33–51", pdfPage: 34 };

describe("подтверждения фактов преобразования", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("показывает частичное подтверждение, если часть фактов ещё проверяется", () => {
    const facts = readProcessFacts([
      { id: "raw", kind: "input", statement: "Основное сырьё", status: "confirmed", excerpt: "Цитата ИТС", source },
      { id: "byproduct", kind: "byproduct", statement: "Побочный продукт", status: "pending" },
    ]);
    expect(summarizeProcessFacts(facts)).toEqual({ confirmed: 1, partial: 0, pending: 1 });
    expect(processFactSource(facts[0].source!)).toBe("local-sources/documents/17/file?section=60#page=34");
  });

  it("снимает статус подтверждения у записи без корректного источника или выдержки", () => {
    const facts = readProcessFacts([
      { id: "broken", kind: "alternative", statement: "Вариант", status: "confirmed", source: { ...source, pdfPage: -1 }, excerpt: "Текст" },
      { id: "empty", kind: "other", statement: "Факт", status: "partial", source, excerpt: " " },
    ]);
    expect(facts.map(({ status }) => status)).toEqual(["pending", "pending"]);
    expect(facts[0].source).toBeUndefined();
  });

  it("помечает граф изменённым и сохраняет факт для чата после повторного открытия", () => {
    const step: CustomNode = { id: "step", type: "transformation", position: { x: 0, y: 0 }, data: { label: "Подготовка сырья" } };
    const processFacts = readProcessFacts([{ id: "raw", kind: "input", statement: "Основное сырьё", status: "confirmed", excerpt: "Цитата ИТС", source }]);
    const nodes = [{ ...step, data: { ...step.data, processFacts } }];
    expect(graphSignature(nodes, [])).not.toBe(graphSignature([step], []));
    const saved = buildSaveGraphPayload({ nodes, edges: [], leafNodes: [], hasMore: false, originalPrompt: null, sourcesPool: {}, sourcesSeqCounter: { up: 0, down: 0 } });
    const { payload } = parseGraphJson(JSON.stringify(saved));
    expect(payload.nodes[0].data.processFacts).toEqual(processFacts);
    vi.stubEnv("VITE_PROCESS_FACTS", "");
    expect(buildChatSlice(payload.nodes, payload.edges).transformations[0]).not.toHaveProperty("processFacts");
    vi.stubEnv("VITE_PROCESS_FACTS", "true");
    expect(buildChatSlice(payload.nodes, payload.edges).transformations[0].processFacts).toEqual(processFacts);
  });
});
