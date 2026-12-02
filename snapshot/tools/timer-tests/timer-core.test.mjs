// ============================================================================
// HARNESS — Timer (143ª): núcleo puro de tempo e bips (src/utils/timerCore.ts).
// O arquivo não tem dependências: é compilado isoladamente com o tsc do
// projeto para um diretório temporário e importado como ESM.
// Rodar da raiz: node tools/timer-tests/timer-core.test.mjs
// ============================================================================
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const outDir = mkdtempSync(join(tmpdir(), "timer-core-"));
execFileSync("./node_modules/.bin/tsc", [
  "src/utils/timerCore.ts",
  "--outDir", outDir,
  "--module", "es2020",
  "--target", "es2020",
  "--moduleResolution", "node",
  "--skipLibCheck",
], { stdio: "inherit" });
const core = await import(pathToFileURL(join(outDir, "timerCore.js")).href);

const results = [];
function check(label, pass) {
  results.push({ label, pass });
  console.log(`  ${pass ? "✅" : "❌"} ${label}`);
}

const T0 = 1_780_000_000_000; // âncora de início
const CYCLE = core.TIMER_CYCLE_MS;   // 90_000
const TOTAL = core.TIMER_TOTAL_MS;   // 1_500_000

console.log("— Snapshot (fases e contadores) —");
{
  const idle = core.computeTimerSnapshot(null, T0);
  check("parado: 01:30 e 25:00 cheios", idle.phase === "idle" && idle.cycleRemainingMs === CYCLE && idle.totalRemainingMs === TOTAL);

  // Atraso de 3s: aguardando, contadores cheios e parados.
  const waiting = core.computeTimerSnapshot(T0 + 3000, T0 + 1000);
  check("aguardando (atraso de 3s): contadores cheios + restante do atraso",
    waiting.phase === "waiting" && waiting.waitingRemainingMs === 2000
    && waiting.cycleRemainingMs === CYCLE && waiting.totalRemainingMs === TOTAL);

  const start = core.computeTimerSnapshot(T0, T0);
  check("início exato: correndo com 01:30 e 25:00", start.phase === "running" && start.cycleRemainingMs === CYCLE && start.totalRemainingMs === TOTAL);

  const mid = core.computeTimerSnapshot(T0, T0 + 10_000);
  check("10s decorridos: ciclo 80s, total 1490s", mid.cycleRemainingMs === 80_000 && mid.totalRemainingMs === TOTAL - 10_000);

  // Reinício AUTOMÁTICO do ciclo: em k·90s o ciclo volta cheio e o total segue.
  const turn = core.computeTimerSnapshot(T0, T0 + CYCLE);
  check("virada do ciclo (90s): ciclo reinicia cheio, total NÃO reinicia",
    turn.cycleRemainingMs === CYCLE && turn.totalRemainingMs === TOTAL - CYCLE);
  const turn5 = core.computeTimerSnapshot(T0, T0 + 5 * CYCLE + 30_000);
  check("5 ciclos + 30s: ciclo 60s, total coerente",
    turn5.cycleRemainingMs === 60_000 && turn5.totalRemainingMs === TOTAL - 5 * CYCLE - 30_000);

  // Precisão por tempo ABSOLUTO: um "despertar" atrasado não acumula erro.
  const lag = core.computeTimerSnapshot(T0, T0 + 123_456);
  check("despertar em instante arbitrário: valores exatos (sem drift)",
    lag.cycleRemainingMs === CYCLE - (123_456 % CYCLE) && lag.totalRemainingMs === TOTAL - 123_456);

  const done = core.computeTimerSnapshot(T0, T0 + TOTAL);
  check("25:00 esgotado: finished com tudo zerado (sem reinício)",
    done.phase === "finished" && done.cycleRemainingMs === 0 && done.totalRemainingMs === 0);
  const after = core.computeTimerSnapshot(T0, T0 + TOTAL + 999_999);
  check("muito depois do fim: permanece finished", after.phase === "finished");
}

