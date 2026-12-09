export const PROCESS_FACT_LIMIT = 12;
export const PROCESS_FACT_STATEMENT_LIMIT = 240;
export const PROCESS_FACT_EXCERPT_LIMIT = 600;

// Скрывает вкладку и передачу записей в чат. Данные графа сохраняются как прежде.
export const isProcessFactsEnabled = () => import.meta.env.VITE_PROCESS_FACTS === "true";

export const PROCESS_FACT_KINDS = {
  input: "Сырьё",
  output: "Продукт",
  byproduct: "Побочный продукт",
  alternative: "Альтернативный процесс",
  other: "Другой факт",
} as const;

export const PROCESS_FACT_STATUSES = {
  pending: "Требует проверки",
  partial: "Частично подтверждён",
  confirmed: "Подтверждён",
} as const;

export type ProcessFactKind = keyof typeof PROCESS_FACT_KINDS;
export type ProcessFactStatus = keyof typeof PROCESS_FACT_STATUSES;

export interface ProcessFactSource {
  documentId: number;
  sectionId: number;
  title: string;
  pages: string;
  pdfPage: number;
}

export interface ProcessFact {
  id: string;
  kind: ProcessFactKind;
  statement: string;
  status: ProcessFactStatus;
  excerpt?: string;
  source?: ProcessFactSource;
}

const clean = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function readSource(raw: unknown): ProcessFactSource | undefined {
  if (!raw || typeof raw !== "object") return;
  const { documentId, sectionId, pdfPage, title, pages } = raw as Partial<ProcessFactSource>;
  if (!positive(documentId) || !positive(sectionId) || !positive(pdfPage)) return;
  const label = clean(title, 240);
  const range = clean(pages, 64);
  if (label && range) return { documentId, sectionId, pdfPage, title: label, pages: range };
}

export function readProcessFacts(value: unknown): ProcessFact[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  return value.slice(0, PROCESS_FACT_LIMIT).flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const id = clean(raw.id, 120);
    const statement = clean(raw.statement, PROCESS_FACT_STATEMENT_LIMIT);
    if (!id || ids.has(id) || !statement || typeof raw.kind !== "string" || !Object.hasOwn(PROCESS_FACT_KINDS, raw.kind)) return [];
    ids.add(id);
    const source = readSource(raw.source);
    const excerpt = clean(raw.excerpt, PROCESS_FACT_EXCERPT_LIMIT);
    const status = source && excerpt && typeof raw.status === "string" && Object.hasOwn(PROCESS_FACT_STATUSES, raw.status)
      ? raw.status as ProcessFactStatus : "pending";
    return [{ id, kind: raw.kind as ProcessFactKind, statement, status, ...(excerpt ? { excerpt } : {}), ...(source ? { source } : {}) }];
  });
}

export function processFactSource({ documentId, sectionId, pdfPage }: ProcessFactSource): string {
  return `local-sources/documents/${documentId}/file?section=${sectionId}#page=${pdfPage}`;
}

export function summarizeProcessFacts(facts: ProcessFact[]) {
  const counts = { confirmed: 0, partial: 0, pending: 0 };
  for (const fact of facts) counts[fact.status]++;
  return counts;
}
