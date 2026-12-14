import { useCallback } from "react";

import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  fetchSavedGraphsThunk,
  markGraphSaved,
  setOpenedGraph,
  updateSavedGraphThunk,
} from "../store/slices/savedGraphSlice";
import { saveErrorText, saveGraph } from "../store/api/saved-graph-api";
import { pushGraphExtras } from "../store/graphExtras";
import { buildSaveGraphPayload } from "../utils/buildSaveGraphPayload";
import { graphSignature } from "../utils/graphSignature";
import { showToast } from "../components/toast/toastStore";
import { getPilotSession } from "../store/api/pilot-auth";

// Сохранение текущего полотна на сервер: новый файл или перезапись открытого
// сохранённого графа. Общая логика для кнопки во вкладке «Сохранённые» и
// боковой кнопки сохранения на полотне.
export function useSaveGraph() {
  const dispatch = useAppDispatch();
  const {
    data,
    leafNodes,
    hasMore,
    originalPrompt,
    sourcesPool,
    sourcesSeqCounter,
  } = useAppSelector((s) => s.graph);
  const { openedGraphId, openedGraphName, openedGraphVersion, openedAccess } = useAppSelector(
    (s) => s.savedGraphs,
  );
  const saveCopyOnly = openedAccess?.role === "viewer";
  const copyDefaultName = `${openedGraphName || originalPrompt || "Граф"} (моя копия)`;

  const buildPayload = useCallback(
    (name?: string) =>
      buildSaveGraphPayload({
        name,
        originalPrompt,
        nodes: data.nodes,
        edges: data.edges,
        leafNodes,
        hasMore,
        sourcesPool,
        sourcesSeqCounter,
      }),
    [
      data.nodes,
      data.edges,
      leafNodes,
      hasMore,
      originalPrompt,
      sourcesPool,
      sourcesSeqCounter,
    ],
  );

  // Сохранить полотно как новый файл на сервере. Возвращает true при успехе.
  const saveNew = useCallback(
    async (name?: string): Promise<boolean> => {
      const { user, revision } = getPilotSession();
      if (!user || (openedGraphId && (openedAccess?.userId !== user.id || openedAccess.revision !== revision || !openedAccess.role))) {
        showToast("error", user ? "У этого аккаунта нет доступа к сохранению графа." : "Войдите в аккаунт, чтобы сохранить граф.");
        return false;
      }
      try {
        const newName = saveCopyOnly ? name?.trim() || copyDefaultName : name;
        const res = await saveGraph(buildPayload(newName));
        if (getPilotSession().revision !== revision) return false;

        // Новый файл теперь «открыт» — последующее «Сохранить» предложит его обновить.
        if (res?.file) {
          dispatch(
            setOpenedGraph({
              id: res.file,
              name: newName || (originalPrompt ?? "graph"),
              // Сервер с версиями отвечает версией нового графа (1): с ней
              // «Обновить» сверит, не сохранил ли граф кто-то другой.
              version: typeof res.data?.version === "number" ? res.data.version : null,
              access: { userId: user.id, revision, role: "owner" },
            }),
          );
          // До этого момента графа на сервере не было, и закладки с историей
          // копились только в памяти — переносим их в новый файл. Строго до
          // markGraphSaved: иначе его запись «Граф сохранён» уедет дважды.
          await dispatch(pushGraphExtras(res.file));
        }

        dispatch(
          markGraphSaved({ signature: graphSignature(data.nodes, data.edges) }),
        );
        // обновим список, чтобы новый файл появился
        dispatch(fetchSavedGraphsThunk());
        showToast("success", saveCopyOnly ? "Копия сохранена в «Мои графы»" : "Граф сохранён на сервер");
        return true;
      } catch (e) {
        console.error(e);
        showToast("error", `Ошибка сохранения графа: ${saveErrorText(e)}`);
        return false;
      }
    },
    [buildPayload, copyDefaultName, data.nodes, data.edges, dispatch, openedAccess, openedGraphId, originalPrompt, saveCopyOnly],
  );

  // Перезаписать открытый сохранённый граф текущим состоянием полотна.
  const updateOpened = useCallback(async (): Promise<boolean> => {
    const { user, revision } = getPilotSession();
    if (!openedGraphId || !user || openedAccess?.userId !== user.id || openedAccess.revision !== revision || !openedAccess.role || openedAccess.role === "viewer") return false;
    try {
      await dispatch(
        updateSavedGraphThunk({
          id: openedGraphId,
          payload: {
            ...buildPayload(openedGraphName ?? undefined),
            // Версия, с которой граф открыли: сохранил кто-то другой — 409 и
            // окно выбора (SaveConflictModal), а не молчаливая перезапись.
            ...(openedGraphVersion != null ? { version: openedGraphVersion } : {}),
          },
        }),
      ).unwrap();
      dispatch(
        markGraphSaved({ signature: graphSignature(data.nodes, data.edges) }),
      );
      showToast("success", `Граф «${openedGraphName}» обновлён`);
      return true;
    } catch (e) {
      // Конфликт версий — не ошибка: слайс открыл окно выбора.
      if (e && typeof e === "object" && "conflict" in e) return false;
      showToast(
        "error",
        "Не удалось обновить граф: " +
          (typeof e === "string" ? e : e instanceof Error ? e.message : String(e)),
      );
      return false;
    }
  }, [
    buildPayload,
    data.nodes,
    data.edges,
    dispatch,
    openedAccess,
    openedGraphId,
    openedGraphName,
    openedGraphVersion,
  ]);

  return {
    openedGraphId,
    openedGraphName,
    openedGraphVersion,
    defaultName: originalPrompt ?? "graph",
    copyDefaultName,
    saveCopyOnly,
    hasNodes: data.nodes.length > 0,
    buildPayload,
    saveNew,
    updateOpened,
  };
}
