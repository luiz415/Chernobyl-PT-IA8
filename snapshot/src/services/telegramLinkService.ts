import { doc } from "firebase/firestore";
import { db, deleteDoc, onSnapshot, setDoc } from "../firebase/config";
import { syncNotificationPrefsToCloud } from "./notificationPrefsSyncService";

// ============================================================================
// VINCULAÇÃO DO TELEGRAM — lado do APP (130ª demanda).
// ============================================================================
//
// FLUXO (deep link com código de uso único):
//   1. `beginTelegramLink(uid)` gera um código aleatório forte (32 chars),
//      grava `telegramLinkCodes/{codigo} = { uid, createdAtMs, expiresAtMs }`
//      (Rules: só o dono autenticado cria, uid == auth.uid; ninguém lê) e
//      devolve o deep link `https://t.me/<bot>?start=<codigo>`.
//   2. O app abre o link (navegador/app do Telegram); o usuário toca INICIAR.
//   3. O WEBHOOK (Cloud Function) recebe `/start <codigo>`, valida e grava
//      `telegramLinks/{uid} = { chatId, ... }` numa transação que também
//      APAGA o código — uso único estrutural, nunca vincula duas contas.
//   4. `watchTelegramLink` observa `telegramLinks/{uid}` — quando o doc
//      aparece, a UI muda para "Telegram vinculado" sozinha.
//
// SEGURANÇA: o cliente NUNCA escreve o vínculo (Rules negam create/update em
// `telegramLinks`) — só lê o próprio status e pode apagá-lo (desvincular,
// efeito imediato: o watcher relê o vínculo a cada tick). O chat_id de um
// usuário jamais é visível para outro.
// ============================================================================

/** Username público do bot (criado pelo Boss no @BotFather). */
export const TELEGRAM_BOT_USERNAME = "ChernobylPTBot";

const LINK_CODES_COLLECTION = "telegramLinkCodes";
const LINKS_COLLECTION = "telegramLinks";

/** Validade do código — espelha LINK_CODE_TTL_MS do backend (telegramCore). */
export const TELEGRAM_LINK_CODE_TTL_MS = 10 * 60 * 1000;

/**
 * Preferência "alertas de leilão pelo Telegram" (padrão LIGADO — só tem
 * efeito para quem está vinculado). Lida pelo watcher via o espelho
 * `userNotificationPrefs/{uid}.telegramEnabled` (notificationPrefsSyncService).
 */
export const TELEGRAM_ENABLED_STORAGE_KEY = "notif_telegram_enabled";

export interface TelegramLinkInfo {
  chatId: string;
  username: string;
  firstName: string;
  linkedAtMs: number;
}

/**
 * Código aleatório FORTE (32 chars base62 ≈ 190 bits) via crypto do
 * navegador — inviável de adivinhar dentro da validade de 10 minutos.
 * Alfabeto compatível com o payload `start` do Telegram (A-Za-z0-9_-).
 */
export function generateTelegramLinkCode(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let index = 0; index < bytes.length; index++) {
    code += alphabet[bytes[index] % alphabet.length];
  }
  return code;
}

/** Deep link que abre a conversa com o bot já com o código no /start. */
export function telegramDeepLink(code: string): string {
  return `https://t.me/${TELEGRAM_BOT_USERNAME}?start=${encodeURIComponent(code)}`;
}

/**
 * Gera e registra um código novo; devolve o deep link para abrir o Telegram.
 * Pode ser chamado de novo à vontade (código anterior simplesmente expira;
 * o webhook também faz limpeza oportunista dos vencidos).
 */
export async function beginTelegramLink(uid: string): Promise<{ code: string; url: string }> {
  const targetUid = String(uid || "").trim();
  if (!targetUid || !db) throw new Error("Usuário não autenticado.");
  const code = generateTelegramLinkCode();
  const nowMs = Date.now();
  await setDoc(doc(db, LINK_CODES_COLLECTION, code), {
    uid: targetUid,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + TELEGRAM_LINK_CODE_TTL_MS,
  });
  return { code, url: telegramDeepLink(code) };
}

/**
 * Observa o vínculo do usuário: `info` = null enquanto não vinculado.
 * Retorna a função de unsubscribe (padrão onSnapshot).
 */
export function watchTelegramLink(
  uid: string,
  callback: (info: TelegramLinkInfo | null) => void,
): () => void {
  const targetUid = String(uid || "").trim();
  if (!targetUid || !db) {
    callback(null);
    return () => {};
  }
  return onSnapshot(doc(db, LINKS_COLLECTION, targetUid), (snap: any) => {
    if (!snap.exists()) {
      callback(null);
      return;
    }
    const data = snap.data() || {};
    callback({
      chatId: String(data.chatId || ""),
      username: String(data.username || ""),
      firstName: String(data.firstName || ""),
      linkedAtMs: Number(data.linkedAtMs || 0),
    });
  }, () => callback(null));
}

