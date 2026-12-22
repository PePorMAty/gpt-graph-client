import type { Edge } from "@xyflow/react";
import type { CustomEdge, CustomNode } from "../types";
import type {
  ChainProductNode,
  ChainTransformNode,
  TechChain,
} from "../utils/chainToFlow";

export interface DataI {
  nodes: CustomNode[];
  edges: CustomEdge[];
}

export interface InitialGraphStateI {
  data: DataI;
  rootId: string | null;
  isLoading: boolean;
  isError: boolean;
  error: string | null;
  hasMore: boolean;
  leafNodes: string[];
  originalPrompt: string | null;
  source: "new" | "loaded" | "continued" | null;
  /**
   * Счётчик открытий графа целиком (из библиотеки, из файла, объединением).
   * Полотно живёт дольше графа на нём: по счётчику оно закрывает карточку
   * узла прошлого графа.
   */
  loadSeq: number;
  recoveredLoadSeq: number;
  chainBuild: {
    status: "idle" | "loading" | "succeeded" | "failed";
    error: string | null;
    nodeId: string | null;
    direction: BuildDirection | null;
  };
  chainSessions: Record<string, ChainSessionData>;
  stepChainSessions: Record<string, StepChainSession>;
  sourcesPool: Record<string, SourcesPoolEntry>;
  /**
   * Продукты, которым по оценке на build РОДИТЕЛЯ не хватило источников для
   * следующего шага. Ключ — sourcesPoolKey(label, direction); fromProduct —
   * родитель, при построении от которого продукт был помечен. Маркер
   * снимается свежим поиском источников для этого продукта.
   */
  needsFreshSources: Record<
    string,
    {
      fromProduct: string;
      // 'insufficient' — сервер на build родителя счёл источники недостаточными;
      // 'cycle' — следующий шаг по текущим источникам только замыкает петлю;
      // 'alternative' — первый шаг альтернативы: источники основного пути
      //   намеренно не унаследованы, нужен свежий поиск, чтобы альтернатива
      //   не свелась к основному маршруту;
      // 'manual' — продукт добавлен пользователем вручную: он не выведен из
      //   источников родителя, поэтому наследовать их нельзя — обобщение шло
      //   бы по материалу, который об этом продукте ничего не говорит;
      // 'exists' — шаг по текущим источникам уже стоит на графе: то же
      //   преобразование с теми же продуктами, добавить нечего.
      reason?: "insufficient" | "cycle" | "alternative" | "manual" | "exists";
      // Продукты-предки, на которые замкнулась бы петля, — или продукты уже
      // стоящего на графе шага (для текста плашки).
      loopOn?: string[];
      // Для 'exists': название преобразования, которое уже стоит на графе.
      transformation?: string;
    }
  >;
  /** Глобальные сквозные счётчики порядкового номера поиска источников,
   *  раздельные для построения вверх/вниз. Инкрементируются при КАЖДОМ новом
   *  поиске для продукта, у которого ещё нет своего номера в этом направлении. */
  sourcesSeqCounter: { up: number; down: number };
  /** Построенные («принятые») альтернативы шага по продукту×направлению.
   *  Ключи массива — alternativeKey (содержимое, не индекс): alt-ноды переживают
   *  пере-обобщение, и индексы старого/нового списков не связаны. */
  acceptedStepAlternatives: Record<string, string[]>;
  /** Реестр презентация → hex-цвет. Заполняется при загрузке/добавлении пользовательских JSON-графов. */
  presentationColors: Record<string, string>;
}

export interface SourcesPoolEntry {
  sources: TechnologySource[];
  product: string;
  /**
   * Продукт, для которого источники были РЕАЛЬНО найдены (происхождение).
   * Для свежего поиска совпадает с `product`. При наследовании пула потомку
   * сохраняет исходный продукт-источник — чтобы видеть, что источники взяты
   * «взаймы» у предка, и при необходимости делать добор именно для потомка.
   */
  originProduct?: string;
  /**
   * Глобальный сквозной порядковый номер поиска (per-direction) для бейджа
   * «📖 N». Присваивается при первом собственном поиске продукта; при
   * наследовании пула копируется от предка (без инкремента счётчика).
   */
  seq?: number;
  lastFetchedAt: string;
}

