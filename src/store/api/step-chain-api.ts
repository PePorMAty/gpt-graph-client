// src/store/api/step-chain-api.ts
import { createAsyncThunk } from "@reduxjs/toolkit";
import axios from "axios";
import type { SubmitLiveEdit } from "../liveGraphOperations";
import type { RootState } from "../store";
import type {
  BuildDirection,
  DroppedSource,
  SourcesSearchResponse,
  StepChainApiResponse,
  StepChainApiStep,
  TechnologySource,
} from "../types";
import type { TechChain } from "../../utils/chainToFlow";
import { addSourcesToPool, sourcesPoolKey } from "../slices/gptSlice";
import {
  enrichSourcesFromNodes,
  hasSourceText,
  NO_SOURCE_TEXT_HINT,
} from "../../utils/enrichSourcesFromNodes";
import { getAncestorProductLabels } from "../../utils/graphReachability";
import { identifyStepProducts } from "../../utils/resolveProductIds";
import { buildStepChainContext } from "../../utils/stepChainContext";
import { serverReason } from "./serverReason";

function liveTarget({ savedGraphs }: RootState, liveNodeId: string) {
  return savedGraphs.openedLiveSync && savedGraphs.openedGraphId
    ? { liveGraphId: savedGraphs.openedGraphId, liveNodeId } : {};
}

export const fetchChainStep = createAsyncThunk<
  { sessionKey: string; response: StepChainApiResponse },
  {
    sessionKey: string;
    nodeId: string;
    productName: string;
    direction: BuildDirection;
    techText: string;
    existingSources?: TechnologySource[];
    customSystemPrompt?: string;
  },
  { state: RootState; rejectValue: string }
>("graph/fetchChainStep", async (args, thunkApi) => {
  try {
    const state = thunkApi.getState().graph;

    const existingProducts = state.data.nodes
      .filter((n) => n.type === "product")
      .map((n) => String(n.data?.label || "").trim())
      .filter(Boolean);

    const res = await axios.post<StepChainApiResponse>(
      `${import.meta.env.VITE_API_URL}/graphs/gpt/chain/step`,
      {
        productName: args.productName,
        direction: args.direction,
        techText: args.techText,
        existingProducts,
        ...(args.existingSources?.length
          ? { existingSources: args.existingSources }
          : {}),
        ...(args.customSystemPrompt
          ? { customSystemPrompt: args.customSystemPrompt }
          : {}),
      },
      { headers: { "Content-Type": "application/json" } },
    );

    if (!res.data?.success) {
      return thunkApi.rejectWithValue(
        res.data?.error || "step chain: success=false",
      );
    }

    // Опознаём продукты шага по справочнику до того, как он ляжет на полотно:
    // кладётся он синхронно, в редьюсере, и спросить сервер там будет негде.
    return {
      sessionKey: args.sessionKey,
      response: {
        ...res.data,
        step: await identifyStepProducts(res.data.step),
      },
    };
  } catch (e: unknown) {
    if (axios.isAxiosError(e)) {
      const errObj = e.response?.data?.error;
      return thunkApi.rejectWithValue(
        (typeof errObj === "string" ? errObj : errObj?.message) ||
          e.message ||
          "step chain: request error",
      );
    }
    return thunkApi.rejectWithValue("step chain: request error");
  }
});

export const fetchStepSources = createAsyncThunk<
  { sessionKey: string; sources: TechnologySource[] },
  {
    sessionKey: string;
    productName: string;
    direction: BuildDirection;
    maxItems?: number;
  },
  { rejectValue: string }
>("graph/fetchStepSources", async (args, thunkApi) => {
  try {
    const res = await axios.post<SourcesSearchResponse>(
      `${import.meta.env.VITE_API_URL}/graphs/gpt/sources`,
      {
        productName: args.productName,
        maxItems: args.maxItems ?? 5,
        direction: args.direction,
      },
      { headers: { "Content-Type": "application/json" } },
    );

    if (!res.data?.success) {
      return thunkApi.rejectWithValue(
        serverReason(res.data) || "sources: server returned success=false",
      );
    }

    return { sessionKey: args.sessionKey, sources: res.data.sources };
  } catch (e: unknown) {
    if (axios.isAxiosError(e)) {
      return thunkApi.rejectWithValue(
        e.response?.data?.error || e.message || "sources: request error",
      );
    }
    return thunkApi.rejectWithValue("sources: request error");
  }
});

// ============================================================
// NEW STEP-BUILD THUNKS (hit dedicated /step/* server routes)
// ============================================================

