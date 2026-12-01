import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firebase/config";
import {
  NOTIFICATION_PREFERENCES,
  isNotificationTypeEnabled,
} from "../utils/notificationPreferences";
import { readBazarNotifyMinutes, readBazarTimezoneOffsetMinutes } from "../utils/bazaarTime";

// ============================================================================
// SINCRONIZAÇÃO DE PREFERÊNCIAS → FIRESTORE (`userNotificationPrefs/{uid}`)
// ============================================================================
//
// As preferências de notificação vivem no localStorage do DISPOSITIVO. O
// backend (watchers de Bazaar/PT e o trigger de push) também precisa delas —
// para respeitar o que o usuário ligou/desligou e para conhecer a antecedência
// dos leilões e o fuso — sem nunca depender do app estar aberto.
//
// Este serviço espelha as preferências no Firestore sempre que:
//   • o usuário faz login (backfill — cobre quem nunca abriu as configurações);
//   • o usuário altera algo relevante (modal Configurar Notificações,
//     antecedência do Bazaar).
//
// Estrutura do documento:
//   {
//     typeEnabled: { "<tipo>": boolean, … },   // TODOS os tipos do modal
//     bazaarNotifyMinutes: 3,                  // antecedência (1-60)
//     bazaarTimezoneOffsetMinutes: -180,       // fuso do Bazaar
//     ptReminder30/15/5: boolean,              // janelas do lembrete de PT
//     telegramEnabled: boolean,                // alertas de leilão no Telegram
//     telegramNotifyMinutes: 5,                // antecedência EXCLUSIVA (1-60)
//     telegramFinal30: boolean,                // aviso "30s antes" (opt-in)
//     updatedAt
//   }
//
// Regra de ouro: sincronizar é ACESSÓRIO — qualquer falha é silenciosa e o
// app continua funcionando apenas com as preferências locais.
// ============================================================================

const PREFS_COLLECTION = "userNotificationPrefs";

export interface CloudNotificationPrefs {
  typeEnabled: Record<string, boolean>;
  bazaarNotifyMinutes: number;
  bazaarTimezoneOffsetMinutes: number;
  ptReminder30: boolean;
  ptReminder15: boolean;
  ptReminder5: boolean;
  /** Alertas de leilão pelo TELEGRAM (130ª) — só age para quem tem vínculo. */
  telegramEnabled: boolean;
  /**
   * Antecedência EXCLUSIVA do Telegram em minutos (131ª) — INDEPENDENTE de
   * `bazaarNotifyMinutes`: alterar uma nunca altera a outra. 1-60, padrão 5.
   */
  telegramNotifyMinutes: number;
  /**
   * Aviso de contagem final no Telegram (140ª): "⚠️ Faltam 30 segundos para
   * o Bid! ⚠️" enviado 35s antes do fim. OPT-IN — padrão DESLIGADO
   * (ausência = false), ao contrário dos demais toggles.
   */
  telegramFinal30: boolean;
}

function readLegacyToggle(storageKey: string): boolean {
  try {
    return localStorage.getItem(storageKey) !== "false";
  } catch {
    return true;
  }
}

/** Toggle OPT-IN: só "true" literal liga (ausência/erro = desligado). */
function readOptInToggle(storageKey: string): boolean {
  try {
    return localStorage.getItem(storageKey) === "true";
  } catch {
    return false;
  }
}

/**
 * Antecedência exclusiva do Telegram (espelho de clampTelegramNotifyMinutes
 * do backend: 1-60, padrão 5 — sem zero: desligar o canal é o toggle
 * `telegramEnabled`). A chave é a de telegramLinkService
 * (TELEGRAM_NOTIFY_MINUTES_STORAGE_KEY) — literal aqui pelo mesmo motivo de
 * `notif_telegram_enabled`: evitar import circular entre os dois services.
 */
function readTelegramNotifyMinutesLocal(): number {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem("notif_telegram_notify_minutes");
  } catch {
    return 5;
  }
  const parsed = Number(raw);
  if (raw === null || raw === "" || !Number.isFinite(parsed)) return 5;
  return Math.min(60, Math.max(1, Math.round(parsed)));
}

/** Lê as preferências ATUAIS deste dispositivo (fonte: localStorage). */
export function readLocalNotificationPrefs(): CloudNotificationPrefs {
  const typeEnabled: Record<string, boolean> = {};
  NOTIFICATION_PREFERENCES.forEach(item => {
    typeEnabled[item.id] = isNotificationTypeEnabled(item.id);
  });
  return {
    typeEnabled,
    bazaarNotifyMinutes: readBazarNotifyMinutes(),
    bazaarTimezoneOffsetMinutes: readBazarTimezoneOffsetMinutes(),
    ptReminder30: readLegacyToggle("notif_pt_30"),
    ptReminder15: readLegacyToggle("notif_pt_15"),
    ptReminder5: readLegacyToggle("notif_pt_5"),
    // Mesma semântica dos demais toggles: ausência = ligado. A chave é a de
    // telegramLinkService (TELEGRAM_ENABLED_STORAGE_KEY) — literal aqui para
    // não criar import circular entre os dois services.
    telegramEnabled: readLegacyToggle("notif_telegram_enabled"),
    telegramNotifyMinutes: readTelegramNotifyMinutesLocal(),
    // OPT-IN (ausência = DESLIGADO). Chave de telegramLinkService
    // (TELEGRAM_FINAL30_STORAGE_KEY) — literal pelo mesmo motivo acima.
    telegramFinal30: readOptInToggle("notif_telegram_final30"),
  };
}

/**
 * Espelha as preferências locais no Firestore. Idempotente e silencioso.
 */
export async function syncNotificationPrefsToCloud(uid: string): Promise<void> {
  const targetUid = String(uid || "").trim();
  if (!targetUid || !db) return;
  try {
    const prefs = readLocalNotificationPrefs();
    await setDoc(doc(db, PREFS_COLLECTION, targetUid), {
      ...prefs,
      updatedAt: serverTimestamp(),
    }, { merge: true });
  } catch {
    // Acesso negado/offline: as preferências continuam valendo localmente.
  }
}