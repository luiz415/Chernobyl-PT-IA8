import { defineSecret } from "firebase-functions/params";
import { logger } from "firebase-functions";
import type { TelegramInlineKeyboard } from "./telegramCore.js";

// ============================================================================
// API DO TELEGRAM — acesso ao Bot API + secrets (NUNCA no frontend/repos).
// ============================================================================
//
// • TELEGRAM_BOT_TOKEN: token do bot criado no @BotFather. Cadastrado pelo
//   Boss via `firebase functions:secrets:set TELEGRAM_BOT_TOKEN` — o valor
//   só existe no Secret Manager e só as funções que o declaram o enxergam.
// • TELEGRAM_WEBHOOK_SECRET: segredo do webhook (header
//   `X-Telegram-Bot-Api-Secret-Token`). O Telegram o reenvia em TODA chamada;
//   requisição sem o header correto é forjada e morre com 401.
//
// Node 22: `fetch` é global — nenhuma dependência nova.
// ============================================================================

export const TELEGRAM_BOT_TOKEN = defineSecret("TELEGRAM_BOT_TOKEN");
export const TELEGRAM_WEBHOOK_SECRET = defineSecret("TELEGRAM_WEBHOOK_SECRET");

const TELEGRAM_API_BASE = "https://api.telegram.org";
/** Timeout defensivo: o watcher roda a cada minuto e não pode ficar preso. */
const SEND_TIMEOUT_MS = 15_000;

export interface TelegramSendResult {
  /** Mensagem aceita pelo Telegram. */
  ok: boolean;
  /**
   * message_id devolvido pelo sendMessage (134ª) — identifica a mensagem no
   * chat para o fluxo "Responder → Comprado" (marcador tgmsg_{chatId}_{id}).
   * 0 quando o Telegram não devolveu o campo.
   */
  messageId?: number;
  /**
   * Classificação do erro quando `ok` é false:
   *   • "blocked"  — usuário bloqueou o bot/apagou o chat (403 ou 400
   *     "chat not found"): erro DEFINITIVO → desfazer o vínculo;
   *   • "retryable" — 429/5xx/rede/timeout: tentar de novo no próximo tick;
   *   • "permanent" — demais 4xx (payload rejeitado): não repetir às cegas.
   */
  failure?: "blocked" | "retryable" | "permanent";
  errorCode?: number;
  description?: string;
}

/**
 * Envia uma mensagem (HTML + botões inline) para um chat. NUNCA lança: o
 * chamador decide o que fazer com a classificação do erro. O token viaja só
 * na URL da chamada servidor→Telegram (jamais em logs — o catch registra
 * apenas a classe do erro).
 */
export async function sendTelegramMessage(params: {
  botToken: string;
  chatId: string;
  text: string;
  replyMarkup?: TelegramInlineKeyboard;
}): Promise<TelegramSendResult> {
  const token = String(params.botToken || "").trim();
  const chatId = String(params.chatId || "").trim();
  if (!token || !chatId) return { ok: false, failure: "permanent", description: "token/chatId ausente" };

  const body: Record<string, unknown> = {
    chat_id: chatId,
    text: params.text,
    parse_mode: "HTML",
    // Sem preview de link: a mensagem já é um cartão completo com botões.
    link_preview_options: { is_disabled: true },
  };
  if (params.replyMarkup && params.replyMarkup.inline_keyboard.length > 0) {
    body.reply_markup = params.replyMarkup;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch { /* corpo não-JSON: classifica só pelo status HTTP */ }

    if (response.ok && payload.ok === true) {
      const result = payload.result && typeof payload.result === "object"
        ? (payload.result as { message_id?: unknown })
        : {};
      const messageId = Number(result.message_id || 0);
      return { ok: true, messageId: Number.isFinite(messageId) && messageId > 0 ? Math.floor(messageId) : 0 };
    }

    const errorCode = Number(payload.error_code || response.status || 0);
    const description = String(payload.description || "").slice(0, 200);
    // 403 = bot bloqueado; 400 "chat not found" = chat apagado/é inválido.
    const blocked = errorCode === 403
      || (errorCode === 400 && /chat not found|user is deactivated|bot was blocked/i.test(description));
    if (blocked) return { ok: false, failure: "blocked", errorCode, description };
    if (errorCode === 429 || errorCode >= 500) {
      return { ok: false, failure: "retryable", errorCode, description };
    }
    return { ok: false, failure: "permanent", errorCode, description };
  } catch (error) {
    // Rede/timeout/abort — transitório por definição.
    logger.warn("Telegram: falha de rede no sendMessage", { error: String(error).slice(0, 200) });
    return { ok: false, failure: "retryable", description: "network" };
  }
}

/** POST simples a um método do Bot API com timeout — nunca lança. */
async function callTelegramMethod(botToken: string, method: string, body: Record<string, unknown>): Promise<boolean> {
  const token = String(botToken || "").trim();
  if (!token) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      return response.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    logger.warn(`Telegram: falha de rede no ${method}`, { error: String(error).slice(0, 200) });
    return false;
  }
}

/**
 * Responde um callback_query (clique em botão inline) — OBRIGATÓRIO pelo Bot
 * API: sem resposta o botão fica com o spinner de carregamento até expirar.
 * `text` opcional vira toast; `showAlert` vira diálogo. Nunca lança: falha
 * aqui não pode derrubar o processamento do clique (o spinner expira sozinho
 * em ~30s no pior caso).
 */
export async function answerTelegramCallbackQuery(params: {
  botToken: string;
  callbackQueryId: string;
  text?: string;
  showAlert?: boolean;
}): Promise<boolean> {
  const callbackQueryId = String(params.callbackQueryId || "").trim();
  if (!callbackQueryId) return false;
  const body: Record<string, unknown> = { callback_query_id: callbackQueryId };
  if (params.text) body.text = String(params.text).slice(0, 200);
  if (params.showAlert) body.show_alert = true;
  return callTelegramMethod(params.botToken, "answerCallbackQuery", body);
}

/**
 * Remove/substitui o teclado inline de uma mensagem já enviada (136ª) —
 * usado para DESARMAR botões que cumpriram seu papel (confirmação feita ou
 * conversa cancelada), evitando cliques repetidos. Falha é inofensiva: os
 * marcadores/estado do servidor continuam bloqueando qualquer duplicação.
 */
export async function editTelegramMessageReplyMarkup(params: {
  botToken: string;
  chatId: string;
  messageId: number;
  replyMarkup?: { inline_keyboard: unknown[][] };
}): Promise<boolean> {
  const chatId = String(params.chatId || "").trim();
  const messageId = Math.floor(Number(params.messageId) || 0);
  if (!chatId || messageId <= 0) return false;
  return callTelegramMethod(params.botToken, "editMessageReplyMarkup", {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: params.replyMarkup || { inline_keyboard: [] },
  });
}