/**
 * POST /graphs/gpt/step/sources
 * Новый роут, специально для пошагового режима (другой промпт — крупные фрагменты).
 */
export const fetchStepSourcesV2 = createAsyncThunk<
  {
    nodeId: string;
    direction: BuildDirection;
    sources: TechnologySource[];
    product: string;
    maxItems: number;
    exhausted: boolean;
    /** Отброшенное проверкой сервера; старый сервер поля не шлёт. */
    dropped: DroppedSource[];
  },
  {
    claim?: Promise<boolean>;
    review?: (result: Partial<import("../liveGraphOperations").StepDraft>) => Promise<boolean> | undefined;
    nodeId: string;
    productName: string;
    direction: BuildDirection;
    publishSources?: SubmitLiveEdit;
    maxItems?: number;
    existingSources?: TechnologySource[];
    customSystemPrompt?: string;
    /** Whitelist доменов для web_search (3.3); пусто = искать везде. */
    allowedDomains?: string[];
    provider?: string;
    model?: string;
  },
  { state: RootState; rejectValue: string }
>("stepBuild/fetchSources", async (args, thunkApi) => {
  try {
    if (args.claim && !await args.claim) return thunkApi.rejectWithValue("Этот шаг уже ведёт другой участник или связь прервана. Откройте общий мастер в строке запросов.");
    thunkApi.signal.throwIfAborted();
    const res = await axios.post<SourcesSearchResponse>(
      `${import.meta.env.VITE_API_URL}/graphs/gpt/step/sources`,
      {
        ...liveTarget(thunkApi.getState(), args.nodeId),
        productName: args.productName,
        maxItems: args.maxItems ?? 5,
        direction: args.direction,
        ...(args.existingSources?.length
          ? { existingSources: args.existingSources }
          : {}),
        ...(args.customSystemPrompt
          ? { customSystemPrompt: args.customSystemPrompt }
          : {}),
        ...(args.allowedDomains?.length
          ? { allowedDomains: args.allowedDomains }
          : {}),
        ...(args.provider ? { provider: args.provider } : {}),
        ...(args.model ? { model: args.model } : {}),
      },
      {
        headers: { "Content-Type": "application/json" },
        // Поиск источников идёт минутами — даём прервать его из UI.
        signal: thunkApi.signal,
      },
    );

    thunkApi.signal.throwIfAborted();
    if (!res.data?.success) {
      // Сервер называет причину в error (какая модель и что с ней не так);
      // раньше она терялась, и в ленту уходило «отказ без причины».
      return thunkApi.rejectWithValue(
        serverReason(res.data) || "step/sources: server returned success=false",
      );
    }

    const exhausted = !!res.data.exhausted;
    // Явный поиск ВСЕГДА присваивает источники продукту (делает их «родными»),
    // даже если нового не нашлось — иначе свежие источники «не кладутся» в продукт.
    if (args.publishSources) {
      if (!exhausted && res.data.sources?.length && !await args.publishSources({
        kind: "share_sources", nodeId: args.nodeId, productName: args.productName,
        direction: args.direction, sources: res.data.sources,
      })) return thunkApi.rejectWithValue("Не удалось сохранить источники в общем графе.");
      thunkApi.signal.throwIfAborted();
    } else thunkApi.dispatch(
      addSourcesToPool({
        productName: args.productName,
        direction: args.direction,
        sources: res.data.sources ?? [],
      }),
    );
    // A fulfilled thunk can advance the chat wizard synchronously. Finish
    // publishing this stage before Redux exposes it to the next effect.
    if (args.review && !await args.review({})) return thunkApi.rejectWithValue("Не удалось сохранить этап поиска.");
    if (exhausted && !args.review) {
      // #4: источники повторяются (добор не дал нового) → не ждём ручного клика
      // «Обобщить». НО не зацикливаемся (см. blocked ниже).
      const graph = thunkApi.getState().graph;
      const srcState =
        thunkApi.getState().sources.byNodeId[
          `${args.nodeId}::${args.direction}`
        ];
      // Не зацикливаемся: если продукт уже в needs-sources (прошлое обобщение
      // не сложилось) или обобщение уже идёт — не запускаем авто-ретрай
      // тяжёлого вызова (иначе петля и «зависание»).
      const blocked =
        srcState?.stepAggregateStatus === "loading" ||
        !!srcState?.stepNeedsSources;
      const poolSources =
        graph.sourcesPool[sourcesPoolKey(args.productName, args.direction)]
          ?.sources ?? [];
      // Автообобщение имеет смысл, только если есть из чего обобщать. Новых
      // источников не нашлось, а у прежних нет текста (граф открыт из
      // сохранения) — запускать нечего: сервер ответил бы отказом, и в ленте
      // появилась бы ошибка там, где на деле просто «ничего нового».
      const withText = hasSourceText(
        enrichSourcesFromNodes(poolSources, graph.data.nodes),
      );
      if (poolSources.length && !blocked && withText) {
        // Цепочка вокруг продукта, а не его описание (см. stepChainContext).
        const existingChain = buildStepChainContext(
          args.nodeId,
          graph.data.nodes,
          graph.data.edges,
          args.direction,
        );
        thunkApi.dispatch(
          aggregateStepSources({
            nodeId: args.nodeId,
            productName: args.productName,
            direction: args.direction,
            // Пул мог прийти облегчённым из сейва (только title+url) —
            // содержимое подтягиваем из узлов, иначе сервер отвергнет
            // обобщение как «нет ни одного technology_description».
            sources: enrichSourcesFromNodes(poolSources, graph.data.nodes),
            existingChain,
          }, { signal: thunkApi.signal }),
        );
      }
    }

    return {
      nodeId: args.nodeId,
      direction: args.direction,
      sources: res.data.sources,
      product: res.data.product,
      maxItems: res.data.maxItems,
      exhausted,
      dropped: res.data.dropped_sources ?? [],
    };
  } catch (e: unknown) {
    // Отмена пользователем — не ошибка: пробрасываем, чтобы RTK пометил экшен
    // как aborted, иначе в UI попадёт «request error» вместо тихой отмены.
    if (axios.isCancel(e) || thunkApi.signal.aborted) throw e;
    if (axios.isAxiosError(e)) {
      return thunkApi.rejectWithValue(
        e.response?.data?.error || e.message || "step/sources: request error",
      );
    }
    return thunkApi.rejectWithValue("step/sources: request error");
  }
});

