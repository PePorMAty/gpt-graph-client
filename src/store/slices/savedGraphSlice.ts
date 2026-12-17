import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import type { GraphRole, SavedGraphFile, SavedGraphMeta, SaveGraphPayload } from "../types";
import {
  deleteSavedGraph,
  fetchSavedGraphs,
  GraphConflictError,
  loadSavedGraph,
  renameSavedGraph,
  saveErrorText,
  updateGraphDescription,
  updateSavedGraph,
} from "../api/saved-graph-api";
import { getGraphData } from "../api/graph-api";
import { getPilotSession } from "../api/pilot-auth";
import type { RootState } from "../store";
import { loadGraphFromFile } from "./gptSlice";

type OpenedGraphAccess = { userId: string; revision: number; role: GraphRole | null };

interface SavedGraphsState {
  list: SavedGraphMeta[];
  listRevision: number | null;
  selectedGraph: SavedGraphFile | null;
  /**
   * id графа, которому принадлежит selectedGraph. В самом файле id нет, а
   * знать его нужно: пока грузится другой граф, в сторе ещё лежит предыдущий,
   * и без этой проверки «Открыть граф» положил бы на полотно не тот файл.
   */
  selectedGraphId: string | null;
  selectedRevision: number | null;
  isLoading: boolean;
  error: string | null;
  /** id (имя файла) сохранённого графа, который сейчас открыт на полотне (для «Обновить»). */
  openedGraphId: string | null;
  /** Имя открытого сохранённого графа — для подписи кнопки «Обновить «имя»». */
  openedGraphName: string | null;
  /**
   * Версия открытого графа — с ней граф открыли или последний раз сохранили.
   * Уходит в «Обновить»: граф сохранил кто-то другой — сервер ответит 409.
   * null — сервер без версий или граф ещё не сохраняли: без проверки.
   */
  openedGraphVersion: number | null;
  openedLiveSync: boolean;
  openedAccess: OpenedGraphAccess | null;
  /**
   * «Обновить» получил 409: граф изменили, пока его правили. Пока не null,
   * показано окно выбора (SaveConflictModal): открыть их версию или сохранить
   * свою копией.
   */
  saveConflict: { id: string; current: SavedGraphMeta } | null;
  /** Время последнего сохранения полотна (ISO) — для строки состояния. */
  savedAt: string | null;
  /**
   * Слепок полотна на момент сохранения. Строка состояния сравнивает его с
   * текущим слепком и по расхождению показывает «изменения не сохранены».
   */
  savedSignature: string | null;
}

const initialState: SavedGraphsState = {
  list: [],
  listRevision: null,
  selectedGraph: null,
  selectedGraphId: null,
  selectedRevision: null,
  isLoading: false,
  error: null,
  openedGraphId: null,
  openedGraphName: null,
  openedGraphVersion: null,
  openedLiveSync: false,
  openedAccess: null,
  saveConflict: null,
  savedAt: null,
  savedSignature: null,
};

/* =======================
   THUNKS
======================= */

// Получить список сохранённых графов
export const fetchSavedGraphsThunk = createAsyncThunk(
  "savedGraphs/fetchList",
  async () => {
    const { revision } = getPilotSession();
    return { list: await fetchSavedGraphs(), revision };
  }
);

// Загрузить конкретный граф
export const loadSavedGraphThunk = createAsyncThunk(
  "savedGraphs/loadOne",
  async (id: string) => {
    const { revision } = getPilotSession();
    return { file: await loadSavedGraph(id), revision };
  }
);

// Удалить сохранённый граф на сервере и убрать его из списка локально.
export const deleteSavedGraphThunk = createAsyncThunk<
  string, // возвращает id удалённого
  string,
  { state: RootState; rejectValue: string }
>("savedGraphs/deleteOne", async (id, { dispatch, getState, rejectWithValue }) => {
  try {
    await deleteSavedGraph(id);
    if (getState().savedGraphs.openedGraphId === id) {
      dispatch(loadGraphFromFile({ nodes: [], edges: [], leafNodes: [], hasMore: false, originalPrompt: null }));
      dispatch(clearOpenedGraph());
    }
    return id;
  } catch (e) {
    return rejectWithValue(
      e instanceof Error ? e.message : "Не удалось удалить граф",
    );
  }
});

// Обновить (перезаписать) уже сохранённый граф — тот же файл. Отказ —
// строка с причиной или { conflict } (граф сохранил кто-то другой).
export type UpdateGraphRejection = string | { conflict: SavedGraphMeta };

