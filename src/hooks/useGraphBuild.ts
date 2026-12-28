import { SharedSteps } from "../components/build-activity/SharedSteps";
import { clearStepState } from "../store/slices/sourcesSlice";
import { useContext, useCallback, useEffect, useRef } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../store/store";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import graphReducer, { rejectPendingStep, acceptPendingStep, completeGeneratedStep, insertTransformationsForNeighbors } from "../store/slices/gptSlice";
import { branchKey } from "../utils/sharedStep";
import type { StepDraft, BuildActivity, BuildStage, GeneratedChange, ReportBuildActivity, SubmitLiveEdit } from "../store/liveGraphOperations";
import type { BuildDirection } from "../store/types";
import { showToast } from "../components/toast/toastStore";

type GraphData = RootState["graph"]["data"];
type BuildAction = ReturnType<typeof acceptPendingStep | typeof insertTransformationsForNeighbors>;
type BuildRun = Omit<BuildActivity, "actorName"> & {
  key: string;
  graphId: string;
  version: number;
  loadSeq: number;
  ready?: Promise<boolean>;
  branch?: string;
  label?: string;
  applying?: boolean;
  abort?: () => void;
};

function generatedPatch(before: GraphData, after: GraphData): GeneratedChange {
  const priorNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const priorEdges = new Set(before.edges.map((edge) => edge.id));
  const nextNodes = new Set(after.nodes.map((node) => node.id));
  const nextEdges = new Set(after.edges.map((edge) => edge.id));
  const updatedNodes: GeneratedChange["updatedNodes"] = [];
  for (const node of after.nodes) {
    const previous = priorNodes.get(node.id);
    if (!previous || previous === node) continue;
    const { presentations, presentationColor, labelsByPresentation } = node.data;
    const fields = { presentations, presentationColor, labelsByPresentation };
    const data = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== previous.data[key]));
    const moved = previous.position.x !== node.position.x || previous.position.y !== node.position.y;
    if (moved || Object.keys(data).length) {
      updatedNodes.push({ id: node.id, ...(moved && { position: node.position }), ...(Object.keys(data).length && { data }) });
    }
  }
  return {
    kind: "apply_generation", updatedNodes,
    addedNodes: after.nodes.filter(({ id }) => !priorNodes.has(id)),
    addedEdges: after.edges.filter(({ id }) => !priorEdges.has(id)),
    removedNodes: before.nodes.filter(({ id }) => !nextNodes.has(id)).map(({ id }) => id),
    removedEdges: before.edges.filter(({ id }) => !nextEdges.has(id)).map(({ id }) => id),
  };
}

const updatedEntries = <T>(before: Record<string, T>, after: Record<string, T>, current: Record<string, T>) =>
  Object.fromEntries(Object.entries(after).filter(([key, value]) => before[key] !== value && current[key] === before[key]));

