import { useEffect, useMemo, useRef, useState, type FC } from "react";
import type { BuildDirection, TechnologySource } from "../../store/types";
import type { DirectionTabProps, FlowPanelProps } from "./types";
import { StepByStepContent } from "./StepByStepContent";
import { MarkdownEditor } from "../markdown-editor";
import { getDefaultChainSystemPrompt } from "../../prompts/chainPrompt";
import { getDefaultAggregateFullPrompt, splitAggregatePrompt } from "../../prompts/aggregatePrompt";
import { getDefaultSourcesPrompt } from "../../prompts/sourcesPrompt";
import { AddSourceForm } from "./AddSourceForm";
import { useStepSourcesPrompt } from "./useStepSourcesPrompt";
import { SearchPromptEditor } from "./SearchPromptEditor";
import { parseDomainsInput } from "../../utils/parseDomains";
import { getAiRequestFields } from "../../hooks/useAiConfig";
import { StepWizardSteps, type WizardStep } from "./StepWizardSteps";
import { StepSearchSettingsProvider } from "./StepSearchSettingsProvider";
import { useStepSearchSettings } from "./stepSearchSettings";
import { useBaseSources } from "./useBaseSources";
import { sourceHref } from "../../store/api/local-sources-api";
import { sourceUrlKey } from "../../utils/sourceUrl";
import { isLocalSource, sourceLinkText } from "../../utils/sourceOrigin";
import { plural } from "../../utils/plural";
import { normalizeProductName } from "../../utils/normalizeProductName";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  FlaskIcon,
  HelpIcon,
  PencilIcon,
} from "../icons";

import {
  lastBuildDirection,
  setLastBuildDirection,
  takeForcedBuildDirection,
} from "./buildDirection";
import {
  attachAutoHost,
  autoStepActive,
  finishAutoStep,
  reportAutoStage,
  takeAutoWebSearch,
  type AutoStepUntil,
} from "./stepAutopilot";
import styles from "./FlowPanel.module.css";
import wiz from "./StepWizard.module.css";
import { AiModelSelect } from "../ai-model-select";
import { NodeCard } from "./NodeCard";
import { readableReason } from "../../store/middleware/failureText";