/**
 * Desvincula pelo app (apaga `telegramLinks/{uid}` — permitido ao dono).
 * Efeito imediato: o watcher não encontra mais o vínculo no próximo tick.
 */
export async function unlinkTelegram(uid: string): Promise<void> {
  const targetUid = String(uid || "").trim();
  if (!targetUid || !db) return;
  await deleteDoc(doc(db, LINKS_COLLECTION, targetUid));
}

/** Lê a preferência local (padrão LIGADO — ausência = true). */
export function readTelegramAlertsEnabled(): boolean {
  try {
    return localStorage.getItem(TELEGRAM_ENABLED_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

/**
 * Grava a preferência local e espelha no Firestore (o watcher lê o espelho).
 * O sync é silencioso/acessório — mesmo contrato do restante das prefs.
 */
export function writeTelegramAlertsEnabled(value: boolean, uid?: string): void {
  try {
    localStorage.setItem(TELEGRAM_ENABLED_STORAGE_KEY, value === false ? "false" : "true");
  } catch {}
  const targetUid = String(uid || "").trim();
  if (targetUid) void syncNotificationPrefsToCloud(targetUid);
}

// ── "Notificar 30 segundos antes" (140ª) ────────────────────────────────────
// Aviso final de contagem: o watcher envia "⚠️ Faltam 30 segundos para o
// Bid! ⚠️" 35s antes do fim dos leilões de interesse. OPT-IN: padrão
// DESLIGADO (ausência = false) — só quem ativar recebe. Espelhado em
// `userNotificationPrefs/{uid}.telegramFinal30`.

export const TELEGRAM_FINAL30_STORAGE_KEY = "notif_telegram_final30";

/** Lê a preferência local (padrão DESLIGADO — ausência = false). */
export function readTelegramFinal30Enabled(): boolean {
  try {
    return localStorage.getItem(TELEGRAM_FINAL30_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

/** Grava a preferência local e espelha no Firestore (o watcher lê o espelho). */
export function writeTelegramFinal30Enabled(value: boolean, uid?: string): void {
  try {
    localStorage.setItem(TELEGRAM_FINAL30_STORAGE_KEY, value === true ? "true" : "false");
  } catch {}
  const targetUid = String(uid || "").trim();
  if (targetUid) void syncNotificationPrefsToCloud(targetUid);
}

// ── Antecedência EXCLUSIVA do Telegram (131ª) ────────────────────────────────
// Intervalo próprio do canal Telegram, INDEPENDENTE da antecedência do Painel
// Bazaar (`rubinot_bazaar_filters.notifyBeforeMinutes`): alterar um nunca
// altera o outro.
// Sem zero — desligar o canal é o toggle `telegramEnabled`. Espelhado em
// `userNotificationPrefs/{uid}.telegramNotifyMinutes` para o watcher.

export const TELEGRAM_NOTIFY_MINUTES_STORAGE_KEY = "notif_telegram_notify_minutes";
export const TELEGRAM_NOTIFY_MINUTES_MIN = 1;
export const TELEGRAM_NOTIFY_MINUTES_MAX = 60;
export const TELEGRAM_NOTIFY_MINUTES_DEFAULT = 5;

/** Espelho de clampTelegramNotifyMinutes do backend (1-60; inválido → 5). */
export function clampTelegramNotifyMinutes(value: number): number {
  if (!Number.isFinite(value)) return TELEGRAM_NOTIFY_MINUTES_DEFAULT;
  return Math.min(TELEGRAM_NOTIFY_MINUTES_MAX, Math.max(TELEGRAM_NOTIFY_MINUTES_MIN, Math.round(value)));
}

/** Lê a antecedência local do Telegram (ausente/ilegível → padrão 5). */
export function readTelegramNotifyMinutes(): number {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(TELEGRAM_NOTIFY_MINUTES_STORAGE_KEY);
  } catch {
    return TELEGRAM_NOTIFY_MINUTES_DEFAULT;
  }
  if (raw === null || raw === "") return TELEGRAM_NOTIFY_MINUTES_DEFAULT;
  return clampTelegramNotifyMinutes(Number(raw));
}

/**
 * Grava a antecedência local do Telegram e espelha no Firestore. NÃO toca na
 * antecedência do Painel Bazaar — independência total entre os intervalos.
 */
export function writeTelegramNotifyMinutes(value: number, uid?: string): void {
  const minutes = clampTelegramNotifyMinutes(value);
  try {
    localStorage.setItem(TELEGRAM_NOTIFY_MINUTES_STORAGE_KEY, String(minutes));
  } catch {}
  const targetUid = String(uid || "").trim();
  if (targetUid) void syncNotificationPrefsToCloud(targetUid);
}
