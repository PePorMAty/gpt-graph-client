import { NodeHistory } from "./NodeHistory";
import { FieldPresence } from "../../hooks/fieldPresence";
import { SharedSteps } from "../build-activity/SharedSteps";
import { useContext, useEffect, useId, useMemo, useRef, useState, type FC } from "react";
import { createPortal } from "react-dom";

import type { DirectionTabProps, FlowPanelProps } from "./types";
import { FillCardBlock } from "./FillCardBlock";
import { CollapsibleBlock } from "./CollapsibleBlock";
import { NodeSourcesBlock } from "./NodeSourcesBlock";
import { NodeBaseSourcesBlock } from "./NodeBaseSourcesBlock";
import { CardTitleField } from "./CardTitleField";
import { KeyInfoBlock } from "./KeyInfoBlock";
import { ProcessFactsPanel } from "./ProcessFactsPanel";
import { NodeIdentifiers } from "./NodeIdentifiers";
import { IndustryPanel } from "../industry/IndustryPanel";
import { TransformationBalance } from "../material-balance/MaterialBalanceSection";
import { MarkdownEditor } from "../markdown-editor";
import { toTransformationRoutesView } from "../../utils/transformationRoutesView";
import { isProcessFactsEnabled } from "../../utils/processFacts";
import { useDismiss } from "../../hooks/useDismiss";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookmarkIcon,
  BranchIcon,
  ChainLengthIcon,
  ChevronRightIcon,
  CloseIcon,
  FlaskIcon,
  GearIcon,
  LinkIcon,
  PencilIcon,
  TrashIcon,
} from "../icons";
import { sourceHref } from "../../store/api/local-sources-api";
import { sourceLinkText } from "../../utils/sourceOrigin";
import { CHAT_OPEN_CARD, takePendingCard } from "../chat/chatActions";
import { autoStepFor } from "./stepAutopilot";
import styles from "./NodeCard.module.css";

/**
 * Вкладки карточки. У преобразования — маршруты и материальный баланс, у
 * продукта — ГИСП.
 */
type CardTab = "history" | "brief" | "tech" | "industry" | "sources" | "routes" | "balance" | "facts";

/** Почему карточка только для просмотра — вместо молча пропавших кнопок. */
const LOCK_TEXT: Record<NonNullable<FlowPanelProps["lockReason"]>, string> = {
  productsOnly:
    "Включён режим «Только продукты»: граф в нём только для просмотра — построить шаг или получить описание нельзя.",
  shared: "Граф открыт по ссылке — только для просмотра.",
};

const UNLOCK_TEXT: Record<NonNullable<FlowPanelProps["lockReason"]>, string> = {
  productsOnly: "Показать весь граф",
  shared: "",
};

