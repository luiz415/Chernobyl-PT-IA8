// ============================================================================
// TESTES DO NÚCLEO DE RECONEXÃO DE AUTENTICAÇÃO (auditoria do login)
//
// Sem rede, sem Firebase: transpila o código REAL (src/utils/authReconnect.ts,
// módulo puro) com o typescript do projeto e valida as três decisões que
// sustentam o comportamento exigido:
//   1. classificação de erro — queda de rede NUNCA vira "senha inválida";
//   2. backoff progressivo — tentativas controladas, sem flood de requisições;
//   3. janela de 15 minutos — persistência mínima exigida e encerramento após.
//
// Executar: node tools/auth-tests/reconnect.test.mjs
// ============================================================================

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..", "..");
const require = createRequire(import.meta.url);

const ts = require(path.join(ROOT, "node_modules", "typescript"));
const source = fs.readFileSync(path.join(ROOT, "src", "utils", "authReconnect.ts"), "utf8");
const transpiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const mod = { exports: {} };
new Function("exports", "module", "require", transpiled)(mod.exports, mod, require);
const { classifyAuthError, reconnectDelayMs, isWithinReconnectWindow, RECONNECT_WINDOW_MS, RECONNECT_DELAYS_MS, AUTH_STORAGE_KEYS } = mod.exports;

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass });
  console.log(`  ${pass ? "✅" : "❌"} ${name}${!pass && detail ? ` — ${detail}` : ""}`);
}

// ── 1. Classificação: REDE (re-tentável) ────────────────────────────────────
console.log("\n— Classificação: falhas de REDE (re-tentáveis) —");
{
  const networkErrors = [
    { code: "auth/network-request-failed", message: "Firebase: Error (auth/network-request-failed)." },
    { code: "unavailable", message: "The service is currently unavailable." },
    { message: "Failed to get document because the client is offline." },
    { message: "TypeError: Failed to fetch" },
    { code: "deadline-exceeded", message: "Deadline exceeded" },
    { message: "net::ERR_INTERNET_DISCONNECTED" }, // Electron/Chromium
    { code: "auth/timeout", message: "timeout" },
  ];
  networkErrors.forEach(err => {
    const c = classifyAuthError(err, false);
    check(`rede: ${err.code || err.message.slice(0, 40)}`, c.kind === "network", c.kind);
  });
  const unknownWhileOffline = classifyAuthError({ code: "auth/internal-error", message: "internal" }, true);
  check("erro ambíguo com navigator.onLine=false ⇒ rede", unknownWhileOffline.kind === "network");
  const net = classifyAuthError({ code: "auth/network-request-failed", message: "x" });
  check("mensagem de rede NUNCA menciona senha inválida", !net.message.toLowerCase().includes("inválid") && net.message.includes("credenciais estão corretas"));
}

// ── 2. Classificação: falhas DEFINITIVAS (param na hora) ───────────────────
console.log("\n— Classificação: falhas DEFINITIVAS —");
{
  check("wrong-password ⇒ credential", classifyAuthError({ code: "auth/wrong-password" }).kind === "credential");
  check("invalid-credential (SDK novo) ⇒ credential", classifyAuthError({ code: "auth/invalid-credential" }).kind === "credential");
  check("invalid-email ⇒ credential", classifyAuthError({ code: "auth/invalid-email" }).kind === "credential");
  check("mensagem de credencial é a clássica", classifyAuthError({ code: "auth/wrong-password" }).message === "E-mail ou senha inválidos.");
  check("user-not-found ⇒ blocked (usuário não cadastrado)", classifyAuthError({ code: "auth/user-not-found" }).kind === "blocked");
  check("user-disabled ⇒ blocked + mensagem própria", classifyAuthError({ code: "auth/user-disabled" }).message.includes("desabilitada"));
  check("too-many-requests ⇒ blocked + aguarde", classifyAuthError({ code: "auth/too-many-requests" }).message.includes("Aguarde"));
  check("user-token-expired ⇒ blocked (sessão expirou)", classifyAuthError({ code: "auth/user-token-expired" }).message.includes("expirou"));
  check("erro desconhecido online ⇒ other (nunca re-tenta às cegas)", classifyAuthError({ code: "auth/app-deleted", message: "x" }, false).kind === "other");
}

// ── 3. Backoff progressivo ──────────────────────────────────────────────────
console.log("\n— Backoff progressivo —");
{
  const expected = [2000, 5000, 10000, 20000, 40000, 60000];
  check("escada 2s→5s→10s→20s→40s→60s", expected.every((ms, i) => reconnectDelayMs(i + 1) === ms));
  check("após a escada, estabiliza em 60s", reconnectDelayMs(7) === 60000 && reconnectDelayMs(50) === 60000);
  check("entrada inválida não quebra (attempt 0/negativo ⇒ 1º degrau)", reconnectDelayMs(0) === 2000 && reconnectDelayMs(-3) === 2000);
  check("constante exportada consistente", RECONNECT_DELAYS_MS.length === 6);
}

// ── 4. Janela de 15 minutos ─────────────────────────────────────────────────
console.log("\n— Janela de 15 minutos —");
{
  check("janela = 15 min exatos", RECONNECT_WINDOW_MS === 15 * 60 * 1000);
  const t0 = 1_760_000_000_000;
  check("dentro: 0s / 5min / 14min59s", [0, 5 * 60_000, 15 * 60_000 - 1000].every(dt => isWithinReconnectWindow(t0, t0 + dt)));
  check("fora: 15min / 20min", [15 * 60_000, 20 * 60_000].every(dt => !isWithinReconnectWindow(t0, t0 + dt)));

  // SIMULAÇÃO da sequência completa de retentativas (mesma lógica do
  // AuthModal): falha de rede contínua ⇒ quantas tentativas cabem na janela?
  let now = t0;
  let attempt = 0;
  while (isWithinReconnectWindow(t0, now)) {
    attempt += 1;
    now += reconnectDelayMs(attempt);
  }
  // 2+5+10+20+40 = 77s na escada + ~14 min em degraus de 60s ⇒ ~19-20 tentativas.
  check(`cobertura ≥ 15 min com tentativas CONTROLADAS (${attempt} tentativas)`, attempt >= 15 && attempt <= 25, String(attempt));
  check("última tentativa agendada ainda dentro da janela", now - t0 >= RECONNECT_WINDOW_MS && (now - reconnectDelayMs(attempt)) - t0 < RECONNECT_WINDOW_MS);
}

// ── 5. Chaves de armazenamento (contrato estável com o app) ────────────────
console.log("\n— Chaves de armazenamento —");
{
  check("chaves legadas EXATAS preservadas (reuso do mecanismo existente)",
    AUTH_STORAGE_KEYS.remember === "tibia_auth_remember"
    && AUTH_STORAGE_KEYS.email === "tibia_auth_email"
    && AUTH_STORAGE_KEYS.pass === "tibia_auth_pass"
    && AUTH_STORAGE_KEYS.autoLogin === "tibia_auto_login"
    && AUTH_STORAGE_KEYS.autoLoginExecuted === "tibia_auto_login_executed");
  check("chave nova da janela esgotada definida", AUTH_STORAGE_KEYS.reconnectExpired === "tibia_reconnect_expired");
}

// ── Resultado ───────────────────────────────────────────────────────────────
const failed = results.filter(r => !r.pass);
console.log(`\n${failed.length === 0 ? "✅" : "❌"} ${results.length - failed.length}/${results.length} testes passaram.`);
if (failed.length > 0) process.exit(1);