/**
 * Блок источников, сохраняемый в файл графа и переносимый при объединении:
 * пул источников (ключ — sourcesPoolKey(label, direction)) + сквозные счётчики
 * номеров бейджа по направлениям. Понодовые источники (data.sourcesUp/Down) и так
 * лежат в узлах; этот блок хранит ИМЕННО нумерацию бейджа «📖 N».
 */
export interface SavedSourcesBlock {
  pool: Record<string, SourcesPoolEntry>;
  seqCounter: { up: number; down: number };
}

export interface ChainSessionData {
  rawChain: TechChain | null;
  mainTrIds: string[];
  direction?: "up" | "down";
  totalSteps: number;
  rootX: number;
  chainStatus: "idle" | "loading" | "succeeded" | "failed";
  chainError: string | null;
  pidToNodeId: Record<string, string>;
  expandedPids: string[];
  producerByPid: Record<string, string>;
  expandedProducerByPid: Record<string, string[]>;
  queue: Array<{ pid: string }>;
}

export interface GraphApiResponse {
  success: boolean;
  nodes: CustomNode[];
  edges: CustomEdge[];
  has_more?: boolean;
  leaf_nodes?: string[];
  message?: string;
  /**
   * Причина неудачи при `success: false`. Роут построения отвечает 200 даже на
   * провал (соединение уже открыто под «живой» ответ), поэтому о нём говорит
   * только это поле.
   */
  error?: string;
}

export interface CreateGraphResult {
  data: GraphApiResponse;
  message: string;
}
export interface CreateGraphArgs {
  promptValue: string;
  promptLayout: string;
}

export interface SavedGraphMeta {
  id: string;
  pilotRole?: GraphRole;
  shared?: boolean;
  name: string;
  createdAt: string;
  /** Время последнего обновления/переименования (ISO). Может отсутствовать у старых сейвов. */
  updatedAt?: string | null;
  leafCount: number;
  /**
   * Описание графа («О графе» в библиотеке) — пользовательский текст, который
   * правится отдельно от промта. У графов, сохранённых до появления поля, его
   * нет: там показываем исходный промт.
   */
  description?: string | null;
  /**
   * Версия графа: растёт с каждым сохранением. Её шлют при перезаписи — если
   * граф тем временем сохранил кто-то другой, сервер отвечает 409. У сервера
   * старее 2026-11-18 поля нет — тогда сохраняем без проверки, как раньше.
   */
  version?: number;
}

export interface SaveGraphPayload {
  name?: string;
  prompt: string;
  nodes: CustomNode[];
  edges: Edge[];
  leaf_nodes: string[];
  has_more: boolean;
  /** Пул источников + сквозные счётчики номеров бейджа (если в графе есть источники). */
  sources?: SavedSourcesBlock;
  /** Версия, с которой граф открыли (см. SavedGraphMeta.version); нет — без проверки. */
  version?: number;
}

export type GraphRole = "owner" | "editor" | "viewer";

export interface SavedGraphFile {
  pilotRole?: GraphRole;
  liveSync?: boolean;
  meta: {
    name: string;
    prompt: string;
    createdAt: string;
    /** Описание графа, см. SavedGraphMeta.description. */
    description?: string | null;
    /** Версия графа, см. SavedGraphMeta.version. */
    version?: number;
  };
  graph: {
    nodes: CustomNode[];
    edges: Edge[];
  };
  state: {
    leaf_nodes: string[];
    has_more: boolean;
    /** Пул источников + счётчики номеров бейджа. Может отсутствовать у старых сейвов. */
    sources?: SavedSourcesBlock;
  };
}

// ===== ЗАКЛАДКИ И ИСТОРИЯ =====
//
// Живут отдельно от файла графа: на сервере это сайдкары рядом с ним
// (/graph-files/:id/bookmarks и /graph-files/:id/history). Типы лежат здесь, а
// не в слайсах, чтобы модули api могли их использовать без циклического
// импорта; слайсы их реэкспортируют.

