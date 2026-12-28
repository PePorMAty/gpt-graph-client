import { useDismiss } from "../../hooks/useDismiss";
import {
  useRef,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { Edge } from "@xyflow/react";
import type { CustomNode } from "../../types";
import { getLinkedProducts } from "../../utils/getLinkedProducts";
import styles from "./ProductNavigation.module.css";

type Props = {
  nodes: CustomNode[];
  edges: Edge[];
  canvas: RefObject<HTMLDivElement | null>;
  current: string | null;
  active: boolean;
  bookmarks: Set<string>;
  navigate: (id: string) => void;
};

type Trail = { ids: string[]; index: number };

export function ProductNavigation({
  nodes,
  edges,
  current,
  canvas,
  active,
  bookmarks,
  navigate,
}: Props) {
  const products = useMemo(
    () =>
      new Map(
        nodes
          .filter((n) => n.type === "product" && n.data.chainVariant !== "alt")
          .map((n) => [n.id, n]),
      ),
    [nodes],
  );
  const [trail, setTrail] = useState<Trail>({ ids: [], index: -1 });
  const [hover, setHover] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const visit = active && current && products.has(current) ? current : null;

  useEffect(() => {
    if (!visit) return;
    setTrail((prev) => {
      if (prev.ids[prev.index] === visit) return prev;
      const ids = [...prev.ids.slice(0, prev.index + 1), visit].slice(-50);
      return { ids, index: ids.length - 1 };
    });
  }, [visit]);

  const entries = trail.ids
    .map((id, i) => ({ i, node: products.get(id) }))
    .filter((e) => e.node);
  const back = entries.filter((e) => e.i < trail.index).at(-1)?.i;
  const forward = entries.find((e) => e.i > trail.index)?.i;
  const go = (index?: number) => {
    if (index === undefined || !products.has(trail.ids[index])) return;
    setTrail({ ...trail, index });
    navigate(trail.ids[index]);
  };

  useEffect(() => {
    if (!active) return;
    function keys(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        !e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        document.querySelector('dialog[open], [role="dialog"]') ||
        (e.target instanceof Element &&
          e.target.closest("input, textarea, select, [contenteditable=true]"))
      )
        return;
      const target =
        e.key === "ArrowLeft"
          ? back
          : e.key === "ArrowRight"
            ? forward
            : undefined;
      if (target !== undefined) {
        e.preventDefault();
        go(target);
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });

  useEffect(() => {
    const root = canvas.current;
    if (!root || !active) return;
    let last: Element | null = null;
    const hide = () => setHover(null);
    const clear = () => {
      last = null;
      hide();
    };
    const show = () => {
      const id = last?.getAttribute("data-id");
      if (!last || !id || !last.isConnected) return hide();
      const rect = last.getBoundingClientRect();
      setHover((prev) =>
        prev?.id === id ? prev : { id, x: rect.right + 12, y: rect.top },
      );
    };
    const move = (e: PointerEvent) => {
      if (e.buttons || !(e.target instanceof Element)) return clear();
      last = e.target.closest(".react-flow__node");
      if (e.ctrlKey || e.metaKey) show();
      else hide();
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
      if (!e.repeat && (e.key === "Control" || e.key === "Meta")) show();
    };
    const up = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) hide();
    };
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerleave", clear);
    root.addEventListener("pointerdown", clear, true);
    root.addEventListener("wheel", clear, true);
    window.addEventListener("blur", clear);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", clear);
      root.removeEventListener("pointerdown", clear, true);
      root.removeEventListener("wheel", clear, true);
      window.removeEventListener("blur", clear);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      clear();
    };
  }, [active, canvas]);

  const product = hover && products.get(hover.id);
  const links = useMemo(
    () => (product ? getLinkedProducts(product.id, nodes, edges) : []),
    [product, nodes, edges],
  );
  if (!active) return null;
  const pins = [...bookmarks].flatMap((id) => products.get(id) ?? []);
  return (
    <>
      {(entries.length > 0 || pins.length > 0) && (
        <nav aria-label="Навигация по продуктам" className={styles.nav}>
          <button
            type="button"
            disabled={back === undefined}
            onClick={() => go(back)}
            title="Назад (Alt + ←)"
            aria-label="Назад по продуктам"
          >
            ←
          </button>
          <button
            type="button"
            disabled={forward === undefined}
            onClick={() => go(forward)}
            title="Вперёд (Alt + →)"
            aria-label="Вперёд по продуктам"
          >
            →
          </button>
          <ProductPicker
            title={
              products.get(trail.ids[trail.index])?.data.label ||
              "Перейти к продукту"
            }
            items={entries
              .slice()
              .reverse()
              .flatMap(({ i, node }) =>
                node
                  ? [
                      {
                        key: String(i),
                        label: node.data.label,
                        current: i === trail.index,
                      },
                    ]
                  : [],
              )}
            pins={pins}
            choose={(key) =>
              key.startsWith("pin:") ? navigate(key.slice(4)) : go(Number(key))
            }
          />
        </nav>
      )}
      {hover &&
        product &&
        createPortal(
          <aside
            role="tooltip"
            className={styles.preview}
            style={{
              left: Math.max(8, Math.min(innerWidth - 320, hover.x)),
              top: Math.max(8, Math.min(innerHeight - 248, hover.y)),
            }}
          >
            <small>Продукт · быстрый просмотр</small>
            <strong>{product.data.label}</strong>
            <p>
              {product.data.description ||
                product.data.mainPurpose ||
                "Описание не заполнено"}
            </p>
            {product.data.industry && <div>{product.data.industry}</div>}
            <footer>
              ↑ Выше по графу ·{" "}
              {links.filter((l) => l.screenDirection === "up").length} · ↓ Ниже
              · {links.filter((l) => l.screenDirection === "down").length}
            </footer>
          </aside>,
          document.body,
        )}
    </>
  );
}

