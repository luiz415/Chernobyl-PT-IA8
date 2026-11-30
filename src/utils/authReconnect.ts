// ============================================================================
// RECONEXÃO DE AUTENTICAÇÃO — núcleo PURO (auditoria do login automático)
// ============================================================================
//
// Fonte única das decisões que tornam o login/auto-login resiliente a quedas
// de internet, SEM enfraquecer a autenticação:
//
//   • classifyAuthError — separa FALHA DE REDE (timeout, Firebase
//     indisponível, cliente offline) de FALHA REAL de autenticação
//     (credenciais inválidas, conta desabilitada, bloqueio por tentativas).
//     É a peça central da exigência da auditoria: queda de conexão NUNCA
//     pode ser tratada como "e-mail ou senha inválidos".
//   • reconnectDelayMs — backoff progressivo das novas tentativas
//     (2s → 5s → 10s → 20s → 40s → 60s → 60s…), evitando excesso de
//     requisições ao Firebase durante instabilidade.
//   • isWithinReconnectWindow — janela de persistência das tentativas:
//     PELO MENOS 15 minutos antes de desistir (exigência explícita).
//
// Módulo deliberadamente livre de dependências (sem Firebase/React): o
// harness tools/auth-tests/reconnect.test.mjs transpila este arquivo e
// valida classificação, backoff e janela com o código REAL.
//
// SEGURANÇA: nada aqui armazena credenciais nem prolonga sessão revogada —
// a janela de 15 minutos vale APENAS para re-tentar a RECUPERAÇÃO DE
// CONEXÃO; uma falha definitiva de autenticação interrompe as tentativas
// imediatamente (kind !== "network" nunca re-tenta).
// ============================================================================

/** Janela máxima de tentativas automáticas de reconexão (≥ 15 minutos). */
export const RECONNECT_WINDOW_MS = 15 * 60 * 1000;

/** Backoff progressivo entre tentativas (último valor repete até a janela fechar). */
export const RECONNECT_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 40_000, 60_000] as const;

/** Delay da tentativa `attempt` (1-based). Fora da escada = último degrau. */
export function reconnectDelayMs(attempt: number): number {
  const index = Math.max(0, Math.floor(attempt) - 1);
  return RECONNECT_DELAYS_MS[Math.min(index, RECONNECT_DELAYS_MS.length - 1)];
}

/** true enquanto novas tentativas automáticas são permitidas. */
export function isWithinReconnectWindow(startedAtMs: number, nowMs: number): boolean {
  return nowMs - startedAtMs < RECONNECT_WINDOW_MS;
}

export type AuthErrorKind =
  /** Rede/serviço indisponível — RE-TENTÁVEL (backoff dentro da janela). */
  | "network"
  /** Credenciais erradas/é-mail inválido — definitivo, mostrar erro real. */
  | "credential"
  /** Conta desabilitada/inexistente ou bloqueio por tentativas — definitivo. */
  | "blocked"
  /** Qualquer outra falha — definitivo (não re-tentar às cegas). */
  | "other";

export interface ClassifiedAuthError {
  kind: AuthErrorKind;
  /** Mensagem em PT-BR adequada para o usuário final. */
  message: string;
}

/** Códigos/fragmentos que caracterizam indisponibilidade de rede/serviço. */
const NETWORK_PATTERNS = [
  "network-request-failed",
  "auth/timeout",
  "deadline-exceeded",
  "unavailable",
  "client is offline",
  "failed to fetch",
  "fetch failed",
  "err_internet_disconnected",
  "err_network",
  "connection", // "connection refused/reset/closed" (Electron/Chromium)
];

const CREDENTIAL_PATTERNS = [
  "wrong-password",
  "invalid-credential",
  "invalid-login-credentials",
  "invalid-email",
  "missing-password",
];

const BLOCKED_PATTERNS = [
  "user-not-found",
  "user-disabled",
  "too-many-requests",
  "user-token-expired",
  "invalid-user-token",
];

/**
 * Classifica um erro de login/renovação. `offlineHint` deve receber
 * `navigator.onLine === false` quando disponível: com o dispositivo
 * comprovadamente offline, QUALQUER erro é tratado como rede (o Firebase às
 * vezes devolve internal-error em vez de network-request-failed).
 */
export function classifyAuthError(error: unknown, offlineHint = false): ClassifiedAuthError {
  const err = error as { code?: unknown; message?: unknown } | null | undefined;
  const haystack = `${String(err?.code || "")} ${String(err?.message || "")}`.toLowerCase();

  if (NETWORK_PATTERNS.some(pattern => haystack.includes(pattern)) || offlineHint) {
    return {
      kind: "network",
      message: "Sem conexão com o servidor. Suas credenciais estão corretas — a tentativa continua automaticamente.",
    };
  }
  if (CREDENTIAL_PATTERNS.some(pattern => haystack.includes(pattern))) {
    return { kind: "credential", message: "E-mail ou senha inválidos." };
  }
  if (BLOCKED_PATTERNS.some(pattern => haystack.includes(pattern))) {
    if (haystack.includes("too-many-requests")) {
      return { kind: "blocked", message: "Muitas tentativas de login. Aguarde alguns minutos e tente novamente." };
    }
    if (haystack.includes("user-disabled")) {
      return { kind: "blocked", message: "Esta conta foi desabilitada. Entre em contato com um administrador." };
    }
    if (haystack.includes("user-not-found")) {
      return { kind: "blocked", message: "Usuário não cadastrado." };
    }
    return { kind: "blocked", message: "Sua sessão expirou. Faça login novamente." };
  }
  return { kind: "other", message: String(err?.message || "Não foi possível entrar. Tente novamente.") };
}

// ── Chaves de armazenamento do fluxo de autenticação (fonte única) ─────────
// Mantidas EXATAMENTE como o app sempre usou (reuso do mecanismo existente;
// nenhuma credencial nova é gravada por este módulo).
export const AUTH_STORAGE_KEYS = {
  /** Preferência "Salvar minhas informações" (localStorage). */
  remember: "tibia_auth_remember",
  email: "tibia_auth_email",
  pass: "tibia_auth_pass",
  /** Preferência "Login automático" (localStorage). */
  autoLogin: "tibia_auto_login",
  /** Trava de sessão: auto-login já rodou nesta sessão (sessionStorage). */
  autoLoginExecuted: "tibia_auto_login_executed",
  /**
   * Janela de reconexão esgotada (sessionStorage): o AuthModal mostra a
   * mensagem de limite atingido e passa a exigir tentativa MANUAL (ou
   * reinício do app) — a preferência de login automático permanece intacta.
   */
  reconnectExpired: "tibia_reconnect_expired",
} as const;
