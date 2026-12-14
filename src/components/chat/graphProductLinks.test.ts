import type { Root } from "mdast";
import { expect, test } from "vitest";
import { graphProductLinks } from "./graphProductLinks";

test("названия в тексте и выделении становятся ссылками, источник и код сохраняются", () => {
  const root: Root = { type: "root", children: [{ type: "paragraph", children: [
    { type: "strong", children: [{ type: "text", value: "Бисфенол А" }] },
    { type: "text", value: " из фенола и фенолформальдегида. " },
    { type: "link", url: "https://example.test/", children: [{ type: "text", value: "Фенол" }] },
    { type: "inlineCode", value: "Фенол" },
  ] }] };
  graphProductLinks([{ id: "bpa", label: "Бисфенол А" }, { id: "p", label: "Фенол" }])(root);
  expect(root.children[0]).toEqual({ type: "paragraph", children: [
    { type: "strong", children: [{ type: "link", url: "#graph-node-bpa", children: [{ type: "text", value: "Бисфенол А" }] }] },
    { type: "text", value: " из " },
    { type: "link", url: "#graph-node-p", children: [{ type: "text", value: "фенола" }] },
    { type: "text", value: " и фенолформальдегида. " },
    { type: "link", url: "https://example.test/", children: [{ type: "text", value: "Фенол" }] },
    { type: "inlineCode", value: "Фенол" },
  ] });
});

test("одинаковые названия у разных узлов остаются текстом", () => {
  const tree: Root = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value: "Фенол" }] }] };
  graphProductLinks([{ id: "a", label: "Фенол" }, { id: "b", label: "фенол" }])(tree);
  expect(tree.children[0]).toEqual({ type: "paragraph", children: [{ type: "text", value: "Фенол" }] });
});
