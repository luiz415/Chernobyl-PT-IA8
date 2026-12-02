import { useEffect, useState } from "react";
import { Hourglass, Pin, PinOff, Play, RotateCcw, TimerIcon, X } from "lucide-react";
import ExternalWindow from "./ExternalWindow";
import {
  getTimerSnapshot,
  readTimerDelayPref,
  resetTimer,
  startTimer,
  subscribeTimer,
  writeTimerDelayPref,
} from "../services/timerService";
import { formatTimerMs, type TimerSnapshot } from "../utils/timerCore";

// ============================================================================
// TIMER (143ª/144ª) — BOTÃO DO CABEÇALHO + JANELA FLUTUANTE.
// ----------------------------------------------------------------------------
// O antigo modal foi REMOVIDO: o botão "Timer" abre direto a janela
// flutuante — uma vista extremamente compacta (cabeçalho + uma linha) que é
// só um OBSERVADOR do timerService (singleton fora do React): fechar a
// janela não interrompe contagem nem bips; reabrir volta a exibir o MESMO
// estado. Cores guiam a leitura do ciclo:
//   • esmeralda: ciclo normal;            • âmbar: últimos 10s (pós-aviso);
//   • vermelho pulsante: últimos 3s;      • slate: aguardando o atraso de 3s.
//
// No DESKTOP (Electron) a janela nasce sem a barra nativa do Windows
// (frameName "timer-float" → frame:false no processo principal), fixada no
// topo (pino alternável via IPC), fora da barra de tarefas e com a ÚLTIMA
// POSIÇÃO persistida pelo processo principal (sobrevive a fechar a janela e
// o app). Na WEB abre como popup comum do navegador (sem pino — navegador
// não sobrepõe outros programas).
// ============================================================================

// Só o Electron expõe window.require — mesmo critério do restante do app.
const isElectron = typeof window !== "undefined" && !!(window as any).require;

/** Título da janela flutuante — chave de busca dos IPCs por título. */
const TIMER_FLOAT_TITLE = "Chernobyl PT — Timer";

/** Região de arrasto (sem barra nativa, o arrasto é por CSS). */
const DRAG_STYLE = { WebkitAppRegion: "drag" } as React.CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

function useTimerSnapshot(active: boolean): TimerSnapshot {
  const [snapshot, setSnapshot] = useState<TimerSnapshot>(getTimerSnapshot);
  useEffect(() => {
    if (!active) return;
    setSnapshot(getTimerSnapshot());
    return subscribeTimer(setSnapshot);
  }, [active]);
  return snapshot;
}

/**
 * Botão "Timer" do cabeçalho (ao lado do Câmbio) — abre/foca a janela
 * flutuante. Observa SÓ a fase para o ponto pulsante de "rodando em segundo
 * plano" — o re-render fica contido neste componente, nunca no App inteiro.
 */
export function TimerButton({ onClick }: { onClick: () => void }) {
  const snapshot = useTimerSnapshot(true);
  const active = snapshot.phase === "running" || snapshot.phase === "waiting";
  return (
    <button
      onClick={onClick}
      className="relative inline-flex items-center gap-0.5 sm:gap-1 rounded-md border border-[var(--th-line)]/80 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 hover:border-sky-500/50 hover:text-sky-200 transition-all duration-200 cursor-pointer"
      title="Timer — janela flutuante com ciclos de 01:30 e tempo total do Boss (25:00)"
      style={{ padding: "clamp(2.7px, 0.54vh, 5.4px) clamp(5.4px, 0.9vw, 9px)", fontSize: "clamp(8.1px, 1.35vh, 9.9px)" }}
    >
      <TimerIcon size={11} className="sm:w-[13px] sm:h-[13px]" /> <span className="hidden sm:inline">Timer</span>
      {active && (
        <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_6px_rgba(52,211,153,0.9)]" aria-hidden="true" />
      )}
    </button>
  );
}

/**
 * Conteúdo da janela flutuante — cabeçalho (arrasto + 3s + pino + fechar) e
 * uma única linha: Iniciar | ciclo · Boss | Reset, com barra de progresso.
 */
