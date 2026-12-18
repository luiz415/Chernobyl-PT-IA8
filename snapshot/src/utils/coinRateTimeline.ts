/** Eventos imutáveis; cada operação pode alterar vários servidores. */
export interface CoinRateChange {
  at: number;
  rates: Record<string, number>;
}
export interface DailyCoinRate {
  day: string; // UTC, YYYY-MM-DD
  server: string;
  rate: number; // 0 representa remoção de cotação
  at: number;
}

/** Última alteração conhecida do dia UTC, sem preencher dias sem registro. */
export function dailyCoinRates(events: CoinRateChange[]): DailyCoinRate[] {
  const daily = new Map<string, DailyCoinRate>();
  for (const event of events) {
    if (!Number.isFinite(event.at) || event.at <= 0 || !event.rates || typeof event.rates !== 'object') continue;
    const date = new Date(event.at);
    if (!Number.isFinite(date.getTime())) continue;
    const day = date.toISOString().slice(0, 10);
    for (const [server, value] of Object.entries(event.rates)) {
      if (!server || typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
      const key = `${day}\0${server}`;
      const previous = daily.get(key);
      if (!previous || previous.at <= event.at) daily.set(key, {day, server, rate: value, at: event.at});
    }
  }
  return Array.from(daily.values()).sort((a, b) => a.day.localeCompare(b.day) || a.server.localeCompare(b.server));
}
