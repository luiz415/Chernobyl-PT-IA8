// ============================================================================
// TIMER (143ª) — NÚCLEO PURO de tempo e bips.
// ----------------------------------------------------------------------------
// Zero dependências e zero efeitos: tudo aqui é função pura sobre timestamps
// ABSOLUTOS (epoch ms). O serviço (timerService) e a UI (TimerFloat) derivam
// o estado inteiro de UMA âncora (`startAtMs`) + `Date.now()`:
//
//   • nada de "subtrair 1s por tick": atraso de timer, aba em segundo plano
//     ou janela minimizada NUNCA acumulam erro — o próximo cálculo volta ao
//     tempo real sozinho;
//   • os bips têm instantes ABSOLUTOS e determinísticos derivados da âncora;
//     o dedupe (`lastFiredAtMs`) e a janela de tolerância (`graceMs`) tornam
//     o disparo idempotente: re-render, retomada da janela ou dois ticks
//     seguidos jamais duplicam som, e tick perdido não gera rajada de
//     "recuperação" — bip velho demais é descartado em silêncio.
//
// Regras do produto:
//   • ciclo principal: 01:30 (90s), contínuo — ao zerar, reinicia sozinho;
//   • total do Boss: 25:00 (1500s), SEM reinício automático — ao zerar,
//     encerra os dois contadores e silencia os alertas;
//   • bip simples quando faltam EXATOS 10s no ciclo; bips a 3s, 2s e 1s;
//   • atraso opcional de 3s ao iniciar: a âncora é deslocada — os bips
//     respeitam os tempos REAIS (nenhuma antecipação/duplicação).
// ============================================================================

/** Duração do ciclo principal: 1 minuto e 30 segundos. */
export const TIMER_CYCLE_MS = 90_000;
/** Tempo total do Boss: 25 minutos. */
export const TIMER_TOTAL_MS = 25 * 60_000;
/** Atraso opcional de inicialização. */
export const TIMER_START_DELAY_MS = 3_000;
/** Aviso único do ciclo: faltando exatamente 10s. */
export const TIMER_WARN_BEFORE_MS = 10_000;
/**
 * Tolerância do disparo de bip: um bip só toca se o instante-alvo passou há
 * NO MÁXIMO esta janela. Cobre o throttling de ~1s de abas em segundo plano
 * sem permitir rajadas de bips atrasados ao retomar a janela.
 */
export const TIMER_BEEP_GRACE_MS = 1_500;

export type TimerPhase = "idle" | "waiting" | "running" | "finished";

export interface TimerSnapshot {
  phase: TimerPhase;
  /** Restante do ciclo atual (90s cheio quando idle/waiting/finished=0). */
  cycleRemainingMs: number;
  /** Restante do total do Boss (25min cheio quando idle/waiting). */
  totalRemainingMs: number;
  /** Restante do atraso de inicialização (>0 só em waiting). */
  waitingRemainingMs: number;
}

/**
 * Estado completo derivado da âncora + agora. `startAtMs === null` = parado.
 * A âncora pode estar no FUTURO (atraso de inicialização): fase "waiting",
 * contadores cheios e parados até o instante real de início.
 */
export function computeTimerSnapshot(startAtMs: number | null, nowMs: number): TimerSnapshot {
  if (startAtMs === null || !Number.isFinite(startAtMs)) {
    return { phase: "idle", cycleRemainingMs: TIMER_CYCLE_MS, totalRemainingMs: TIMER_TOTAL_MS, waitingRemainingMs: 0 };
  }
  if (nowMs < startAtMs) {
    return {
      phase: "waiting",
      cycleRemainingMs: TIMER_CYCLE_MS,
      totalRemainingMs: TIMER_TOTAL_MS,
      waitingRemainingMs: startAtMs - nowMs,
    };
  }
  const elapsed = nowMs - startAtMs;
  if (elapsed >= TIMER_TOTAL_MS) {
    return { phase: "finished", cycleRemainingMs: 0, totalRemainingMs: 0, waitingRemainingMs: 0 };
  }
  return {
    phase: "running",
    // Resto do ciclo corrente: em elapsed = k·90s o ciclo REINICIA cheio.
    cycleRemainingMs: TIMER_CYCLE_MS - (elapsed % TIMER_CYCLE_MS),
    totalRemainingMs: TIMER_TOTAL_MS - elapsed,
    waitingRemainingMs: 0,
  };
}