export type BookmarkKind = "product" | "transformation";

export interface Bookmark {
  /** id узла на полотне. Ключ закладки. */
  nodeId: string;
  label: string;
  kind: BookmarkKind;
  /** Заметка пользователя — правится карандашом в панели закладок. */
  note: string;
  createdAt: string;
}

/** Смысловая группа записи истории — от неё зависят иконка и цвет в панели. */
export type HistoryKind =
  | "create"
  | "open"
  | "merge"
  | "add"
  | "remove"
  | "edit"
  | "step"
  | "link"
  | "save"
  | "clear";

export interface HistoryEntry {
  id: string;
  author?: { userId: string; name: string };
  /** Время события (ISO). */
  at: string;
  kind: HistoryKind;
  /** Короткая строка: что произошло. */
  title: string;
  /** Подробности: имена узлов, количества. */
  details?: string;
  /** Узлы, к которым относится запись, — по клику камера едет к ним. */
  nodeIds?: string[];
}

// ===== SOURCES (GPT /gpt/sources) =====

export type BuildDirection = "up" | "down";

export type TechnologySource = {
  title: string;
  url: string;
  access_hint: string;
  technology_description: string;
  inputs_outputs_hint: string[];
  evidence_snippets: string[];
  /**
   * Источник добавлен пользователем вручную. Поиск перезаписывает набор
   * источников узла целиком, и без этой пометки ручные ссылки пропадали из
   * списка (оставаясь в пуле — оттуда и «URL уже есть» при повторном вводе).
   */
  isManual?: boolean;
  /**
   * Проверка сервером найденного моделью (с 2026-10-29): ok — страница
   * загрузилась и она о том; unchecked — сайт не пустил сервер (403, капча),
   * reason — почему. Нет поля — источник не проверялся.
   */
  server_check?: { status: "ok" | "unchecked"; reason?: string };
  /**
   * Откуда источник: "local" — PDF из локальной базы сервера (загружен
   * заказчиком), "web" — найден моделью в интернете. Нет поля — найден
   * моделью (источники, сохранённые до локальной базы).
   */
  origin?: "local" | "web";
  /** Раздел документа из базы: номер документа, раздела и первая страница PDF. */
  docId?: number;
  sectionId?: number;
  page?: number;
  /** Краткое имя документа («ИТС 18—202_») и страницы раздела («стр. 14–42»). */
  docTitle?: string;
  pages?: string;
  /**
   * Раздел из базы: кем продукт ему приходится — целевой, попутный,
   * промежуточный поток или сырьё.
   */
  role?: "product" | "byproduct" | "intermediate" | "raw";
  /**
   * Раздел о перспективных технологиях — так помечали разделы до 2026-10-05.
   * Теперь это не источник: в графах, сохранённых раньше, такие источники
   * отбрасываются при открытии (prospectiveSources.ts).
   */
  prospective?: boolean;
  /**
   * Веб-источник взят из базы сервера — найден моделью раньше, в этом или
   * другом графе. Дата, когда найден.
   */
  savedAt?: string;
  /**
   * Веб-источник из базы: для какого продукта графа модель его нашла («ИПБ»
   * у «Кумола» — продукты сверяются по справочнику).
   */
  product?: string;
  /**
   * Для какого продукта источник взят из базы (нормализованное название).
   * Унаследованный от предка список несёт и его PDF — с его пометкой: свои
   * у продукта только те, что взяты для него самого.
   */
  baseFor?: string;
};

export type SourcesSearchResponse = {
  success: boolean;
  product: string;
  maxItems: number;
  blocks_preview: string[];
  sources: TechnologySource[];
  /** true — поиск не дал источников сверх уже известных (источники закончились). */
  exhausted?: boolean;
  /** Что сервер отбросил проверкой: заглушки, несуществующие и чужие страницы. */
  dropped_sources?: DroppedSource[];
};

