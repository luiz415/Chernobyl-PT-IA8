import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import {
  BAZAAR_NOTIFY_MINUTES_MAX,
  DEFAULT_TIMEZONE_OFFSET_MINUTES,
  DEFAULT_ENDING_ID_PREFIX,
  ITEMS_ENDING_ID_PREFIX,
  bazaarCharacterValueKey,
  buildTelegramEndingMessage,
  endingDocMarkerId,
  hasRelevantLootCore,
  normalizeEndingMs,
  planBazaarEndingWork,
  purchaseMsgMarkerId,
  PURCHASE_MSG_TTL_MS,
  resolveItemsValueRc,
  telegramMarkerBlocksSend,
  telegramMarkerId,
  type EndingNotificationPlan,
  type EndingTelegramPlan,
  type QuestState,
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
// DOIS CANAIS INDEPENDENTES por usuário/leilão (falha em um nunca cala o outro):
//   1. Documento `notifications/{bazaar_ending_...}` → listener (app aberto)
//      + push FCM (notificationPushTrigger). Janela = antecedência do PAINEL
//      (`bazaarNotifyMinutes`). O id é o MESMO do alerta local do
//      dispositivo: quem chegar primeiro "vence" e o dedup por id mantém
//      UMA exibição por evento.
//   2. Telegram (sendMessage ao chat vinculado em `telegramLinks/{uid}`) —
//      janela = antecedência EXCLUSIVA (`telegramNotifyMinutes`, 131ª),
//      INDEPENDENTE da do painel; mensagem com Valor dos Itens (RC
//      personalizado do PRÓPRIO usuário) e quests SW/SG/GB.
//
// DUAS ORIGENS (131ª):
//   • QUESTS (lista oficial): interesses do agregado `bazaarInterests/current`
//     cruzados com `bazaar/current` (quests embutidas na publicação). O RC:
//     1º o PERSONALIZADO de `bazaarItemValues/{uid}` (modal "Ver"; entrada
//     por IDENTIDADE `nome|servidor` — sobrevive à repostagem), 2º FALLBACK
//     com o total CALCULADO embutido (itemsTotalKk) × cotação global do
//     servidor — leituras SÓ para quem tem envio devido neste tick (132ª).
//   • ITENS ("Personagens com Itens", EXCLUSIVO DO BOSS): espelho por dono em
//     `bazaarItemsWatch/{uid}` (gravado pelo próprio painel, Rules só Boss),
//     já com RC/quests resolvidos por linha. Canal doc/FCM DESLIGADO de
//     propósito: `notifications` é legível por qualquer usuário aprovado —
//     dados da guia restrita saem SÓ pelo Telegram (1:1 com o dono).
//
// IDEMPOTÊNCIA (marcadores em `notifyState`, Admin SDK apenas):
//   • doc:      `bazaar_ending_{leilao}_{fim}_{uid}` — existe = tratado;
//   • telegram: `bazaar_ending_tg_...` / `bazaar_items_ending_tg_...` com
//     status/attempts — "sent" nunca repete; erro transitório (429/5xx/rede)
//     vira "retry" (máx. 5, sempre ANTES do fim); claim por TRANSAÇÃO.
//   • Os prefixos caem na limpeza por rotação do bazaarListCleanup.
//
// INTERESSE REMOVIDO / LEILÃO ENCERRADO: agregado/lista/espelho relidos A
// CADA tick — interesse desmarcado ou leilão encerrado nunca disparam,
// inclusive na janela entre o plano e o envio.
//
// CUSTO: 3 leituras fixas/minuto (interesses + lista + espelho de itens) +
// leituras pontuais (prefs/vínculos/marcadores/valores) SÓ para leilões a
// ≤61 min do fim com interesse — dentro da franquia gratuita do Firestore.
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
/** Espelho por dono da guia "Personagens com Itens" (Rules: só Boss). */
const ITEMS_WATCH_COLLECTION = "bazaarItemsWatch";
/** Valor dos Itens (RC) persistido do modal "Ver" — um doc por usuário. */
const ITEM_VALUES_COLLECTION = "bazaarItemValues";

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

/** true/false/null preservados; qualquer outra coisa → undefined ("—"). */
function toQuestState(value: unknown): QuestState {
  if (value === true || value === false || value === null) return value;
  return undefined;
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
    soulwarCompleted: toQuestState(data.soulwarCompleted),
    sanguineCompleted: toQuestState(data.sanguineCompleted),
    cryptCompleted: toQuestState(data.cryptCompleted),
    itemsValueRc: typeof data.itemsValueRc === "number" && Number.isFinite(data.itemsValueRc)
      ? Number(data.itemsValueRc)
      : null,
    // Campos de itens EMBUTIDOS pela publicação (fallback do Valor dos
    // Itens). Ausência ≠ zero: sem itemsTotalKk numérico não há fallback.
    itemsTotalKk: typeof data.itemsTotalKk === "number" && Number.isFinite(data.itemsTotalKk)
      ? Number(data.itemsTotalKk)
      : null,
    itemsGoldKk: Number(data.itemsGoldKk || 0),
    itemsMatchesCount: Array.isArray(data.itemsMatches) ? data.itemsMatches.length : 0,
  };
}

