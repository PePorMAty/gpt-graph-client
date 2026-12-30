import { useMemo, useState } from "react";
import type { CustomNode } from "../../types";
import { usePilotSession } from "../../store/api/pilot-auth";
import { FilterIcon } from "../icons";
import bar from "./GraphToolbar.module.css";
import { empty, select } from "./graphFilterModel";
import { Panel, type DisplayOption } from "./GraphFilterPanel";

export function useGraphFilters(
  nodes: CustomNode[],
  graph: string | null | undefined,
  seq: number,
  enabled: boolean,
  display: DisplayOption[],
) {
  const { user } = usePilotSession();
  const storage =
    graph && user ? "graph-filters:v1:" + user.id + ":" + graph : "";
  const scope = JSON.stringify([storage, seq]);
  const [state, set] = useState({ scope, query: empty });
  const query = state.scope === scope && enabled ? state.query : empty;
  const matches = useMemo(() => select(nodes, query), [nodes, query]);
  const onlyBookmarks = query.flags.includes("bookmarked");
  const filtered = useMemo(() => {
    if (matches === nodes) return nodes;
    if (onlyBookmarks) return matches;
    const ids = new Set(matches.map((n) => n.id));
    return nodes.map((n) =>
      ids.has(n.id) ? n : { ...n, style: { ...n.style, opacity: 0.16 } },
    );
  }, [nodes, matches, onlyBookmarks]);
  const [opened, open] = useState<string | null>(null);
  return {
    filtered,
    onlyBookmarks,
    control: enabled && (
      <>
        <button
          type="button"
          className={bar.chip + " " + (matches !== nodes ? bar.chipActive : "")}
          onClick={() => open(scope)}
          aria-label="Фильтры графа"
        >
          <FilterIcon size={16} />
          {onlyBookmarks ? "Закладки" : "Фильтры"}{matches !== nodes && " · " + matches.length}
        </button>
        {matches !== nodes && (
          <button
            type="button"
            className={bar.chip}
            aria-label="Сбросить фильтры"
            onClick={() => set({ scope, query: empty })}
          >
            ×
          </button>
        )}
        {opened === scope && (
          <Panel
            display={display}
            nodes={nodes}
            storage={storage}
            initial={query}
            close={() => open(null)}
            apply={(query) => {
              set({ scope, query });
              open(null);
            }}
          />
        )}
      </>
    ),
  };
}
