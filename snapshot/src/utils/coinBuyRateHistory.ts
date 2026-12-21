import { loadUIState, saveUIState } from "../storage";

const CACHE = "rubinot_rc_buy_rate_history";
export interface BuyRateHistoryEntry { rate: number; updatedAt: number; prevRate?: number }
export type BuyRateHistory = Record<string, BuyRateHistoryEntry>;

/** Mantém somente a última alteração por servidor; data vem do servidor ao gravar remotamente. */
export function updateBuyRateHistory(raw: unknown, before: Record<string, number>, edits: Record<string, number | null>, now: () => unknown): { history: Record<string, unknown>; changed: boolean } {
  const history = raw && typeof raw === "object" && !Array.isArray(raw) ? {...raw as Record<string, unknown>} : {};
  let changed = false;
  for (const [key, value] of Object.entries(edits)) {
    const previous = before[key] || 0;
    const next = value ?? 0;
    if (previous === next) continue;
    history[key] = {rate: next, updatedAt: now(), ...(previous > 0 ? {prevRate: previous} : {})};
    changed = true;
  }
  return {history, changed};
}

/** Sem data válida ou com valor divergente, a interface não atribui histórico à cotação. */
export function sanitizeBuyRateHistory(raw: unknown): BuyRateHistory {
  const clean: BuyRateHistory = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return clean;
  for (const [key, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const data = entry as Record<string, unknown>;
    const at = typeof data.updatedAt === "number" ? data.updatedAt : data.updatedAt && typeof (data.updatedAt as {toMillis?: unknown}).toMillis === "function" ? (data.updatedAt as {toMillis: () => number}).toMillis() : 0;
    if (typeof data.rate !== "number" || !Number.isFinite(data.rate) || data.rate < 0 || !Number.isFinite(at) || at <= 0 || !Number.isFinite(new Date(at).getTime())) continue;
    clean[key] = {rate: data.rate, updatedAt: at, ...(typeof data.prevRate === "number" && Number.isFinite(data.prevRate) && data.prevRate > 0 ? {prevRate: data.prevRate} : {})};
  }
  return clean;
}
export function readBuyRateHistory(): BuyRateHistory { return sanitizeBuyRateHistory(loadUIState<unknown>(CACHE, {})); }
export function writeBuyRateHistory(raw: unknown): void { saveUIState(CACHE, sanitizeBuyRateHistory(raw)); }

export function rateHistoryIndicator(current: number, entry?: {rate: number; updatedAt: number; prevRate?: number}): { at: number | null; change: number | null } {
  if (!entry || !(current > 0) || entry.rate !== current || !Number.isFinite(entry.updatedAt) || entry.updatedAt <= 0) return {at: null, change: null};
  const change = typeof entry.prevRate === "number" && entry.prevRate > 0 ? (current - entry.prevRate) / entry.prevRate * 100 : null;
  return {at: entry.updatedAt, change: change !== null && Number.isFinite(change) ? change : null};
}