// ─────────────────────────────────────────────────
// DirectionContent — reusable block for "down" / "up" tab
// ─────────────────────────────────────────────────
const DirectionContent: FC<DirectionTabProps> = ({
  direction,

  onFindSources,
  sourcesLoading,
  sourcesError,
  sources,

  onAggregateSources,
  aggregateLoading,
  aggregateError,
  hasAggregated,
  aggregatedDescription,
  onChangeAggregatedDescription,
  onChangeStepAggregatedText,
  onAddManualSource,

  productName,

  chainLoading,
  chainError,
  chainReady,
  chainUiEnabled,
  isActiveChainRoot,
  canInitChainHere,
  initChainLabel,
  onInitChain,

  queueLen,
  chainPid,
  onExpandNext,

  isBuildContext,
  stageOverride,
  autoUntil,
  stepChainStatus,
  stepChainError,
  stepChainStepCount,
  stepChainCurrentProductLabel,
  stepChainInsufficientProducts,
  onUndoStep,

  // step v2
  stepSources,
  stepSourcesStatus,
  stepSourcesError,
  stepSourcesOrigin,
  stepSourcesExhausted,
  stepNeedsFreshSources,
  stepAggregatedText,
  stepAggregateStatus,
  stepAggregateError,
  stepNeedsSources,
  stepInsufficientProducts,
  stepBuildResult,
  stepBuildStatus,
  stepBuildError,
  stepBuiltFromAggregate,
  pendingStep,
  pendingStepOutcome,
  stepLineage,
  onFetchStepSources,
  onCancelStepSources,
  onAggregateStepSources,
  onBuildStep,
  onClearStepState,
  onForceStepPreview,
  onAcceptStep,
  onRejectStep,

  isAlternativeNode,
  altDescription,
}) => {
  const hasSources = Array.isArray(sources) && sources.length > 0;

  // ── Выбор источников для обобщения (3.1): чекбоксы, по умолчанию все ──
  const [excludedUrls, setExcludedUrls] = useState<Set<string>>(new Set());
  // Сбрасываем выбор, когда реально меняется НАБОР источников (а не ссылка на массив).
  const sourcesUrlsKey = useMemo(
    () =>
      sources
        .map((s) => (s.url || "").trim().toLowerCase())
        .sort()
        .join("|"),
    [sources],
  );
  useEffect(() => {
    setExcludedUrls(new Set());
  }, [sourcesUrlsKey]);
  const selectedSources = useMemo(
    () =>
      sources.filter(
        (s) => !excludedUrls.has((s.url || "").trim().toLowerCase()),
      ),
    [sources, excludedUrls],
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

  // ── sources prompt + maxItems editor state ──
  const [maxItems, setMaxItems] = useState(5);
  const [sourcesPromptOpen, setSourcesPromptOpen] = useState(false);
  const [manualSourcesPrompt, setManualSourcesPrompt] = useState<string | null>(null);

  // ── белый список доменов поиска (3.3) ──
  const [domainsText, setDomainsText] = useState("");

  const autoSourcesPrompt = useMemo(
    () => getDefaultSourcesPrompt(direction, productName || "", maxItems),
    [direction, productName, maxItems],
  );
  const displayedSourcesPrompt = manualSourcesPrompt ?? autoSourcesPrompt;
  const isSourcesPromptDirty = manualSourcesPrompt !== null;
  const isSourcesPromptEmpty = displayedSourcesPrompt.trim() === "";

  const handleFindSourcesClick = () => {
    const allowedDomains = parseDomainsInput(domainsText);
    onFindSources?.({
      maxItems,
      customSystemPrompt: isSourcesPromptDirty ? displayedSourcesPrompt : undefined,
      ...(allowedDomains.length ? { allowedDomains } : {}),
    });
  };

  // ── chain prompt editor state ──
  const [chainPromptOpen, setChainPromptOpen] = useState(false);
  const [manualChainPrompt, setManualChainPrompt] = useState<string | null>(null);

  const autoChainPrompt = useMemo(
    () => getDefaultChainSystemPrompt(productName || ""),
    [productName],
  );
  const displayedChainPrompt = manualChainPrompt ?? autoChainPrompt;
  const isChainPromptDirty = manualChainPrompt !== null;
  const isChainPromptEmpty = displayedChainPrompt.trim() === "";

  // ── aggregate prompt editor state ──
  const [aggPromptOpen, setAggPromptOpen] = useState(false);
  const [manualAggPrompt, setManualAggPrompt] = useState<string | null>(null);

  const autoAggPrompt = useMemo(
    () => getDefaultAggregateFullPrompt(direction, productName),
    [direction, productName],
  );
  const displayedAggPrompt = manualAggPrompt ?? autoAggPrompt;
  const isAggPromptDirty = manualAggPrompt !== null;
  const isAggPromptEmpty = displayedAggPrompt.trim() === "";

  const queueHasWork = !!queueLen && queueLen > 0;
  const canQueue =
    !!chainReady &&
    !!chainUiEnabled &&
    !!isActiveChainRoot &&
    !!onExpandNext &&
    queueHasWork &&
    !chainLoading;

  const isLoading = sourcesLoading || aggregateLoading || chainLoading;

  return (
    <>
      {/* ── Step-by-step v2 flow (dedicated /step/* routes) ──
          Режим один — по шагам. Выбор между ним и «всей цепочкой» убран:
          мастер устроен вокруг шагов, и второй режим оставался развилкой,
          которая никуда не вела. */}
      {isBuildContext && (
        <StepByStepContent
          direction={direction}
          stepChainStatus={stepChainStatus}
          stepChainError={stepChainError}
          stepChainStepCount={stepChainStepCount}
          stepChainCurrentProductLabel={stepChainCurrentProductLabel}
          stepChainInsufficientProducts={stepChainInsufficientProducts}
          onUndoStep={onUndoStep}
          stepSources={stepSources}
          stepSourcesStatus={stepSourcesStatus}
          stepSourcesError={stepSourcesError}
          stepSourcesOrigin={stepSourcesOrigin}
          stepSourcesExhausted={stepSourcesExhausted}
          stepNeedsFreshSources={stepNeedsFreshSources}
          stepAggregatedText={stepAggregatedText}
          stepAggregateStatus={stepAggregateStatus}
          stepAggregateError={stepAggregateError}
          stepNeedsSources={stepNeedsSources}
          stepInsufficientProducts={stepInsufficientProducts}
          stepBuildResult={stepBuildResult}
          stepBuildStatus={stepBuildStatus}
          stepBuildError={stepBuildError}
          stepBuiltFromAggregate={stepBuiltFromAggregate}
          stageOverride={stageOverride}
          pendingStep={pendingStep}
          pendingStepOutcome={pendingStepOutcome}
          stepLineage={stepLineage}
          onFetchStepSources={onFetchStepSources}
          onCancelStepSources={onCancelStepSources}
          onAggregateStepSources={onAggregateStepSources}
          onAddManualSource={onAddManualSource}
          onBuildStep={onBuildStep}
          onClearStepState={onClearStepState}
          onForceStepPreview={onForceStepPreview}
          onAcceptStep={onAcceptStep}
          onRejectStep={onRejectStep}
          onChangeStepAggregatedText={onChangeStepAggregatedText}
          isAlternativeNode={isAlternativeNode}
          altDescription={altDescription}
          autoUntil={autoUntil}
        />
      )}

      {/* ── Карточный режим: тот же блок обслуживает вкладку карточки, где
             построения нет вовсе. В построении он больше не появляется —
             режим «вся цепочка» убран. ── */}
      {!isBuildContext && (
      <>
      {isLoading && (
        <div className={styles.tabLoader}>
          <div className={styles.tabSpinner} />
          <span>
            {sourcesLoading
              ? "Поиск источников..."
              : aggregateLoading
                ? "Обобщение источников..."
                : "Построение chain..."}
          </span>
        </div>
      )}

      {/* aggregated description — markdown render + edit */}
      {hasAggregated && aggregatedDescription && (
        <div className={styles.formGroup}>
          <label className={styles.formLabel}>Обобщённое описание:</label>
          <MarkdownEditor
            value={aggregatedDescription ?? ""}
            onChange={(v) =>
              onChangeAggregatedDescription?.({
                target: { value: v },
              } as React.ChangeEvent<HTMLTextAreaElement>)
            }
          />
        </div>
      )}

      {/* 1) нет источников -> поиск */}
      {!hasSources && (
        <div className={styles.formGroup}>
          {/* maxItems stepper */}
          <div className={styles.maxItemsRow}>
            <label className={styles.formLabel}>Количество источников:</label>
            <input
              type="number"
              min={2}
              max={5}
              value={maxItems}
              onChange={(e) =>
                setMaxItems(Math.min(5, Math.max(2, Number(e.target.value) || 2)))
              }
              className={styles.maxItemsInput}
            />
          </div>

          {/* редактор поиска: промпт + белый список доменов (3.3) */}
          <SearchPromptEditor
            open={sourcesPromptOpen}
            onToggle={() => setSourcesPromptOpen((v) => !v)}
            prompt={displayedSourcesPrompt}
            onChangePrompt={setManualSourcesPrompt}
            isDirty={isSourcesPromptDirty}
            onResetPrompt={() => setManualSourcesPrompt(null)}
            isEmpty={isSourcesPromptEmpty}
            domainsText={domainsText}
            onChangeDomains={setDomainsText}
          />

          <button
            type="button"
            onClick={handleFindSourcesClick}
            disabled={sourcesLoading || aggregateLoading || isSourcesPromptEmpty}
            className={styles.findSourcesButton}
          >
            {sourcesLoading
              ? "Поиск источников..."
              : isSourcesPromptDirty
                ? "Поиск источников (свой промпт)"
                : "Поиск источников"}
          </button>

          {sourcesError && (
            <div className={styles.errorText}>
              Ошибка: {readableReason(sourcesError)}
            </div>
          )}

          {/* Ручное добавление источников доступно и ДО поиска (3.2). */}
          <AddSourceForm onAdd={onAddManualSource} />
        </div>
      )}

      {/* 2) источники есть, не обобщены */}
      {hasSources && !hasAggregated && (
        <div className={styles.formGroup}>
          <div className={styles.sourcesTitle}>
            Источники найдены: {sources.length}{" "}
            <span className={styles.selectedCounter}>
              (для обобщения выбрано: {selectedSources.length})
            </span>
          </div>

          {sources.length < 2 && (
            <div className={styles.warningText}>
              Найдено менее 2 источников — обобщение недоступно. Попробуйте
              повторить поиск.
            </div>
          )}

          {/* aggregate prompt editor */}
          {sources.length >= 2 && (
            <>
              <button
                type="button"
                onClick={() => setAggPromptOpen((v) => !v)}
                className={`${wiz.promptButton} ${aggPromptOpen ? wiz.promptButtonOpen : ""}`}
                aria-expanded={aggPromptOpen}
              >
                <PencilIcon size={15} />
                {aggPromptOpen ? "Скрыть промпт обобщения" : "Редактировать промпт обобщения"}
              </button>

              {aggPromptOpen && (
                <div className={styles.promptEditor}>
                  <AiModelSelect />
                  <label className={styles.promptLabel}>
                    Системный + пользовательский промпт обобщения:
                  </label>
                  <textarea
                    value={displayedAggPrompt}
                    onChange={(e) => setManualAggPrompt(e.target.value)}
                    className={styles.promptTextarea}
                    rows={12}
                  />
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
            </>
          )}

          <button
            type="button"
            onClick={() => {
              if (isAggPromptDirty) {
                const { system, user } = splitAggregatePrompt(displayedAggPrompt);
                onAggregateSources?.(system, user, selectedSources);
              } else {
                onAggregateSources?.(undefined, undefined, selectedSources);
              }
            }}
            disabled={
              sourcesLoading ||
              aggregateLoading ||
              selectedSources.length < 2 ||
              isAggPromptEmpty
            }
            className={styles.findSourcesButton}
            title={
              selectedSources.length < 2
                ? "Для обобщения нужно выбрать минимум 2 источника"
                : ""
            }
          >
            {aggregateLoading
              ? "Обобщение источников..."
              : isAggPromptDirty
                ? "Обобщить источники (свой промпт)"
                : `Обобщить источники (${selectedSources.length})`}
          </button>

          {sources.length < 2 && (
            <>
              <SearchPromptEditor
                open={sourcesPromptOpen}
                onToggle={() => setSourcesPromptOpen((v) => !v)}
                prompt={displayedSourcesPrompt}
                onChangePrompt={setManualSourcesPrompt}
                isDirty={isSourcesPromptDirty}
                onResetPrompt={() => setManualSourcesPrompt(null)}
                isEmpty={isSourcesPromptEmpty}
                domainsText={domainsText}
                onChangeDomains={setDomainsText}
              />
              <button
                type="button"
                onClick={handleFindSourcesClick}
                disabled={sourcesLoading || aggregateLoading || isSourcesPromptEmpty}
                className={styles.findSourcesButton}
              >
                {isSourcesPromptDirty
                  ? "Повторить поиск источников (свой промпт)"
                  : "Повторить поиск источников"}
              </button>
            </>
          )}

          {sourcesError && (
            <div className={styles.errorText}>
              Ошибка поиска: {sourcesError}
            </div>
          )}

          {aggregateError && (
            <div className={styles.errorText}>
              Ошибка: {readableReason(aggregateError)}
            </div>
          )}
        </div>
      )}

      {/* 3) обобщено -> chain */}
      {hasSources && hasAggregated && (
        <div className={styles.formGroup}>
          {/* row: chain prompt toggle + re-aggregate toggle */}
          <div className={styles.promptToggleRow}>
            <button
              type="button"
              onClick={() => { setChainPromptOpen((v) => !v); setAggPromptOpen(false); }}
              className={styles.promptToggle}
            >
              {chainPromptOpen ? "Скрыть промпт цепочки" : "Редактировать промпт цепочки"}
            </button>
            <button
              type="button"
              onClick={() => { setAggPromptOpen((v) => !v); setChainPromptOpen(false); }}
              className={styles.promptToggle}
            >
              {aggPromptOpen ? "Скрыть промпт обобщения" : "Повторное обобщение"}
            </button>
          </div>

          {/* aggregate prompt editor (re-aggregate) */}
          {aggPromptOpen && (
            <div className={styles.promptEditor}>
              <label className={styles.promptLabel}>
                Системный + пользовательский промпт обобщения:
              </label>
              <textarea
                value={displayedAggPrompt}
                onChange={(e) => setManualAggPrompt(e.target.value)}
                className={styles.promptTextarea}
                rows={12}
              />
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
              <button
                type="button"
                onClick={() => {
                  if (isAggPromptDirty) {
                    const { system, user } = splitAggregatePrompt(displayedAggPrompt);
                    onAggregateSources?.(system, user, selectedSources);
                  } else {
                    onAggregateSources?.(undefined, undefined, selectedSources);
                  }
                }}
                disabled={
                  aggregateLoading ||
                  isAggPromptEmpty ||
                  selectedSources.length < 2
                }
                className={styles.findSourcesButton}
              >
                {aggregateLoading
                  ? "Обобщение источников..."
                  : isAggPromptDirty
                    ? "Обобщить повторно (свой промпт)"
                    : `Обобщить повторно (${selectedSources.length})`}
              </button>
              {aggregateError && (
                <div className={styles.errorText}>
                  Ошибка: {readableReason(aggregateError)}
                </div>
              )}
            </div>
          )}

          {/* chain prompt editor */}

          {chainPromptOpen && (
            <div className={styles.promptEditor}>
              <label className={styles.promptLabel}>
                Системный промпт цепочки:
              </label>
              <textarea
                value={displayedChainPrompt}
                onChange={(e) => setManualChainPrompt(e.target.value)}
                className={styles.promptTextarea}
                rows={12}
              />
              {isChainPromptDirty && (
                <button
                  type="button"
                  className={styles.promptResetBtn}
                  onClick={() => setManualChainPrompt(null)}
                >
                  Сбросить промпт
                </button>
              )}
              {isChainPromptEmpty && (
                <div className={styles.errorText}>
                  Промпт не может быть пустым
                </div>
              )}
            </div>
          )}

          {canInitChainHere && (
            <button
              type="button"
              onClick={() =>
                onInitChain?.(isChainPromptDirty ? displayedChainPrompt : undefined)
              }
              disabled={
                sourcesLoading || aggregateLoading || chainLoading || isChainPromptEmpty
              }
              className={styles.findSourcesButton}
            >
              {chainLoading
                ? "Построение chain..."
                : isChainPromptDirty
                  ? (initChainLabel || "Получить цепочку") + " (свой промпт)"
                  : initChainLabel || "Получить цепочку (chain)"}
            </button>
          )}

          {chainReady && chainUiEnabled && (
            <>
              {!isActiveChainRoot && (
                <div
                  className={styles.sourcesTitle}
                  style={{ fontSize: 12, opacity: 0.75 }}
                >
                  Продолжение цепочки доступно только в корневом продукте
                  активной цепочки.
                </div>
              )}

              {isActiveChainRoot && (
                <>
                  <div className={styles.sourcesTitle}>
                    Очередь: <b>{queueLen ?? 0}</b>
                  </div>

                  <div className={styles.sourcesTitle}>
                    Следующий продукт: <b>{chainPid || "—"}</b>
                  </div>

                  <button
                    type="button"
                    onClick={onExpandNext}
                    disabled={!canQueue}
                    className={styles.findSourcesButton}
                    title={
                      !queueHasWork
                        ? "Очередь пустая"
                        : !isActiveChainRoot
                          ? "Доступно только в корне цепочки"
                          : ""
                    }
                  >
                    {!queueHasWork
                      ? "Цепочка завершена"
                      : "Раскрыть следующий (основная цепочка)"}
                  </button>

                  {!queueHasWork && (
                    <div
                      className={styles.sourcesTitle}
                      style={{ fontSize: 12, opacity: 0.75 }}
                    >
                      Цепочка закончилась. Можно выбрать другой продукт, найти
                      источники → обобщить → получить новую цепочку.
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {chainError && (
            <div className={styles.errorText}>
              Ошибка: {readableReason(chainError)}
            </div>
          )}
        </div>
      )}

      {/* sources list */}
      {hasSources && (
        <div className={styles.sourcesBox}>
          <div className={styles.sourcesTitle}>
            Источники ({sources.length}){" "}
            <span className={styles.selectedCounter}>
              · выбрано: {selectedSources.length}
            </span>
          </div>

          {sources.map((s) => (
            <details key={s.url} className={styles.sourceItem}>
              <summary className={styles.sourceSummary}>
                <span className={styles.sourceSelectRow}>
                  {/* Чекбокс выбора источника для обобщения (3.1).
                      stopPropagation — чтобы клик не раскрывал details. */}
                  <input
                    type="checkbox"
                    checked={
                      !excludedUrls.has((s.url || "").trim().toLowerCase())
                    }
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSourceSelected(s.url)}
                    title="Использовать этот источник при обобщении"
                  />
                  <span className={styles.sourceTitle}>{s.title}</span>
                </span>
              </summary>

              <div className={styles.sourceBody}>
                <a
                  href={sourceHref(s.url)}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.sourceLink}
                >
                  {sourceLinkText(s.url)}
                </a>

                <div className={styles.sourceDesc}>
                  {s.technology_description}
                </div>
              </div>
            </details>
          ))}

          {/* Ручное добавление источников ПОСЛЕ поиска (3.2). */}
          <AddSourceForm onAdd={onAddManualSource} />
        </div>
      )}
      </>
      )}
    </>
  );
};

/**
 * На каком шаге мастера мы находимся.
 *
 * Шаг не хранится отдельным состоянием, а выводится из того, что уже есть:
 * иначе счётчик и содержимое разошлись бы при первом же откате шага или
 * дозаказе источников, и полоса показывала бы «Превью» там, где превью уже нет.
 */
function wizardStepOf(tab: DirectionTabProps): WizardStep {
  if (tab.pendingStep && tab.stepBuildStatus === "succeeded") return 4;
  const hasSources = (tab.stepSources?.length ?? 0) > 0;
  const usable = hasSources && !tab.stepNeedsFreshSources;
  // Обобщение готово — это уже свой шаг, а не хвост источников: из него
  // строится шаг, и текст перед этим правится.
  if (usable && tab.stepAggregatedText && !tab.stepNeedsSources) return 3;
  if (usable) return 2;
  return 1;
}

/** Идёт ли по направлению запрос: поиск, обобщение или построение. */
function isBusy(tab: DirectionTabProps): boolean {
  return (
    tab.stepSourcesStatus === "loading" ||
    tab.stepAggregateStatus === "loading" ||
    tab.stepBuildStatus === "loading"
  );
}

/** Докуда дошли по направлению: 0 — не начинали, дальше номер шага мастера. */
function progressOf(tab: DirectionTabProps): number {
  const step = wizardStepOf(tab);
  return step > 1 ? step : 0;
}

/**
 * С какого направления открыть мастер.
 *
 * Раньше мастер всякий раз начинался с выбора направления, даже когда по
 * продукту уже нашли источники и обобщили их: чтобы вернуться к обобщению,
 * надо было заново жать «вверх», потом «к источникам» и дальше. Теперь окно
 * открывается там, где остановились. Порядок: сначала направление, где идёт
 * запрос, затем то, где продвинулись дальше, при равенстве — выбранное
 * последним. Не начинали нигде — первый экран, как и был.
 */
function resumeDirection(
  productName: string,
  upTab: DirectionTabProps,
  downTab: DirectionTabProps,
): BuildDirection | null {
  // Просьба чата («Построить шаг вниз от «Фенол»») — главнее остального.
  const forced = takeForcedBuildDirection(productName);
  if (forced) return forced;
  const remembered = lastBuildDirection(productName);
  const upBusy = isBusy(upTab);
  const downBusy = isBusy(downTab);
  if (upBusy !== downBusy) return upBusy ? "up" : "down";

  const up = progressOf(upTab);
  const down = progressOf(downTab);
  if (up !== down) return up > down ? "up" : "down";
  // Нигде не начинали: первый экран, но с уже выбранным направлением, если
  // его выбирали, — поиск от этого ничего не теряет.
  if (up === 0 && !upBusy) return remembered;
  return remembered ?? "down";
}

// ─────────────────────────────────────────────────
// PanelBuildView — мастер построения шага.
// Экран 1 — направление, дальше существующий DirectionContent.
// ─────────────────────────────────────────────────
/** Задание автопилота для мастера (stepAutopilot.ts). */
type AutoStep = { direction: "up" | "down"; until: AutoStepUntil } | null;

const PanelBuildViewInner: FC<{
  productName: string;
  downTab: DirectionTabProps;
  upTab: DirectionTabProps;
  onBack?: () => void;
  auto?: AutoStep;
}> = ({ productName, downTab, upTab, onBack, auto = null }) => {
  // Направление выбирается один раз, при открытии окна: дальше его меняет
  // только человек.
  const [dir, setDir] = useState<BuildDirection | null>(() =>
    resumeDirection(productName, upTab, downTab),
  );
  const tab = dir === "up" ? upTab : downTab;

  // Пока направление не выбрано, мастер стоит на первом шаге независимо от
  // того, что лежит в направлениях: выбирать ещё нечего.
  const step: WizardStep = dir === null ? 1 : wizardStepOf(tab);
  const searching = tab.stepSourcesStatus === "loading";
  const canCancelSearch = searching && !!tab.onCancelStepSources;

  // Возврат на пройденный шаг по номеру в полосе. Отдельным признаком, а не
  // вычислением: найденное никуда не делось, и выводить из состояния «мы
  // снова на втором шаге» было бы неправдой.
  const [backTo, setBackTo] = useState<WizardStep | null>(null);

  // Обобщили заново, вернувшись к источникам, — дальше обобщение: из него
  // строится шаг. Иначе признак возврата держал мастер на источниках, и
  // готовое обобщение надо было искать по полосе шагов.
  const aggregateStatus = tab.stepAggregateStatus;
  const [prevAggregateStatus, setPrevAggregateStatus] = useState(aggregateStatus);
  if (aggregateStatus !== prevAggregateStatus) {
    setPrevAggregateStatus(aggregateStatus);
    if (prevAggregateStatus === "loading" && aggregateStatus === "succeeded") {
      setBackTo(null);
    }
  }

  // Назад можно, вперёд нет: шаг, до которого ещё не дошли, показывать нечем.
  const shown: WizardStep = dir === null ? 1 : Math.min(backTo ?? step, step) as WizardStep;
  const showIntro = shown === 1;
  // Источники уже есть — значит, с первого экрана не ищут заново, а просто
  // возвращаются к ним. Искать по кнопке «назад» было бы потерей найденного.
  const hasSources = (tab.stepSources?.length ?? 0) > 0 && !tab.stepNeedsFreshSources;
  const introGoesForward = backTo === 1 && hasSources;

  const chooseDirection = (value: BuildDirection) => {
    setDir(value);
    setBackTo(null);
    setLastBuildDirection(productName, value);
  };

  // ── Источники из базы сервера: разделы документов, загруженных людьми ──
  // У альтернативы своих источников нет — она строится из описания.
  const base = useBaseSources(productName, tab.isAlternativeNode ? null : dir);
  // Что из базы ещё не в списке — и сколько записей списка базе надо
  // поправить: вернуть текст (граф сохранён облегчённым) или пометить своими
  // (тот же PDF пришёл от предка, но он и про этот продукт).
  const { newBase, pending } = useMemo(() => {
    const me = normalizeProductName(productName);
    const inList = new Map(
      (tab.stepSources ?? []).map((s) => [sourceUrlKey(String(s.url || "")), s]),
    );
    const fresh: TechnologySource[] = [];
    let todo = 0;
    for (const s of base.sources) {
      const k = sourceUrlKey(String(s.url || ""));
      if (!k) continue;
      const cur = inList.get(k);
      if (!cur) {
        fresh.push(s);
        todo += 1;
      } else if (!String(cur.technology_description || "").trim() || cur.baseFor !== me) {
        todo += 1;
      }
    }
    return { newBase: fresh, pending: todo };
  }, [base.sources, tab.stepSources, productName]);
  const newLocal = newBase.filter((s) => isLocalSource(s)).length;
  // Источники уже в работе — новое из базы (скажем, раздел документа,
  // загруженного с тех пор) просто дописываем в список: экран мастера от
  // этого не меняется.
  // Пока в работу ничего не взято, новое предлагаем на первом экране.
  useEffect(() => {
    if (hasSources && pending > 0) tab.onMergeBaseSources?.(base.sources);
    // Срабатывает, когда есть что взять, а не на каждую перерисовку: tab —
    // новый объект при каждой.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSources, pending]);
  const offerBase = dir !== null && !hasSources && newBase.length > 0;
  // Пока не знаем, что в базе, — не ищем через модель: поиск идёт минутами,
  // а нужное, может быть, уже лежит на сервере.
  const baseChecking =
    dir !== null && !hasSources && !tab.isAlternativeNode && base.status === "loading";
  const baseDocs = [...new Set(newBase.filter((x) => isLocalSource(x)).map((x) => x.docTitle).filter(Boolean))];
  const baseText =
    newLocal > 0
      ? `${newLocal} ${plural(newLocal, "раздел", "раздела", "разделов")} документов${baseDocs.length ? ` (${baseDocs.slice(0, 2).join(", ")}${baseDocs.length > 2 ? "…" : ""})` : ""}`
      : "";

  // Настройки поиска общие со вторым экраном: что задали здесь, с тем и
  // пойдёт «Добрать через модель».
  const search = useStepSearchSettings();
  // С сервера, когда окно открыто: им сервер и ищет (useStepSourcesPrompt).
  const autoSrcPrompt = useStepSourcesPrompt(dir ?? "down", productName, search.maxItems, search.open);
  const displayedSrcPrompt = search.manualPrompt ?? autoSrcPrompt;
  const isSrcPromptDirty = search.manualPrompt !== null;
  const isSrcPromptEmpty = displayedSrcPrompt.trim() === "";

  const DIRECTIONS = [
    {
      value: "up" as const,
      name: "Построить вверх",
      hint: "Найти, из чего производится текущий продукт",
      icon: <ArrowUpIcon size={20} />,
    },
    {
      value: "down" as const,
      name: "Построить вниз",
      hint: "Найти, что получается из текущего продукта",
      icon: <ArrowDownIcon size={20} />,
    },
  ];

  const startSearch = () => {
    if (!dir) return;
    setBackTo(null);
    if (introGoesForward) return; // источники уже есть — просто идём дальше
    if (offerBase) {
      // Сначала — то, что есть в базе; добрать через модель можно дальше.
      tab.onMergeBaseSources?.(base.sources);
      return;
    }
    searchWithModel();
  };

  /** Поиск источников моделью в интернете — с настройками первого экрана. */
  const searchWithModel = () => {
    const allowedDomains = parseDomainsInput(search.domainsText);
    tab.onFetchStepSources?.({
      maxItems: search.maxItems,
      ...(isSrcPromptDirty ? { customSystemPrompt: displayedSrcPrompt } : {}),
      ...(allowedDomains.length ? { allowedDomains } : {}),
      ...getAiRequestFields({ stage: "search" }),
    });
  };

  // ── Автопилот (просьба чата): первый экран проходим сами ──
  // Направление задано заданием; дальше — то же, что кнопка «К источникам
  // из базы» / «Найти источники», когда база проверена и промпт поиска
  // пришёл. Остальные экраны ведёт StepByStepContent.
  const autoOn = !!auto && auto.direction === dir;
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoOn || !showIntro || autoStarted.current || !autoStepActive()) return;
    if (tab.stepSourcesError && !searching) {
      finishAutoStep({ status: "failed", error: `источники не найдены: ${readableReason(tab.stepSourcesError)}` });
      return;
    }
    if (searching || baseChecking || (!offerBase && !introGoesForward && isSrcPromptEmpty)) return;
    autoStarted.current = true;
    reportAutoStage(offerBase ? "источники из базы" : "поиск источников");
    // «Поищи в интернете» — моделью, даже если в базе есть разделы.
    if (!isSrcPromptEmpty && takeAutoWebSearch()) searchWithModel();
    else startSearch();
  });
  // Мастер ведёт задание — пока он на месте. Закрыли посреди задания —
  // решать за человека нельзя: attachAutoHost снимет задание.
  const hasAuto = !!auto;
  useEffect(() => (hasAuto ? attachAutoHost() : undefined), [hasAuto]);

  return (
    <div className={wiz.pane}>
      <StepWizardSteps
        current={shown}
        reached={dir === null ? 1 : step}
        // Возврат на пройденный шаг. Когда вернулись на тот, где и так
        // стоим, признак снимаем — иначе он замораживал бы мастер на месте
        // при дальнейшем движении вперёд.
        onGoTo={(n) => setBackTo(n >= step ? null : n)}
      />

      {showIntro ? (
        <>
          <h4 className={wiz.paneTitle}>Направление построения</h4>
          <div className={wiz.dirRow}>
            {DIRECTIONS.map((d) => (
              <button
                key={d.value}
                type="button"
                className={`${wiz.dir} ${dir === d.value ? wiz.dirOn : ""}`}
                onClick={() => chooseDirection(d.value)}
                aria-pressed={dir === d.value}
              >
                <span className={wiz.dirIcon}>{d.icon}</span>
                <span className={wiz.dirText}>
                  <span className={wiz.dirName}>{d.name}</span>
                  <p className={wiz.dirHint}>{d.hint}</p>
                </span>
                <span
                  className={`${wiz.radio} ${dir === d.value ? wiz.radioOn : ""}`}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>


          <div className={wiz.current}>
            <span className={wiz.currentIcon}>
              <FlaskIcon size={22} />
            </span>
            <span className={wiz.currentText}>
              <span className={wiz.currentCap}>Текущий продукт</span>
              <div className={wiz.currentName}>{productName || "—"}</div>
            </span>
            {/* Промпт правится ДО первого поиска: искать с чужими настройками,
                чтобы потом переискать со своими, — лишний запрос на минуты.
                Назван по тому, что правит: следующим действием идёт поиск
                источников, а не построение шага. */}
            <button
              type="button"
              className={wiz.summaryAction}
              onClick={() => search.setOpen((v) => !v)}
            >
              <PencilIcon size={15} />
              {search.open
                ? "Скрыть промпт поиска"
                : "Редактировать промпт поиска"}
              {isSrcPromptDirty && " (изменён)"}
            </button>
          </div>

          {search.open && (
            <div className={wiz.searchSettings}>
              <label className={wiz.countRow}>
                Сколько источников искать:
                <input
                  type="number"
                  min={2}
                  max={5}
                  value={search.maxItems}
                  onChange={(e) =>
                    search.setMaxItems(
                      Math.min(5, Math.max(2, Number(e.target.value) || 2)),
                    )
                  }
                  className={wiz.countInput}
                />
              </label>
              <SearchPromptEditor
                open
                onToggle={() => search.setOpen(false)}
                prompt={displayedSrcPrompt}
                onChangePrompt={search.setManualPrompt}
                isDirty={isSrcPromptDirty}
                onResetPrompt={() => search.setManualPrompt(null)}
                isEmpty={isSrcPromptEmpty}
                domainsText={search.domainsText}
                onChangeDomains={search.setDomainsText}
                hideToggle
              />
            </div>
          )}

          <div className={wiz.next}>
            <span className={wiz.nextIcon}>
              <HelpIcon size={18} />
            </span>
            <span>
              <span className={wiz.nextTitle}>Что дальше?</span>
              <p className={wiz.nextText}>
                {offerBase
                  ? `В базе уже есть источники для «${productName}»: ${baseText}. Начнём с них — разделы документов встанут первыми, а добрать ещё через модель можно на следующем шаге.`
                  : dir
                    ? `Найдём источники о том, ${
                        dir === "up"
                          ? "из чего производится"
                          : "что производится из"
                      } «${productName}», и обобщим их в один шаг. Поиск идёт минутами — окно можно закрыть.`
                    : "Выберите направление — от него зависит, что мы будем искать в источниках."}
              </p>
            </span>
          </div>

          {tab.stepSourcesError && (
            <div className={wiz.error}>
              Ошибка: {readableReason(tab.stepSourcesError)}
            </div>
          )}

          <div
            className={`${wiz.footer} ${
              onBack || canCancelSearch ? "" : wiz.footerEnd
            }`}
          >
            {/* Пока идёт поиск, левая кнопка прерывает ЕГО, а не закрывает
                окно: запрос длится минутами, и «Отмена», которая ничего не
                отменяет, — худшее, что здесь может стоять. Закрыть окно
                по-прежнему можно крестиком и Escape, поиск при этом
                продолжается в фоне — так и написано в подсказке выше.
                На втором экране мастера такая кнопка есть давно, здесь её
                просто не было. */}
            {canCancelSearch ? (
              <button
                type="button"
                className={wiz.cancelSearch}
                onClick={() => tab.onCancelStepSources?.()}
              >
                Отменить поиск
              </button>
            ) : (
              onBack && (
                <button type="button" className={wiz.secondary} onClick={onBack}>
                  Отмена
                </button>
              )
            )}
            <button
              type="button"
              className={`${wiz.primary} ${searching || baseChecking ? wiz.primaryBusy : ""}`}
              onClick={startSearch}
              disabled={
                !dir || searching || baseChecking || (!offerBase && isSrcPromptEmpty)
              }
            >
              {searching ? (
                <>
                  <span className={wiz.spinner} aria-hidden="true" />
                  Ищем источники…
                </>
              ) : baseChecking ? (
                <>
                  <span className={wiz.spinner} aria-hidden="true" />
                  Смотрим базу…
                </>
              ) : (
                <>
                  {introGoesForward
                    ? "К источникам"
                    : offerBase
                      ? "К источникам из базы"
                      : "Найти источники"}
                  <ArrowDownIcon size={17} className={wiz.arrowRight} />
                </>
              )}
            </button>
          </div>
        </>
      ) : (
        <>
          {/* key по направлению: без него React переиспользует тот же
              экземпляр, и состояние вкладки (правленый промпт, домены,
              число источников) переезжает с «вверх» на «вниз». */}
          <DirectionContent
            key={dir ?? "down"}
            {...tab}
            stageOverride={shown === 2 ? 2 : undefined}
            autoUntil={autoOn ? auto?.until : undefined}
            // Шаг принят — окно закрывается. Держать его открытым незачем:
            // построенное уже на полотне, а мастер показывал бы первый экран
            // так, будто ничего не произошло.
            onAcceptStep={async (nodeId, filteredStep) => {
              const accepted = await tab.onAcceptStep?.(nodeId, filteredStep);
              if (accepted !== false) onBack?.();
              return accepted;
            }}
          />
        </>
      )}
    </div>
  );
};

/**
 * Мастер построения шага.
 *
 * Обёртка нужна ради настроек поиска: они общие у первого и второго экранов,
 * а оба лежат внутри. Провайдер поэтому стоит НАД мастером, а не в нём.
 */
export const PanelBuildView: FC<{
  productName: string;
  downTab: DirectionTabProps;
  upTab: DirectionTabProps;
  onBack?: () => void;
  auto?: AutoStep;
}> = (props) => (
  <StepSearchSettingsProvider>
    <PanelBuildViewInner {...props} />
  </StepSearchSettingsProvider>
);

// ─────────────────────────────────────────────────
// FlowPanel — карточка узла.
// Внутреннее устройство карточки вынесено в NodeCard; здесь остаётся
// построение цепочки (DirectionContent / PanelBuildView), которое карточка
// открывает в модальном окне.
// ─────────────────────────────────────────────────
export const FlowPanel: FC<FlowPanelProps> = (props) => (
  <NodeCard {...props} DirectionContent={DirectionContent} PanelBuildView={PanelBuildView} />
);