type Item = { key: string; label: string; current?: boolean };
function ProductPicker({
  title,
  items,
  pins,
  choose,
}: {
  title: string;
  items: Item[];
  pins: CustomNode[];
  choose: (key: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(30);
  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setLimit(30);
  }, []);
  useDismiss(root, close, open);
  const matches = ({ label }: Item) =>
    label.toLowerCase().includes(query.trim().toLowerCase());
  const recent = open ? items.filter(matches) : [];
  const saved: Item[] = open
    ? pins
        .map((n) => ({ key: "pin:" + n.id, label: n.data.label }))
        .filter(matches)
    : [];
  const row = (item: Item) => (
    <button
      type="button"
      key={item.key}
      aria-current={item.current}
      onClick={() => {
        close();
        trigger.current?.focus();
        choose(item.key);
      }}
    >
      {item.current ? "✓ " : ""}
      {item.label}
    </button>
  );
  return (
    <div
      ref={root}
      className={styles.picker}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <button
        type="button"
        ref={trigger}
        className={styles.trigger}
        aria-label="История посещений и закладки"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {title}
      </button>
      {open && (
        <div
          className={styles.menu}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
              trigger.current?.focus();
            }
          }}
        >
          <input
            autoFocus
            aria-label="Поиск по истории и закладкам"
            placeholder="Найти продукт…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(30);
            }}
          />
          <div className={styles.results} key={query}>
            {!!recent.length && (
              <>
                <strong>История · {recent.length}</strong>
                {recent.map(row)}
              </>
            )}
            {!!saved.length && (
              <>
                <strong>Закладки · {saved.length}</strong>
                {saved.slice(0, limit).map(row)}
                {saved.length > limit && (
                  <button type="button" onClick={() => setLimit(limit + 30)}>
                    Ещё закладки
                  </button>
                )}
              </>
            )}
            {!recent.length && !saved.length && <p>Ничего не найдено</p>}
          </div>
        </div>
      )}
    </div>
  );
}