export const updateSavedGraphThunk = createAsyncThunk<
  SavedGraphMeta,
  { id: string; payload: SaveGraphPayload },
  { rejectValue: UpdateGraphRejection }
>("savedGraphs/updateOne", async ({ id, payload }, { rejectWithValue }) => {
  try {
    return await updateSavedGraph(id, payload);
  } catch (e) {
    if (e instanceof GraphConflictError) return rejectWithValue({ conflict: e.current });
    return rejectWithValue(saveErrorText(e));
  }
});

// Переименовать сохранённый граф (id стабилен).
export const renameSavedGraphThunk = createAsyncThunk<
  SavedGraphMeta,
  { id: string; name: string }
>("savedGraphs/renameOne", async ({ id, name }, { rejectWithValue }) => {
  try {
    return await renameSavedGraph(id, name);
  } catch (e) {
    return rejectWithValue(
      e instanceof Error ? e.message : "Не удалось переименовать граф",
    );
  }
});

// Изменить описание графа («О графе»). Возвращаем и введённый текст: сервер
// может ответить метой без description, пока поле на бэке не заведено, — тогда
// подставим своё, чтобы правка не пропала с экрана.
export const updateGraphDescriptionThunk = createAsyncThunk<
  { meta: SavedGraphMeta; description: string },
  { id: string; description: string }
>(
  "savedGraphs/updateDescription",
  async ({ id, description }, { rejectWithValue }) => {
    try {
      const meta = await updateGraphDescription(id, description);
      return { meta, description };
    } catch (e) {
      return rejectWithValue(
        e instanceof Error ? e.message : "Не удалось сохранить описание",
      );
    }
  },
);

/* =======================
   SLICE
======================= */

