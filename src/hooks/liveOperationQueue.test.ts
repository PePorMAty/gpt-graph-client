import { describe, expect, it } from "vitest";
import type { LiveOperation } from "../store/liveGraphOperations";
import { createLiveOperationQueue } from "./liveOperationQueue";

const operation = (version: number): LiveOperation => ({
  version, change: { kind: "remove_edge", edgeId: "edge" },
});

describe("live graph operation queue", () => {
  it("waits for the missing version before applying an HTTP response", () => {
    const queue = createLiveOperationQueue();
    expect(queue.add([operation(3)], 1, true)).toEqual({ next: [], hasGap: true });
    expect(queue.add([operation(2), operation(3)], 1, false)).toEqual({
      next: [
        { operation: operation(2), submittedHere: false },
        { operation: operation(3), submittedHere: true },
      ],
      hasGap: false,
    });
    expect(queue.add([operation(3)], 3, true)).toEqual({ next: [], hasGap: false });
  });

  it("keeps a later operation buffered across multiple batches", () => {
    const queue = createLiveOperationQueue();
    queue.add([operation(6)], 2, true);
    expect(queue.add([operation(3), operation(4)], 2, false)).toEqual({
      next: [
        { operation: operation(3), submittedHere: false },
        { operation: operation(4), submittedHere: false },
      ],
      hasGap: true,
    });
    expect(queue.add([operation(5)], 4, false).next.map(({ operation }) => operation.version)).toEqual([5, 6]);
  });
});