/** Найденное моделью, отброшенное проверкой сервера, — с причиной. */
export type DroppedSource = { title: string; url: string; reason: string };
/* 
export type ProductCard = {
  technology_name: string;
  technology_short_description: string;
  equipment: string;
  conditions: string;
  constraints_or_key_property: string;
  additional_materials_or_catalysts: string;
  energy: string;
  enterprise_and_plant: string;
};

export type ProductCardResponse = {
  success: boolean;
  product: string;
  productCard: ProductCard;
  took_ms?: number;
};
 */
// store/types.ts (или где у тебя ProductCardResponse)

export type FillCardKind = "product" | "transformation";

// transformation card (как у тебя раньше)
export type TransformationCard = {
  technology_name: string;
  technology_short_description: string;
  equipment: string;
  conditions: string;
  constraints_or_key_property: string;
  additional_materials_or_catalysts: string;
  energy: string;
  enterprise_and_plant: string;
};

// product card (пример — подстрой под свою схему на сервере)
/* export type ProductCard = {
  product_name: string;
  product_type: string;
  purity: string;
  main_impurities: string;
  allowed_impurities: string;
  conversion_yield: string;
  typical_scale: string;
  storage: string;
  carbon_footprint: string;
  producers: string;
  applications: string;
  price: string;
};

export type ProductCardResponse = {
  success: boolean;
  product?: string | null;
  card_kind: FillCardKind;
  productCard: TransformationCard | ProductCard;
  took_ms?: number;
}; */
// store/types.ts

export type ProductCardProduct = {
  product_name: string;
  product_type: string;
  purity: string;
  main_impurities: string;
  allowed_impurities: string;
  conversion_yield: string;
  typical_scale: string;
  storage: string;
  carbon_footprint: string;
  producers: string;
  applications: string;
  price: string;
};

export type ProductCardTechnology = {
  technology_name: string;
  technology_short_description: string;
  equipment: string;
  conditions: string;
  constraints_or_key_property: string;
  additional_materials_or_catalysts: string;
  energy: string;
  enterprise_and_plant: string;
};

export type ProductCard = ProductCardProduct | ProductCardTechnology;

export type ProductCardResponse = {
  success: boolean;
  product: string | null;
  productCard: ProductCard;
  card_kind?: string;
  took_ms?: number;
};

// ===== STEP-BY-STEP CHAIN =====

export type StepProduct = {
  name: string;
  description?: string;
  /** Отрасль, к которой относится сам продукт, в 1–3 словах. */
  industry?: string;
  /** Для чего продукт нужен — одним предложением. */
  mainPurpose?: string;
  isExisting: boolean;
  existingNodeLabel?: string;
  /**
   * Каноническое название вещества по справочнику синонимов.
   *
   * Модель его не присылает — проставляется на клиенте, как только шаг пришёл.
   * По нему продукт шага узнаёт узел на полотне, названный иначе: без этого
   * «Кумол» из шага завёл бы второй узел рядом с «ИПБ».
   */
  productId?: string;
  /**
   * Продукт добавлен пользователем вручную в превью шага, а не предложен
   * моделью. Такие продукты не проходили заполнение (описание/карточку),
   * поэтому узел помечается «не заполнен», пока описание пустое.
   */
  isUserAdded?: boolean;
};

export type StepChainApiStep = {
  /** Превью восстановлено из общего черновика. Повторная проверка только по кнопке. */
  restoredPreview?: boolean;
  transformation: {
    id: string;
    name: string;
    description?: string;
    /** Отрасль процесса, в 1–3 словах. */
    industry?: string;
    /** Главная производственная функция, одним предложением. */
    mainPurpose?: string;
    /** Оговорки к шагу: чем набор может отличаться, что необязательно. */
    notes?: string[];
  };
  inputProducts: StepProduct[];
  outputProducts: StepProduct[];
  /**
   * Побочные продукты того же преобразования (метанол переэтерификации,
   * фенол поликонденсации в расплаве). На полотне — выходы преобразования,
   * от которых цепочка сама дальше не идёт. Старый сервер поля не присылает.
   */
  byproducts?: StepProduct[];
};

