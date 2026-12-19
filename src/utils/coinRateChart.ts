import type { CoinRatePoint } from "./coinRateTimeline";

export interface ChartRatePoint {
  at: number;
  /** null = desconhecido ou cotação removida, nunca zero inventado. */
  rate: number | null;
  sourceAt: number | null;
}
export interface CoinRateSeries {
  server: string;
  points: ChartRatePoint[];
  initial: number | null;
  current: number | null;
  absolute: number | null;
  percent: number | null;
  inconsistent: boolean;
  lastKnownAt: number | null;
}
export interface CoinRateChartData {
  start: number;
  end: number;
  times: number[];
  series: CoinRateSeries[];
}

/**
 * Linha temporal comum, sem interpolar nem extrapolar antes do primeiro
 * registro. Para cada instante usa o último registro anterior ou no instante;
 * uma remoção (rate 0) torna a taxa desconhecida até nova cotação. O período
 * ilimitado compara a primeira cotação positiva registrada de cada servidor.
 */
export function buildCoinRateChartData(rows: CoinRatePoint[], servers: string[], requestedStart: number | null, now: number, officialRates?: Record<string, number>): CoinRateChartData {
  if (!Number.isFinite(now) || now <= 0 || (requestedStart !== null && (!Number.isFinite(requestedStart) || requestedStart > now))) throw new Error("Período inválido.");
  const selected = new Set(servers);
  const sorted = rows.filter(row => selected.has(row.server) && Number.isFinite(row.at) && row.at > 0 && row.at <= now && Number.isFinite(row.rate) && row.rate >= 0)
    .slice().sort((a,b) => a.at - b.at || a.sequence - b.sequence);
  const start = requestedStart ?? (sorted[0]?.at ?? now);
  const times = Array.from(new Set([start, now, ...sorted.filter(row => row.at >= start).map(row => row.at)])).sort((a,b) => a-b);
  const series = [...selected].map(server => {
    const history = sorted.filter(row => row.server === server);
    let cursor = 0;
    let latest: CoinRatePoint | undefined;
    const points = times.map(at => {
      while (cursor < history.length && history[cursor].at <= at) latest = history[cursor++];
      return {at, rate: latest && latest.rate > 0 ? latest.rate : null, sourceAt: latest?.at ?? null};
    });
    // Em "todo histórico" a referência é a primeira cotação disponível do
    // próprio servidor, não o primeiro registro dos outros servidores.
    const initial = requestedStart === null ? (history.find(row => row.rate > 0)?.rate ?? null) : points[0].rate;
    const recordedCurrent = points[points.length - 1].rate;
    const official = officialRates ? officialRates[server] : recordedCurrent;
    const current = typeof official === "number" && Number.isFinite(official) && official > 0 ? official : null;
    // Um registro excluído pode fazer o último histórico divergir do valor
    // atual. Não é seguro inventar a data da alteração que ficou ausente.
    const inconsistent = !!officialRates && current !== recordedCurrent;
    const absolute = !inconsistent && initial !== null && current !== null ? current - initial : null;
    const percent = absolute !== null && initial !== null && initial > 0 ? absolute / initial * 100 : null;
    const lastKnownAt = history[history.length - 1]?.at ?? null;
    return {server, points: inconsistent ? points.map(point => lastKnownAt === null || point.at > lastKnownAt ? {...point, rate:null} : point) : points, initial, current, absolute, percent, inconsistent, lastKnownAt};
  });
  return {start, end:now, times, series};
}

/** Rótulo de eixo em UTC, sem descartar precisão dos dados originais. */
export function formatCoinRateChartDate(at: number): string {
  const date = new Date(at);
  return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${String(date.getUTCFullYear()).slice(-2)}`;
}