interface NodeCardProps extends FlowPanelProps {
  /** Поток построения цепочки по одному направлению (живёт в FlowPanel). */
  DirectionContent: FC<DirectionTabProps>;
  /** Выбор направления + поток построения (живёт в FlowPanel). */
  PanelBuildView: FC<{
    productName: string;
    downTab: DirectionTabProps;
    upTab: DirectionTabProps;
    onBack?: () => void;
    /** Мастер на автопилоте — по просьбе чата (stepAutopilot.ts). */
    auto?: { direction: "up" | "down"; until: "preview" | "add" | "sources" | "aggregate" } | null;
  }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Идентификатор узла для шапки карточки.
 *
 * Узлы, пришедшие с сервера, несут UUID — целиком он в шапке не нужен, берём
 * префикс по типу и первые шесть знаков. Узлы пошагового построения несут
 * говорящий id (`tech_step::…`) — его показываем как есть, только укорачивая.
 * В обоих случаях это настоящий id, а не выдуманный номер.
 */
function shortNodeId(nodeId: string | null | undefined, type: string): string {
  if (!nodeId) return "—";
  if (UUID_RE.test(nodeId)) {
    const prefix = type === "transformation" ? "tech" : "prod";
    return `${prefix}_${nodeId.replace(/-/g, "").slice(0, 6)}`;
  }
  return nodeId.length > 26 ? `${nodeId.slice(0, 25)}…` : nodeId;
}

export const NodeCard: FC<NodeCardProps> = ({
  onClose,
  isOpen,
  value,
  onChangeValue,
  descriptionValue,
  cardDraftResetKey,
  onMarkdownDraftChange,
  onChangeDescription,
  onFieldBlur,

  nodeType,
  transformationSources,

  onBuildProductCard,
  productCardStatus,
  productCardError,
  productCard,

  downTab,
  upTab,

  hasProductNeighbors = false,
  onFetchTransformations,
  linkedProducts = [],
  onFocusLinkedProduct,
  readOnly = false,
  lockReason = null,
  onUnlock,
  nodeId,
  sourceGroups = [],
  sourcesCurrentProduct = "",
  isAltNode = false,
  isBookmarked = false,
  onToggleBookmark,
  onDeleteNode,
  isUnfilledUserProduct = false,
  altDirection,
  aggregatedDescription,
  onCommitDescription,
  onCommitAggregatedDescription,

  DirectionContent,
  PanelBuildView,
}) => {
  const effectiveNodeType = nodeType || "product";
  const isProduct = effectiveNodeType === "product";
  // Альтернатива — тоже узел-преобразование, но со своей семантикой:
  // фиолетовая пробирка вместо оранжевой шестерёнки, как и на полотне.
  const kind: "product" | "transformation" | "alt" = isAltNode
    ? "alt"
    : isProduct
      ? "product"
      : "transformation";
  const KIND_LABEL = { alt: "Альтернатива" } as const;

  const [tab, setTab] = useState<CardTab>("brief");
  const shared = useContext(SharedSteps);
  const [buildOpen, setBuildOpen] = useState(false);
  const [descEditing, setDescEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buildTitleId = useId();

  useDismiss(menuRef, () => setMenuOpen(false), menuOpen);

  // Сброс при смене выбранного узла. Материальный баланс остаётся открытым
  // при переходе к другому преобразованию: так удобно пройти по цепочке.
  useEffect(() => {
    // Чат предложил шаг от этого узла или его вкладку (карточка предложения
    // в чате) — сразу мастер шага или эта вкладка.
    const request = nodeId ? takePendingCard(nodeId) : null;
    setTab((cur) =>
      request?.kind === "tab" ? request.tab : cur === "balance" && kind === "transformation" ? cur : "brief",
    );
    setBuildOpen(!readOnly && request?.kind === "step");
    setDescEditing(false);
    setMenuOpen(false);
  }, [nodeId, kind, readOnly]);

  // Та же просьба чата, когда карточка уже открыта на этом узле: узел не
  // сменился, и эффект выше не повторится.
  useEffect(() => {
    const onRequest = (e: Event) => {
      if (!nodeId || (e as CustomEvent<{ nodeId?: string }>).detail?.nodeId !== nodeId) return;
      const request = takePendingCard(nodeId);
      if (request?.kind === "tab") {
        setBuildOpen(false);
        setTab(request.tab);
      } else if (request?.kind === "step" && !readOnly) setBuildOpen(true);
    };
    window.addEventListener(CHAT_OPEN_CARD, onRequest);
    return () => window.removeEventListener(CHAT_OPEN_CARD, onRequest);
  }, [nodeId, readOnly]);

  // Esc закрывает окно построения.
  useEffect(() => {
    if (!isOpen || !buildOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBuildOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, buildOpen]);

  const hasAggregatedDesc =
    typeof aggregatedDescription === "string" &&
    aggregatedDescription.trim().length > 0;

  // Обобщение шага несёт служебные разделы — в карточке они лишние.
  const aggregatedPreview = useMemo(
    () => toTransformationRoutesView(aggregatedDescription ?? ""),
    [aggregatedDescription],
  );

  const tabs = useMemo(() => {
    const list: Array<{ id: CardTab; label: string }> = [
      { id: "brief", label: "Краткое описание" },
    ];
    // У альтернативы нет ни карточки технологии, ни обобщения шага: её
    // содержимое — одно markdown-описание варианта.
    if (kind === "alt") return list;

    list.push({ id: "tech", label: "Технологическое описание" });
    if (isProduct) {
      list.push({ id: "industry", label: "Промышленное знание" });
      // Источники продукта — своей вкладкой: в «Кратком описании» два их
      // списка (найденные для графа и база сервера) уводили описание и
      // кнопку построения далеко вверх.
      list.push({ id: "sources", label: "Источники" });
    }
    else if (hasAggregatedDesc || tab === "routes")
      list.push({ id: "routes", label: "Технологические маршруты" });
    if (kind === "transformation") {
      list.push({ id: "balance", label: "Материальный баланс" });
      if (isProcessFactsEnabled()) list.push({ id: "facts", label: "Подтверждения" });
    }
    list.push({ id:"history", label:"История" });
    return list;
  }, [kind, isProduct, hasAggregatedDesc, tab]);

  // Выбранная вкладка могла исчезнуть (сменился узел, обобщение не пришло).
  const activeTab = tabs.some((t) => t.id === tab) ? tab : "brief";

  const {participants, userId, report} = useContext(FieldPresence);
  const [focusedField, setFocusedField] = useState("");
  const editing = focusedField || (activeTab === "brief" && descEditing ? "description" : "");
  useEffect(() => {
    if (!isOpen || !nodeId || !report || readOnly || !editing || activeTab === "history") return;
    report({nodeId, field: editing});
    return () => report(null);
  }, [activeTab, editing, nodeId, isOpen, readOnly, report]);
  useEffect(() => setFocusedField(""), [nodeId, activeTab, isOpen]);
  if (!isOpen) return null;

  const canBuild = !readOnly && (isProduct || (isAltNode && !!altDirection));
  const canFetchTransformations =
    isProduct && hasProductNeighbors && !!onFetchTransformations;
  // Кнопка «…» прячется, когда прятать под ней нечего. Без этого она
  // открывала пустой прямоугольник: в режиме «только продукты» readOnly
  // снимал все пункты разом, и меню превращалось в сломанное на вид.
  const hasMenu =
    canBuild ||
    canFetchTransformations ||
    (!!onToggleBookmark && !isAltNode) ||
    !!onDeleteNode;

  return (
    <>
      <div className={`${styles.card} ${isOpen ? styles.cardOpen : ""}`}>
        {/* ── Шапка ── */}
        <header className={styles.header}>
          <span
            className={`${styles.avatar} ${styles[`avatar_${kind}`]}`}
            aria-hidden
          >
            {kind === "transformation" ? (
              <GearIcon size={22} />
            ) : (
              <FlaskIcon size={22} />
            )}
          </span>

          <div className={styles.headerMain}>
            <div className={styles.titleRow}>
              <CardTitleField
                value={value}
                onChange={onChangeValue}
                onBlur={onFieldBlur}
                readOnly={readOnly}
              />
              {/* Подпись типа осталась только у альтернативы. «Продукт» и
                  «Технология» повторяли то, что и так сказано значком: синяя
                  пробирка против оранжевой шестерёнки. У альтернативы пробирка
                  тоже пробирка, только фиолетовая, — там слово нужно. */}
              {kind === "alt" && (
                <span className={`${styles.kindBadge} ${styles.kind_alt}`}>
                  {KIND_LABEL.alt}
                </span>
              )}
            </div>
            <NodeIdentifiers
              nodeId={nodeId}
              short={shortNodeId(nodeId, effectiveNodeType)}
              productName={isProduct ? value : undefined}
            />
          </div>

          <div className={styles.headerActions}>
            <div className={styles.menuWrap} ref={menuRef}>
              {hasMenu && (
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="Ещё"
                  aria-expanded={menuOpen}
                >
                  …
                </button>
              )}
              {hasMenu && menuOpen && (
                <div className={styles.menu}>
                  {canBuild && (
                    <button
                      type="button"
                      className={styles.menuItem}
                      onClick={() => {
                        setBuildOpen(true);
                        setMenuOpen(false);
                      }}
                    >
                      <ChainLengthIcon size={16} className={styles.menuItemIcon} />
                      {isAltNode ? "Построить альтернативу" : "Построить шаг"}
                    </button>
                  )}
                  {canFetchTransformations && (
                    <button
                      type="button"
                      className={styles.menuItem}
                      onClick={() => {
                        onFetchTransformations?.();
                        setMenuOpen(false);
                      }}
                    >
                      <BranchIcon size={16} className={styles.menuItemIcon} />
                      Преобразование между продуктами
                    </button>
                  )}
                  {/* Закладки только у продуктов и преобразований:
                      альтернатива живёт внутри шага, отмечать её незачем. */}
                  {onToggleBookmark && !isAltNode && (
                    <button
                      type="button"
                      className={styles.menuItem}
                      onClick={() => {
                        onToggleBookmark();
                        setMenuOpen(false);
                      }}
                    >
                      <BookmarkIcon size={16} className={styles.menuItemIcon} />
                      {isBookmarked ? "Убрать из закладок" : "Добавить в закладки"}
                    </button>
                  )}

                  {onDeleteNode && (
                    <button
                      type="button"
                      className={`${styles.menuItem} ${styles.menuItemDanger}`}
                      onClick={() => {
                        onDeleteNode();
                        setMenuOpen(false);
                      }}
                    >
                      <TrashIcon size={16} className={styles.menuItemIcon} />
                      Удалить
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className={styles.iconBtn}
              onClick={onClose}
              aria-label="Закрыть карточку"
            >
              <CloseIcon size={20} />
            </button>
          </div>
        </header>

        {/* ── Вкладки ── */}
        <nav className={styles.tabs}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`${styles.tab} ${activeTab === t.id ? styles.tabActive : ""}`}
              onClick={() => setTab(t.id)}
              aria-pressed={activeTab === t.id}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className={styles.content}
          onFocusCapture={e => setFocusedField(e.target.matches("textarea,input:not([type=hidden]),select,[contenteditable=true]") ? e.target.dataset.field || (activeTab === "brief" ? "description" : activeTab) : "")}
          onBlurCapture={() => setFocusedField("")}>
          {participants?.map(p => {
            if (p.userId === userId || !p.editing || p.editing.nodeId !== nodeId) return null;
            const section = tabs.find(t => t.id === p.editing?.field);
            const fields: Record<string, string> = { description: "Описание", industryField: "Отрасль", mainPurpose: "Основное назначение" };
            const field = fields[p.editing.field];
            return (field || section) && <p key={p.userId} role="status" style={{padding:10,background:"#e6f8ef",color:"#136345",borderRadius:8}}>
              {p.name} редактирует {field ? "поле" : "раздел"} «{field || section?.label}»
            </p>;
          })}
          {activeTab === "history" && nodeId && <NodeHistory id={nodeId} />}
          {/* Почему нет «Построить шаг» и «Получить описание». */}
          {readOnly && lockReason && (
            <div className={styles.lockHint} role="note">
              <span>{LOCK_TEXT[lockReason]}</span>
              {onUnlock && (
                <button type="button" className={styles.lockHintBtn} onClick={onUnlock}>
                  {UNLOCK_TEXT[lockReason]}
                </button>
              )}
            </div>
          )}

          {/* ── Краткое описание ── */}
          {activeTab === "brief" && (
            <>
              <CollapsibleBlock
                title="Описание"
                actions={
                  !readOnly &&
                  !isAltNode && (
                    <button
                      type="button"
                      className={styles.blockAction}
                      onClick={() => setDescEditing((v) => !v)}
                    >
                      <PencilIcon size={15} />
                      {descEditing ? "Готово" : "Редактировать"}
                    </button>
                  )
                }
              >
                {isUnfilledUserProduct && (
                  <div className={styles.hintWarning}>
                    Продукт добавлен вручную — описание не заполнено. Заполните
                    его здесь, и пометка с узла снимется.
                  </div>
                )}

                {isAltNode ? (
                  /* Описание альтернативы — markdown. */
                  <MarkdownEditor
                    key={`${nodeId}-${cardDraftResetKey}`}
                    preserveDraft
                    onDraftChange={(text, base) => onMarkdownDraftChange?.("description", text, base)}
                    value={descriptionValue}
                    onChange={readOnly ? undefined : onCommitDescription}
                    placeholder="Введите описание (Markdown)"
                  />
                ) : descEditing && !readOnly ? (
                  <textarea
                    className={styles.textarea}
                    value={descriptionValue}
                    onChange={onChangeDescription}
                    onBlur={onFieldBlur}
                    placeholder="Введите описание узла"
                    rows={6}
                    autoFocus
                  />
                ) : descriptionValue.trim() ? (
                  <p className={styles.descriptionText}>{descriptionValue}</p>
                ) : (
                  <div className={styles.blockEmpty}>
                    Описание не заполнено.
                  </div>
                )}
              </CollapsibleBlock>

              {/* Ключевая информация — отрасль и назначение, есть и у
                  продукта, и у преобразования. Параметры технологии — на
                  вкладке «Технологическое описание», вместе с ним. У
                  альтернативы своего содержимого нет вовсе. */}
              {kind !== "alt" && <KeyInfoBlock nodeId={nodeId} readOnly={readOnly} />}

              {/* Связанные продукты — только у продукта и только если есть. */}
              {isProduct && linkedProducts.length > 0 && (
                <CollapsibleBlock
                  title="Связанные продукты"
                  count={linkedProducts.length}
                  icon={<LinkIcon size={17} />}
                >
                  {/* Двумя группами по направлению: сплошным списком не
                      было видно, какой сосед ведёт вверх, а какой вниз, —
                      это пряталось во всплывающую подсказку. Направление —
                      как на полотне: выше или ниже этого продукта. */}
                  {(["up", "down"] as const).map((dir) => {
                    const group = linkedProducts.filter(
                      (p) => p.screenDirection === dir,
                    );
                    if (!group.length) return null;
                    return (
                      <div key={dir} className={styles.linkedGroup}>
                        <div className={styles.linkedGroupHead}>
                          {dir === "up" ? (
                            <ArrowUpIcon size={14} />
                          ) : (
                            <ArrowDownIcon size={14} />
                          )}
                          {dir === "up" ? "Вверх по графу" : "Вниз по графу"}
                          <span className={styles.linkedGroupCount}>
                            {group.length}
                          </span>
                        </div>
                        <ul className={styles.linked}>
                          {group.map((p) => (
                            <li key={`${p.role}-${p.nodeId}`}>
                              <button
                                type="button"
                                className={styles.linkedItem}
                                onClick={() => onFocusLinkedProduct?.(p.nodeId)}
                                title={
                                  (dir === "up" ? "Выше по графу" : "Ниже по графу") +
                                  (p.viaTransformation
                                    ? ` через «${p.viaTransformation}»`
                                    : "")
                                }
                              >
                                <FlaskIcon size={15} className={styles.linkedIcon} />
                                <span className={styles.linkedLabel}>
                                  {p.label || p.nodeId}
                                </span>
                                {p.viaTransformation && (
                                  <span className={styles.linkedVia}>
                                    {p.viaTransformation}
                                  </span>
                                )}
                                <ChevronRightIcon
                                  size={15}
                                  className={styles.linkedArrow}
                                />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </CollapsibleBlock>
              )}

              {canBuild && (
                <button
                  type="button"
                  className={styles.buildButton}
                  onClick={() => setBuildOpen(true)}
                >
                  {isAltNode ? "Построить альтернативу" : "Построить шаг"}
                </button>
              )}

              {/* Преобразование между этим продуктом и соседними.
                  Действие было только в меню «…» — то есть невидимо, пока не
                  откроешь меню. Здесь оно на виду, ровно там, где человек уже
                  смотрит на продукт.

                  Намеренно НЕ через canBuild: тот выключается вместе с
                  readOnly, а в режиме «только продукты» карточка как раз
                  просмотровая — при том что именно там два продукта видны
                  рядом и связать их преобразованием нужнее всего. Граф эта
                  кнопка меняет не сама: она открывает модалку, которая идёт
                  за преобразованием на сервер. */}
              {canFetchTransformations && (
                <button
                  type="button"
                  className={styles.transformButton}
                  onClick={onFetchTransformations}
                >
                  <BranchIcon size={17} className={styles.transformButtonIcon} />
                  Получить преобразование
                </button>
              )}

              {/* Ссылки на источники преобразования лежат прямо на узле. */}
              {!isProduct &&
                Array.isArray(transformationSources) &&
                transformationSources.length > 0 && (
                  <CollapsibleBlock
                    title="Источники"
                    count={transformationSources.length}
                  >
                    <ol className={styles.sourceLinks}>
                      {transformationSources.map((url, i) => (
                        <li key={`${i}-${url}`}>
                          <a href={sourceHref(url)} target="_blank" rel="noreferrer">
                            {sourceLinkText(url)}
                          </a>
                        </li>
                      ))}
                    </ol>
                  </CollapsibleBlock>
                )}
            </>
          )}

          {/* ── Источники продукта: найденные для графа и база сервера ── */}
          {activeTab === "sources" && isProduct && (
            <>
              <NodeSourcesBlock
                groups={sourceGroups}
                product={sourcesCurrentProduct}
              />
              {sourcesCurrentProduct && (
                <NodeBaseSourcesBlock product={sourcesCurrentProduct} />
              )}
            </>
          )}

          {/* ── Технологическое описание ──
              Вид результата зависит от узла: у преобразования — текст
              технологии, у продукта — все поля карточки списком. Вид «tech»
              у продукта не показывал ничего: он выводит только описание
              технологии, а в карточке продукта такого поля нет. */}
          {activeTab === "tech" && (
            <FillCardBlock
              key={nodeId ?? "tech"}
              nodeType={effectiveNodeType}
              layout={isProduct ? "list" : "tech"}
              onBuildProductCard={onBuildProductCard}
              productCardStatus={productCardStatus}
              productCardError={productCardError}
              productCard={productCard}
              readOnly={readOnly}
            />
          )}

          {/* ── Промышленные данные (ГИСП) ── */}
          {activeTab === "industry" && (
            <IndustryPanel
              productName={value}
              nodeId={nodeId}
              readOnly={readOnly}
            />
          )}

          {/* ── Материальный баланс преобразования ──
              Посчитать здесь же, сначала в процентах; по ссылке — только
              смотреть. «Фокус» и «только продукты» расчёту не мешают. */}
          {activeTab === "balance" && nodeId && (
            <TransformationBalance nodeId={nodeId} readOnly={lockReason === "shared"} />
          )}

          {activeTab === "facts" && nodeId && <ProcessFactsPanel key={nodeId} nodeId={nodeId} readOnly={readOnly} />}

          {/* ── Технологические маршруты (обобщение шага) ── */}
          {activeTab === "routes" && (
            <MarkdownEditor
              key={`${nodeId}-${cardDraftResetKey}`}
              preserveDraft
              onDraftChange={(text, base) => onMarkdownDraftChange?.("aggregatedDescription", text, base)}
              value={aggregatedDescription ?? ""}
              previewValue={aggregatedPreview}
              onChange={readOnly ? undefined : onCommitAggregatedDescription}
              placeholder="Обобщённое описание (Markdown)"
            />
          )}
        </div>
      </div>

      {/* ── Построение в модальном окне ── */}
      {buildOpen && !readOnly && createPortal(
        <div className={styles.modalOverlay} onClick={(event) => {
          event.stopPropagation();
          setBuildOpen(false);
        }}>
          <div
            className={styles.modalWindow}
            role="dialog"
            aria-modal="true"
            aria-labelledby={buildTitleId}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle} id={buildTitleId}>
                {isAltNode
                  ? `Построение альтернативы — «${value}»`
                  : `Построение — «${value}»`}
              </h3>
              {!isAltNode && shared.tasks.filter(t => t.nodeId === nodeId && t.revision && t.stage === "review").map(t =>
                <button key={t.taskId} type="button" className={styles.sharedReview} onClick={() => {
                  setBuildOpen(false);
                  shared.open(t.taskId);
                }}>Общий мастер {t.direction === "up" ? "↑" : "↓"}</button>)}
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setBuildOpen(false)}
                aria-label="Закрыть"
              >
                <CloseIcon size={20} />
              </button>
            </div>
            <div className={styles.modalBody}>
              {isAltNode && altDirection ? (
                /* У альтернативы направление фиксировано — селектор не нужен. */
                <DirectionContent
                  {...(altDirection === "down" ? downTab : upTab)}
                />
              ) : (
                <PanelBuildView
                  productName={value}
                  downTab={downTab}
                  upTab={upTab}
                  onBack={() => setBuildOpen(false)}
                  auto={autoStepFor(nodeId)}
                />
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};
