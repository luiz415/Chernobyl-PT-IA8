// ============================================================================
// TIMER (143ª) — SERVIÇO SINGLETON (vive FORA do React).
// ----------------------------------------------------------------------------
// O estado inteiro é uma ÂNCORA absoluta (`startAtMs`) + o relógio real:
// fechar o modal NÃO interrompe nada — o módulo continua tocando os bips e
// qualquer reabertura do modal apenas volta a OBSERVAR o mesmo estado.
// Vale para Web e Electron igualmente (nenhuma API específica).
//
// PRECISÃO: o ticker (250ms) só serve para ACORDAR — todo valor exibido e
// todo bip são derivados de `Date.now()` contra a âncora (timerCore puro).
// Janela minimizada/aba em segundo plano podem atrasar o tick (throttling);
// ao acordar, o display volta ao tempo real instantaneamente e o dedupe por
// instante absoluto + tolerância impede bip duplicado ou rajada atrasada.
// `visibilitychange`/`focus` forçam um tick imediato na retomada.
//
// FIM DO TOTAL (25:00): o serviço para o ticker e silencia — nenhum som e
// nenhum reinício automático; a fase "finished" fica visível até o Reset.
// ============================================================================

import {
  computeTimerSnapshot,
  dueTimerBeep,
  TIMER_START_DELAY_MS,
  type TimerSnapshot,
} from "../utils/timerCore";
import { playTimerBeep } from "../utils/timerSound";

const TICK_MS = 250;
/** Preferência local do checkbox "Atraso de 3 segundos ao iniciar". */
const DELAY_PREF_KEY = "timer_start_delay_enabled";

type Listener = (snapshot: TimerSnapshot) => void;

let startAtMs: number | null = null;
let lastBeepAtMs = 0;
let tickerId: number | null = null;
const listeners = new Set<Listener>();

function notify(snapshot: TimerSnapshot): void {
  listeners.forEach(listener => {
    try { listener(snapshot); } catch { /* um observador quebrado não derruba o timer */ }
  });
}

function stopTicker(): void {
  if (tickerId !== null) {
    window.clearInterval(tickerId);
    tickerId = null;
  }
}

function tick(): void {
  const nowMs = Date.now();
  const snapshot = computeTimerSnapshot(startAtMs, nowMs);

  // Bips SOMENTE com o timer correndo — dedupe absoluto no núcleo puro.
  const beep = dueTimerBeep({ startAtMs, lastFiredAtMs: lastBeepAtMs, nowMs });
  if (beep) {
    lastBeepAtMs = beep.atMs;
    playTimerBeep(beep.kind);
  }

  if (snapshot.phase === "finished") {
    // 25:00 esgotado: encerra os DOIS contadores e os alertas — sem
    // reinício automático. O estado "finished" permanece até o Reset.
    stopTicker();
  }
  notify(snapshot);
}

function ensureTicker(): void {
  if (tickerId !== null) return;
  tickerId = window.setInterval(tick, TICK_MS);
}

// Retomada da janela/aba: tick imediato (display atualiza na hora; bips
// seguem protegidos pelo dedupe + tolerância do núcleo).
if (typeof window !== "undefined") {
  const wake = () => { if (tickerId !== null) tick(); };
  window.addEventListener("focus", wake);
  document.addEventListener("visibilitychange", wake);
}

/** Snapshot atual (para primeira renderização sem esperar um tick). */
export function getTimerSnapshot(): TimerSnapshot {
  return computeTimerSnapshot(startAtMs, Date.now());
}

/**
 * Inicia os DOIS contadores (ciclo 01:30 + total 25:00) na MESMA âncora.
 * Com `withDelay`, a âncora fica 3s no futuro (fase "waiting"): os bips são
 * derivados da âncora, então respeitam os tempos reais automaticamente.
 * Chamada ignorada se o timer já está aguardando/correndo (sem reinício
 * acidental por duplo clique).
 */
export function startTimer(withDelay: boolean): void {
  const current = computeTimerSnapshot(startAtMs, Date.now());
  if (current.phase === "waiting" || current.phase === "running") return;
  startAtMs = Date.now() + (withDelay ? TIMER_START_DELAY_MS : 0);
  lastBeepAtMs = 0;
  ensureTicker();
  tick();
}

/** Interrompe tudo e restaura 01:30 / 25:00. */
export function resetTimer(): void {
  startAtMs = null;
  lastBeepAtMs = 0;
  stopTicker();
  notify(getTimerSnapshot());
}

/**
 * Observa o timer. O retorno cancela a observação — SEM parar o timer:
 * fechar o modal mantém contagem e bips vivos enquanto o app estiver aberto.
 */
export function subscribeTimer(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readTimerDelayPref(): boolean {
  try {
    return localStorage.getItem(DELAY_PREF_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeTimerDelayPref(value: boolean): void {
  try {
    localStorage.setItem(DELAY_PREF_KEY, value ? "true" : "false");
  } catch {}
}