/**
 * GET /graphs/gpt/step/aggregate/prompt — промпт обобщения по умолчанию для
 * направления: системная часть и шаблон с плейсхолдерами <<<…>>>. Нужен окну
 * «Редактировать промпт обобщения». Промпт за сеанс не меняется — запрос один
 * на направление; неудачный повторится при следующем открытии.
 */
const aggregatePromptCache = new Map<
  BuildDirection,
  Promise<{ system: string; template: string }>
>();

export function fetchStepAggregatePrompt(
  direction: BuildDirection,
): Promise<{ system: string; template: string }> {
  const cached = aggregatePromptCache.get(direction);
  if (cached) return cached;
  const request = axios
    .get(`${import.meta.env.VITE_API_URL}/graphs/gpt/step/aggregate/prompt`, {
      params: { direction },
    })
    .then(({ data }) => {
      if (
        typeof data?.system !== "string" ||
        typeof data?.template !== "string"
      ) {
        throw new Error("Сервер не прислал промпт обобщения");
      }
      return {
        system: data.system as string,
        template: data.template as string,
      };
    });
  aggregatePromptCache.set(direction, request);
  request.catch(() => aggregatePromptCache.delete(direction));
  return request;
}

/**
 * GET /graphs/gpt/step/sources/prompt — промпт поиска источников шага,
 * которым сервер ищет сейчас (v4 или прежний — переключатель STEP_PROMPTS на
 * сервере). Своя копия на клиенте отставала: после перехода сервера на v4 в
 * окне оставался старый текст. Один запрос на направление, продукт и число
 * источников; сервер старее (404) — ошибка, окно покажет свою копию.
 */
const sourcesPromptCache = new Map<string, Promise<string>>();

export function fetchStepSourcesPrompt(
  direction: BuildDirection,
  productName: string,
  maxItems: number,
): Promise<string> {
  const key = `${direction}|${productName}|${maxItems}`;
  const cached = sourcesPromptCache.get(key);
  if (cached) return cached;
  const request = axios
    .get(`${import.meta.env.VITE_API_URL}/graphs/gpt/step/sources/prompt`, {
      params: { direction, productName, maxItems },
    })
    .then(({ data }) => {
      if (typeof data?.prompt !== "string" || !data.prompt.trim()) {
        throw new Error("Сервер не прислал промпт поиска");
      }
      return data.prompt as string;
    });
  sourcesPromptCache.set(key, request);
  request.catch(() => sourcesPromptCache.delete(key));
  return request;
}

export type StepAggregateApiResponse = {
  success: boolean;
  status?: "ready" | "needs-sources";
  aggregated_markdown?: string | null;
  insufficientProducts?: string[];
  error?: string;
};

