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
  FINAL_COUNTDOWN_MESSAGE,
  hasRelevantLootCore,
  interestedUidsFromByAuction,
  normalizeEndingMs,
  planBazaarEndingWork,
  planFinalCountdownAlerts,
  purchaseMsgMarkerId,
  PURCHASE_MSG_TTL_MS,
  resolveItemsValueRc,
  sanitizeServerCoinRates,
  serverCoinRateOf,
  telegramMarkerBlocksSend,
  telegramMarkerId,
  toWatchCharacter,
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

// 137ª: interestedUidsFrom/toQuestState/toWatchCharacter/toServerCoinRates/
// serverRateOf foram PROMOVIDOS ao telegramCore (fonte única — o comando
// /bids do webhook usa exatamente os mesmos conversores). Importados acima.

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
    // 140ª — OPT-IN explícito (default OFF): só true literal liga o aviso.
    telegramFinal30: data.telegramFinal30 === true,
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

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
}

/**
 * Aviso "30 segundos antes" (140ª): para cada grupo usuário+horário, o
 * marcador é reivindicado com create() ANTES da espera (reexecução/instância
 * paralela perde o claim e desiste — zero duplicatas), a execução dorme até
 * o instante exato (fim − 35s, calculado do horário REAL do leilão) e envia
 * o texto fixo. Falha de envio NÃO re-tenta: o aviso é útil só naquele
 * instante — o marcador registra o desfecho para auditoria.
 */
async function commitFinalCountdownPlans(
  plans: ReturnType<typeof planFinalCountdownAlerts>,
  botToken: string,
): Promise<number> {
  let sent = 0;
  for (const plan of plans) {
    const markerRef = firestore.collection(NOTIFY_STATE_COLLECTION).doc(plan.markerId);
    try {
      await markerRef.create({
        kind: "bazaar_final30",
        userId: plan.uid,
        auctionEndMs: plan.auctionEndMs,
        claimedAtMs: Date.now(),
      });
    } catch {
      continue; // já reivindicado por outra execução — dedupe estrutural
    }
    await sleep(plan.sendAtMs - Date.now());
    const result = await sendTelegramMessage({
      botToken,
      chatId: plan.chatId,
      text: FINAL_COUNTDOWN_MESSAGE,
    });
    if (result.ok) sent += 1;
    await markerRef.set(
      result.ok
        ? { status: "sent", sentAtMs: Date.now() }
        : { status: "failed", errorCode: result.errorCode || 0, finishedAtMs: Date.now() },
      { merge: true },
    ).catch(() => undefined);
  }
  return sent;
}

