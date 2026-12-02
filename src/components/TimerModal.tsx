import { useEffect, useState } from "react";
import { AppWindow, Hourglass, Pin, PinOff, Play, RotateCcw, TimerIcon, X } from "lucide-react";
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
// TIMER (143ª) — MODAL + BOTÃO DO CABEÇALHO.
// ----------------------------------------------------------------------------
// O modal é só um OBSERVADOR do timerService (singleton fora do React):
// fechar a janela não interrompe contagem nem bips — reabrir volta a exibir
// o MESMO estado. Cores guiam a leitura do tempo restante do ciclo:
//   • esmeralda: ciclo normal;            • âmbar: últimos 10s (pós-aviso);
//   • vermelho pulsante: últimos 3s;      • slate: aguardando o atraso de 3s.
// Mesmo padrão visual dos demais modais (overlay app-modal-* + th-tokens).
//
// JANELA FLUTUANTE (144ª, só desktop/Electron): o botão "Janela Flutuante"
// abre uma vista minimalista via ExternalWindow com frameName "timer-float"
// — o processo principal a cria SEM a barra de título nativa, fixada no
// topo (pino alternável) e fora da barra de tarefas. Como o portal renderiza
// o React da JANELA PRINCIPAL dentro da filha, o estado continua no
// timerService (fonte única): fechar o modal, a flutuante ou ambos nunca
// interrompe a contagem. A flutuante também sobrevive ao fechamento do
// modal (o componente permanece montado no App).
// ============================================================================

// Só o Electron expõe window.require — mesmo critério do restante do app.
const isElectron = typeof window !== "undefined" && !!(window as any).require;

/** Título da janela flutuante — chave de busca dos IPCs por título. */
const TIMER_FLOAT_TITLE = "Chernobyl PT — Timer";

/** Região de arrasto (sem barra nativa, o arrasto é por CSS). */
const DRAG_STYLE = { WebkitAppRegion: "drag" } as React.CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

interface Props {
  open: boolean;
  onClose: () => void;
}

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
 * Botão "Timer" do cabeçalho (ao lado do Câmbio). Observa SÓ a fase para o
 * ponto pulsante de "rodando em segundo plano" — o re-render fica contido
 * neste componente, nunca no App inteiro.
 */