const savedGraphsSlice = createSlice({
  name: "savedGraphs",
  initialState,
  reducers: {
    clearSelectedGraph(state) {
      state.selectedGraph = null;
      state.selectedGraphId = null;
    },
    // Запомнить, какой сохранённый файл сейчас открыт на полотне (для «Обновить»).
    setOpenedGraph(
      state,
      action: { payload: { id: string; name: string; version?: number | null; access?: OpenedGraphAccess; liveSync?: boolean } },
    ) {
      state.openedGraphId = action.payload.id;
      state.openedGraphName = action.payload.name;
      state.openedGraphVersion =
        typeof action.payload.version === "number" ? action.payload.version : null;
      state.openedAccess = action.payload.access ?? null;
      state.openedLiveSync = action.payload.liveSync === true;
      state.saveConflict = null;
    },
    /** Закрыть окно конфликта сохранения (выбор сделан или отменён). */
    clearSaveConflict(state) {
      state.saveConflict = null;
    },
    setSaveConflict(state, { payload }: { payload: NonNullable<SavedGraphsState["saveConflict"]> }) {
      if (state.openedGraphId === payload.id) state.saveConflict = payload;
    },
    setOpenedAccess(state, { payload }: { payload: { id: string; access: OpenedGraphAccess } }) {
      if (state.openedGraphId === payload.id) state.openedAccess = payload.access;
    },
    setOpenedLiveSync(state, { payload }: { payload: { id: string; enabled: boolean } }) {
      if (state.openedGraphId === payload.id) state.openedLiveSync = payload.enabled;
    },
    setLiveVersion(state, { payload }: { payload: { id: string; version: number } }) {
      if (state.openedGraphId === payload.id && (state.openedGraphVersion ?? 0) < payload.version) {
        state.openedGraphVersion = payload.version;
      }
    },
    clearLibrary(state) {
      state.list = [];
      state.listRevision = null;
      state.selectedGraph = null;
      state.selectedGraphId = null;
      state.selectedRevision = null;
    },
    // Сбросить привязку к сохранённому файлу (новый граф / загрузка из файла /
    // очистка полотна / частичное открытие подграфа).
    clearOpenedGraph(state) {
      state.openedGraphId = null;
      state.openedGraphName = null;
      state.openedGraphVersion = null;
      state.openedLiveSync = false;
      state.openedAccess = null;
      state.saveConflict = null;
      state.savedAt = null;
      state.savedSignature = null;
    },
    /**
     * Полотно записано (или только что загружено) — запомнить его слепок.
     *
     * Действие шлют по двум поводам: после настоящей записи на сервер и сразу
     * после открытия графа, чтобы строка состояния не показывала «изменения не
     * сохранены» у только что загруженного полотна. Второй случай помечается
     * opened: для истории это не сохранение, и записывать его туда нельзя.
     */
    markGraphSaved(
      state,
      action: { payload: { signature: string; opened?: boolean } },
    ) {
      state.savedAt = new Date().toISOString();
      state.savedSignature = action.payload.signature;
    },
  },
  extraReducers: (builder) => {
    builder
      // ---- LIST ----
      .addCase(fetchSavedGraphsThunk.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(fetchSavedGraphsThunk.fulfilled, (state, action) => {
        state.isLoading = false;
        state.list = action.payload.list;
        state.listRevision = action.payload.revision;
      })
      .addCase(fetchSavedGraphsThunk.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.error.message || "Failed to load saved graphs";
      })

      // ---- LOAD ONE ----
      .addCase(loadSavedGraphThunk.pending, (state, action) => {
        state.isLoading = true;
        state.error = null;
        // Пока грузится новый файл, прежний уже не относится к выбранному графу.
        if (state.selectedGraphId !== action.meta.arg) {
          state.selectedGraphId = null;
        }
      })
      .addCase(loadSavedGraphThunk.fulfilled, (state, action) => {
        state.isLoading = false;
        state.selectedGraph = action.payload.file;
        state.selectedGraphId = action.meta.arg;
        state.selectedRevision = action.payload.revision;
      })
      .addCase(loadSavedGraphThunk.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.error.message || "Failed to load graph";
      })

      // ---- DELETE ----
      .addCase(deleteSavedGraphThunk.fulfilled, (state, action) => {
        const id = action.payload;
        state.list = state.list.filter((g) => g.id !== id);
        if (state.selectedGraphId === id) {
          state.selectedGraph = null;
          state.selectedGraphId = null;
        }
      })
      .addCase(deleteSavedGraphThunk.rejected, (state, action) => {
        state.error =
          (action.payload as string) ||
          action.error.message ||
          "Не удалось удалить граф";
      })

      // ---- UPDATE (перезапись содержимого) ----
      .addCase(updateSavedGraphThunk.fulfilled, (state, action) => {
        const meta = action.payload;
        state.list = state.list.map((g) => (g.id === meta.id ? { ...g, ...meta } : g));
        if (state.openedGraphId === meta.id && typeof meta.version === "number") {
          state.openedGraphVersion = meta.version;
        }
      })
      .addCase(updateSavedGraphThunk.rejected, (state, action) => {
        const reason = action.payload;
        if (reason && typeof reason === "object") {
          state.saveConflict = { id: action.meta.arg.id, current: reason.conflict };
          return;
        }
        state.error = reason || action.error.message || "Не удалось обновить граф";
      })

      // ---- RENAME ----
      .addCase(renameSavedGraphThunk.fulfilled, (state, action) => {
        const meta = action.payload;
        state.list = state.list.map((g) => (g.id === meta.id ? { ...g, ...meta } : g));
        if (state.openedGraphId === meta.id) {
          state.openedGraphName = meta.name;
        }
      })
      .addCase(renameSavedGraphThunk.rejected, (state, action) => {
        state.error =
          (action.payload as string) ||
          action.error.message ||
          "Не удалось переименовать граф";
      })

      .addCase(updateGraphDescriptionThunk.fulfilled, (state, action) => {
        const { meta, description } = action.payload;
        const merged: SavedGraphMeta = { ...meta, description };
        state.list = state.list.map((g) => (g.id === merged.id ? { ...g, ...merged } : g));
        if (state.selectedGraphId === merged.id && state.selectedGraph) {
          state.selectedGraph.meta.description = description;
        }
      })
      .addCase(updateGraphDescriptionThunk.rejected, (state, action) => {
        state.error =
          (action.payload as string) ||
          action.error.message ||
          "Не удалось сохранить описание";
      })

      // Новый граф из промпта — больше не привязаны к сохранённому файлу.
      .addCase(getGraphData.fulfilled, (state) => {
        state.openedGraphId = null;
        state.openedGraphName = null;
        state.openedGraphVersion = null;
        state.openedLiveSync = false;
        state.openedAccess = null;
      });
  },
});

export const {
  setLiveVersion,
  clearSelectedGraph,
  setOpenedGraph,
  setOpenedAccess,
  setOpenedLiveSync,
  clearLibrary,
  clearOpenedGraph,
  clearSaveConflict,
  setSaveConflict,
  markGraphSaved,
} = savedGraphsSlice.actions;
export default savedGraphsSlice.reducer;