export type StepChainApiResponse = {
  success: boolean;
  step: StepChainApiStep;
  sourcesStatus: "sufficient" | "insufficient";
  insufficientProducts?: string[];
  error?: string;
};

export interface StepRecord {
  stepNumber: number;
  fromProductNodeId: string;
  transformationNodeId: string;
  newProductNodeIds: string[];
  mergedProductNodeIds: string[];
  // Продукты стороны якоря — новые и существующие: второе сырьё шага «вниз»
  // (А + В → Б) и попутный продукт шага «вверх». Цепочка от них дальше не
  // идёт, и источники якоря им не передаются. В старых сессиях поля нет.
  sideProductNodeIds?: string[];
  addedEdgeIds: string[];
  // Продукты дальней стороны, которые уже стоят выше по цепочке (предки).
  cycleProductNames?: string[];
  // Из них — связанные шагом связью рециклинга (обратная переработка, см.
  // recycleEdge.ts). У тупика их нет: там предки не связаны вовсе.
  recycleProductNames?: string[];
  // Побочные продукты шага, которые уже стоят выше по цепочке: к ним тоже
  // легла связь рециклинга, но петлёй шага они не считаются (в
  // cycleProductNames их нет).
  byproductRecycleNames?: string[];
  // Тупик: после исключения петель соединять нечего, граф не менялся.
  isDeadEnd?: boolean;
  // Тупик другого рода: шаг целиком уже стоит на графе — то же
  // преобразование, все его продукты уже связаны (см. stepToFlow).
  alreadyOnGraph?: { transformation: string; products: string[] };
  // Шаг — материализация альтернативы: ключ её содержимого (alternativeKey).
  // Нужен, чтобы undo шага снял пометку «принята» и вернул alt-ноду.
  altAcceptKey?: string;
  // Снятые с полотна при принятии alt-нода и её связь — undo ставит их
  // обратно: сами альтернативы раскладываются только по новому обобщению.
  removedAlt?: DataI;
  // Преобразование шага переиспользовано (то же, уже стоящее на полотне, см.
  // sameProcess) — undo не должен удалять сам узел, только добавленные рёбра.
  transformationReused?: boolean;
  // Узлы, которым шаг расширил список презентаций (перекрасил в общий цвет
  // легенды при схождении деревьев) — undo возвращает прежние значения.
  recoloredMergedNodes?: Array<{
    nodeId: string;
    presentations: string[];
    presentationColor?: string;
  }>;
}

export type StepChainStatus =
  | "idle"
  | "loading"
  | "succeeded"
  | "failed"
  | "needs-sources"
  | "fetching-sources"
  | "preview";

export interface StepChainSession {
  direction: "up" | "down";
  rootNodeId: string;
  currentProductNodeId: string;
  steps: StepRecord[];
  status: StepChainStatus;
  pendingStep: StepChainApiStep | null;
  error: string | null;
  insufficientProducts: string[];
  accumulatedSources: TechnologySource[];
}

// ===== TRANSFORMATION BETWEEN TWO PRODUCTS =====

export type TransformationBetweenPayload = {
  name: string;
  description?: string;
};

export type TransformationBetweenResponse = {
  success: boolean;
  transformation: TransformationBetweenPayload;
  error?: string;
};

// ===== TRANSFORMATIONS FOR NEIGHBORS (bulk, subgraph protocol) =====

export type ChainLink = {
  "Откуда": string;
  "Куда": string;
  "Источник": string;
  "Приемник": string;
  "Тип связи": string;
};

export type TransformationsForNeighborsRequest = {
  "Цепочка": ChainProductNode[];
  "Связи": ChainLink[];
  customSystemPrompt?: string;
};

export type ChainTransformNodeWithSources = ChainTransformNode & {
  "Источники"?: string[];
};

export type TransformationsForNeighborsResponse = {
  success?: boolean;
  "Цепочка"?: Array<ChainProductNode | ChainTransformNodeWithSources>;
  error?: string;
};

export type TransformationGroup = {
  name: string;
  description?: string;
  sources: string[];
  inputNodeIds: string[];
  outputNodeIds: string[];
};