console.log("\n— Bips (instantes, dedupe e tolerância) —");
{
  const due = (nowMs, lastFiredAtMs = 0, startAtMs = T0) =>
    core.dueTimerBeep({ startAtMs, lastFiredAtMs, nowMs });

  // Aviso aos 10s restantes do ciclo (80s decorridos).
  const warn = due(T0 + 80_000);
  check("bip de aviso EXATAMENTE aos 10s restantes", warn !== null && warn.kind === "warn10" && warn.atMs === T0 + 80_000);

  // Contagem final: 3s, 2s e 1s (87s/88s/89s do ciclo).
  check("bips finais em 00:03/00:02/00:01",
    due(T0 + 87_000)?.kind === "final" && due(T0 + 87_000)?.atMs === T0 + 87_000
    && due(T0 + 88_000, T0 + 87_000)?.atMs === T0 + 88_000
    && due(T0 + 89_000, T0 + 88_000)?.atMs === T0 + 89_000);

  // DEDUPE: mesmo instante consultado duas vezes nunca toca duas vezes.
  check("re-render/tick repetido não duplica bip", due(T0 + 80_100, T0 + 80_000) === null);

  // Tolerância: bip recém-passado toca; bip velho é descartado (sem rajada).
  check("bip 1s atrasado ainda toca (throttling de fundo)", due(T0 + 81_000)?.atMs === T0 + 80_000);
  check("bip passado além da tolerância NÃO toca (sem recuperação)", due(T0 + 82_000) === null);

  // Retomada muito atrasada: só o MAIS RECENTE toca (nunca rajada).
  const resumed = due(T0 + 88_400, 0);
  check("retomada atrasada: só o bip mais recente", resumed !== null && resumed.atMs === T0 + 88_000);

  // Ciclos seguintes: mesma grade deslocada (reinício automático).
  const c2 = due(T0 + CYCLE + 80_000);
  check("2º ciclo: aviso aos 10s de novo", c2 !== null && c2.kind === "warn10" && c2.atMs === T0 + CYCLE + 80_000);

  // Atraso de 3s ao iniciar: âncora no futuro — NENHUM bip antes do início
  // e todos os instantes deslocados (tempos reais, sem antecipação).
  const delayedStart = T0 + 3000;
  check("durante o atraso de início não há bip", due(T0 + 1000, 0, delayedStart) === null);
  check("com atraso, aviso cai em início+80s", due(delayedStart + 80_000, 0, delayedStart)?.atMs === delayedStart + 80_000);

  // Fim do total: nada toca em/em diante do fim; instantes de ciclo que
  // cairiam após o fim nem existem (último ciclo parcial de 60s é mudo).
  check("nenhum bip no fim do total ou depois", due(T0 + TOTAL) === null && due(T0 + TOTAL + 500) === null);
  const lastCycleStart = T0 + 16 * CYCLE; // resta só 60s de total
  check("ciclo parcial final (60s) não tem bips (cairiam após o fim)",
    due(lastCycleStart + 80_000 - 1) === null && due(T0 + TOTAL - 10_000) === null);

  // Parado: nunca toca.
  check("timer parado nunca bipa", core.dueTimerBeep({ startAtMs: null, lastFiredAtMs: 0, nowMs: T0 }) === null);
}

console.log("\n— Formatação —");
{
  check("90_000 ⇒ 01:30 e 1_500_000 ⇒ 25:00", core.formatTimerMs(90_000) === "01:30" && core.formatTimerMs(1_500_000) === "25:00");
  check("arredonda para cima (89.2s ⇒ 01:30; 0.4s ⇒ 00:01; 0 ⇒ 00:00)",
    core.formatTimerMs(89_200) === "01:30" && core.formatTimerMs(400) === "00:01" && core.formatTimerMs(0) === "00:00");
  check("10_000 ⇒ 00:10 (instante do aviso)", core.formatTimerMs(10_000) === "00:10");
}

const failed = results.filter(result => !result.pass);
console.log(`\n${failed.length === 0 ? "✅" : "❌"} ${results.length - failed.length}/${results.length} testes passaram.`);
if (failed.length > 0) process.exit(1);
