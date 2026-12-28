export type CursorPosition = { x: number; y: number; nodeId?: string; hidden?: boolean; focus?: boolean; hoverId?: string; rx?: number; ry?: number };
type Cursor = { userId: string; position: CursorPosition };

export function createGraphCursors() {
  let cursors: Cursor[] = [];
  let send: ((position: CursorPosition | null) => void) | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => cursors,
    setSender(sender: typeof send) { send = sender; },
    publish(position: CursorPosition | null) { send?.(position); },
    receive(userId: string, position: CursorPosition | null) {
      cursors = cursors.filter((cursor) => cursor.userId !== userId);
      if (position) cursors.push({ userId, position });
      notify();
    },
    receiveBatch(items: { userId: string; position: CursorPosition | null }[], self: string) {
      const updates = new Map(items.filter(item => item.userId !== self).map(item => [item.userId, item.position]));
      if (!updates.size) return;
      cursors = cursors.filter(cursor => !updates.has(cursor.userId));
      for (const [userId, position] of updates) {
        if (position) cursors.push({ userId, position });
      }
      notify();
    },
    disconnect() {
      send = null;
      if (!cursors.length) return;
      cursors = [];
      notify();
    },
  };
}

export type GraphCursors = ReturnType<typeof createGraphCursors>;