/**
 * POST /graphs/gpt/step/aggregate
 * Возвращает markdown ОДНОГО следующего шага или сигнал needs-sources.
 */
export const aggregateStepSources = createAsyncThunk<
  {
    nodeId: string;
    direction: BuildDirection;
    aggregatedText: string | null;
    insufficientProducts: string[];
  },
  {
    claim?: Promise<boolean>;
    review?: (result: Partial<import("../liveGraphOperations").StepDraft>) => Promise<boolean> | undefined;
    nodeId: string;
    productName: string;
    direction: BuildDirection;
    sources: TechnologySource[];
    existingChain: string;
    customSystemPrompt?: string;
    customUserPrompt?: string;
    provider?: string;
    model?: string;
  },
  { state: RootState; rejectValue: string }
>("stepBuild/aggregate", async (args, thunkApi) => {
  // Обобщать нечего: у источников нет текста технологии. Сервер ответил бы
  // «Need at least 1 technology_description block to aggregate» — отказываем
  // сами и объясняем, что делать. Отказ пройдёт обычным путём: причина
  // встанет в окне построения и в ленте уведомлений.
  if (!hasSourceText(args.sources)) {
    return thunkApi.rejectWithValue(NO_SOURCE_TEXT_HINT);
  }
  try {
    if (args.claim && !await args.claim) return thunkApi.rejectWithValue("Этот шаг уже ведёт другой участник или связь прервана. Откройте общий мастер в строке запросов.");
    thunkApi.signal.throwIfAborted();
    // Список всех product-нод графа: aggregate должен избегать их в качестве
    // НОВЫХ выходов шага (иначе модель повторяет уже построенный продукт).
    const state = thunkApi.getState().graph;
    const existingProducts = state.data.nodes
      .filter((n) => n.type === "product")
      .map((n) => String(n.data?.label || "").trim())
      .filter(Boolean);

    // Родословная раскрываемого продукта (предки по цепочке + он сам) — чтобы
    // обобщение НЕ выбрало следующим продуктом предка (это замкнуло бы петлю).
    const ancestorProducts = Array.from(
      new Set(
        [
          args.productName,
          ...getAncestorProductLabels(
            args.nodeId,
            state.data.nodes,
            state.data.edges,
          ),
        ]
          .map((s) => String(s || "").trim())
          .filter(Boolean),
      ),
    );

    const res = await axios.post<StepAggregateApiResponse>(
      `${import.meta.env.VITE_API_URL}/graphs/gpt/step/aggregate`,
      {
        ...liveTarget(thunkApi.getState(), args.nodeId),
        productName: args.productName,
        direction: args.direction,
        sources: args.sources,
        existingChain: args.existingChain,
        existingProducts,
        ancestorProducts,
        ...(args.customSystemPrompt
          ? { customSystemPrompt: args.customSystemPrompt }
          : {}),
        ...(args.provider ? { provider: args.provider } : {}),
        ...(args.model ? { model: args.model } : {}),
        ...(args.customUserPrompt
          ? { customUserPrompt: args.customUserPrompt }
          : {}),
      },
      { headers: { "Content-Type": "application/json" }, signal: thunkApi.signal },
    );

    if (!res.data?.success) {
      return thunkApi.rejectWithValue(
        res.data?.error || "step/aggregate: server returned success=false",
      );
    }

    // Принятые альтернативы при новом обобщении НЕ сбрасываем: они помечены
    // ключом СОДЕРЖИМОГО (alternativeKey), а не индексом. Если новое обобщение
    // вернёт ту же альтернативу — она уже материализована на полотне, и
    // пересоздавать её alt-ноду было бы дублем; новые альтернативы под
    // старые ключи не попадают.

    thunkApi.signal.throwIfAborted();
    if (args.review && !await args.review({ text: res.data.status === "needs-sources" ? "" : res.data.aggregated_markdown ?? "" })) {
      return thunkApi.rejectWithValue("Не удалось сохранить обобщение.");
    }
    if (res.data.status === "needs-sources") {
      return {
        nodeId: args.nodeId,
        direction: args.direction,
        aggregatedText: "needs-sources",
        insufficientProducts: res.data.insufficientProducts ?? [],
      };
    }

    return {
      nodeId: args.nodeId,
      direction: args.direction,
      aggregatedText: res.data.aggregated_markdown ?? null,
      insufficientProducts: [],
    };
  } catch (e: unknown) {
    if (axios.isAxiosError(e)) {
      return thunkApi.rejectWithValue(
        e.response?.data?.error || e.message || "step/aggregate: request error",
      );
    }
    return thunkApi.rejectWithValue("step/aggregate: request error");
  }
});