/**
 * Cotações GLOBAIS por servidor (appSettings/global.serverCoinRates) — a
 * MESMA fonte da coluna RC do painel. Espelho de sanitizeCoinRates +
 * getServerCoinRate do frontend: só pares chave→número finito > 0 valem; a
 * chave é o nome do servidor normalizado em minúsculas (serverKey).
 */
function toServerCoinRates(raw: unknown): Record<string, number> {
  const clean: Record<string, number> = {};
  Object.entries(record(raw)).forEach(([key, value]) => {
    const rate = Number(value);
    const normalized = String(key || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (normalized && Number.isFinite(rate) && rate > 0) clean[normalized] = rate;
  });
  return clean;
}

function serverRateOf(rates: Record<string, number>, server: string): number {
  const key = String(server || "").replace(/\s+/g, " ").trim().toLowerCase();
  const rate = key ? rates[key] : undefined;
  return Number.isFinite(rate) && (rate as number) > 0 ? (rate as number) : 0;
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
    // Antecedência EXCLUSIVA do Telegram (131ª) — ausente → padrão 5.
    telegramNotifyMinutes: data.telegramNotifyMinutes === undefined || data.telegramNotifyMinutes === null
      ? null
      : Number(data.telegramNotifyMinutes),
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

    // Texto montado AQUI (após o claim): o plano carrega os dados crus e o
    // RC personalizado já resolvido para o destinatário.
    const message = buildTelegramEndingMessage({
      name: plan.name,
      level: plan.level,
      vocation: plan.vocation,
      server: plan.server,
      notifyMinutes: plan.notifyMinutes,
      endTimeLabel: plan.endTimeLabel,
      auctionUrl: plan.auctionUrl,
      appUrl: APP_URL,
      itemsValueRc: plan.itemsValueRc,
      questStates: plan.questStates,
    });
    const result = await sendTelegramMessage({
      botToken,
      chatId: plan.chatId,
      text: message.text,
      replyMarkup: message.replyMarkup,
    });

    if (result.ok) {
      sent += 1;
      await finalizeTelegramMarker(plan.markerId, { status: "sent", sentAtMs: Date.now() });
      // 134ª — marcador NOTIFICAÇÃO→PERSONAGEM para o "Responder → Comprado":
      // um doc pequeno keyed por chat+mensagem com o payload CONGELADO do que
      // a mensagem exibiu. O webhook o recupera com UM get direto quando o
      // usuário responder "Comprado" — funciona mesmo depois de o leilão
      // encerrar/sair da lista (o payload sobrevive à rotação; expira pelo
      // próprio TTL, limpo pela bazaarListCleanup). Falha aqui NUNCA derruba
      // o envio já feito — sem o marcador, resta o fallback pela URL do botão.
      if (result.messageId && result.messageId > 0) {
        const sentAtMs = Date.now();
        await firestore
          .collection(NOTIFY_STATE_COLLECTION)
          .doc(purchaseMsgMarkerId(plan.chatId, result.messageId))
          .set({
            kind: "telegram_purchase_msg",
            chatId: plan.chatId,
            userId: plan.userId,
            origin: plan.origin,
            auctionId: plan.auctionId,
            name: plan.name,
            level: plan.level,
            vocation: plan.vocation,
            server: plan.server,
            soulwarCompleted: plan.questStates.soulwar === true ? true : plan.questStates.soulwar === false ? false : null,
            sanguineCompleted: plan.questStates.sanguine === true ? true : plan.questStates.sanguine === false ? false : null,
            cryptCompleted: plan.questStates.crypt === true ? true : plan.questStates.crypt === false ? false : null,
            itemsValueRc: typeof plan.itemsValueRc === "number" && Number.isFinite(plan.itemsValueRc) ? plan.itemsValueRc : null,
            createdAtMs: sentAtMs,
            expiresAtMs: sentAtMs + PURCHASE_MSG_TTL_MS,
          })
          .catch(error => logger.warn("Bazaar watch: falha ao gravar marcador de compra", { error: String(error) }));
      }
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

/** Linha do espelho de itens dentro da janela e com id válido. */
function isItemsRowCandidate(row: WatchCharacter, nowMs: number): boolean {
  if (!row.id) return false;
  const endMs = normalizeEndingMs(row.auctionEndTs);
  return endMs > nowMs && endMs - nowMs <= MAX_WINDOW_MS;
}

export const bazaarEndingWatch = onSchedule(
  {
    schedule: "every 1 minutes",
    timeZone: "America/Sao_Paulo",
    secrets: [TELEGRAM_BOT_TOKEN],
  },
  async () => {
    const nowMs = Date.now();

    // 1. Fontes fixas do tick (3 leituras): interesses agregados (quests),
    //    lista oficial e espelhos da guia de itens (um doc por Boss).
    const [interestsSnap, bazaarSnap, itemsWatchSnap] = await Promise.all([
      firestore.collection(INTERESTS_COLLECTION).doc(INTERESTS_DOC).get(),
      firestore.collection(BAZAAR_COLLECTION).doc(BAZAAR_CURRENT_DOC).get(),
      firestore.collection(ITEMS_WATCH_COLLECTION).get(),
    ]);

    // ── Origem QUESTS: candidatos do agregado × lista oficial ──────────────
    const interestsData = record(interestsSnap.exists ? interestsSnap.data() : undefined);
    const interestedUidsByAuction = interestsSnap.exists
      ? interestedUidsFrom(interestsData.byAuction)
      : {};
    const bazaarData = record(bazaarSnap.exists ? bazaarSnap.data() : undefined);
    // Interesses de outra versão da lista são resíduo de rotação em curso —
    // nunca cruzar versões (o id de leilão só tem sentido dentro da versão).
    const listVersion = String(bazaarData.version || "");
    const interestsVersion = String(interestsData.bazaarVersion || "");
    const questsActive = bazaarSnap.exists && !!listVersion && listVersion === interestsVersion
      && Object.keys(interestedUidsByAuction).length > 0;
    const allCharacters = questsActive && Array.isArray(bazaarData.characters)
      ? (bazaarData.characters as unknown[]).map(toWatchCharacter)
      : [];
    const questCandidates = allCharacters.filter(character => {
      if (!character.id || !interestedUidsByAuction[character.id]) return false;
      const endMs = normalizeEndingMs(character.auctionEndTs);
      return endMs > nowMs && endMs - nowMs <= MAX_WINDOW_MS;
    });

    // ── Origem ITENS: espelho por dono (linhas já na janela) ────────────────
    const itemsMirrors: { ownerUid: string; rows: WatchCharacter[] }[] = [];
    itemsWatchSnap.docs.forEach(docSnap => {
      const ownerUid = String(docSnap.id || "").trim();
      if (!ownerUid) return;
      const rows = (Array.isArray(record(docSnap.data()).rows) ? (record(docSnap.data()).rows as unknown[]) : [])
        .map(toWatchCharacter)
        .filter(row => isItemsRowCandidate(row, nowMs));
      if (rows.length > 0) itemsMirrors.push({ ownerUid, rows });
    });

    if (questCandidates.length === 0 && itemsMirrors.length === 0) return;

    // 2. Prefs + vínculos SÓ dos usuários envolvidos neste tick.
    const uids = Array.from(new Set([
      ...questCandidates.flatMap(character => interestedUidsByAuction[character.id] || []),
      ...itemsMirrors.map(mirror => mirror.ownerUid),
    ]));
    const [prefsSnaps, linkSnaps] = await Promise.all([
      getAllChunked(uids.map(uid => firestore.collection(PREFS_COLLECTION).doc(uid))),
      getAllChunked(uids.map(uid => firestore.collection(LINKS_COLLECTION).doc(uid))),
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

    // 3. Marcadores dos canais para os pares candidatos (leitura pontual).
    const markerIds: string[] = [];
    questCandidates.forEach(character => {
      const endMs = normalizeEndingMs(character.auctionEndTs);
      (interestedUidsByAuction[character.id] || []).forEach(uid => {
        markerIds.push(endingDocMarkerId(character.id, endMs, uid));
        markerIds.push(telegramMarkerId(character.id, endMs, uid));
      });
    });
    itemsMirrors.forEach(mirror => {
      mirror.rows.forEach(row => {
        const endMs = normalizeEndingMs(row.auctionEndTs);
        markerIds.push(telegramMarkerId(row.id, endMs, mirror.ownerUid, ITEMS_ENDING_ID_PREFIX));
      });
    });
    const markerSnaps = await getAllChunked(
      markerIds.map(id => firestore.collection(NOTIFY_STATE_COLLECTION).doc(id)),
    );
    const existingDocMarkerIds = new Set<string>();
    const telegramMarkerStateById: Record<string, TelegramMarkerState | undefined> = {};
    markerSnaps.forEach(snap => {
      if (!snap.exists) return;
      // Marcadores de Telegram carregam "tg_" logo após o prefixo do canal
      // de origem; os demais são do canal doc.
      if (snap.id.startsWith(`${DEFAULT_ENDING_ID_PREFIX}tg_`)
        || snap.id.startsWith(`${ITEMS_ENDING_ID_PREFIX}tg_`)) {
        telegramMarkerStateById[snap.id] = toMarkerState(snap.data());
      } else {
        existingDocMarkerIds.add(snap.id);
      }
    });

    // 4. Decisão pura — QUESTS (dois canais) + ITENS (só Telegram).
    const questsPlan = planBazaarEndingWork({
      nowMs,
      characters: questCandidates,
      interestedUidsByAuction,
      prefsByUid,
      telegramChatIdByUid,
      existingDocMarkerIds,
      telegramMarkerStateById,
      appUrl: APP_URL,
      idPrefix: DEFAULT_ENDING_ID_PREFIX,
    });
    const itemsTelegramPlans: EndingTelegramPlan[] = itemsMirrors.flatMap(mirror =>
      planBazaarEndingWork({
        nowMs,
        characters: mirror.rows,
        interestedUidsByAuction: Object.fromEntries(mirror.rows.map(row => [row.id, [mirror.ownerUid]])),
        prefsByUid,
        telegramChatIdByUid,
        existingDocMarkerIds,
        telegramMarkerStateById,
        appUrl: APP_URL,
        idPrefix: ITEMS_ENDING_ID_PREFIX,
        // Dados da guia restrita ao Boss NUNCA viram docs em `notifications`
        // (coleção legível por qualquer usuário aprovado) — só Telegram.
        createNotificationDocs: false,
      }).telegramPlans,
    );

    const notificationPlans = questsPlan.notificationPlans;
    let telegramPlans = [...questsPlan.telegramPlans, ...itemsTelegramPlans];
    if (notificationPlans.length === 0 && telegramPlans.length === 0) return;

    // 5. "Valor dos Itens" (RC) do canal de QUESTS — ordem exigida (132ª):
    //    1º o valor PERSONALIZADO do PRÓPRIO destinatário (bazaarItemValues,
    //    entrada por IDENTIDADE `nome|servidor` — sobrevive à repostagem do
    //    leilão; o id legado continua aceito na transição); 2º FALLBACK com
    //    o total CALCULADO embutido na lista (itemsTotalKk, o mesmo da
    //    coluna) × cotação global do servidor. Leituras SÓ quando há envio
    //    devido neste tick: docs de valores dos destinatários + 1 doc de
    //    cotações (o canal de itens já traz o RC resolvido no espelho).
    const questValueUids = Array.from(new Set(questsPlan.telegramPlans.map(plan => plan.userId)));
    if (questValueUids.length > 0) {
      const [valueSnaps, settingsSnap] = await Promise.all([
        getAllChunked(questValueUids.map(uid => firestore.collection(ITEM_VALUES_COLLECTION).doc(uid))),
        firestore.collection("appSettings").doc("global").get(),
      ]);
      const valuesByUid: Record<string, Record<string, unknown>> = {};
      valueSnaps.forEach(snap => {
        if (snap.exists) valuesByUid[snap.id] = record(record(snap.data()).values);
      });
      const coinRates = toServerCoinRates(
        settingsSnap.exists ? record(settingsSnap.data()).serverCoinRates : undefined,
      );
      const candidateById = new Map(questCandidates.map(character => [character.id, character]));
      telegramPlans = telegramPlans.map(plan => {
        if (!questsPlan.telegramPlans.includes(plan)) return plan;
        const values = valuesByUid[plan.userId];
        const identityKey = bazaarCharacterValueKey(plan.name, plan.server);
        // Identidade primeiro; id de leilão depois (entradas gravadas pela
        // versão anterior, ainda válidas enquanto o leilão não rotaciona).
        const rawEntry = (identityKey && values?.[identityKey]) || values?.[plan.auctionId];
        const personalized = rawEntry && typeof rawEntry === "object" && !Array.isArray(rawEntry)
          ? (rawEntry as { kk?: unknown; rc?: unknown })
          : null;
        const character = candidateById.get(plan.auctionId);
        const fallbackTotalKk = character
          && typeof character.itemsTotalKk === "number"
          && hasRelevantLootCore(Number(character.itemsMatchesCount || 0), Number(character.itemsGoldKk || 0))
          ? character.itemsTotalKk
          : null;
        return {
          ...plan,
          itemsValueRc: resolveItemsValueRc({
            personalized,
            fallbackTotalKk,
            coinRate: serverRateOf(coinRates, plan.server),
          }),
        };
      });
    }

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
      questCandidates: questCandidates.length,
      itemsMirrors: itemsMirrors.length,
      notificationsCreated: createdDocs,
      telegramPlanned: telegramPlans.length,
      telegramSent: sentTelegram,
    });
  },
);