export const bazaarEndingWatch = onSchedule(
  {
    schedule: "every 1 minutes",
    timeZone: "America/Sao_Paulo",
    secrets: [TELEGRAM_BOT_TOKEN],
    // 140ª: o aviso "30s antes" espera DENTRO do tick até T−35s (no pior
    // caso ~95s de execução) — folga segura sem mudar a cadência.
    timeoutSeconds: 180,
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
      ? interestedUidsFromByAuction(interestsData.byAuction)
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
    let itemsMirrors: { ownerUid: string; rows: WatchCharacter[] }[] = [];
    itemsWatchSnap.docs.forEach(docSnap => {
      const ownerUid = String(docSnap.id || "").trim();
      if (!ownerUid) return;
      const rows = (Array.isArray(record(docSnap.data()).rows) ? (record(docSnap.data()).rows as unknown[]) : [])
        .map(toWatchCharacter)
        .filter(row => isItemsRowCandidate(row, nowMs));
      if (rows.length > 0) itemsMirrors.push({ ownerUid, rows });
    });

    // TRAVA DE CARGO NO BACKEND (138ª): a guia "Personagens com Itens" é
    // EXCLUSIVA do Boss. As Rules já impedem não-Boss de ESCREVER o espelho,
    // mas um usuário que PERDEU o cargo depois de gravá-lo continuaria
    // recebendo os dados restritos — por isso o papel é reconferido AQUI, a
    // cada envio em potencial (leituras só quando há espelho com candidatos
    // na janela, i.e. raramente). Espelho de quem não é mais Boss é ignorado
    // por completo nesta execução.
    if (itemsMirrors.length > 0) {
      const ownerSnaps = await getAllChunked(
        itemsMirrors.map(mirror => firestore.collection("users").doc(mirror.ownerUid)),
      );
      const bossUids = new Set<string>();
      ownerSnaps.forEach(snap => {
        if (snap.exists && String(record(snap.data()).role || "") === "Boss") bossUids.add(snap.id);
      });
      const blocked = itemsMirrors.filter(mirror => !bossUids.has(mirror.ownerUid));
      if (blocked.length > 0) {
        logger.warn("Bazaar watch: espelho de itens ignorado (dono sem cargo Boss)", {
          uids: blocked.map(mirror => mirror.ownerUid),
        });
      }
      itemsMirrors = itemsMirrors.filter(mirror => bossUids.has(mirror.ownerUid));
    }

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

    // ── Aviso "30 segundos antes" (140ª) — grupos deste tick ────────────────
    // Candidatos = os MESMOS leilões/uids já carregados (zero leituras
    // extras). Gate: opt-in telegramFinal30 + canal Telegram ligado +
    // vínculo ativo. O planejador agrupa por usuário+horário (N leilões no
    // mesmo fim ⇒ 1 mensagem) e filtra a janela do tick.
    const countdownCandidates: { uid: string; chatId: string; auctionEndMs: number }[] = [];
    const pushCountdownCandidate = (uid: string, endMs: number) => {
      const prefs = prefsByUid[uid];
      const chatId = telegramChatIdByUid[uid];
      if (!prefs || !prefs.telegramFinal30 || !prefs.telegramEnabled || !chatId) return;
      countdownCandidates.push({ uid, chatId, auctionEndMs: endMs });
    };
    questCandidates.forEach(character => {
      const endMs = normalizeEndingMs(character.auctionEndTs);
      (interestedUidsByAuction[character.id] || []).forEach(uid => pushCountdownCandidate(uid, endMs));
    });
    itemsMirrors.forEach(mirror => {
      mirror.rows.forEach(row => pushCountdownCandidate(mirror.ownerUid, normalizeEndingMs(row.auctionEndTs)));
    });
    const countdownPlans = planFinalCountdownAlerts({
      nowMs: Date.now(),
      windowMs: 60_000,
      candidates: countdownCandidates,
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
    // 140ª: o aviso "30s antes" é independente do alerta de antecedência —
    // um tick sem planos normais ainda pode ter contagens a disparar.
    if (notificationPlans.length === 0 && telegramPlans.length === 0 && countdownPlans.length === 0) return;

    // 5. "Valor dos Itens" (RC) — ordem exigida (132ª, estendida ao canal de
    //    ITENS na 138ª): 1º o valor PERSONALIZADO e MAIS ATUALIZADO do
    //    PRÓPRIO destinatário (bazaarItemValues, entrada por IDENTIDADE
    //    `nome|servidor` — sobrevive à repostagem; o id legado continua
    //    aceito na transição); 2º FALLBACK calculado:
    //      • quests: itemsTotalKk embutido na lista × cotação global;
    //      • itens: RC já resolvido no espelho do painel (pode estar
    //        DEFASADO em relação ao modal "Ver" — por isso o personalizado
    //        passa na frente; sem personalização, ele permanece válido).
    //    Zero personalizado é VALOR VÁLIDO (≠ ausência). Leituras SÓ quando
    //    há envio devido neste tick: docs de valores dos destinatários + 1
    //    doc de cotações.
    const valueUids = Array.from(new Set(telegramPlans.map(plan => plan.userId)));
    if (valueUids.length > 0) {
      const [valueSnaps, settingsSnap] = await Promise.all([
        getAllChunked(valueUids.map(uid => firestore.collection(ITEM_VALUES_COLLECTION).doc(uid))),
        firestore.collection("appSettings").doc("global").get(),
      ]);
      const valuesByUid: Record<string, Record<string, unknown>> = {};
      valueSnaps.forEach(snap => {
        if (snap.exists) valuesByUid[snap.id] = record(record(snap.data()).values);
      });
      const coinRates = sanitizeServerCoinRates(
        settingsSnap.exists ? record(settingsSnap.data()).serverCoinRates : undefined,
      );
      const candidateById = new Map(questCandidates.map(character => [character.id, character]));
      const questPlanSet = new Set(questsPlan.telegramPlans);
      telegramPlans = telegramPlans.map(plan => {
        const values = valuesByUid[plan.userId];
        const identityKey = bazaarCharacterValueKey(plan.name, plan.server);
        // Identidade primeiro; id de leilão depois (entradas gravadas pela
        // versão anterior, ainda válidas enquanto o leilão não rotaciona).
        const rawEntry = (identityKey && values?.[identityKey]) || values?.[plan.auctionId];
        const personalized = rawEntry && typeof rawEntry === "object" && !Array.isArray(rawEntry)
          ? (rawEntry as { kk?: unknown; rc?: unknown })
          : null;
        if (questPlanSet.has(plan)) {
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
              coinRate: serverCoinRateOf(coinRates, plan.server),
            }),
          };
        }
        // Canal de ITENS: personalizado vence; SEM personalização aplicável
        // o RC do espelho permanece — um valor VÁLIDO nunca é substituído
        // por nada mais antigo/nulo.
        const personalizedRc = resolveItemsValueRc({
          personalized,
          fallbackTotalKk: null,
          coinRate: serverCoinRateOf(coinRates, plan.server),
        });
        return personalizedRc !== null ? { ...plan, itemsValueRc: personalizedRc } : plan;
      });
    }

    const createdDocs = await commitNotificationPlans(notificationPlans, nowMs);

    let sentTelegram = 0;
    let sentCountdown = 0;
    if (telegramPlans.length > 0 || countdownPlans.length > 0) {
      const botToken = String(TELEGRAM_BOT_TOKEN.value() || "").trim();
      if (!botToken) {
        // Secret ainda não cadastrado: o canal FCM/doc segue funcionando —
        // independência entre canais inclui a própria configuração.
        logger.warn("Bazaar watch: TELEGRAM_BOT_TOKEN vazio — envios de Telegram pulados");
      } else {
        sentTelegram = await commitTelegramPlans(telegramPlans, botToken);
        // Contagens por último: elas DORMEM até T−35s e não podem atrasar
        // os alertas normais do tick.
        if (countdownPlans.length > 0) {
          sentCountdown = await commitFinalCountdownPlans(countdownPlans, botToken);
        }
      }
    }

    logger.info("Bazaar watch: alertas de encerramento processados", {
      questCandidates: questCandidates.length,
      itemsMirrors: itemsMirrors.length,
      notificationsCreated: createdDocs,
      telegramPlanned: telegramPlans.length,
      telegramSent: sentTelegram,
      countdownPlanned: countdownPlans.length,
      countdownSent: sentCountdown,
    });
  },
);
