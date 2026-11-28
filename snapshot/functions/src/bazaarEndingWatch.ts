import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import {
  BAZAAR_NOTIFY_MINUTES_MAX,
  DEFAULT_TIMEZONE_OFFSET_MINUTES,
  normalizeEndingMs,
  planBazaarEndingWork,
  telegramMarkerBlocksSend,
  type EndingNotificationPlan,
  type EndingTelegramPlan,
  type TelegramMarkerState,
  type WatchCharacter,
  type WatchUserPrefs,
} from "./telegramCore.js";
import { sendTelegramMessage, TELEGRAM_BOT_TOKEN } from "./telegramApi.js";

if (getApps().length === 0) {
  initializeApp();
}

// ============================================================================
// WATCHER DE ENCERRAMENTO DO BAZAAR — alertas com o APP FECHADO (celular).
// ============================================================================
//
// Sucessor do plano aprovado na 129ª/130ª demanda: uma varredura por minuto
// (mesmo modelo do scheduledPtReminderWatch) cobre o caso que o agendador
// LOCAL do dispositivo não alcança — app/navegador fechados no celular.
//
// DOIS CANAIS INDEPENDENTES por usuário/leilão (falha em um nunca cala o outro):
//   1. Documento `notifications/{bazaar_ending_...}` → listener (app aberto)
//      + push FCM (notificationPushTrigger). O id é o MESMO do alerta local
//      do dispositivo: quem chegar primeiro "vence" e o dedup por id do
//      centro/SW mantém UMA exibição por evento.
//   2. Telegram (sendMessage ao chat vinculado em `telegramLinks/{uid}`) —
//      entrega garantida no celular sem permissão de navegador/PWA.
//
// IDEMPOTÊNCIA (marcadores em `notifyState`, Admin SDK apenas):
//   • canal 1: `bazaar_ending_{leilao}_{fim}_{uid}` — existe = já tratado
//     (o doc em si é criado com create-if-absent: nunca sobrescreve um doc
//     criado pelo alerta local, e o marcador impede recriação depois que o
//     usuário lê/apaga a notificação);
//   • canal 2: `bazaar_ending_tg_{...}` com status/attempts — "sent" nunca
//     repete; erro transitório (429/5xx/rede) vira "retry" e o próximo tick
//     tenta de novo (máx. 5 tentativas, sempre ANTES do fim do leilão); o
//     claim é feito por TRANSAÇÃO (execuções simultâneas não duplicam).
//   • Ambos começam com `bazaar_ending_` de propósito: a limpeza por prefixo
//     da rotação diária (bazaarListCleanup) apaga os dois canais juntos.
//
// INTERESSE REMOVIDO / LEILÃO ENCERRADO: o agregado `bazaarInterests/current`
// e a lista `bazaar/current` são relidos A CADA tick — interesse desmarcado
// ou leilão fora da janela simplesmente não geram plano; leilão já encerrado
// NUNCA dispara (nem atrasado), inclusive na janela entre o plano e o envio.
//
// CUSTO: 2 leituras fixas/minuto + leituras pontuais (prefs/vínculos/
// marcadores) SÓ para leilões a ≤61 min do fim com interesse — dentro da
// franquia gratuita do Firestore; Cloud Scheduler: 4º job do projeto.
// ============================================================================

const firestore = getFirestore();

const BAZAAR_COLLECTION = "bazaar";
const BAZAAR_CURRENT_DOC = "current";
const INTERESTS_COLLECTION = "bazaarInterests";
const INTERESTS_DOC = "current";
const PREFS_COLLECTION = "userNotificationPrefs";
const LINKS_COLLECTION = "telegramLinks";
const NOTIFY_STATE_COLLECTION = "notifyState";
const NOTIFICATIONS_COLLECTION = "notifications";

/** URL pública do app (hosting do projeto chernobyl-pt) — botão da mensagem. */
const APP_URL = "https://chernobyl-pt.web.app";

/** Janela máxima de interesse do watcher: a maior antecedência possível +1. */
const MAX_WINDOW_MS = (BAZAAR_NOTIFY_MINUTES_MAX + 1) * 60 * 1000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * `byAuction[auctionId]` → uid[]. Aceita o formato atual (map keyed por uid)
 * e o legado (array de { uid, ... }) — mesma tolerância do frontend.
 */
