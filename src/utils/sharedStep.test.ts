import { it, expect } from "vitest";
import { branchKey, matchesAlternative } from "./sharedStep";

const text = "## Шаг\n**Из чего производят:** [А, Б]\n**Что производят:** [В]";
const graph = { nodes: [{ id: "step::p::up::alt::1", type: "transformation" as const, position: { x: 0, y: 0 },
  data: { label: "Другой вариант", description: text.replace("А, Б", "Б, А") } }], edges: [] };

it("вариант из другого мастера распознаётся по продуктам в том же направлении", () => {
  expect(matchesAlternative(graph, "p", "up", text)).toBe(true);
  expect(matchesAlternative(graph, "p", "down", text)).toBe(false);
  expect(matchesAlternative(graph, "p", "up", text.replace("[В]", "[Г]"))).toBe(false);
});

it("проверка ветки учитывает добавленный шаг и игнорирует противоположное направление", () => {
  const next = { ...graph, edges: [{ id: "a", source: "q", target: "p" }] };
  expect(branchKey(graph, "p", "up")).not.toBe(branchKey(next, "p", "up"));
  expect(branchKey(graph, "p", "down")).toBe(branchKey(next, "p", "down"));
});