function TimerFloatContent({ onCloseWindow }: { onCloseWindow: () => void }) {
  const snapshot = useTimerSnapshot(true);
  const [delayEnabled, setDelayEnabled] = useState(readTimerDelayPref);
  const [pinned, setPinned] = useState(true);

  // A janela NASCE fixada (alwaysOnTop no processo principal); este efeito
  // realinha o estado visual a cada (re)abertura da janela.
  useEffect(() => {
    setPinned(true);
    setDelayEnabled(readTimerDelayPref());
  }, []);

  const applyPin = (value: boolean) => {
    setPinned(value);
    try {
      const { ipcRenderer } = (window as any).require("electron");
      ipcRenderer.invoke("set-child-always-on-top", { title: TIMER_FLOAT_TITLE, value });
    } catch { /* fora do Electron o botão nem é renderizado */ }
  };

  const { phase, cycleRemainingMs, totalRemainingMs, waitingRemainingMs } = snapshot;
  const running = phase === "running";
  const waiting = phase === "waiting";
  const finished = phase === "finished";
  const cycleSeconds = Math.ceil(cycleRemainingMs / 1000);
  const cycleTone = !running
    ? "text-slate-400"
    : cycleSeconds <= 3
      ? "text-red-400 animate-pulse"
      : cycleSeconds <= 10
        ? "text-amber-300"
        : "text-emerald-300";

  // Efeitos visuais: brilho do contador e barra de progresso do ciclo,
  // ambos acompanhando a cor de urgência.
  const accent = !running
    ? { glow: "none", bar: "rgba(148,163,184,0.35)" }
    : cycleSeconds <= 3
      ? { glow: "0 0 22px rgba(248,113,113,0.45)", bar: "rgba(248,113,113,0.9)" }
      : cycleSeconds <= 10
        ? { glow: "0 0 20px rgba(251,191,36,0.40)", bar: "rgba(251,191,36,0.9)" }
        : { glow: "0 0 18px rgba(52,211,153,0.35)", bar: "rgba(52,211,153,0.9)" };
  const progressPct = running || finished
    ? Math.min(100, Math.max(0, (1 - cycleRemainingMs / 90_000) * 100))
    : 0;

  return (
    <div className="relative flex h-full flex-col select-none overflow-hidden" style={{ background: "var(--th-bg-raised, #0a0404)" }}>
      {/* Brilho ambiente discreto atrás do contador */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(60px 26px at 50% 70%, rgba(56,189,248,0.08), transparent 70%)" }}
      />

      {/* Barra de título própria (região de arrasto) */}
      <div
        className="relative flex h-[28px] shrink-0 items-center gap-1 border-b border-white/10 bg-gradient-to-b from-white/[0.07] to-transparent pl-2 pr-1"
        style={DRAG_STYLE}
      >
        <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-[0.14em] text-sky-300/90">
          <TimerIcon size={12} /> Timer
        </span>
        <span className="flex-1" />
        <label
          className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 cursor-pointer select-none transition-colors hover:bg-white/[0.09]"
          style={NO_DRAG_STYLE}
          title="Atraso de 3 segundos ao iniciar"
        >
          <input
            type="checkbox"
            checked={delayEnabled}
            onChange={event => {
              setDelayEnabled(event.target.checked);
              writeTimerDelayPref(event.target.checked);
            }}
            className="h-3 w-3 accent-sky-500 cursor-pointer"
          />
          <span className="text-[9px] font-bold text-slate-400">3s</span>
        </label>
        <span className="flex items-center gap-1" style={NO_DRAG_STYLE}>
          {isElectron && (
            <button
              onClick={() => applyPin(!pinned)}
              className={`flex h-[22px] w-[28px] items-center justify-center rounded-md border transition-colors cursor-pointer ${
                pinned
                  ? "border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 hover:text-amber-200"
                  : "border-white/10 bg-white/[0.04] text-slate-400 hover:bg-white/10 hover:text-slate-200"
              }`}
              title={pinned ? "Fixado no topo — clique para soltar" : "Solto — clique para fixar sobre outros programas"}
            >
              {pinned ? <Pin size={13} /> : <PinOff size={13} />}
            </button>
          )}
          <button
            onClick={onCloseWindow}
            className="flex h-[22px] w-[28px] items-center justify-center rounded-md border border-white/10 bg-white/[0.04] text-slate-400 transition-colors hover:border-red-400/40 hover:bg-red-500/20 hover:text-red-300 cursor-pointer"
            title="Fechar a janela flutuante (o Timer continua no app)"
          >
            <X size={13} />
          </button>
        </span>
      </div>

      {/* Linha única: Iniciar | ciclo · Boss | Reset */}
      <div className="relative flex min-h-0 flex-1 items-stretch gap-0.5 px-1 pb-1.5 pt-1">
        <button
          onClick={() => startTimer(delayEnabled)}
          disabled={running || waiting}
          className="flex w-[32px] shrink-0 items-center justify-center rounded-md border border-emerald-400/40 bg-gradient-to-b from-emerald-500/25 to-emerald-500/5 text-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all hover:from-emerald-500/35 hover:to-emerald-500/15 hover:text-emerald-200 hover:shadow-[0_0_14px_rgba(16,185,129,0.25)] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:shadow-none cursor-pointer"
          title="Iniciar"
        >
          <Play size={16} />
        </button>

        <div className="flex min-w-0 flex-1 items-center justify-center gap-1">
          {waiting ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-black uppercase tracking-wider text-sky-300 animate-pulse">
              <Hourglass size={13} /> {Math.max(1, Math.ceil(waitingRemainingMs / 1000))}…
            </span>
          ) : (
            <span
              className={`font-mono font-black leading-none tracking-tight transition-colors ${cycleTone}`}
              style={{ fontSize: "20px", textShadow: accent.glow }}
              title="Ciclo de 01:30"
            >
              {formatTimerMs(running || finished ? cycleRemainingMs : 90_000)}
            </span>
          )}
          <span className="h-3.5 w-px shrink-0 bg-white/15" />
          <span
            className={`font-mono text-[11px] font-bold leading-none ${finished ? "text-red-400" : running ? "text-sky-300/90" : "text-slate-400"}`}
            title="Tempo total do Boss"
          >
            {formatTimerMs(totalRemainingMs)}
          </span>
        </div>

        <button
          onClick={resetTimer}
          disabled={phase === "idle"}
          className="flex w-[32px] shrink-0 items-center justify-center rounded-md border border-rose-400/40 bg-gradient-to-b from-rose-500/20 to-rose-500/5 text-rose-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all hover:from-rose-500/30 hover:to-rose-500/10 hover:text-rose-200 hover:shadow-[0_0_14px_rgba(244,63,94,0.25)] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:shadow-none cursor-pointer"
          title="Reset"
        >
          <RotateCcw size={16} />
        </button>
      </div>

      {/* Progresso do ciclo (rodapé) */}
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/[0.06]">
        <div
          className="h-full transition-[width] duration-300 ease-linear"
          style={{ width: `${progressPct}%`, background: accent.bar, boxShadow: progressPct > 0 ? `0 0 8px ${accent.bar}` : "none" }}
        />
      </div>
    </div>
  );
}

interface Props {
  /** Incrementado pelo App a cada clique no botão Timer: abre (ou foca) a janela. */
  openSignal: number;
}

/**
 * Controlador da janela flutuante do Timer. Fica SEMPRE montado no App:
 * `openSignal` abre a janela (ou traz para frente se já aberta); o X da
 * própria janela fecha. `instance` zera o estado interno a cada reabertura.
 */
export default function TimerFloat({ openSignal }: Props) {
  const [open, setOpen] = useState(false);
  const [instance, setInstance] = useState(0);

  useEffect(() => {
    if (openSignal > 0) {
      setInstance(value => value + 1);
      setOpen(true);
    }
  }, [openSignal]);

  return (
    <ExternalWindow
      open={open}
      onClose={() => setOpen(false)}
      title={TIMER_FLOAT_TITLE}
      width={176}
      height={64}
      frameName="timer-float"
      resizable={false}
      focusSignal={openSignal}
    >
      <TimerFloatContent key={instance} onCloseWindow={() => setOpen(false)} />
    </ExternalWindow>
  );
}
