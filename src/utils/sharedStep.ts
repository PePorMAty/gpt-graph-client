import type { CustomNode } from "../types";
import { alternativeKey, parseAlternatives } from "./parseAlternatives";
import { normalizeProductName } from "./normalizeProductName";

type Canvas = { nodes: CustomNode[]; edges: { id: string; source: string; target: string }[] };

export function branchKey(canvas: Canvas, anchor: string, direction: "up" | "down") {
  const edges = canvas.edges.filter(e => (direction === "up" ? e.target : e.source) === anchor);
  const variants = canvas.nodes.filter(n => n.id.startsWith(`step::${anchor}::${direction}::alt::`));
  return JSON.stringify([edges.map(e => [e.id, e.source, e.target]).sort(),
    variants.map(n => [n.id, n.data.label, n.data.description]).sort()]);
}

export function matchesAlternative(canvas: Canvas, anchor: string, direction: "up" | "down", text: string) {
  const primary = parseAlternatives(text)[0];
  if (!primary) return false;
  const key = alternativeKey(primary);
  return canvas.nodes.some(n => {
    if (!n.id.startsWith(`step::${anchor}::${direction}::alt::`)) return false;
    const title = String(n.data.label ?? "");
    const other = alternativeKey({ title, fullDescription: String(n.data.description ?? "") });
    if (key.startsWith("p:") && other.startsWith("p:")) return key === other;
    return !!title && normalizeProductName(title) === normalizeProductName(primary.firstStepName || primary.title);
  });
}
