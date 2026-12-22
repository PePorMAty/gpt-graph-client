import { useEffect, useMemo, useRef, useState, type FC } from "react";
import type { StepChainApiStep, StepProduct } from "../../store/types";
import { normalizeProductName } from "../../utils/normalizeProductName";
import type { StepSufficiency } from "../../utils/parseAlternatives";
import { identifyStepProducts } from "../../utils/resolveProductIds";
import { applyStepFix } from "../../utils/stepCheck";
import { StepCheckNotice } from "../step-check/StepCheckNotice";
import { useStepCheck } from "../step-check/useStepCheck";
import { StepWizardSteps } from "./StepWizardSteps";
import type { StepOutcome } from "./types";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookIcon,
  BranchIcon,
  CloseIcon,
  FlaskIcon,
  GearIcon,
  PlusIcon,
} from "../icons";
import styles from "./StepPreviewModal.module.css";

/**
 * Строка продукта, добавленного вручную. Вместо чекбокса — удаление: свой
 * продукт либо есть в шаге, либо его убирают совсем. Бейдж показывает, что
 * описание не заполнено, — таким же он будет и на узле графа.
 */
const CustomProductItem: FC<{
  product: StepProduct;
  onRemove: () => void;
}> = ({ product, onRemove }) => (
  <li className={styles.productItem}>
    <span className={styles.customName} title={product.description || undefined}>
      {product.name}
    </span>
    <span
      className={
        product.description ? styles.badgeCustom : styles.badgeUnfilled
      }
    >
      {product.description ? "свой" : "свой, не заполнен"}
    </span>
    <button
      type="button"
      className={styles.customRemove}
      onClick={onRemove}
      title="Убрать продукт"
      aria-label={`Убрать «${product.name}»`}
    >
      ✕
    </button>
  </li>
);

interface StepPreviewModalProps {
  step: StepChainApiStep;
  anchorProductName: string;
  stepNumber: number;
  /**
   * Направление шага. Определяет, чем является добавленный вручную продукт:
   * при построении вниз новые продукты — выходы преобразования, при
   * построении вверх — входы (сырьё). Выбора стороны в форме нет: шаг
   * однонаправленный, и сторону задаёт именно направление.
   */
  direction: "up" | "down";
  /**
   * Рисовать внутри окна построения, а не отдельной модалкой поверх него.
   *
   * Превью — третий экран мастера, и своя затемнённая подложка с собственной
   * шапкой давала два окна с одним заголовком друг на друге. Снаружи остаётся
   * одно окно: заголовок и полосу шагов даёт оно.
   */
  inline?: boolean;
  /** Чем кончится «Добавить шаг» на текущем графе — предупредить заранее. */
  outcome?: StepOutcome | null;
  /**
   * «Достаточность данных» обобщения (v4): partial — источники называют
   * только часть сырья или продуктов шага. Показывается пометкой «частично»:
   * шаг строить можно, но список стоит проверить.
   */
  sufficiency?: StepSufficiency | null;
  onAccept: (filteredStep: StepChainApiStep) => void | boolean | Promise<void | boolean>;
  /**
   * Автопилот чата (stepAutopilot.ts): добавить шаг самим — как «Добавить
   * шаг» со всем отмеченным, когда проверка шага моделью закончилась.
   */
  autoAccept?: boolean;
  onRetry: () => void;
  onReject: () => void;
}

