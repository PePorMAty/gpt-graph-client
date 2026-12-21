import { useEffect, useMemo, useRef, useState, type FC } from "react";
import type { DirectionTabProps } from "./types";
import { StepPreviewModal } from "./StepPreviewModal";
import { MarkdownEditor } from "../markdown-editor";
import { useStepSourcesPrompt } from "./useStepSourcesPrompt";
import {
  joinStepAggregatePrompt,
  splitStepAggregatePrompt,
} from "../../prompts/aggregatePrompt";
import { fetchStepAggregatePrompt } from "../../store/api/step-chain-api";
import { getDefaultChainSystemPrompt } from "../../prompts/chainPrompt";
import { AddSourceForm } from "./AddSourceForm";
import { SearchPromptEditor } from "./SearchPromptEditor";
import { StepSourcesList } from "./StepSourcesList";
import { useStepSearchSettings } from "./stepSearchSettings";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookIcon,
  DatabaseIcon,
  FlaskIcon,
  PencilIcon,
  SearchIcon,
} from "../icons";
import { parseDomainsInput } from "../../utils/parseDomains";
import {
  stepFarSideEmpty,
  stepLoopsBack,
  stepSufficiency,
} from "../../utils/parseAlternatives";
import {
  AI_MODELS,
  AI_PROVIDERS,
  getAiRequestFields,
  useAiConfig,
} from "../../hooks/useAiConfig";
import styles from "./FlowPanel.module.css";
import wiz from "./StepWizard.module.css";
import { readableReason } from "../../store/middleware/failureText";
import { autoStepActive, finishAutoStep, reportAutoStage, takeAutoWebSearch } from "./stepAutopilot";
import { isOwnBaseSource } from "../../utils/sourceOrigin";
import { EndUseCheck } from "./EndUseCheck";
import { plural } from "../../utils/plural";

/**
 * Разбор шага не нашёл продолжения: в источниках нет переработки продукта
 * (сервер, code no_new_product; старый сервер писал «без нового продукта»).
 */
const NO_CONTINUATION = /Продолжения не нашлось|без нового продукта/;

type StepByStepContentProps = Pick<
  DirectionTabProps,
  | "direction"
  | "stepChainStatus"
  | "stepChainError"
  | "stepChainStepCount"
  | "stepChainCurrentProductLabel"
  | "stepChainInsufficientProducts"
  | "onUndoStep"
  | "stepSources"
  | "stepSourcesStatus"
  | "stepSourcesError"
  | "stepSourcesOrigin"
  | "stepSourcesExhausted"
  | "stepSourcesDropped"
  | "stepNeedsFreshSources"
  | "onMergeBaseSources"
  | "onForceStepPreview"
  | "stepAggregatedText"
  | "stepAggregateStatus"
  | "stepAggregateError"
  | "stepNeedsSources"
  | "stepInsufficientProducts"
  | "stepBuildResult"
  | "stepBuildStatus"
  | "stepBuildError"
  | "pendingStep"
  | "pendingStepOutcome"
  | "stepLineage"
  | "onFetchStepSources"
  | "onCancelStepSources"
  | "onAggregateStepSources"
  | "onAddManualSource"
  | "onBuildStep"
  | "stepBuiltFromAggregate"
  | "onClearStepState"
  | "onAcceptStep"
  | "onRejectStep"
  | "onChangeStepAggregatedText"
  | "isAlternativeNode"
  | "altDescription"
  | "stageOverride"
  | "autoUntil"
>;