export type StepBuildApiResponse = {
  success: boolean;
  step: StepChainApiStep;
  chain?: TechChain;
  sourcesStatus?: "sufficient" | "insufficient";
  insufficientProducts?: string[];
  error?: string;
};

/**
 * POST /graphs/gpt/step/build
 * Строит один следующий шаг. Ответ совместим с `StepChainApiResponse`
 * (поле `step`), чтобы использовать существующий `acceptPendingStep`.
 */
export const buildStep = createAsyncThunk<
  {
    sessionKey: string;
    nodeId: string;
    statusNodeId?: string;
    direction: BuildDirection;
    step: StepChainApiStep;
    chain: TechChain | null;
    sourcesStatus: "sufficient" | "insufficient";
    insufficientProducts: string[];
  },
  {
    sessionKey: string;
    /** Продукт, от которого строится шаг. */
    claim?: Promise<boolean>;
    review?: (result: Partial<import("../liveGraphOperations").StepDraft>) => Promise<boolean> | undefined;
    nodeId: string;
    /**
     * Чей статус построения показывать, если не продукта: альтернатива
     * строится от продукта, но статус у каждой свой — их строят
     * одновременно.
     */
    statusNodeId?: string;
    productName: string;
    direction: BuildDirection;
    techText: string;
    existingSources?: TechnologySource[];
    customSystemPrompt?: string;
    provider?: string;
    model?: string;
  },
  { state: RootState; rejectValue: string }
>("stepBuild/build", async (args, thunkApi) => {
  try {
    if (args.claim && !await args.claim) return thunkApi.rejectWithValue("Этот шаг уже ведёт другой участник или связь прервана. Откройте общий мастер в строке запросов.");
    thunkApi.signal.throwIfAborted();
    const state = thunkApi.getState().graph;

    const existingProducts = state.data.nodes
      .filter((n) => n.type === "product")
      .map((n) => String(n.data?.label || "").trim())
      .filter(Boolean);

    // Родословная раскрываемого продукта (предки по цепочке + он сам). Сервер
    // использует её в проверке достаточности: следующий передел нового ребёнка
    // не должен вести ОБРАТНО к предку (иначе это замкнёт цикл, и ребёнку нужны
    // свежие источники для НОВОГО направления).
    const ancestorProducts = Array.from(
      new Set(
        [
          args.productName,
          ...getAncestorProductLabels(
            args.nodeId,
            state.data.nodes,
            state.data.edges,
          ),
        ]
          .map((s) => String(s || "").trim())
          .filter(Boolean),
      ),
    );

    const res = await axios.post<StepBuildApiResponse>(
      `${import.meta.env.VITE_API_URL}/graphs/gpt/step/build`,
      {
        ...liveTarget(thunkApi.getState(), args.statusNodeId ?? args.nodeId),
        productName: args.productName,
        direction: args.direction,
        techText: args.techText,
        existingProducts,
        ancestorProducts,
        ...(args.existingSources?.length
          ? { existingSources: args.existingSources }
          : {}),
        ...(args.customSystemPrompt
          ? { customSystemPrompt: args.customSystemPrompt }
          : {}),
        ...(args.provider ? { provider: args.provider } : {}),
        ...(args.model ? { model: args.model } : {}),
      },
      { headers: { "Content-Type": "application/json" }, signal: thunkApi.signal },
    );

    if (!res.data?.success) {
      return thunkApi.rejectWithValue(
        res.data?.error || "step/build: server returned success=false",
      );
    }

    const step = await identifyStepProducts(res.data.step);
    thunkApi.signal.throwIfAborted();
    if (args.review && !await args.review({ text: args.techText, step, insufficientProducts: res.data.insufficientProducts ?? [] })) {
      return thunkApi.rejectWithValue("Не удалось сохранить превью.");
    }
    return {
      sessionKey: args.sessionKey,
      nodeId: args.nodeId,
      ...(args.statusNodeId ? { statusNodeId: args.statusNodeId } : {}),
      direction: args.direction,
      step,
      chain: res.data.chain ?? null,
      sourcesStatus: res.data.sourcesStatus ?? "sufficient",
      insufficientProducts: res.data.insufficientProducts ?? [],
    };
  } catch (e: unknown) {
    if (axios.isAxiosError(e)) {
      const errObj = e.response?.data?.error;
      return thunkApi.rejectWithValue(
        (typeof errObj === "string" ? errObj : errObj?.message) ||
          e.message ||
          "step/build: request error",
      );
    }
    return thunkApi.rejectWithValue("step/build: request error");
  }
});