function interestedUidsFrom(byAuction: unknown): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  Object.entries(record(byAuction)).forEach(([auctionId, rawEntries]) => {
    const id = String(auctionId || "").trim();
    if (!id) return;
    const uids = new Set<string>();
    if (Array.isArray(rawEntries)) {
      rawEntries.forEach(entry => {
        const uid = String(record(entry).uid || "").trim();
        if (uid) uids.add(uid);
      });
    } else {
      Object.keys(record(rawEntries)).forEach(uid => {
        const key = String(uid || "").trim();
        if (key) uids.add(key);
      });
    }
    if (uids.size > 0) result[id] = Array.from(uids);
  });
  return result;
}

function toWatchCharacter(raw: unknown): WatchCharacter {
  const data = record(raw);
  return {
    id: String(data.id || "").trim(),
    name: String(data.name || ""),
    level: Number(data.level || 0),
    vocation: String(data.vocation || ""),
    server: String(data.server || ""),
    auctionEndTs: data.auctionEndTs === null || data.auctionEndTs === undefined
      ? null
      : Number(data.auctionEndTs),
    url: String(data.url || ""),
  };
}

function toWatchPrefs(raw: unknown): WatchUserPrefs {
  const data = record(raw);
  const typeEnabled = record(data.typeEnabled);
  const tz = Number(data.bazaarTimezoneOffsetMinutes);
  return {
    // null explícito ≠ 0: `Number(null)` seria 0 ("desativado") — um usuário
    // que NUNCA sincronizou ficaria mudo. Ausente → padrão do núcleo (3).
    notifyMinutes: data.bazaarNotifyMinutes === undefined || data.bazaarNotifyMinutes === null
      ? null
      : Number(data.bazaarNotifyMinutes),
    bazaarEndingEnabled: typeEnabled.bazaar_interest_ending !== false,
    telegramEnabled: data.telegramEnabled !== false,
    timezoneOffsetMinutes: Number.isFinite(tz) ? tz : DEFAULT_TIMEZONE_OFFSET_MINUTES,
  };
}

function toMarkerState(raw: unknown): TelegramMarkerState {
  const data = record(raw);
  return {
    status: String(data.status || ""),
    attempts: Number(data.attempts || 0),
    claimedAtMs: Number(data.claimedAtMs || 0),
  };
}

/** getAll em lotes (limite prático de refs por chamada). */
async function getAllChunked(
  refs: FirebaseFirestore.DocumentReference[],
): Promise<FirebaseFirestore.DocumentSnapshot[]> {
  const snaps: FirebaseFirestore.DocumentSnapshot[] = [];
  const CHUNK = 250;
  for (let index = 0; index < refs.length; index += CHUNK) {
    const chunk = refs.slice(index, index + CHUNK);
    const result = await firestore.getAll(...chunk);
    snaps.push(...result);
  }
  return snaps;
}

/**
 * Canal 1 — documento `notifications` (listener + push FCM).
 * `create()` (if-absent): se o alerta LOCAL do app aberto já criou/exibiu o
 * mesmo id, o create falha com ALREADY_EXISTS e seguimos só gravando o
 * marcador. Marcador gravado APENAS após sucesso/ALREADY_EXISTS — falha de
 * rede deixa o plano vivo para o próximo tick.
 */
async function commitNotificationPlans(plans: EndingNotificationPlan[], nowMs: number): Promise<number> {
  let created = 0;
  for (const plan of plans) {
    const { notificationId, markerId, ...docData } = plan;
    const notifRef = firestore.collection(NOTIFICATIONS_COLLECTION).doc(notificationId);
    try {
      await notifRef.create({ ...docData, id: notificationId });
      created += 1;
    } catch (error) {
      const code = (error as { code?: number | string })?.code;
      const alreadyExists = code === 6 || code === "already-exists"
        || /already exists/i.test(String(error));
      if (!alreadyExists) {
        logger.warn("Bazaar watch: falha ao criar notificação", { notificationId, error: String(error) });
        continue; // sem marcador → o próximo tick tenta de novo
      }
    }
    await firestore.collection(NOTIFY_STATE_COLLECTION).doc(markerId).set({
      kind: "bazaar_interest_ending",
      channel: "doc",
      userId: plan.userId,
      auctionId: plan.auctionId,
      auctionEndMs: plan.scheduledTime,
      notifiedAt: nowMs,
    }).catch(() => undefined);
  }
  return created;
}

/**
 * Claim transacional do marcador do Telegram: só UMA execução "vence" o
 * direito de enviar este alerta agora (status "sending" + attempts+1).
 */
