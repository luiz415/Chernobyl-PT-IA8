// ============================================================================
// TIMER (143ª) — SOM PRÓPRIO E ISOLADO.
// ----------------------------------------------------------------------------
// Bip SIMPLES e claramente DIFERENTE do som das notificações do app
// (utils/notificationSound.ts: sine em dois tons 659→880 Hz, ~0,3s):
//   • warn10 (faltam 10s do ciclo): tom único GRAVE-médio, onda triangular;
//   • final (3s/2s/1s): tom único AGUDO e curto, onda quadrada suave.
//
// ISOLAMENTO TOTAL (requisito): AudioContext PRÓPRIO — não compartilha nada
// com o canal de notificações, não lê a preferência global de som das
// notificações e não interfere nos demais alertas sonoros nem nos sons do
// bot do Telegram (que vivem no Telegram, fora do app). Falha de áudio é
// silenciosa (navegador pode bloquear antes da 1ª interação; o clique em
// "Iniciar" já desbloqueia o contexto na prática).
// ============================================================================

import type { TimerBeepKind } from "./timerCore";

let timerAudioContext: AudioContext | null = null;

function getTimerAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    if (!timerAudioContext || timerAudioContext.state === "closed") {
      timerAudioContext = new Ctor();
    }
    return timerAudioContext;
  } catch {
    return null;
  }
}

/** Dispara UM bip do Timer. Nunca lança; nunca toca nada além do próprio bip. */
export function playTimerBeep(kind: TimerBeepKind): void {
  try {
    const ctx = getTimerAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const start = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (kind === "warn10") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(523.25, start); // C5 — aviso dos 10s
    } else {
      osc.type = "square";
      osc.frequency.setValueAtTime(1318.5, start); // E6 — contagem final
    }

    const peak = kind === "warn10" ? 0.06 : 0.045;
    const duration = kind === "warn10" ? 0.22 : 0.12;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
    osc.onended = () => {
      try { osc.disconnect(); } catch {}
      try { gain.disconnect(); } catch {}
    };
  } catch {
    // Áudio bloqueado/indisponível: o Timer continua funcionando sem som.
  }
}