export const StepPreviewModal: FC<StepPreviewModalProps> = ({
  step,
  anchorProductName,
  stepNumber,
  direction,
  inline = false,
  outcome = null,
  sufficiency = null,
  onAccept,
  autoAccept = false,
  onRetry,
  onReject,
}) => {
  // Куда попадёт свой продукт: вниз строим — он выход, вверх — вход (сырьё).
  const customSide: "input" | "output" =
    direction === "up" ? "input" : "output";
  // Раскрываемый продукт — на своей стороне шага: вход шага «вниз», выход
  // шага «вверх». Он уже на полотне и в шаге всегда, поэтому без галочки, —
  // но в списке нужен: «Входные данные (1): Формальдегид» читалось так, будто
  // смолы делают из одного формальдегида.
  const anchorSide: "input" | "output" =
    direction === "up" ? "output" : "input";
  const anchorNorm = useMemo(
    () => normalizeProductName(anchorProductName),
    [anchorProductName],
  );

  // Проверка шага моделью: реально ли из этого сырья получают эти продукты.
  // Нашла ошибку в названиях — «Исправить» переименовывает продукты прямо в
  // превью, до того как шаг ляжет на граф. Исправленный шаг помечен id
  // построения: новый шаг («Повторить запрос») начинает с чистого листа.
  const check = useStepCheck(step, anchorProductName, direction);
  const [fixed, setFixed] = useState<{ forId: string; step: StepChainApiStep } | null>(null);
  const [applying, setApplying] = useState(false);
  const accepting = useRef(false);
  const [savingStep, setSavingStep] = useState(false);
  const shown = fixed?.forId === step.transformation.id ? fixed.step : step;
  const applyFix = async () => {
    if (check.state?.status !== "done") return;
    setApplying(true);
    let next = applyStepFix(step, check.state.result);
    // Новые названия — новые продукты: справочник даст им идентификаторы, и
    // продукт, который уже стоит на полотне под другим именем, не задвоится.
    try {
      next = await identifyStepProducts(next);
    } catch {
      // справочник недоступен — шаг ляжет без идентификаторов, как раньше
    }
    setFixed({ forId: step.transformation.id, step: next });
    setApplying(false);
  };

  const visibleInputs = useMemo(
    () =>
      shown.inputProducts
        .map((p, idx) => ({ product: p, origIdx: idx }))
        .filter(({ product }) => normalizeProductName(product.name) !== anchorNorm),
    [shown.inputProducts, anchorNorm],
  );
  const visibleOutputs = useMemo(
    () =>
      shown.outputProducts
        .map((p, idx) => ({ product: p, origIdx: idx }))
        .filter(({ product }) => normalizeProductName(product.name) !== anchorNorm),
    [shown.outputProducts, anchorNorm],
  );
  const visibleByproducts = useMemo(
    () =>
      (shown.byproducts ?? [])
        .map((p, idx) => ({ product: p, origIdx: idx }))
        .filter(({ product }) => normalizeProductName(product.name) !== anchorNorm),
    [shown.byproducts, anchorNorm],
  );

  const [excludedInputs, setExcludedInputs] = useState<Set<number>>(new Set());
  const [excludedOutputs, setExcludedOutputs] = useState<Set<number>>(new Set());
  const [excludedByproducts, setExcludedByproducts] = useState<Set<number>>(
    new Set(),
  );

  // Продукты, добавленные пользователем вручную (модель их не предлагала).
  const [customProducts, setCustomProducts] = useState<StepProduct[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const addCustomProduct = () => {
    const name = formName.trim();
    if (!name) {
      setFormError("Введите название продукта");
      return;
    }
    const norm = normalizeProductName(name);
    if (norm === anchorNorm) {
      setFormError("Это продукт, от которого строится шаг");
      return;
    }
    const clash =
      shown.inputProducts.some((p) => normalizeProductName(p.name) === norm) ||
      shown.outputProducts.some((p) => normalizeProductName(p.name) === norm) ||
      (shown.byproducts ?? []).some((p) => normalizeProductName(p.name) === norm) ||
      customProducts.some((p) => normalizeProductName(p.name) === norm);
    if (clash) {
      setFormError("Такой продукт уже есть в шаге");
      return;
    }
    setCustomProducts((prev) => [
      ...prev,
      {
        name,
        description: formDescription.trim() || undefined,
        isExisting: false,
        isUserAdded: true,
      },
    ]);
    setFormName("");
    setFormDescription("");
    setFormError(null);
  };

  const removeCustomProduct = (index: number) => {
    setCustomProducts((prev) => prev.filter((_, i) => i !== index));
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !accepting.current) onReject();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onReject]);

  const toggleInput = (origIdx: number) => {
    setExcludedInputs((prev) => {
      const next = new Set(prev);
      if (next.has(origIdx)) next.delete(origIdx);
      else next.add(origIdx);
      return next;
    });
  };

  const toggleOutput = (origIdx: number) => {
    setExcludedOutputs((prev) => {
      const next = new Set(prev);
      if (next.has(origIdx)) next.delete(origIdx);
      else next.add(origIdx);
      return next;
    });
  };

  const toggleByproduct = (origIdx: number) => {
    setExcludedByproducts((prev) => {
      const next = new Set(prev);
      if (next.has(origIdx)) next.delete(origIdx);
      else next.add(origIdx);
      return next;
    });
  };

  const handleAccept = async () => {
    if (accepting.current) return;
    const filteredStep: StepChainApiStep = {
      ...shown,
      inputProducts: [
        ...shown.inputProducts.filter((_, i) => !excludedInputs.has(i)),
        ...(customSide === "input" ? customProducts : []),
      ],
      outputProducts: [
        ...shown.outputProducts.filter((_, i) => !excludedOutputs.has(i)),
        ...(customSide === "output" ? customProducts : []),
      ],
      ...(shown.byproducts
        ? {
            byproducts: shown.byproducts.filter(
              (_, i) => !excludedByproducts.has(i),
            ),
          }
        : {}),
    };
    accepting.current = true;
    setSavingStep(true);
    try {
      await onAccept(filteredStep);
    } finally {
      accepting.current = false;
      setSavingStep(false);
    }
  };

  const autoAccepted = useRef(false);
  useEffect(() => {
    if (!autoAccept || autoAccepted.current || check.state?.status === "loading") return;
    autoAccepted.current = true;
    void handleAccept();
  });

  /** Список продуктов одной стороны — вид у входов и выходов один. */
  const productList = (
    items: { product: StepProduct; origIdx: number }[],
    excluded: Set<number>,
    toggle: (i: number) => void,
    side: "input" | "output" | "byproduct",
  ) => (
    <ul className={styles.productList}>
      {anchorSide === side && (
        <li className={styles.productItem}>
          <input
            type="checkbox"
            className={styles.productCheck}
            checked
            disabled
            title="Продукт, от которого строится шаг, — в шаге всегда"
          />
          <span className={styles.productIcon}>
            <FlaskIcon size={17} />
          </span>
          <span className={styles.productName}>{anchorProductName}</span>
          <span className={styles.badgeExisting}>раскрываемый</span>
        </li>
      )}
      {items.map(({ product: p, origIdx }) => (
        <li key={origIdx} className={styles.productItem}>
          <input
            type="checkbox"
            className={styles.productCheck}
            checked={!excluded.has(origIdx)}
            onChange={() => toggle(origIdx)}
            title="Включить продукт в шаг"
          />
          <span className={styles.productIcon}>
            <FlaskIcon size={17} />
          </span>
          <span className={styles.productName}>{p.name}</span>
          <span className={p.isExisting ? styles.badgeExisting : styles.badgeNew}>
            {p.isExisting
              ? `в графе${p.existingNodeLabel ? `: ${p.existingNodeLabel}` : ""}`
              : "новый"}
          </span>
        </li>
      ))}
      {customSide === side &&
        customProducts.map((p, i) => (
          <CustomProductItem
            key={`custom-${side}-${i}`}
            product={p}
            onRemove={() => removeCustomProduct(i)}
          />
        ))}
    </ul>
  );

  const notes = shown.transformation.notes ?? [];
  const showInputs =
    anchorSide === "input" ||
    visibleInputs.length > 0 ||
    (customSide === "input" && customProducts.length > 0);
  const showOutputs =
    anchorSide === "output" ||
    visibleOutputs.length > 0 ||
    (customSide === "output" && customProducts.length > 0);

  const loopNames = outcome?.loops.length
    ? `«${outcome.loops.join("», «")}»`
    : "";
  const loopsStand = `${(outcome?.loops.length ?? 0) > 1 ? "стоят" : "стоит"} в цепочке ${direction === "up" ? "ниже" : "выше"} «${anchorProductName}»`;
  const byproductReturnNames = outcome?.byproductReturns.length
    ? `«${outcome.byproductReturns.join("», «")}»`
    : "";
  const byproductReturnsStand = `${(outcome?.byproductReturns.length ?? 0) > 1 ? "стоят" : "стоит"} в цепочке ${direction === "up" ? "ниже" : "выше"} «${anchorProductName}»`;
  const body = (
    <>
        {/* Чем кончится принятие: шаг уже есть на графе, ведёт назад по
            цепочке (обратная переработка — связь рециклинга) или ничего не
            даст. Иначе это выяснилось бы только после «Добавить шаг». */}
        {outcome?.onGraph ? (
          <div className={styles.outcome} role="status">
            Такой шаг уже есть на графе — «{outcome.onGraph}»: те же сырьё и
            продукты. «Добавить шаг» новых узлов и связей не даст.
          </div>
        ) : outcome?.deadEnd && loopNames ? (
          <div className={styles.outcome} role="status">
            {loopNames} уже {loopsStand}: шаг вёл бы назад, к предку (обратная
            переработка), а нового не даёт — «Добавить шаг» ничего не добавит.
            Постройте альтернативу или найдите другие источники.
          </div>
        ) : loopNames ? (
          <div className={styles.recycle} role="status">
            {loopNames} уже {loopsStand} — это обратная переработка
            (рециклинг). Связь к{" "}
            {(outcome?.loops.length ?? 0) > 1 ? "ним" : "нему"} ляжет
            пунктиром, и цепочка от неё дальше не пойдёт.
          </div>
        ) : null}

        {/* Побочный продукт, который уже стоит выше (фенол поликонденсации в
            расплаве): вернётся к предку связью рециклинга. Петлёй шага это
            не делает — шаг выбран по выходам. */}
        {!outcome?.onGraph && !outcome?.deadEnd && byproductReturnNames && (
          <div className={styles.recycle} role="status">
            {(outcome?.byproductReturns.length ?? 0) > 1
              ? "Побочные продукты"
              : "Побочный продукт"}{" "}
            {byproductReturnNames} уже {byproductReturnsStand}{" "}
            — связь к {(outcome?.byproductReturns.length ?? 0) > 1 ? "ним" : "нему"}{" "}
            ляжет пунктиром (возврат в цепочку).
          </div>
        )}

        {/* Проверка моделью — над шагом: ошибку в названиях видно до того,
            как человек начнёт разбирать продукты. */}
        {step.restoredPreview && !check.state && (
          <button type="button" className={styles.retryBtn} onClick={check.retry}>
            Проверить шаг через GPT (новый запрос)
          </button>
        )}
        {check.state && (
          <StepCheckNotice
            state={check.state}
            transformationName={step.transformation.name}
            applied={shown !== step}
            applying={applying}
            onApply={applyFix}
            applyLabel="Исправить шаг"
            onRetry={check.retry}
            wrongHint={
              <div>
                Можно вернуться к обобщению и поправить его, повторить запрос или
                всё же добавить шаг.
              </div>
            }
          />
        )}

        {/* Сам шаг: что за процесс получился. */}
        <section className={styles.card}>
          <span className={styles.cardIcon}>
            <GearIcon size={24} />
          </span>
          <div className={styles.cardText}>
            <span className={styles.cardCap}>
              Производственный шаг #{stepNumber}
              {sufficiency === "partial" && (
                <span
                  className={styles.badgePartial}
                  title="Обобщение отметило данные как неполные: источники подтверждают только часть сырья или продуктов этого шага. Проверьте списки ниже — добавьте недостающее или доберите источники."
                >
                  частично
                </span>
              )}
            </span>
            <div className={styles.cardName}>{shown.transformation.name}</div>
            {shown.transformation.description && (
              <p className={styles.cardDesc}>
                {shown.transformation.description}
              </p>
            )}
            {sufficiency === "partial" && (
              <span className={styles.partialHint}>
                По источникам состав шага подтверждён не полностью — проверьте
                сырьё и продукты.
              </span>
            )}
          </div>
        </section>

        {showInputs && (
          <section className={styles.block}>
            <span className={styles.blockIcon}>
              <ArrowDownIcon size={18} />
            </span>
            <div className={styles.blockBody}>
              <span className={styles.blockTitle}>
                Входные данные ({visibleInputs.length +
                  (anchorSide === "input" ? 1 : 0) +
                  (customSide === "input" ? customProducts.length : 0)})
              </span>
              {productList(visibleInputs, excludedInputs, toggleInput, "input")}
            </div>
          </section>
        )}

        {showOutputs && (
          <section className={styles.block}>
            <span className={styles.blockIcon}>
              <ArrowUpIcon size={18} />
            </span>
            <div className={styles.blockBody}>
              <span className={styles.blockTitle}>
                Выходные данные ({visibleOutputs.length +
                  (anchorSide === "output" ? 1 : 0) +
                  (customSide === "output" ? customProducts.length : 0)})
              </span>
              {productList(
                visibleOutputs,
                excludedOutputs,
                toggleOutput,
                "output",
              )}
            </div>
          </section>
        )}

        {/* Побочные продукты того же преобразования. На полотне — тоже
            выходы, но цепочка от них сама дальше не пойдёт. */}
        {visibleByproducts.length > 0 && (
          <section className={styles.block}>
            <span className={styles.blockIcon}>
              <BranchIcon size={18} />
            </span>
            <div className={styles.blockBody}>
              <span className={styles.blockTitle}>
                Побочные продукты ({visibleByproducts.length})
              </span>
              {productList(
                visibleByproducts,
                excludedByproducts,
                toggleByproduct,
                "byproduct",
              )}
            </div>
          </section>
        )}

        {/* Оговорки к шагу. Блока нет вовсе, когда сказать нечего: пустых
            «Примечаний» быть не должно — они читались бы как потерянный текст. */}
        {notes.length > 0 && (
          <section className={styles.block}>
            <span className={styles.blockIcon}>
              <BookIcon size={18} />
            </span>
            <div className={styles.blockBody}>
              <span className={styles.blockTitle}>Примечания</span>
              <ul className={styles.notes}>
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {/* ── Свой продукт: модель могла не предложить нужный, добавляем руками.
            Описание необязательно — без него узел встанет как «не заполнен»
            и его можно дописать позже в карточке. ── */}
        <div className={styles.customBox}>
          {!formOpen ? (
            <button
              type="button"
              className={styles.customToggle}
              onClick={() => setFormOpen(true)}
            >
              <span className={styles.customPlus}>
                <PlusIcon size={15} />
              </span>
              Добавить свой продукт
            </button>
          ) : (
            <div className={styles.customForm}>
              {/* Сторону не выбираем: шаг строится в одну сторону, и продукт
                  встаёт туда же, куда идёт построение. */}
              <div className={styles.customSideRow}>
                Продукт добавится
                {customSide === "input"
                  ? " во входы (построение вверх — сырьё)"
                  : " в выходы (построение вниз — продукт)"}
              </div>
              <input
                type="text"
                className={styles.customInput}
                placeholder="Название продукта"
                value={formName}
                autoFocus
                onChange={(e) => {
                  setFormName(e.target.value);
                  setFormError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addCustomProduct();
                }}
              />
              <textarea
                className={styles.customTextarea}
                placeholder="Описание (необязательно — можно заполнить позже)"
                rows={2}
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
              />
              {formError && (
                <div className={styles.customError}>{formError}</div>
              )}
              <div className={styles.customFormActions}>
                <button
                  type="button"
                  className={styles.customCancel}
                  onClick={() => {
                    setFormOpen(false);
                    setFormName("");
                    setFormDescription("");
                    setFormError(null);
                  }}
                >
                  Скрыть
                </button>
                <button
                  type="button"
                  className={styles.customAdd}
                  onClick={addCustomProduct}
                >
                  Добавить
                </button>
              </div>
            </div>
          )}
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.cancelBtn} onClick={onReject} disabled={savingStep}>
            Назад к обобщению
          </button>
          <span className={styles.actionsRight}>
            <button type="button" className={styles.retryBtn} onClick={onRetry} disabled={savingStep}>
              Повторить запрос
            </button>
            <button
              type="button"
              className={styles.acceptBtn}
              onClick={() => void handleAccept()}
              disabled={savingStep}
            >
              <PlusIcon size={17} />
              {savingStep ? "Сохраняем шаг…" : "Добавить шаг"}
            </button>
          </span>
        </div>
    </>
  );

  if (inline) return <div className={styles.inline}>{body}</div>;

  return (
    <div className={styles.overlay} onClick={() => { if (!accepting.current) onReject(); }}>
      <div
        className={styles.window}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <header className={styles.head}>
          <h3 className={styles.title}>Построение — «{anchorProductName}»</h3>
          <button
            type="button"
            className={styles.closeX}
            onClick={onReject}
            disabled={savingStep}
            aria-label="Закрыть"
          >
            <CloseIcon size={20} />
          </button>
        </header>

        <StepWizardSteps current={4} />
        {body}
      </div>
    </div>
  );
};
