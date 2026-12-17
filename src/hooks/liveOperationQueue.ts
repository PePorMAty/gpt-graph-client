import type { LiveOperation } from "../store/liveGraphOperations";

export function createLiveOperationQueue() {
  const buffered = new Map<number, { operation: LiveOperation; submittedHere: boolean }>();
  return {
    add(operations: LiveOperation[], version: number, submittedHere: boolean) {
      for (const operation of operations) {
        if (operation.version <= version) continue;
        const previous = buffered.get(operation.version);
        buffered.set(operation.version, { operation, submittedHere: submittedHere || previous?.submittedHere === true });
      }
      const next = [];
      for (const [pendingVersion] of buffered) {
        if (pendingVersion <= version) buffered.delete(pendingVersion);
      }
      for (let entry = buffered.get(version + 1); entry; entry = buffered.get(version + 1)) {
        next.push(entry);
        buffered.delete(++version);
      }
      return { next, hasGap: buffered.size > 0 };
    },
  };
}