export function useGraphBuild(submit: SubmitLiveEdit | undefined, report: ReportBuildActivity | undefined) {
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const runs = useRef(new Map<string, BuildRun>());
  const inGraph = useCallback((run: BuildRun) => {
    const state = store.getState();
    return state.savedGraphs.openedGraphId === run.graphId && state.graph.loadSeq === run.loadSeq;
  }, [store]);

  const announce = useCallback((run: BuildRun, stage: BuildStage | "clear", result?: Partial<StepDraft>) => {
    if (runs.current.get(run.key) !== run || !inGraph(run)) return;
    const { taskId, nodeId, kind, direction, relatedNodeIds } = run;
    const shared = kind === "step" && !relatedNodeIds?.length;
    const draft = shared && stage === "review" ? {
      label: run.label!, branch: run.branch!, version: run.version, text: "", ...result,
    } : undefined;
    const sent = report?.({ taskId, nodeId, kind, direction, relatedNodeIds: relatedNodeIds?.slice(0, 30), stage, shared, draft });
    if (stage === "clear" || stage === "done" || stage === "error") runs.current.delete(run.key);
    return sent;
  }, [inGraph, report]);

  const { tasks } = useContext(SharedSteps);
  const userId = useAppSelector(s => s.savedGraphs.openedAccess?.userId);
  useEffect(() => {
    if (!userId) return;
    for (const task of tasks) {
      if (!task.actorId || task.actorId === userId || !task.direction) continue;
      const key = `step::${task.nodeId}::${task.direction}`;
      const run = runs.current.get(key);
      if (run?.taskId !== task.taskId || !inGraph(run)) continue;
      runs.current.delete(key);
      dispatch(rejectPendingStep(key));
      dispatch(clearStepState({ nodeId: task.nodeId, direction: task.direction }));
      showToast("info", `Построение продолжает ${task.actorName}.`);
    }
  }, [tasks, userId, dispatch, inGraph]);

  const nodes = useAppSelector(state => state.graph.data.nodes);
  useEffect(() => {
    if (!runs.current.size) return;
    const ids = new Set(nodes.map(node => node.id));
    for (const run of runs.current.values()) {
      if (run.applying) continue;
      if (!inGraph(run)) {
        runs.current.delete(run.key);
        run.abort?.();
      } else if (!ids.has(run.nodeId) || run.relatedNodeIds?.some(id => !ids.has(id))) {
        announce(run, "clear");
        run.abort?.();
        showToast("info", "Построение отменено. Один из узлов запроса удалён.");
      }
    }
  }, [nodes, announce, inGraph]);

  const begin = useCallback((key: string, nodeId: string, kind: BuildActivity["kind"], stage: BuildStage,
    direction: BuildDirection, relatedNodeIds?: string[]) => {
    const { savedGraphs, graph } = store.getState();
    const { openedGraphId, openedGraphVersion } = savedGraphs;
    if (!report || !openedGraphId || openedGraphVersion == null) return;
    for (const [id, run] of runs.current) if (!inGraph(run)) runs.current.delete(id);
    const existing = runs.current.get(key);
    const run: BuildRun = {
      key, kind, stage, nodeId, direction, relatedNodeIds, graphId: openedGraphId, version: openedGraphVersion, loadSeq: graph.loadSeq,
      taskId: existing && inGraph(existing) ? existing.taskId : crypto.randomUUID(),
    };
    runs.current.set(key, run);
    if (kind === "step" && !relatedNodeIds?.length) {
      run.label = String(graph.data.nodes.find(n => n.id === nodeId)?.data.label ?? "");
      run.branch = branchKey(graph.data, nodeId, direction);
      run.ready = announce(run, stage)?.then(ok => {
        if (!ok && runs.current.get(key) === run) runs.current.delete(key);
        return ok && runs.current.get(key) === run && inGraph(run);
      });
    } else announce(run, stage);
    return run;
  }, [announce, inGraph, report, store]);

  const resume = useCallback((task: BuildActivity, draft: StepDraft) => {
    const { savedGraphs, graph } = store.getState();
    if (!savedGraphs.openedGraphId || !task.direction) return;
    const key = `step::${task.nodeId}::${task.direction}`;
    runs.current.set(key, { ...task, key, graphId: savedGraphs.openedGraphId, loadSeq: graph.loadSeq,
      stage: draft.step ? "building" : draft.text ? "aggregate" : "sources", version: draft.version,
      branch: draft.branch, label: draft.label });
  }, [store]);

  const clear = useCallback((key: string) => {
    const run = runs.current.get(key);
    if (run && !run.applying) announce(run, "clear");
  }, [announce]);

  const publish = useCallback(async (key: string, action: BuildAction, expectedRun?: BuildRun) => {
    if (!submit) {
      dispatch(action);
      return true;
    }
    const run = runs.current.get(key);
    if (run?.applying) return false;
    const before = store.getState();
    if (!run || run.stage !== "building" || !inGraph(run) ||
        (expectedRun && expectedRun !== run)) {
      if (run && (!expectedRun || expectedRun === run)) announce(run, "error");
      showToast("error", "Граф или запрос изменились. Постройте результат заново для текущей версии.");
      return false;
    }
    const step = acceptPendingStep.match(action);
    let after;
    try {
      after = graphReducer(before.graph, step
        ? acceptPendingStep({ ...action.payload, operationNamespace: run.taskId })
        : action);
    } catch {
      announce(run, "error");
      showToast("error", "Не удалось подготовить результат для текущего графа.");
      return false;
    }
    const patch = generatedPatch(before.graph.data, after.data);
    const completeStep = () => {
      if (!step || !inGraph(run)) return;
      const current = store.getState().graph;
      dispatch(completeGeneratedStep({
        stepChainSessions: updatedEntries(before.graph.stepChainSessions, after.stepChainSessions, current.stepChainSessions),
        sourcesPool: updatedEntries(before.graph.sourcesPool, after.sourcesPool, current.sourcesPool),
        needsFreshSources: updatedEntries(before.graph.needsFreshSources, after.needsFreshSources, current.needsFreshSources),
        acceptedStepAlternatives: updatedEntries(before.graph.acceptedStepAlternatives, after.acceptedStepAlternatives, current.acceptedStepAlternatives),
      }));
    };

    if (!patch.addedNodes.length && !patch.addedEdges.length) {
      if (before.savedGraphs.openedGraphVersion !== run.version) {
        announce(run, "error");
        showToast("error", "Граф изменился. Проверьте ветку перед повторным построением.");
        return false;
      }
      if (step) completeStep();
      announce(run, "clear");
      return step;
    }
    run.applying = true;
    const shared = step && !run.relatedNodeIds?.length;
    try {
      const applying = announce(run, "applying");
      if (shared && !await applying) return false;
      if (!await submit({ ...patch, ...(shared && { stepTaskId: run.taskId }), baseVersion: run.version, anchorId: run.nodeId, relatedNodeIds: run.relatedNodeIds ?? [] })) {
        announce(run, "error");
        return false;
      }
      if (!inGraph(run)) return false;
      completeStep();
      announce(run, "done");
      return true;
    } finally {
      run.applying = false;
    }
  }, [announce, dispatch, inGraph, store, submit]);

  return { begin, announce, clear, publish, resume };
}