async function claimTelegramMarker(plan: EndingTelegramPlan, nowMs: number): Promise<boolean> {
  const markerRef = firestore.collection(NOTIFY_STATE_COLLECTION).doc(plan.markerId);
  try {
    return await firestore.runTransaction(async tx => {
      const snap = await tx.get(markerRef);
      const state = snap.exists ? toMarkerState(snap.data()) : undefined;
      if (telegramMarkerBlocksSend(state, nowMs)) return false;
      tx.set(markerRef, {
        kind: "bazaar_interest_ending",
        channel: "telegram",
        userId: plan.userId,
        auctionId: plan.auctionId,
        auctionEndMs: plan.auctionEndMs,
        status: "sending",
        attempts: (state ? state.attempts : 0) + 1,
        claimedAtMs: nowMs,
      }, { merge: true });
      return true;
    });
  } catch (error) {
    logger.warn("Bazaar watch: falha no claim do marcador Telegram", { markerId: plan.markerId, error: String(error) });
    return false;
  }
}

async function finalizeTelegramMarker(markerId: string, fields: Record<string, unknown>): Promise<void> {
  await firestore.collection(NOTIFY_STATE_COLLECTION).doc(markerId)
    .set(fields, { merge: true })
    .catch(() => undefined);
}

/** Canal 2 — envio via Telegram, com claim, retry e tratamento de bloqueio. */
async function commitTelegramPlans(plans: EndingTelegramPlan[], botToken: string): Promise<number> {
  let sent = 0;
  for (const plan of plans) {
    const nowMs = Date.now();
    // Encerrou entre o plano e o envio? NUNCA alertar leilão encerrado.
    if (nowMs >= plan.auctionEndMs) {
      await finalizeTelegramMarker(plan.markerId, { status: "expired", finishedAtMs: nowMs });
      continue;
    }
    if (!(await claimTelegramMarker(plan, nowMs))) continue;

    const result = await sendTelegramMessage({
      botToken,
      chatId: plan.chatId,
      text: plan.text,
      replyMarkup: plan.replyMarkup,
    });

    if (result.ok) {
      sent += 1;
      await finalizeTelegramMarker(plan.markerId, { status: "sent", sentAtMs: Date.now() });
      continue;
    }
    if (result.failure === "blocked") {
      // Usuário bloqueou o bot/apagou o chat: desfaz o vínculo — o próximo
      // tick nem gera plano para ele (e nenhum outro usuário é afetado).
      await finalizeTelegramMarker(plan.markerId, {
        status: "blocked",
        errorCode: result.errorCode || 0,
        finishedAtMs: Date.now(),
      });
      await firestore.collection(LINKS_COLLECTION).doc(plan.userId).delete().catch(() => undefined);
      logger.info("Bazaar watch: vínculo Telegram removido (bot bloqueado)", { uid: plan.userId });
      continue;
    }
    if (result.failure === "retryable") {
      // Erro transitório: libera para o próximo tick (attempts já contou).
      await finalizeTelegramMarker(plan.markerId, {
        status: "retry",
        errorCode: result.errorCode || 0,
        lastError: String(result.description || "").slice(0, 120),
      });
      continue;
    }
    await finalizeTelegramMarker(plan.markerId, {
      status: "failed",
      errorCode: result.errorCode || 0,
      lastError: String(result.description || "").slice(0, 120),
      finishedAtMs: Date.now(),
    });
    logger.warn("Bazaar watch: envio Telegram recusado em definitivo", {
      uid: plan.userId,
      errorCode: result.errorCode || 0,
    });
  }
  return sent;
}