export type TimerBeepKind = "warn10" | "final";

export interface TimerBeepEvent {
  /** Instante ABSOLUTO do bip (determinístico — base do dedupe). */
  atMs: number;
  kind: TimerBeepKind;
}

/**
 * Todos os instantes de bip de um ciclo `k` (0-based) a partir da âncora:
 * aviso em −10s e contagem final em −3s/−2s/−1s. Instante igual ou após o
 * FIM DO TOTAL não existe (o total encerra tudo, inclusive sons).
 */
function cycleBeepEvents(startAtMs: number, cycleIndex: number): TimerBeepEvent[] {
  const base = startAtMs + cycleIndex * TIMER_CYCLE_MS;
  const endMs = startAtMs + TIMER_TOTAL_MS;
  const events: TimerBeepEvent[] = [
    { atMs: base + TIMER_CYCLE_MS - TIMER_WARN_BEFORE_MS, kind: "warn10" },
    { atMs: base + TIMER_CYCLE_MS - 3_000, kind: "final" },
    { atMs: base + TIMER_CYCLE_MS - 2_000, kind: "final" },
    { atMs: base + TIMER_CYCLE_MS - 1_000, kind: "final" },
  ];
  return events.filter(event => event.atMs < endMs);
}

/**
 * Bip DEVIDO neste tick, ou null. Regras (todas obrigatórias):
 *   • só com o timer efetivamente correndo (após a âncora, antes do fim);
 *   • `atMs` já alcançado, AINDA dentro da tolerância (`graceMs`) e
 *     ESTRITAMENTE depois de `lastFiredAtMs` (dedupe absoluto);
 *   • se mais de um instante couber na janela (tick muito atrasado), vale
 *     só o MAIS RECENTE — os perdidos são descartados, nunca "recuperados".
 * O chamador registra `lastFiredAtMs = atMs` ao tocar.
 */
export function dueTimerBeep(input: {
  startAtMs: number | null;
  lastFiredAtMs: number;
  nowMs: number;
  graceMs?: number;
}): TimerBeepEvent | null {
  const { startAtMs, lastFiredAtMs, nowMs } = input;
  const graceMs = input.graceMs ?? TIMER_BEEP_GRACE_MS;
  if (startAtMs === null || !Number.isFinite(startAtMs)) return null;
  if (nowMs < startAtMs) return null;                       // ainda aguardando
  if (nowMs >= startAtMs + TIMER_TOTAL_MS) return null;     // total encerrado
  const elapsed = nowMs - startAtMs;
  const currentCycle = Math.floor(elapsed / TIMER_CYCLE_MS);
  // O tick pode acordar logo após a virada do ciclo com um bip do ciclo
  // ANTERIOR ainda dentro da tolerância — por isso os dois são examinados.
  const candidates = [
    ...(currentCycle > 0 ? cycleBeepEvents(startAtMs, currentCycle - 1) : []),
    ...cycleBeepEvents(startAtMs, currentCycle),
  ].filter(event => event.atMs <= nowMs
    && nowMs - event.atMs <= graceMs
    && event.atMs > lastFiredAtMs);
  if (candidates.length === 0) return null;
  return candidates.reduce((latest, event) => (event.atMs > latest.atMs ? event : latest));
}

/** "mm:ss" com arredondamento para CIMA (89.2s restantes exibe 01:30). */
export function formatTimerMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
