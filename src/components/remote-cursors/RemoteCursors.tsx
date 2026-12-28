import { useEffect, useRef, useSyncExternalStore } from "react";
import { useInternalNode, useReactFlow, useStore, useViewport } from "@xyflow/react";

import type { CursorPosition, GraphCursors } from "../../hooks/graphCursors";
import type { LiveParticipant } from "../../store/liveGraphOperations";
import { participantColor } from "../../utils/participantColor";
import styles from "./RemoteCursors.module.css";

function NodeOutline({ nodeId, color }: { nodeId: string; color: string }) {
  const node = useInternalNode(nodeId);
  const { x, y, zoom } = useViewport();
  if (!node || node.hidden || !node.measured.width || !node.measured.height) return null;
  const position = node.internals.positionAbsolute;
  return <div className={styles.outline} style={{
    left: x + position.x * zoom, top: y + position.y * zoom,
    width: node.measured.width * zoom, height: node.measured.height * zoom, borderColor: color,
  }} />;
}

function Pointer({ position, color, name, focusOn }: {
  position: CursorPosition; color: string; name: string; focusOn: boolean;
}) {
  const node = useInternalNode(position.hoverId ?? "");
  const viewport = useViewport();
  let { x, y } = position;
  if (position.hidden) return null;
  if (position.hoverId) {
    if (!node || node.hidden || !node.measured.width || !node.measured.height) return null;
    x = node.internals.positionAbsolute.x + node.measured.width * (position.rx ?? 0.5);
    y = node.internals.positionAbsolute.y + node.measured.height * (position.ry ?? 0.5);
  } else if (position.focus || focusOn) return null;
  return <div className={styles.cursor} style={{
    transform: `translate(${viewport.x + x * viewport.zoom}px, ${viewport.y + y * viewport.zoom}px)`,
    color,
  }}>
    <svg width={17} height={20} viewBox="0 0 17 20" fill="currentColor">
      <path d="M1 1 16 11l-7 1-3 6Z" stroke="white" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
    <span className={styles.name} style={{ backgroundColor: color }}>{name}</span>
  </div>;
}

export function RemoteCursors({ channel, participants, currentUserId, selectedNodeId, focusOn }: {
  focusOn: boolean;
  channel: GraphCursors;
  participants: LiveParticipant[];
  currentUserId?: string;
  selectedNodeId: string | null;
}) {
  const cursors = useSyncExternalStore(channel.subscribe, channel.snapshot);
  const root = useStore((state) => state.domNode);
  const { screenToFlowPosition } = useReactFlow();
  const lastSent = useRef(-Infinity);

  useEffect(() => {
    if (!root || participants.length < 2) return;
    let pending: CursorPosition | null = null;

    let timeout: ReturnType<typeof setTimeout> | undefined;
    let visible = false;

    const send = () => {
      timeout = undefined;
      if (!pending) return;
      channel.publish(pending);
      pending = null;
      lastSent.current = performance.now();
      visible = true;
    };
    const queue = (position: CursorPosition) => {
      pending = position;
      const interval = participants.length <= 5 ? 50 : participants.length <= 15 ? 100 : 200;
      const wait = interval - (performance.now() - lastSent.current);
      if (wait <= 0) {
        clearTimeout(timeout);
        send();
      } else {
        timeout ??= setTimeout(send, wait);
      }
    };
    const clear = () => {
      if (selectedNodeId) {
        queue({ x: 0, y: 0, hidden: true, nodeId: selectedNodeId });
        return;
      }
      clearTimeout(timeout);
      timeout = undefined;
      pending = null;
      if (visible) channel.publish(null);
      visible = false;
    };
    if (selectedNodeId) clear();
    const move = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest(".react-flow__panel")) {
        clear();
        return;
      }
      const node = event.target.closest(".react-flow__node");
      const hoverId = node?.getAttribute("data-id");
      const rect = node?.getBoundingClientRect();
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
      const clamp = (n: number) => Math.min(1, Math.max(0, n));
      queue({ ...position, focus: focusOn, ...(selectedNodeId && { nodeId: selectedNodeId }),
        ...(hoverId && rect?.width && rect.height ? { hoverId,
          rx: clamp((event.clientX - rect.left) / rect.width),
          ry: clamp((event.clientY - rect.top) / rect.height),
        } : {}),
      });
    };
    const hide = () => { if (document.hidden) clear(); };

    root.addEventListener("pointermove", move, { passive: true });
    root.addEventListener("pointerup", move, { passive: true });
    root.addEventListener("pointerleave", clear);
    root.addEventListener("pointercancel", clear);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", hide);
    return () => {
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerup", move);
      root.removeEventListener("pointerleave", clear);
      root.removeEventListener("pointercancel", clear);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", hide);
      clearTimeout(timeout);
      if (visible) channel.publish(null);
    };
  }, [channel, participants.length, root, screenToFlowPosition, selectedNodeId, focusOn]);

  return (
    <div className={styles.layer} aria-hidden="true">
      {cursors.map(({ userId, position }) => {
        const person = participants.find((participant) => participant.userId === userId);
        if (!person || currentUserId === userId) return null;
        const color = participantColor(userId);
        return <div key={userId}>
          {position.nodeId && <NodeOutline nodeId={position.nodeId} color={color} />}
          <Pointer position={position} color={color} name={person.name} focusOn={focusOn} />
        </div>;
      })}
    </div>
  );
}