export const StepByStepContent: FC<StepByStepContentProps> = ({
  direction,
  stepChainStatus,
  stepChainError,
  stepChainStepCount = 0,
  stepChainCurrentProductLabel,
  stepChainInsufficientProducts,
  onUndoStep,

  stepSources = [],
  stepSourcesStatus = "idle",
  stepSourcesError,
  stepSourcesOrigin,
  stepSourcesExhausted = false,
  stepSourcesDropped = [],
  stepNeedsFreshSources = null,
  stepAggregatedText,
  stepAggregateStatus = "idle",
  stepAggregateError,
  stepNeedsSources = false,
  stepInsufficientProducts,
  stepBuildStatus = "idle",
  stepBuildError,
  pendingStep,
  pendingStepOutcome = null,
  stepLineage,

  stepBuiltFromAggregate = false,

  onFetchStepSources,
  onCancelStepSources,
  onAggregateStepSources,
  onAddManualSource,
  onMergeBaseSources,
  onBuildStep,
  onClearStepState,
  onForceStepPreview,
  onAcceptStep,
  onRejectStep,
  onChangeStepAggregatedText,

  isAlternativeNode = false,
  autoUntil,
  altDescription,
  stageOverride,
}) => {
  const productName = stepChainCurrentProductLabel || "";
  const hasSources = stepSources.length > 0;
  // Маркер «нужны свежие источники» делает текущие (часто унаследованные)
  // источники непригодными: ведём ТОЛЬКО к поиску свежих, как при их отсутствии.
  // Прячем наследование/ручную сборку/список/сброс, чтобы не было противоречия
  // «источников не хватает, но вот кнопка Построить шаг».
  const sourcesUsable = hasSources && !stepNeedsFreshSources;
  // Тупиковый/рециклинговый продукт: продолжение замыкает петлю И повторный
  // поиск исчерпан — звать «искать свежие» бессмысленно, честно говорим о тупике.
  const isTerminalRecycle =
    (stepNeedsFreshSources?.reason === "cycle" ||
      stepNeedsFreshSources?.reason === "exists") &&
    stepSourcesExhausted;
  const isBorrowedSources = !!stepSourcesOrigin;
  // Что сервер отбросил из найденного моделью: выдуманные и несуществующие
  // страницы, заглушки «источников нет». Без строки человек видел бы просто
  // «нашлось 2 из 5» и не знал почему.
  const droppedNote =
    stepSourcesDropped.length > 0 ? (
      <div className={styles.warningText} title={stepSourcesDropped.map((d) => `${d.title || d.url}: ${d.reason}`).join("\n")}>
        Сервер проверил найденное и отбросил {stepSourcesDropped.length}{" "}
        {plural(stepSourcesDropped.length, "источник", "источника", "источников")}:{" "}
        {[...new Set(stepSourcesDropped.map((d) => d.reason.replace(/:.*$/, "")))].join("; ")}.
      </div>
    ) : null;
  // Взятое из базы сервера для этого продукта — его собственное, даже если
  // остальной список взят у предка.
  const ownBaseCount = stepSources.filter((s) =>
    isOwnBaseSource(s, productName),
  ).length;
  const sourcesLoading = stepSourcesStatus === "loading";
  const aggregateLoading = stepAggregateStatus === "loading";
  const buildLoading = stepBuildStatus === "loading";
  const hasValidAggregate = !!stepAggregatedText && !stepNeedsSources;
  // Обобщение не нашло, из чего получают продукт (вверх) или что получают из
  // него (вниз): строить не из чего — см. stepFarSideEmpty.
  const aggregateFoundNothing = useMemo(
    () => stepFarSideEmpty(stepAggregatedText ?? "", direction),
    [stepAggregatedText, direction],
  );
  // Основной вариант ведёт только назад по цепочке — к продуктам, которые уже
  // стоят выше (см. stepLoopsBack): это обратная переработка, шаг ляжет со
  // связью рециклинга. Предупреждаем заранее, строить не мешаем.
  // «X → X» — не рециклинг, а тупик: в источниках нет переработки продукта
  // (обобщение по заглушке «источников нет»). Его разбирает EndUseCheck.
  const aggregateLoopsBack = useMemo(
    () =>
      stepLineage?.length
        ? stepLoopsBack(stepAggregatedText ?? "", direction, stepLineage).filter(
            (n) => n.trim().toLowerCase() !== productName.trim().toLowerCase(),
          )
        : [],
    [stepAggregatedText, direction, stepLineage, productName],
  );
  // Клиент показывает причину остановки до запроса на построение.
  const aggregateSufficiency = useMemo(
    () => stepSufficiency(stepAggregatedText ?? ""),
    [stepAggregatedText],
  );
  const evidenceGap = aggregateSufficiency === "unresolved"
    ? "источники не подтверждают производственный шаг. Дополните источники и обобщите заново."
    : null;
  const hasSteps = stepChainStepCount > 0;
  const buildNeedsSources = stepChainStatus === "needs-sources";
  const showPreview =
    !!pendingStep && stepBuildStatus === "succeeded" && !buildNeedsSources;

  // Какой экран мастера показать. Обычно его определяет состояние, но при
  // возврате назад по полосе шагов решает stageOverride: обобщение готово, а
  // человек смотрит источники — состояние иначе утянуло бы его вперёд.
  const showSourcesStage =
    sourcesUsable &&
    !stepNeedsSources &&
    !showPreview &&
    (stageOverride === 2 || (!hasValidAggregate && stageOverride !== 3));
  const showAggregateStage =
    sourcesUsable && hasValidAggregate && !showPreview && stageOverride !== 2;

  // ── Выбор источников для обобщения шага (3.1) ──
  const [excludedUrls, setExcludedUrls] = useState<Set<string>>(new Set());
  const stepSourcesUrlsKey = useMemo(
    () =>
      stepSources
        .map((s) => (s.url || "").trim().toLowerCase())
        .sort()
        .join("|"),
    [stepSources],
  );
  useEffect(() => {
    setExcludedUrls(new Set());
  }, [stepSourcesUrlsKey]);
  const selectedStepSources = useMemo(
    () =>
      stepSources.filter(
        (s) => !excludedUrls.has((s.url || "").trim().toLowerCase()),
      ),
    [stepSources, excludedUrls],
  );
  const toggleSourceSelected = (url: string) => {
    const key = (url || "").trim().toLowerCase();
    setExcludedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // ── Настройки поиска: общие с первым экраном мастера ──
  // Промпт, домены и число источников заданы ДО первого поиска и остаются
  // теми же при «Добрать через модель» — одно состояние на оба экрана.
  const {
    maxItems,
    setMaxItems,
    open: srcPromptOpen,
    setOpen: setSrcPromptOpen,
    manualPrompt: manualSrcPrompt,
    setManualPrompt: setManualSrcPrompt,
    domainsText,
    setDomainsText,
  } = useStepSearchSettings();

  // Промпт поиска по умолчанию — с сервера, когда окно открыто (им сервер и
  // ищет); пока грузится или сервер старее — своя копия.
  const autoSrcPrompt = useStepSourcesPrompt(direction, productName, maxItems, srcPromptOpen);
  const displayedSrcPrompt = manualSrcPrompt ?? autoSrcPrompt;
  const isSrcPromptDirty = manualSrcPrompt !== null;
  const isSrcPromptEmpty = displayedSrcPrompt.trim() === "";

  // ── Aggregate prompt state ──
  // Промпт по умолчанию — с сервера, по направлению: сервер им и обобщает.
  // Загружается, когда окно промпта открыто; без правки обобщение идёт с
  // промптом сервера, даже если загрузить его не удалось.
  const [aggPromptOpen, setAggPromptOpen] = useState(false);
  const [manualAggPrompt, setManualAggPrompt] = useState<string | null>(null);
  const [loadedAggPrompt, setLoadedAggPrompt] = useState<{
    direction: typeof direction;
    text: string;
  } | null>(null);
  const [aggPromptError, setAggPromptError] = useState<string | null>(null);

  const autoAggPrompt =
    loadedAggPrompt?.direction === direction ? loadedAggPrompt.text : null;

  useEffect(() => {
    if (!aggPromptOpen || autoAggPrompt !== null) return;
    let alive = true;
    setAggPromptError(null);
    fetchStepAggregatePrompt(direction)
      .then(({ system, template }) => {
        if (alive) {
          setLoadedAggPrompt({
            direction,
            text: joinStepAggregatePrompt(system, template),
          });
        }
      })
      .catch((e: unknown) => {
        if (alive) {
          setAggPromptError(
            e instanceof Error ? e.message : "Сервер не ответил",
          );
        }
      });
    return () => {
      alive = false;
    };
  }, [aggPromptOpen, autoAggPrompt, direction]);

  const displayedAggPrompt = manualAggPrompt ?? autoAggPrompt ?? "";
  const isAggPromptDirty = manualAggPrompt !== null;
  const isAggPromptEmpty = isAggPromptDirty && displayedAggPrompt.trim() === "";

  // ── Build prompt state ──
  const [buildPromptOpen, setBuildPromptOpen] = useState(false);
  const [manualBuildPrompt, setManualBuildPrompt] = useState<string | null>(
    null,
  );

  const autoBuildPrompt = useMemo(
    () => getDefaultChainSystemPrompt(productName),
    [productName],
  );
  const displayedBuildPrompt = manualBuildPrompt ?? autoBuildPrompt;
  const isBuildPromptDirty = manualBuildPrompt !== null;
  const isBuildPromptEmpty = displayedBuildPrompt.trim() === "";

  // ── Editable alt description (alt node has no Redux-backed aggregated text;
  //    keep a local copy and feed it into the build). ──
  const [editedAltDesc, setEditedAltDesc] = useState(altDescription ?? "");
  useEffect(() => {
    setEditedAltDesc(altDescription ?? "");
  }, [altDescription]);

  // ── AI provider/model ──
  // Выбор общий для всех этапов и живёт вне компонента: выбранная на поиске
  // источников модель остаётся выбранной на обобщении и построении.
  const { config: aiConfig, setProvider, setModel } = useAiConfig();
  const aiProvider = aiConfig.provider || undefined;
  const aiModel = aiConfig.model || undefined;

  const renderAiSelect = () => {
    const models = AI_MODELS[aiConfig.provider] ?? [];
    const hint = models.find((m) => m.value === aiConfig.model)?.hint;
    return (
      <div className={styles.aiConfigBlock}>
        <div className={styles.aiConfigRow}>
          <select
            value={aiConfig.provider}
            onChange={(e) => setProvider(e.target.value)}
            className={styles.aiConfigSelect}
          >
            {AI_PROVIDERS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <select
            value={aiConfig.model}
            onChange={(e) => setModel(e.target.value)}
            className={styles.aiConfigSelect}
          >
            {models.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        {hint && <div className={styles.aiConfigHint}>{hint}</div>}
      </div>
    );
  };

  // ── Handlers with prompt support ──
  // Поиск источников: непригодную для этой стадии модель не отправляем —
  // запрос уйдёт и вернётся пустым. Подменяем пригодной.
  const searchFields = getAiRequestFields({ stage: "search" });

  const handleFetchSources = () => {
    const allowedDomains = parseDomainsInput(domainsText);
    onFetchStepSources?.({
      maxItems,
      customSystemPrompt: isSrcPromptDirty ? displayedSrcPrompt : undefined,
      ...(allowedDomains.length ? { allowedDomains } : {}),
      ...searchFields,
    });
  };

  // Редактор поиска (промпт + домены): стейт общий, поэтому один и тот же
  // элемент рендерится на каждой стадии, где есть «Добрать через модель».
  // Поиск источников идёт минутами — на время ожидания даём его прервать.
  const cancelSearchButton = sourcesLoading ? (
    <button
      type="button"
      onClick={() => onCancelStepSources?.()}
      className={styles.cancelSearchButton}
    >
      Отменить поиск
    </button>
  ) : null;

  // hideToggle — только там, где тумблер уже есть в сводке над источниками.
  // На стадии поиска сводки нет, и без своей надписи редактор стал бы
  // недостижим.
  const renderSearchPromptEditor = (hideToggle = false) => (
    <SearchPromptEditor
      open={srcPromptOpen}
      onToggle={() => setSrcPromptOpen((v) => !v)}
      prompt={displayedSrcPrompt}
      onChangePrompt={setManualSrcPrompt}
      isDirty={isSrcPromptDirty}
      onResetPrompt={() => setManualSrcPrompt(null)}
      isEmpty={isSrcPromptEmpty}
      domainsText={domainsText}
      onChangeDomains={setDomainsText}
      hideToggle={hideToggle}
    />
  );

  const handleAggregate = () => {
    if (isAggPromptDirty) {
      const { system, user } = splitStepAggregatePrompt(displayedAggPrompt);
      onAggregateStepSources?.(
        system,
        user,
        selectedStepSources,
        aiProvider,
        aiModel,
      );
    } else {
      onAggregateStepSources?.(
        undefined,
        undefined,
        selectedStepSources,
        aiProvider,
        aiModel,
      );
    }
  };

  const handleBuild = (customText?: string) => {
    onBuildStep?.(
      customText,
      isBuildPromptDirty ? displayedBuildPrompt : undefined,
      aiProvider,
      aiModel,
    );
  };

  // ── Автопилот (просьба чата, stepAutopilot.ts): экраны — сами ──
  // На каждом экране один ход, как кнопкой: обобщить источники, построить
  // шаг. На превью — остановиться (решает человек) или, в автопилоте,
  // добавить шаг (StepPreviewModal). Ошибка этапа или тупик — итог «не
  // вышло» с причиной: чат скажет её человеку, а не будет крутиться.
  const autoDid = useRef({ aggregate: false, build: false, force: false });
  useEffect(() => {
    if (!autoUntil || !autoStepActive()) return;
    const fail = (error: string) => finishAutoStep({ status: "failed", error });
    if (sourcesLoading) return reportAutoStage("поиск источников");
    if (aggregateLoading) return reportAutoStage("обобщение источников");
    if (buildLoading) return reportAutoStage("построение шага");
    // «Найди источники»: шаг не строим. Источники уже были, а просили
    // интернет — добираем моделью, как «Добрать через модель».
    if (autoUntil === "sources") {
      if (stepSourcesError) return fail(`источники не найдены: ${readableReason(stepSourcesError)}`);
      if (takeAutoWebSearch()) {
        reportAutoStage("поиск источников в интернете");
        return handleFetchSources();
      }
      if (!stepSources.length) return fail("источников не нашлось");
      finishAutoStep({
        status: "sources",
        sourcesCount: stepSources.length,
        sources: stepSources.map((s) => String(s.title || s.url || "").trim()).filter(Boolean).slice(0, 8),
      });
      return;
    }
    if (stepAggregateError) return fail(`обобщение: ${readableReason(stepAggregateError)}`);
    if (autoUntil !== "aggregate" && hasValidAggregate && !showSourcesStage && evidenceGap) {
      finishAutoStep({ status: "needs-evidence", error: evidenceGap });
      return;
    }
    if (stepBuildError) return fail(`построение: ${readableReason(stepBuildError)}`);
    if (showPreview) {
      if (autoUntil === "preview") finishAutoStep({ status: "preview" });
      // Мастер вернулся к уже построенному шагу: обобщение давно есть, и
      // альтернативы по нему уже на графе.
      else if (autoUntil === "aggregate") finishAutoStep({ status: "aggregate" });
      else reportAutoStage("проверка и добавление шага");
      return;
    }
    if (buildNeedsSources) {
      // Источников не хватило на следующий шаг от новых продуктов, но этот
      // построен — как «Построить шаг всё равно».
      if (pendingStep && !autoDid.current.force) {
        autoDid.current.force = true;
        onForceStepPreview?.();
        return;
      }
      return fail("источников не хватило для нового шага — доберите их в мастере");
    }
    if (stepNeedsSources) return fail("обобщению не хватило источников — доберите их в мастере");
    // «Альтернативы»: обобщение есть — по нему на граф встали фиолетовые
    // варианты (Flow, createStepAlternativeNodes), шаг не строим.
    if (autoUntil === "aggregate" && hasValidAggregate && !showSourcesStage) {
      finishAutoStep({ status: "aggregate" });
      return;
    }
    if (showAggregateStage) {
      if (aggregateFoundNothing) {
        return fail(direction === "down" ? "в источниках не нашлось, что делают из продукта" : "в источниках не нашлось, из чего его делают");
      }
      if (!autoDid.current.build && !stepBuiltFromAggregate) {
        autoDid.current.build = true;
        handleBuild();
      }
      return;
    }
    if (showSourcesStage && !autoDid.current.aggregate && selectedStepSources.length) {
      autoDid.current.aggregate = true;
      handleAggregate();
    }
  });

  // ── Alternative node: simplified flow ──
  if (isAlternativeNode) {
    return (
      <div className={styles.formGroup}>
        <div className={styles.sourcesTitle}>
          Альтернатива для: <b>{productName || "—"}</b>
        </div>

        <div className={styles.formGroup}>
          <label className={styles.formLabel}>Описание альтернативы:</label>
          <MarkdownEditor
            value={editedAltDesc}
            onChange={setEditedAltDesc}
          />
        </div>

        {/* Build prompt editor */}
        <button
          type="button"
          onClick={() => setBuildPromptOpen((v) => !v)}
          className={styles.promptToggle}
        >
          {buildPromptOpen
            ? "Скрыть промпт построения"
            : "Редактировать промпт построения"}
        </button>

        {buildPromptOpen && (
          <div className={styles.promptEditor}>
            {renderAiSelect()}
            <label className={styles.promptLabel}>
              Системный промпт построения шага:
            </label>
            <textarea
              value={displayedBuildPrompt}
              onChange={(e) => setManualBuildPrompt(e.target.value)}
              className={styles.promptTextarea}
              rows={12}
            />
            {isBuildPromptDirty && (
              <button
                type="button"
                className={styles.promptResetBtn}
                onClick={() => setManualBuildPrompt(null)}
              >
                Сбросить промпт
              </button>
            )}
            {isBuildPromptEmpty && (
              <div className={styles.errorText}>
                Промпт не может быть пустым
              </div>
            )}
          </div>
        )}

        {buildLoading && (
          <div className={styles.tabLoader}>
            <div className={styles.tabSpinner} />
            <span>Построение альтернативы...</span>
          </div>
        )}
        <button
          type="button"
          onClick={() => handleBuild(editedAltDesc)}
          disabled={buildLoading || isBuildPromptEmpty}
          className={`${styles.findSourcesButton} ${styles.primaryButton}`}
        >
          {buildLoading
            ? "Построение..."
            : isBuildPromptDirty
              ? "Построить альтернативу (свой промпт)"
              : "Построить альтернативу"}
        </button>

        {stepBuildError && (
          <div className={styles.errorText}>
            Ошибка: {readableReason(stepBuildError)}
          </div>
        )}

        {buildNeedsSources &&
          stepChainInsufficientProducts &&
          stepChainInsufficientProducts.length > 0 && (
            <div className={styles.warningText}>
              Нужны дополнительные источники
              {` для: ${stepChainInsufficientProducts.join(", ")}`}. Откройте
              панель этих продуктов и выполните поиск источников.
            </div>
          )}

        {stepChainError && (
          <div className={styles.errorText}>
            Ошибка: {readableReason(stepChainError)}
          </div>
        )}

        {showPreview && pendingStep && (
          <StepPreviewModal
            step={pendingStep}
            anchorProductName={productName}
            stepNumber={stepChainStepCount + 1}
            direction={direction}
            outcome={pendingStepOutcome}
            onAccept={(filteredStep) => onAcceptStep?.(undefined, filteredStep)}
            // Перестроение — тем же путём, что и кнопка построения: с текущим
            // промптом и выбранными провайдером/моделью (onRetryStep без
            // аргументов терял выбор модели — запрос уходил на дефолтную).
            onRetry={() => handleBuild(editedAltDesc)}
            onReject={() => onRejectStep?.()}
          />
        )}
      </div>
    );
  }

  // ── Regular product node: standard flow ──
  return (
    <div className={`${styles.formGroup} ${wiz.stageStack}`}>
      {/* На экране источников продукт назван в сводке — здесь он был бы
          второй раз подряд. На остальных стадиях сводки нет. */}
      {/* Продукт назван в сводке над источниками и в заголовке окна на
          превью — здесь он был бы второй раз подряд. */}
      {!showSourcesStage && !showAggregateStage && !showPreview && (
          <div className={styles.sourcesTitle}>
            Текущий продукт: <b>{productName || "—"}</b>
          </div>
        )}

      {/* Маркер с build родителя: этому продукту нужны свежие источники */}
      {stepNeedsFreshSources && (
        <div className={styles.warningText}>
          {stepNeedsFreshSources.reason === "exists" ? (
            <>
              Шаг от «{productName}» по текущим источникам уже есть на графе
              {stepNeedsFreshSources.transformation
                ? ` — «${stepNeedsFreshSources.transformation}»`
                : ""}
              {stepNeedsFreshSources.loopOn &&
              stepNeedsFreshSources.loopOn.length > 0
                ? ` с «${stepNeedsFreshSources.loopOn.join("», «")}»`
                : ""}
              ; новых связей не добавлено.{" "}
              {isTerminalRecycle
                ? "Стройте цепочку в другом направлении или поищите другие источники."
                : "Найдите свежие источники, чтобы продолжить в новом направлении."}
            </>
          ) : stepNeedsFreshSources.reason === "cycle" ? (
            isTerminalRecycle ? (
              <>
                По текущим источникам новый передел для «{productName}» не
                найден — шаг лишь возвращается
                {stepNeedsFreshSources.loopOn &&
                stepNeedsFreshSources.loopOn.length > 0
                  ? ` к «${stepNeedsFreshSources.loopOn.join(", ")}»`
                  : " к уже существующему продукту"}
                . Поищите источники о том, что производят ИЗ «{productName}»,
                либо стройте цепочку в другом направлении.
              </>
            ) : (
              <>
                Следующий шаг от «{productName}» по текущим источникам только
                замкнул бы петлю
                {stepNeedsFreshSources.loopOn &&
                stepNeedsFreshSources.loopOn.length > 0
                  ? ` на «${stepNeedsFreshSources.loopOn.join(", ")}»`
                  : ""}{" "}
                — соединение не создано. Найдите свежие источники, чтобы
                продолжить в новом направлении.
              </>
            )
          ) : stepNeedsFreshSources.reason === "alternative" ? (
            <>
              Это первый продукт альтернативы. Источники основного пути не
              унаследованы намеренно — чтобы альтернатива не свелась к основному
              маршруту, найдите свежие источники именно для «{productName}».
            </>
          ) : stepNeedsFreshSources.reason === "manual" ? (
            <>
              Продукт «{productName}» добавлен вручную, поэтому источники «
              {stepNeedsFreshSources.fromProduct}» ему не унаследованы: они о
              нём ничего не говорят. Найдите свежие источники именно для этого
              продукта — по ним и пойдёт обобщение следующего шага.
            </>
          ) : (
            <>
              По результатам построения шага от «
              {stepNeedsFreshSources.fromProduct}» источников для «{productName}»
              не хватает — найдите свежие источники.
            </>
          )}
        </div>
      )}

      {/* Stage 1: поиск источников — когда их нет ИЛИ нужны свежие (маркер) */}
      {!sourcesUsable && (
        <>
          {stepSourcesExhausted && !isTerminalRecycle && (
            <div className={styles.warningText}>
              Источники для «{productName}» закончились — поиск не дал
              результатов. Можно попробовать ещё раз, изменить промпт поиска или
              строить шаг в другом направлении.
            </div>
          )}
          {droppedNote}
          {stepSourcesExhausted && !isTerminalRecycle && direction === "down" && (
            <EndUseCheck productName={productName} onUseSources={onMergeBaseSources} />
          )}
          <div className={styles.maxItemsRow}>
            <label className={styles.formLabel}>Количество источников:</label>
            <input
              type="number"
              min={2}
              max={5}
              value={maxItems}
              onChange={(e) =>
                setMaxItems(
                  Math.min(5, Math.max(2, Number(e.target.value) || 2)),
                )
              }
              className={styles.maxItemsInput}
            />
          </div>

          {/* Редактор поиска: промпт + белый список доменов (3.3) */}
          {renderSearchPromptEditor()}

          {sourcesLoading && (
            <div className={styles.tabLoader}>
              <div className={styles.tabSpinner} />
              <span>
                Поиск источников для «{productName}»… Может занять несколько
                минут — не перезагружайте страницу.
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={handleFetchSources}
            disabled={sourcesLoading || isSrcPromptEmpty}
            className={styles.findSourcesButton}
          >
            {sourcesLoading
              ? "Поиск..."
              : isSrcPromptDirty
                ? "Найти источники (свой промпт)"
                : isTerminalRecycle
                  ? "Всё равно искать источники заново"
                  : stepNeedsFreshSources
                    ? "Найти свежие источники"
                    : "Найти источники (шаг)"}
          </button>
          {cancelSearchButton}
          {stepSourcesError && (
            <div className={styles.errorText}>
              Ошибка: {readableReason(stepSourcesError)}
            </div>
          )}

          {/* Ручное добавление источников доступно и ДО поиска (3.2). */}
          <AddSourceForm onAdd={onAddManualSource} />
        </>
      )}

      {/* ── Экран 2 мастера: найденные источники и отбор для обобщения ──
          Список, поле фильтра и ручное добавление собраны в отдельной
          карточке; здесь остаются действия над ней. */}
      {showSourcesStage && (
        <>
          <div className={wiz.summary}>
            <span className={wiz.summaryCell}>
              <span className={wiz.summaryIcon}>
                <FlaskIcon size={20} />
              </span>
              <span>
                <span className={wiz.summaryCap}>Текущий продукт</span>
                <span className={wiz.summaryValue}>{productName || "—"}</span>
              </span>
            </span>
            <span className={wiz.summaryCell}>
              <span className={wiz.summaryIcon}>
                {direction === "up" ? (
                  <ArrowUpIcon size={20} />
                ) : (
                  <ArrowDownIcon size={20} />
                )}
              </span>
              <span>
                <span className={wiz.summaryCap}>Направление</span>
                <span className={wiz.summaryValue}>
                  {direction === "up" ? "Построить вверх" : "Построить вниз"}
                </span>
                <span className={wiz.summaryHint}>
                  {direction === "up"
                    ? "Найти, из чего производится"
                    : "Найти, что получается"}
                </span>
              </span>
            </span>
            <button
              type="button"
              className={wiz.summaryAction}
              onClick={() => setSrcPromptOpen((v) => !v)}
            >
              <PencilIcon size={15} />
              {srcPromptOpen ? "Скрыть промпт поиска" : "Редактировать промпт поиска"}
            </button>
          </div>

          {droppedNote}
          <StepSourcesList
            sources={stepSources}
            excluded={excludedUrls}
            onToggle={toggleSourceSelected}
            onAddManualSource={onAddManualSource}
            disabled={aggregateLoading}
            rightAction={
              <button
                type="button"
                onClick={handleFetchSources}
                disabled={sourcesLoading || aggregateLoading || isSrcPromptEmpty}
                className={wiz.secondary}
                // Найденное ДОБАВЛЯЕТСЯ к списку, а не заменяет его: к PDF из
                // базы и прошлым находкам модель добирает новые.
                title="Найти ещё источники через модель и добавить их к списку"
              >
                <SearchIcon size={17} />
                {sourcesLoading ? "Ищем…" : "Добрать через модель"}
              </button>
            }
          />
          {cancelSearchButton}

          {isBorrowedSources && (
            <div className={styles.warningText}>
              Источники взяты у «{stepSourcesOrigin}»
              {ownBaseCount > 0
                ? `; к ним добавлены из базы для «${productName}»: ${ownBaseCount}.`
                : "."}
            </div>
          )}
          {stepSourcesExhausted && (
            <div className={styles.warningText}>
              Источники закончились — повторный поиск не дал новых сверх уже
              найденных.
            </div>
          )}

          {/* Промпт обобщения — реже нужен, чем поисковый, поэтому не в
              сводке, а отдельной строкой над кнопкой. */}
          <button
            type="button"
            onClick={() => setAggPromptOpen((v) => !v)}
            className={`${wiz.promptButton} ${aggPromptOpen ? wiz.promptButtonOpen : ""}`}
            aria-expanded={aggPromptOpen}
          >
            <PencilIcon size={15} />
            {aggPromptOpen
              ? "Скрыть промпт обобщения"
              : "Редактировать промпт обобщения"}
          </button>

          {aggPromptOpen && (
            <div className={styles.promptEditor}>
              {renderAiSelect()}
              <label className={styles.promptLabel}>
                Системный + пользовательский промпт обобщения:
              </label>
              <textarea
                value={displayedAggPrompt}
                onChange={(e) => setManualAggPrompt(e.target.value)}
                className={styles.promptTextarea}
                rows={12}
                disabled={!isAggPromptDirty && autoAggPrompt === null}
                placeholder={
                  aggPromptError ? "" : "Загружаю промпт с сервера…"
                }
              />
              {!isAggPromptDirty && aggPromptError && (
                <div className={styles.errorText}>
                  Не удалось загрузить промпт: {readableReason(aggPromptError)}.
                  Обобщение всё равно пойдёт с промптом сервера.
                </div>
              )}
              {isAggPromptDirty && (
                <button
                  type="button"
                  className={styles.promptResetBtn}
                  onClick={() => setManualAggPrompt(null)}
                >
                  Сбросить промпт
                </button>
              )}
              {isAggPromptEmpty && (
                <div className={styles.errorText}>
                  Промпт не может быть пустым
                </div>
              )}
            </div>
          )}

          {srcPromptOpen && renderSearchPromptEditor(true)}

          {stepAggregateError && (
            <div className={wiz.error}>
              Ошибка: {readableReason(stepAggregateError)}
            </div>
          )}

          <div className={wiz.footer}>
            <button
              type="button"
              onClick={onClearStepState}
              disabled={sourcesLoading || aggregateLoading}
              className={wiz.secondary}
            >
              Начать заново
            </button>
            <button
              type="button"
              onClick={handleAggregate}
              disabled={
                aggregateLoading ||
                selectedStepSources.length < 1 ||
                isAggPromptEmpty
              }
              className={`${wiz.primary} ${aggregateLoading ? wiz.primaryBusy : ""}`}
            >
              {aggregateLoading ? (
                <>
                  <span className={wiz.spinner} aria-hidden="true" />
                  Обобщаем…
                </>
              ) : (
                <>
                  Обобщить источники
                  <ArrowDownIcon size={17} className={wiz.arrowRight} />
                </>
              )}
            </button>
          </div>
        </>
      )}

      {/* Stage: needs more sources */}
      {stepNeedsSources && (
        <>
          {stepInsufficientProducts && stepInsufficientProducts.length > 0 ? (
            <div className={styles.warningText}>
              Источников для «{stepInsufficientProducts.join(", ")}» не хватило,
              чтобы построить новый шаг — нужно добрать свежие источники (кнопка
              ниже).
            </div>
          ) : (
            <div className={styles.warningText}>
              Модель не собрала шаг из текущих источников и не указала, каким
              продуктам их не хватает.{" "}
              {stepSourcesExhausted
                ? "Новых источников найти не удалось — попробуйте изменить промпт обобщения или строить в другом направлении."
                : "Попробуйте добор источников или измените промпт обобщения."}
            </div>
          )}
          {/* Стадия 1 (!sourcesUsable) может рендериться параллельно — не дублируем редактор. */}
          {sourcesUsable && renderSearchPromptEditor()}
          <button
            type="button"
            onClick={handleFetchSources}
            disabled={sourcesLoading || isSrcPromptEmpty}
            className={styles.findSourcesButton}
          >
            {sourcesLoading
              ? "Поиск..."
              : isSrcPromptDirty
                ? `Добрать источники для «${productName}» через модель (свой промпт)`
                : `Добрать источники для «${productName}» через модель`}
          </button>
          {cancelSearchButton}
        </>
      )}

      {/* Stage: aggregated ready → build. Скрыт, когда шаг уже построен:
          превью занимает тот же экран, и обобщение под ним только уводило бы
          внимание. */}
      {showAggregateStage && (
        <>
          <div className={wiz.summary}>
            <span className={wiz.summaryCell}>
              <span className={wiz.summaryIcon}>
                <FlaskIcon size={20} />
              </span>
              <span>
                <span className={wiz.summaryCap}>Текущий продукт</span>
                <span className={wiz.summaryValue}>{productName || "—"}</span>
              </span>
            </span>
            <span className={wiz.summaryCell}>
              <span className={wiz.summaryIcon}>
                <DatabaseIcon size={20} />
              </span>
              <span>
                <span className={wiz.summaryCap}>Обобщено источников</span>
                <span className={wiz.summaryValue}>
                  {selectedStepSources.length} из {stepSources.length}
                </span>
              </span>
            </span>
            <button
              type="button"
              className={wiz.summaryAction}
              onClick={() => setBuildPromptOpen((v) => !v)}
            >
              <PencilIcon size={15} />
              {buildPromptOpen
                ? "Скрыть промпт построения"
                : "Редактировать промпт построения"}
              {isBuildPromptDirty && " (изменён)"}
            </button>
          </div>

          {/* Текст обобщения — то, из чего будет построен шаг. Правится здесь
              же: шаг соберётся именно по нему, и заметить неточность проще
              до построения, чем разбирать её потом в превью. */}
          <div className={wiz.aggregate}>
            <div className={wiz.aggregateHead}>
              <span className={wiz.sourcesHeadIcon}>
                <BookIcon size={20} />
              </span>
              <span className={wiz.sourcesHeadText}>
                <span className={wiz.sourcesTitle}>Обобщённое описание шага</span>
                <span className={wiz.sourcesHint}>
                  Из этого текста соберётся шаг — можно поправить
                </span>
              </span>
            </div>
            <div className={wiz.aggregateBody}>
              <MarkdownEditor
                value={stepAggregatedText ?? ""}
                onChange={onChangeStepAggregatedText}
              />
            </div>
          </div>

          {buildPromptOpen && (
            <div className={styles.promptEditor}>
              {renderAiSelect()}
              <label className={styles.promptLabel}>
                Системный промпт построения шага:
              </label>
              <textarea
                value={displayedBuildPrompt}
                onChange={(e) => setManualBuildPrompt(e.target.value)}
                className={styles.promptTextarea}
                rows={12}
              />
              {isBuildPromptDirty && (
                <button
                  type="button"
                  className={styles.promptResetBtn}
                  onClick={() => setManualBuildPrompt(null)}
                >
                  Сбросить промпт
                </button>
              )}
              {isBuildPromptEmpty && (
                <div className={styles.errorText}>
                  Промпт не может быть пустым
                </div>
              )}
            </div>
          )}

          {/* Шаг из этого текста уже построен: повторное построение дало бы
              тот же результат, и честнее сказать это, чем оставить кнопку,
              которая ничего не меняет. */}
          {stepBuiltFromAggregate && (
            <div className={styles.warningText}>
              Шаг из этого обобщения уже построен. Чтобы построить ещё раз —
              обобщите заново.
            </div>
          )}

          {evidenceGap && <div className={styles.warningText}>{evidenceGap}</div>}
          {aggregateSufficiency === "partial" && !aggregateFoundNothing && (
            <div className={styles.warningText}>
              Состав шага подтверждён частично. На граф попадут продукты, перечисленные в обобщении.
            </div>
          )}

          {aggregateFoundNothing && !evidenceGap && (
            <div className={styles.warningText}>
              {direction === "up"
                ? `Обобщение не нашло в источниках, из чего получают «${productName}»: «Из чего производят» пусто. По такому тексту шаг не строим — сырьё пришлось бы придумывать. Вернитесь к источникам, доберите их через модель и обобщите заново — или впишите сырьё в текст выше.`
                : `Обобщение не нашло в источниках, что получают из «${productName}»: «Что производят» пусто. По такому тексту шаг не строим — продукты пришлось бы придумывать. Вернитесь к источникам, доберите их через модель и обобщите заново, впишите продукты в текст выше — или проверьте ниже, что из него делают.`}
            </div>
          )}

          {aggregateLoopsBack.length > 0 && (
            <div className={wiz.recycleNote}>
              {`Основной путь ведёт к «${aggregateLoopsBack.join("», «")}», а ${aggregateLoopsBack.length > 1 ? "они уже стоят" : "он уже стоит"} в цепочке ${direction === "up" ? "ниже" : "выше"} «${productName}» — это обратная переработка (рециклинг). Шаг ляжет преобразованием со связью назад, пунктиром; цепочка от неё дальше не пойдёт. Нужно новое направление — постройте альтернативу или доберите источники.`}
            </div>
          )}

          {stepBuildError && (
            <div className={wiz.error}>
              Ошибка: {readableReason(stepBuildError)}
            </div>
          )}
          {/* Тупик вниз — построение не нашло продолжения или обобщение не
              нашло, что получают из продукта (так бывает, когда поиск принёс
              источники не о нём): проверить, конечный ли это продукт. */}
          {direction === "down" &&
            (aggregateFoundNothing || (stepBuildError && NO_CONTINUATION.test(stepBuildError))) && (
              <EndUseCheck productName={productName} onUseSources={onMergeBaseSources} />
            )}

          <div className={wiz.footer}>
            <span className={wiz.footerLeft}>
              <button
                type="button"
                onClick={handleAggregate}
                disabled={
                  aggregateLoading ||
                  buildLoading ||
                  selectedStepSources.length < 1
                }
                className={wiz.secondary}
                title="Собрать описание шага из источников заново"
              >
                {aggregateLoading ? "Обобщаем…" : "Обобщить заново"}
              </button>
            </span>
            <button
              type="button"
              onClick={() => handleBuild()}
              disabled={
                buildLoading ||
                isBuildPromptEmpty ||
                stepBuiltFromAggregate ||
                aggregateFoundNothing ||
                !!evidenceGap
              }
              className={`${wiz.primary} ${buildLoading ? wiz.primaryBusy : ""}`}
            >
              {buildLoading ? (
                <>
                  <span className={wiz.spinner} aria-hidden="true" />
                  Строим шаг…
                </>
              ) : (
                <>
                  Построить шаг
                  <ArrowDownIcon size={17} className={wiz.arrowRight} />
                </>
              )}
            </button>
          </div>
        </>
      )}

      {/* Build returned "insufficient sources" for new products */}
      {buildNeedsSources &&
        stepChainInsufficientProducts &&
        stepChainInsufficientProducts.length > 0 && (
          <>
            <div className={styles.warningText}>
              Источников не хватило для нового шага
              {` (${stepChainInsufficientProducts.join(", ")})`}. Добери свежие
              источники — либо, если это конечный продукт, построй шаг всё равно.
            </div>
            <button
              type="button"
              onClick={handleFetchSources}
              disabled={sourcesLoading}
              className={styles.findSourcesButton}
            >
              {sourcesLoading
                ? "Поиск..."
                : `Найти свежие источники для «${productName}»`}
            </button>
            {cancelSearchButton}
            {pendingStep && (
              <button
                type="button"
                onClick={() => onForceStepPreview?.()}
                className={styles.findSourcesButton}
                style={{ marginTop: 4 }}
              >
                Построить шаг всё равно
              </button>
            )}
          </>
        )}

      {/* Списка источников на этом экране нет: из чего собран текст, сказано
          счётчиком в сводке, а сам список — на предыдущем шаге, куда ведёт
          номер «2» в полосе. Сброс всего шага живёт там же. */}

      {/* Откат последнего шага — действие над уже построенным, а не часть
          мастера: стоит особняком и оформлено как второстепенная кнопка, а не
          как шаг вперёд. */}
      {hasSteps && (
        <div className={wiz.undoRow}>
          <button type="button" onClick={onUndoStep} className={wiz.secondary}>
            <ArrowUpIcon size={17} className={wiz.arrowBack} />
            Отменить последний шаг
          </button>
          <span className={wiz.undoNote}>
            Построено шагов: {stepChainStepCount}
          </span>
        </div>
      )}

      {stepChainError && (
        <div className={wiz.error}>
          Ошибка: {readableReason(stepChainError)}
        </div>
      )}

      {showPreview && pendingStep && (
        <StepPreviewModal
          step={pendingStep}
          anchorProductName={productName}
          stepNumber={stepChainStepCount + 1}
          direction={direction}
          // Третий экран того же окна, а не модалка поверх него: заголовок и
          // полосу шагов даёт окно построения.
          inline
          outcome={pendingStepOutcome}
          sufficiency={aggregateSufficiency}
          autoAccept={autoUntil === "add"}
          onAccept={async (filteredStep) => {
            const accepted = await onAcceptStep?.(undefined, filteredStep);
            if (accepted === false && autoUntil && autoStepActive()) {
              finishAutoStep({ status: "failed", error: "Не удалось применить шаг. Проверьте изменения графа." });
            } else if (autoUntil && autoStepActive()) {
              finishAutoStep({ status: "added", partial: aggregateSufficiency === "partial" });
            }
            return accepted;
          }}
          // Перестроение тем же путём, что и «Построить шаг»: с текущим
          // промптом и выбранными провайдером/моделью.
          onRetry={() => handleBuild()}
          onReject={() => onRejectStep?.()}
        />
      )}
    </div>
  );
};