export function TimerButton({ onClick }: { onClick: () => void }) {
  const snapshot = useTimerSnapshot(true);
  const active = snapshot.phase === "running" || snapshot.phase === "waiting";
  return (
    <button
      onClick={onClick}
      className="relative inline-flex items-center gap-0.5 sm:gap-1 rounded-md border border-[var(--th-line)]/80 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 hover:border-sky-500/50 hover:text-sky-200 transition-all duration-200 cursor-pointer"
      title="Timer — ciclos de 01:30 com bips e tempo total do Boss (25:00)"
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
 * Conteúdo da JANELA FLUTUANTE (144ª) — vista minimalista do mesmo
 * timerService. Sem barra nativa: a faixa superior é a região de arrasto,
 * com pino (fixar no topo) e fechar próprios.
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
        style={{ background: "radial-gradient(110px 64px at 50% 66%, rgba(56,189,248,0.08), transparent 70%)" }}
      />

      {/* Barra de título própria (região de arrasto) */}
      <div
        className="relative flex h-[34px] shrink-0 items-center gap-1.5 border-b border-white/10 bg-gradient-to-b from-white/[0.07] to-transparent pl-2.5 pr-1.5"
        style={DRAG_STYLE}
      >
        <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-sky-300/90">
          <TimerIcon size={13} /> Timer
        </span>
        <span className="flex-1" />
        <label
          className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 cursor-pointer select-none transition-colors hover:bg-white/[0.09]"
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
            className="h-3.5 w-3.5 accent-sky-500 cursor-pointer"
          />
          <span className="text-[10px] font-bold text-slate-400">3s</span>
        </label>
        <span className="flex items-center gap-1" style={NO_DRAG_STYLE}>
          <button
            onClick={() => applyPin(!pinned)}
            className={`flex h-[26px] w-[32px] items-center justify-center rounded-md border transition-colors cursor-pointer ${
              pinned
                ? "border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 hover:text-amber-200"
                : "border-white/10 bg-white/[0.04] text-slate-400 hover:bg-white/10 hover:text-slate-200"
            }`}
            title={pinned ? "Fixado no topo — clique para soltar" : "Solto — clique para fixar sobre outros programas"}
          >
            {pinned ? <Pin size={14} /> : <PinOff size={14} />}
          </button>
          <button
            onClick={onCloseWindow}
            className="flex h-[26px] w-[32px] items-center justify-center rounded-md border border-white/10 bg-white/[0.04] text-slate-400 transition-colors hover:border-red-400/40 hover:bg-red-500/20 hover:text-red-300 cursor-pointer"
            title="Fechar a janela flutuante (o Timer continua no app)"
          >
            <X size={14} />
          </button>
        </span>
      </div>

      {/* Miolo: Iniciar | contador + Boss | Reset */}
      <div className="relative flex min-h-0 flex-1 items-stretch gap-1.5 px-2 pb-2 pt-1.5">
        <button
          onClick={() => startTimer(delayEnabled)}
          disabled={running || waiting}
          className="flex w-[48px] shrink-0 items-center justify-center rounded-lg border border-emerald-400/40 bg-gradient-to-b from-emerald-500/25 to-emerald-500/5 text-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all hover:from-emerald-500/35 hover:to-emerald-500/15 hover:text-emerald-200 hover:shadow-[0_0_14px_rgba(16,185,129,0.25)] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:shadow-none cursor-pointer"
          title="Iniciar"
        >
          <Play size={20} />
        </button>

        <div className="flex min-w-0 flex-1 flex-col items-center justify-center">
          {waiting ? (
            <span className="flex flex-col items-center gap-0.5 text-center text-[11px] font-black uppercase leading-tight tracking-wider text-sky-300 animate-pulse">
              <Hourglass size={15} />
              Início em {Math.max(1, Math.ceil(waitingRemainingMs / 1000))}…
            </span>
          ) : (
            <span
              className={`font-mono font-black leading-none tracking-tight transition-colors ${cycleTone}`}
              style={{ fontSize: "34px", textShadow: accent.glow }}
            >
              {formatTimerMs(running || finished ? cycleRemainingMs : 90_000)}
            </span>
          )}
          <span className="mt-1 inline-flex items-baseline gap-1" title="Tempo total do Boss">
            <span className="text-[8px] font-black uppercase tracking-[0.16em] text-slate-500">Boss</span>
            <span className={`font-mono text-[11px] font-bold ${finished ? "text-red-400" : running ? "text-sky-300/90" : "text-slate-400"}`}>
              {formatTimerMs(totalRemainingMs)}
            </span>
          </span>
        </div>

        <button
          onClick={resetTimer}
          disabled={phase === "idle"}
          className="flex w-[48px] shrink-0 items-center justify-center rounded-lg border border-rose-400/40 bg-gradient-to-b from-rose-500/20 to-rose-500/5 text-rose-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all hover:from-rose-500/30 hover:to-rose-500/10 hover:text-rose-200 hover:shadow-[0_0_14px_rgba(244,63,94,0.25)] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:shadow-none cursor-pointer"
          title="Reset"
        >
          <RotateCcw size={20} />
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

export default function TimerModal({ open, onClose }: Props) {
  const snapshot = useTimerSnapshot(open);
  const [delayEnabled, setDelayEnabled] = useState(readTimerDelayPref);
  // Janela flutuante (144ª): estado FORA do bloco condicional do modal — a
  // flutuante sobrevive ao fechamento do modal (o componente segue montado
  // no App). `floatInstance` zera o estado interno a cada reabertura.
  const [floatOpen, setFloatOpen] = useState(false);
  const [floatSignal, setFloatSignal] = useState(0);
  const [floatInstance, setFloatInstance] = useState(0);

  useEffect(() => {
    if (open) setDelayEnabled(readTimerDelayPref());
  }, [open]);

  const openFloat = () => {
    setFloatInstance(value => value + 1);
    setFloatSignal(value => value + 1);
    setFloatOpen(true);
  };

  const floatWindow = isElectron ? (
    <ExternalWindow
      open={floatOpen}
      onClose={() => setFloatOpen(false)}
      title={TIMER_FLOAT_TITLE}
      width={236}
      height={118}
      frameName="timer-float"
      resizable={false}
      focusSignal={floatSignal}
    >
      <TimerFloatContent key={floatInstance} onCloseWindow={() => setFloatOpen(false)} />
    </ExternalWindow>
  ) : null;

  if (!open) return floatWindow;

  const { phase, cycleRemainingMs, totalRemainingMs, waitingRemainingMs } = snapshot;
  const running = phase === "running";
  const waiting = phase === "waiting";
  const finished = phase === "finished";
  const cycleSeconds = Math.ceil(cycleRemainingMs / 1000);

  // Cor do ciclo conforme a urgência (aviso aos 10s; contagem final aos 3s).
  const cycleTone = !running
    ? "text-slate-400"
    : cycleSeconds <= 3
      ? "text-red-400 animate-pulse"
      : cycleSeconds <= 10
        ? "text-amber-300"
        : "text-emerald-300";
  const cycleRing = !running
    ? "border-[var(--th-line)]/50"
    : cycleSeconds <= 3
      ? "border-red-500/60 shadow-[0_0_18px_rgba(248,113,113,0.25)]"
      : cycleSeconds <= 10
        ? "border-amber-500/50 shadow-[0_0_14px_rgba(251,191,36,0.18)]"
        : "border-emerald-500/40";
  const totalFraction = Math.max(0, Math.min(1, totalRemainingMs / (25 * 60_000)));

  return (
    <>
    {floatWindow}
    <div className="app-modal-overlay fixed inset-0 z-[1300] flex items-center justify-center bg-black/75 backdrop-blur-sm" onClick={onClose}>
      <div
        className="app-modal-frame w-full max-w-xs rounded-xl border border-[var(--th-line)]/60 bg-[var(--th-bg-raised)] shadow-2xl shadow-black/60"
        onClick={event => event.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--th-line)]/40">
          <div className="flex items-center gap-2 min-w-0">
            <TimerIcon size={16} className="text-sky-400 flex-shrink-0" />
            <div className="min-w-0">
              <span className="block text-sm font-bold text-sky-200 uppercase tracking-wider">Timer</span>
              <span className="block text-[10px] text-slate-500">Ciclos de 01:30 · Boss 25:00</span>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-white/5 transition-colors cursor-pointer" title="Fechar (o Timer continua em segundo plano)">
            <X size={16} />
          </button>
        </div>

        <div className="px-4 py-4 space-y-4">
          {/* Aguardando o atraso de 3s: estado explícito antes do início. */}
          {waiting && (
            <div className="flex items-center justify-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 animate-pulse">
              <Hourglass size={14} className="text-sky-300" />
              <span className="text-[11px] font-bold text-sky-200 uppercase tracking-wider">
                Aguardando início… {Math.max(1, Math.ceil(waitingRemainingMs / 1000))}
              </span>
            </div>
          )}

          {/* Contador PRINCIPAL — ciclo de 01:30 */}
          <div className={`rounded-xl border bg-black/30 px-4 py-3 text-center transition-colors ${cycleRing}`}>
            <span className="block text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500">Ciclo atual</span>
            <span className={`block font-mono font-black leading-none tracking-tight transition-colors ${cycleTone}`} style={{ fontSize: "52px" }}>
              {formatTimerMs(running || finished ? cycleRemainingMs : 90_000)}
            </span>
            <span className="block mt-1 text-[9px] text-slate-500">
              {finished ? "encerrado" : "reinicia sozinho a cada 01:30 · bip aos 10s · 3s/2s/1s"}
            </span>
          </div>

          {/* Contador TOTAL — 25:00 do Boss */}
          <div className="rounded-lg border border-[var(--th-line)]/50 bg-black/20 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500">Tempo total do Boss</span>
              <span className={`font-mono text-lg font-black leading-none ${finished ? "text-red-400" : running ? "text-sky-300" : "text-slate-400"}`}>
                {formatTimerMs(totalRemainingMs)}
              </span>
            </div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/5">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${finished ? "bg-red-500/70" : "bg-sky-500/70"}`}
                style={{ width: `${totalFraction * 100}%` }}
              />
            </div>
            {finished && (
              <p className="mt-1.5 text-[10px] font-bold text-red-300">
                ⏱ 25:00 esgotado — contadores e bips encerrados. Use Reset para recomeçar.
              </p>
            )}
          </div>

          {/* Controles */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => startTimer(delayEnabled)}
              disabled={running || waiting}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-emerald-300 transition-colors hover:bg-emerald-500/25 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <Play size={12} /> Iniciar
            </button>
            <button
              onClick={resetTimer}
              disabled={phase === "idle"}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <RotateCcw size={12} /> Reset
            </button>
          </div>

          {/* Janela flutuante (144ª) — só desktop: frameless + fixada no
              topo, com pino próprio. Na Web o recurso não existe
              (navegador não sobrepõe outros programas). */}
          {isElectron && (
            <button
              onClick={openFloat}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-sky-300 transition-colors hover:bg-sky-500/20 hover:text-sky-200 cursor-pointer"
              title="Abre o Timer em uma janela compacta sem bordas, fixada sobre outros programas (pino para soltar/fixar)"
            >
              <AppWindow size={12} /> Janela Flutuante
            </button>
          )}

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={delayEnabled}
              onChange={event => {
                setDelayEnabled(event.target.checked);
                writeTimerDelayPref(event.target.checked);
              }}
              className="h-4 w-4 accent-sky-500 cursor-pointer"
            />
            <span className="text-[11px] text-slate-400">Atraso de 3 segundos ao iniciar</span>
          </label>

          <p className="text-[9px] leading-snug text-slate-600">
            Fechar esta janela não interrompe o Timer — ele segue contando e
            tocando os bips em segundo plano enquanto o app estiver aberto.
          </p>
        </div>
      </div>
    </div>
    </>
  );
}
