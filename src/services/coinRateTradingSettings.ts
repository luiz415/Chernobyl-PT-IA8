import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db, isSimulationMode } from "../firebase/config";
import { loadUIState, saveUIState } from "../storage";
import { serverKey } from "../constants/servers";
import { DEFAULT_MARKET_FEE_PERCENT, type CoinPrices } from "../utils/coinRateArbitrage";
import { readBuyRateHistory, updateBuyRateHistory, writeBuyRateHistory } from "../utils/coinBuyRateHistory";

const CACHE_KEY = "rubinot_rc_trading_settings";
export const RC_TRADING_SETTINGS_EVENT = "rubinot:rc-trading-settings";
export interface CoinRateTradingSettings { buyRates: CoinPrices; feePercent: number | null }

export function sanitizeTradingSettings(rawRates: unknown, rawFee: unknown): CoinRateTradingSettings {
  const buyRates: CoinPrices = {};
  if (rawRates && typeof rawRates === "object" && !Array.isArray(rawRates)) {
    for (const [key, value] of Object.entries(rawRates)) {
      if (key && typeof value === "number" && Number.isFinite(value) && value > 0) buyRates[key] = value;
    }
  }
  const feePercent = rawFee === undefined ? DEFAULT_MARKET_FEE_PERCENT : typeof rawFee === "number" && Number.isFinite(rawFee) && rawFee >= 0 && rawFee <= 100 ? rawFee : null;
  return { buyRates, feePercent };
}
export function readTradingSettings(): CoinRateTradingSettings {
  const cached = loadUIState<Partial<CoinRateTradingSettings> | null>(CACHE_KEY, null);
  return sanitizeTradingSettings(cached?.buyRates, cached?.feePercent);
}
/** Espelho do listener já existente em appSettings/global, sem leitura adicional. */
export function writeTradingSettings(settings: CoinRateTradingSettings): void {
  const clean = sanitizeTradingSettings(settings.buyRates, settings.feePercent);
  saveUIState(CACHE_KEY, clean);
  try { window.dispatchEvent(new Event(RC_TRADING_SETTINGS_EVENT)); } catch { /* sem janela */ }
}

/** Atualiza somente os servidores tocados e a taxa, preservando mudanças concorrentes não relacionadas. */
export async function persistTradingSettings(buyEdits: Record<string, number | null>, feeEdit: number | null): Promise<CoinRateTradingSettings> {
  const edits: Record<string, number | null> = {};
  for (const [server, value] of Object.entries(buyEdits)) {
    const key = serverKey(server);
    if (!key || (value !== null && (!Number.isFinite(value) || value <= 0))) throw new Error("Valor de compra inválido.");
    edits[key] = value;
  }
  if (feeEdit !== null && (!Number.isFinite(feeEdit) || feeEdit < 0 || feeEdit > 100)) throw new Error("Taxa inválida.");
  const apply = (current: CoinRateTradingSettings): CoinRateTradingSettings => {
    const buyRates = { ...current.buyRates };
    for (const [key, value] of Object.entries(edits)) {
      if (value === null) delete buyRates[key]; else buyRates[key] = value;
    }
    return { buyRates, feePercent: feeEdit ?? current.feePercent };
  };
  if (!Object.keys(edits).length && feeEdit === null) return readTradingSettings();
  if (isSimulationMode || !db) {
    const current = readTradingSettings();
    const next = apply(current);
    const history = updateBuyRateHistory(readBuyRateHistory(), current.buyRates, edits, () => Date.now());
    if (history.changed) writeBuyRateHistory(history.history);
    writeTradingSettings(next);
    return next;
  }
  const ref = doc(db, "appSettings", "global");
  const next = await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    const data = snap.exists() ? snap.data() : {};
    const current = sanitizeTradingSettings(data.serverCoinBuyRates, data.coinMarketFeePercent);
    const result = apply(current);
    const changedRates = JSON.stringify(current.buyRates) !== JSON.stringify(result.buyRates);
    const changedFee = current.feePercent !== result.feePercent;
    if (changedRates || changedFee) {
      const update: Record<string, unknown> = {};
      if (changedRates) {
        update.serverCoinBuyRates = result.buyRates;
        update.serverCoinBuyRateHistory = updateBuyRateHistory(data.serverCoinBuyRateHistory, current.buyRates, edits, serverTimestamp).history;
      }
      if (changedFee) update.coinMarketFeePercent = result.feePercent;
      if (snap.exists()) tx.update(ref, update); else tx.set(ref, update);
    }
    return result;
  });
  // O listener global é a fonte do espelho remoto: não aplicar aqui uma
  // resposta de transação que possa chegar depois de um snapshot mais novo.
  return next;
}
