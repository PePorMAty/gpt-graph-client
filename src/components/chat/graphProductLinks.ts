import type { Parent, Root, Text } from "mdast";
import type { NodeRef } from "../../store/api/chat-api";

export const graphProductHref = (id: string) => `#graph-node-${encodeURIComponent(id)}`;

const normalize = (text: string) => text.toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/\s+/g, " ").trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("е", "[её]").replaceAll(" ", "\\s+");

/** Ссылки добавляются только в текст Markdown. Источники и код не меняются. */
export function graphProductLinks(products: NodeRef[] = []) {
  const names = new Map<string, string | null>();
  for (const { id, label } of products) {
    for (const variant of [label, label.replace(/\s*\([^()]*\)/g, ""), ...Array.from(label.matchAll(/\(([^()]+)\)/g), (match) => match[1])]) {
      const name = normalize(variant);
      if (name.length < 2) continue;
      names.set(name, names.has(name) && names.get(name) !== id ? null : id);
    }
  }
  const sorted = [...names.keys()].sort((a, b) => b.length - a.length);
  const textForms = sorted.map(escape);
  // Частые косвенные падежи однословных названий: «из фенола», «с ацетоном».
  for (const name of sorted) {
    if (/^[а-я]{3,}[бвгджзклмнпрстфхцчшщ]$/u.test(name)) textForms.push(`${escape(name)}(?:ом|ам|ами|ах|а|у|е|ы|ов)`);
  }
  const pattern = textForms.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${textForms.join("|")})(?![\\p{L}\\p{N}])`, "giu") : null;

  function linkText(node: Text): Parent["children"] {
    if (!pattern) return [node];
    const children: Parent["children"] = [];
    let end = 0;
    for (const match of node.value.matchAll(pattern)) {
      const text = match[0];
      const name = normalize(text);
      const id = names.has(name) ? names.get(name) : names.get(name.replace(/(?:ами|ом|ам|ах|ов|а|у|е|ы)$/u, ""));
      if (!id) continue;
      if (match.index > end) children.push({ type: "text", value: node.value.slice(end, match.index) });
      children.push({ type: "link", url: graphProductHref(id), children: [{ type: "text", value: text }] });
      end = match.index + text.length;
    }
    if (!end) return [node];
    if (end < node.value.length) children.push({ type: "text", value: node.value.slice(end) });
    return children;
  }

  function walk(parent: Parent) {
    parent.children = parent.children.flatMap((child) => {
      if (child.type === "text") return linkText(child);
      if ("children" in child && child.type !== "link" && child.type !== "linkReference") walk(child);
      return [child];
    });
  }
  return (tree: Root) => { if (pattern) walk(tree); };
}
