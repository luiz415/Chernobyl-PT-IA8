import { serverKey } from "../constants/servers";

export const DEFAULT_MARKET_FEE_PERCENT = 5;
export type CoinPrices = Record<string, number>;
export interface CoinOpportunity {
  server: string;
  buy: number;
  sell: number;
  gross: number;
  fee: number;
  net: number;
  returnPercent: number;
}

/** Valores são k por 1.000 RC, exatamente como a cotação de venda existente. */
export function analyzeCoinArbitrage(servers: readonly string[], buy: CoinPrices, sell: CoinPrices, feePercent: number | null) {
  const valid = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
  const mean = (values: number[]): number | null => values.length ? values.reduce((average, value, index) => average + (value - average) / (index + 1), 0) : null;
  const buyValues = servers.map(server => buy[serverKey(server)]).filter(valid);
  const sellValues = servers.map(server => sell[serverKey(server)]).filter(valid);
  const routes: CoinOpportunity[] = [];
  if (feePercent !== null && Number.isFinite(feePercent) && feePercent >= 0 && feePercent <= 100) {
    for (const server of servers) {
      const purchase = buy[serverKey(server)], sale = sell[serverKey(server)];
      if (!valid(purchase) || !valid(sale)) continue;
      const fee = sale * feePercent / 100;
      const gross = sale - purchase;
      const difference = gross - fee;
      const net = Math.abs(difference) <= Number.EPSILON * 16 * Math.max(purchase, sale, fee) ? 0 : difference;
      const returnPercent = net / purchase * 100;
      if ([fee, gross, net, returnPercent].every(Number.isFinite)) routes.push({ server, buy: purchase, sell: sale, gross, fee, net, returnPercent });
    }
  }
  routes.sort((a, b) => b.returnPercent - a.returnPercent || a.server.localeCompare(b.server, "pt-BR"));
  return { ranked: routes, averageBuy: mean(buyValues), averageSell: mean(sellValues), profitable: routes.filter(route => route.net > 0), unprofitable: routes.filter(route => route.net <= 0) };
}
