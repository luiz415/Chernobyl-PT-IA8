import { SERVER_OPTIONS, serverKey } from "../constants/servers";
import { loadUIState, saveUIState } from "../storage";

export type CoinRateChartView = "wave" | "step" | "points";
export type CoinRateChartScale = "compact" | "standard" | "expanded";
export type CoinRateChartPeriod = "all" | "7" | "30" | "90" | "365";
export interface CoinRateChartPreferences {
  selected: string[];
  period: CoinRateChartPeriod;
  view: CoinRateChartView;
  timeScale: CoinRateChartScale;
  updatedAt: number;
}
const periods = new Set(["all", "7", "30", "90", "365"]);
const validServers = new Set(SERVER_OPTIONS.map(serverKey));

export function sanitizeCoinRateChartPreferences(raw: unknown): CoinRateChartPreferences {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const selected = Array.isArray(value.selected) ? Array.from(new Set(value.selected.filter((item): item is string => typeof item === "string").map(serverKey).filter(key => validServers.has(key)))) : [];
  const period = typeof value.period === "string" && periods.has(value.period) ? value.period as CoinRateChartPeriod : "all";
  // Preferências de builds anteriores permanecem legíveis sem reviver opções removidas.
  const view: CoinRateChartView = value.view === "wave" || value.view === "area" ? "wave" : value.view === "points" ? "points" : "step";
  const timeScale: CoinRateChartScale = value.timeScale === "compact" || value.timeScale === "expanded" ? value.timeScale : "standard";
  const updatedAt = typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) && value.updatedAt >= 0 ? value.updatedAt : 0;
  return {selected, period, view, timeScale, updatedAt};
}
function storageKey(uid: string): string { return `rubinot_rc_chart_preferences_${encodeURIComponent(uid)}`; }
export function readCoinRateChartPreferences(uid: string, remote: unknown): CoinRateChartPreferences {
  const cloud = sanitizeCoinRateChartPreferences(remote);
  if (!uid) return cloud;
  const local = sanitizeCoinRateChartPreferences(loadUIState<unknown>(storageKey(uid), null));
  return local.updatedAt > cloud.updatedAt ? local : cloud;
}
export function saveLocalCoinRateChartPreferences(uid: string, prefs: CoinRateChartPreferences): boolean {
  if (!uid) return false;
  const clean = sanitizeCoinRateChartPreferences(prefs);
  saveUIState(storageKey(uid), clean);
  return JSON.stringify(sanitizeCoinRateChartPreferences(loadUIState<unknown>(storageKey(uid), null))) === JSON.stringify(clean);
}