export const bazaarEndingWatch = onSchedule(
  {
    schedule: "every 1 minutes",
    timeZone: "America/Sao_Paulo",
    secrets: [TELEGRAM_BOT_TOKEN],
  },
  async () => {
    const nowMs = Date.now();

    // 1. Interesses agregados — sem interesse, nada a fazer (1 leitura).
    const interestsSnap = await firestore.collection(INTERESTS_COLLECTION).doc(INTERESTS_DOC).get();
    if (!interestsSnap.exists) return;
    const interestsData = record(interestsSnap.data());
    const interestedUidsByAuction = interestedUidsFrom(interestsData.byAuction);
    if (Object.keys(interestedUidsByAuction).length === 0) return;

    // 2. Lista oficial — horários de encerramento (1 leitura).
    const bazaarSnap = await firestore.collection(BAZAAR_COLLECTION).doc(BAZAAR_CURRENT_DOC).get();
    if (!bazaarSnap.exists) return;
    const bazaarData = record(bazaarSnap.data());
    // Interesses de outra versão da lista são resíduo de rotação em curso —
    // nunca cruzar versões (o id de leilão só tem sentido dentro da versão).
    const listVersion = String(bazaarData.version || "");
    const interestsVersion = String(interestsData.bazaarVersion || "");
    if (!listVersion || listVersion !== interestsVersion) return;

    const allCharacters = Array.isArray(bazaarData.characters)
      ? (bazaarData.characters as unknown[]).map(toWatchCharacter)
      : [];

    // 3. Candidatos: leilão com interesse E fim dentro da janela máxima.
    const candidates = allCharacters.filter(character => {
      if (!character.id || !interestedUidsByAuction[character.id]) return false;
      const endMs = normalizeEndingMs(character.auctionEndTs);
      return endMs > nowMs && endMs - nowMs <= MAX_WINDOW_MS;
    });
    if (candidates.length === 0) return;

    // 4. Prefs + vínculos SÓ dos usuários interessados nos candidatos.
    const uids = Array.from(new Set(
      candidates.flatMap(character => interestedUidsByAuction[character.id] || []),
    ));
    const prefsRefs = uids.map(uid => firestore.collection(PREFS_COLLECTION).doc(uid));
    const linkRefs = uids.map(uid => firestore.collection(LINKS_COLLECTION).doc(uid));
    const [prefsSnaps, linkSnaps] = await Promise.all([
      getAllChunked(prefsRefs),
      getAllChunked(linkRefs),
    ]);
    const prefsByUid: Record<string, WatchUserPrefs | undefined> = {};
    prefsSnaps.forEach(snap => {
      if (snap.exists) prefsByUid[snap.id] = toWatchPrefs(snap.data());
    });
    const telegramChatIdByUid: Record<string, string | undefined> = {};
    linkSnaps.forEach(snap => {
      if (!snap.exists) return;
      const chatId = String(record(snap.data()).chatId || "").trim();
      if (chatId) telegramChatIdByUid[snap.id] = chatId;
    });

    // 5. Marcadores dos dois canais para os pares candidatos (leitura pontual).
    const markerIds: string[] = [];
    candidates.forEach(character => {
      const endMs = normalizeEndingMs(character.auctionEndTs);
      (interestedUidsByAuction[character.id] || []).forEach(uid => {
        markerIds.push(`bazaar_ending_${character.id}_${endMs}_${uid}`);
        markerIds.push(`bazaar_ending_tg_${character.id}_${endMs}_${uid}`);
      });
    });
    const markerSnaps = await getAllChunked(
      markerIds.map(id => firestore.collection(NOTIFY_STATE_COLLECTION).doc(id)),
    );
    const existingDocMarkerIds = new Set<string>();
    const telegramMarkerStateById: Record<string, TelegramMarkerState | undefined> = {};
    markerSnaps.forEach(snap => {
      if (!snap.exists) return;
      if (snap.id.startsWith("bazaar_ending_tg_")) {
        telegramMarkerStateById[snap.id] = toMarkerState(snap.data());
      } else {
        existingDocMarkerIds.add(snap.id);
      }
    });

    // 6. Decisão pura (janela/preferências/canais) + execução.
    const { notificationPlans, telegramPlans } = planBazaarEndingWork({
      nowMs,
      characters: candidates,
      interestedUidsByAuction,
      prefsByUid,
      telegramChatIdByUid,
      existingDocMarkerIds,
      telegramMarkerStateById,
      appUrl: APP_URL,
    });
    if (notificationPlans.length === 0 && telegramPlans.length === 0) return;

    const createdDocs = await commitNotificationPlans(notificationPlans, nowMs);

    let sentTelegram = 0;
    if (telegramPlans.length > 0) {
      const botToken = String(TELEGRAM_BOT_TOKEN.value() || "").trim();
      if (!botToken) {
        // Secret ainda não cadastrado: o canal FCM/doc segue funcionando —
        // independência entre canais inclui a própria configuração.
        logger.warn("Bazaar watch: TELEGRAM_BOT_TOKEN vazio — envios de Telegram pulados");
      } else {
        sentTelegram = await commitTelegramPlans(telegramPlans, botToken);
      }
    }

    logger.info("Bazaar watch: alertas de encerramento processados", {
      candidates: candidates.length,
      notificationsCreated: createdDocs,
      telegramPlanned: telegramPlans.length,
      telegramSent: sentTelegram,
    });
  },
);
