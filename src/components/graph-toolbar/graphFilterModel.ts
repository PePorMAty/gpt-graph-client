import type { CustomNode } from "../../types";
export const checks = {
  description: "Без описания",
  tech: "Без технологического описания",
  sources: "Без источников",
  okpd: "Без ОКПД2",
  tn: "Без ТН ВЭД",
  gisp: "Нет подтверждения ГИСП",
  bookmarked: "Только закладки",
};
type Key = keyof typeof checks;
export type Query = { text: string; type: string; flags: Key[] };
export type Saved = { name: string; query: Query };
export const empty: Query = { text: "", type: "", flags: [] };
export const keys = Object.keys(checks) as Key[];
export function load(key: string): Saved[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(rows)
      ? rows.filter(
          (r) =>
            typeof r?.name === "string" &&
            typeof r.query?.text === "string" &&
            ["", "product", "transformation"].includes(r.query.type) &&
            Array.isArray(r.query.flags) &&
            r.query.flags.every((k: Key) => keys.includes(k)),
        )
      : [];
  } catch {
    return [];
  }
}
export function select(nodes: CustomNode[], q: Query) {
  const text = q.text.trim().toLowerCase();
  if (!text && !q.type && !q.flags.length) return nodes;
  return nodes.filter(({ data: d, type }) => {
    if (q.type && q.type !== type) return false;
    const tech = [
      d.techDescription,
      d.techDescriptionUp,
      d.techDescriptionDown,
    ];
    const ok = d.codeOverrides?.okpd2 ?? d.modelCodes?.okpd2;
    const tn = d.codeOverrides?.tnved ?? d.modelCodes?.tnved;
    if (
      text &&
      ![
        d.label,
        d.description,
        d.aggregatedDescription,
        d.mainPurpose,
        d.industry,
        d.productId,
        ok?.code,
        ok?.name,
        tn?.code,
        tn?.name,
        ...tech,
      ].some((v) => typeof v === "string" && v.toLowerCase().includes(text))
    )
      return false;
    return q.flags.every((k) => {
      if (k === "description") return !String(d.description ?? "").trim();
      if (k === "tech")
        return !tech.some((v) => typeof v === "string" && v.trim());
      if (k === "bookmarked") return !!d.bookmarked;
      if (type !== "product") return false;
      if (k === "okpd") return !ok?.code;
      if (k === "tn") return !tn?.code;
      if (k === "gisp") return !d.gispConfirmed;
      const badge = d.sourcesBadge as
        { up?: number; down?: number } | undefined;
      return !(
        badge?.up ||
        badge?.down ||
        (d.baseSources as { total: number } | undefined)?.total ||
        d.sources?.length ||
        d.sourcesUp?.length ||
        d.sourcesDown?.length
      );
    });
  });
}
