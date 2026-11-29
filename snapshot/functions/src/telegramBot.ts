import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onRequest } from "firebase-functions/v2/https";
import {
  advancePendingImport,
  beginPendingImport,
  buildImportEntry,
  checkLinkCodeDoc,
  extractAuctionIdFromUrls,
  isLinkCodeFormatValid,
  isPurchaseTriggerText,
  linkInvalidMessage,
  linkSuccessMessage,
  parseTelegramUpdate,
  purchaseAccountsMessage,
  purchaseAlreadyImportedMessage,
  purchaseAlreadyInListMessage,
  purchaseExpiredMessage,
  purchaseLinkRequiredMessage,
  purchaseMsgMarkerId,
  purchaseNameKey,
  purchaseNotFoundMessage,
  purchasePayloadFromDoc,
  purchaseReplyRequiredMessage,
  purchaseSaveFailedMessage,
  readPendingImport,
  startWithoutCodeMessage,
  stopDoneMessage,
  unknownCommandMessage,
  type ParsedTelegramCommand,
  type PendingTelegramImport,
  type TelegramPurchasePayload,
} from "./telegramCore.js";
import { sendTelegramMessage, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET } from "./telegramApi.js";

if (getApps().length === 0) {
  initializeApp();
}

// ============================================================================
// WEBHOOK DO BOT DO TELEGRAM (@ChernobylPTBot) — vinculação e comandos.
// ============================================================================
//
// FLUXO DE VINCULAÇÃO (deep link com código descartável):
//   1. O app gera um código aleatório de uso único e grava
//      `telegramLinkCodes/{codigo} = { uid, createdAtMs, expiresAtMs }`
//      (Rules: só o DONO autenticado cria, com uid == auth.uid; ninguém lê).
//   2. O app abre https://t.me/<bot>?start=<codigo> — o Telegram abre a
//      conversa e o usuário toca em INICIAR.
//   3. O Telegram chama este webhook com `/start <codigo>`. A função valida
//      o código NUMA TRANSAÇÃO (existe? não expirou?) e, no MESMO commit,
//      grava `telegramLinks/{uid} = { chatId, … }` e APAGA o código —
//      uso único estrutural: o mesmo código jamais vincula duas contas, e
//      duas entregas simultâneas do mesmo update não duplicam nada.
//
// ISOLAMENTO: a associação uid ↔ chat_id nasce EXCLUSIVAMENTE aqui (Admin
// SDK). O cliente nunca escreve `telegramLinks` (Rules: create/update
// negados) — só lê o PRÓPRIO vínculo (status na UI) e o apaga (desvincular).
// O uid vem do documento do código, que as Rules garantem ter sido criado
// pelo próprio dono autenticado — o Telegram nunca informa uid nenhum.
//
// SEGURANÇA DO ENDPOINT: o setWebhook é registrado com `secret_token`; o
// Telegram devolve esse valor no header `X-Telegram-Bot-Api-Secret-Token`
// de TODA chamada. Requisição sem o header exato → 401, sem tocar em nada.
// Depois de validado, o update é processado e a resposta é SEMPRE 200
// (status ≠ 2xx faria o Telegram reentregar o update em loop).
// ============================================================================

const firestore = getFirestore();

const LINK_CODES_COLLECTION = "telegramLinkCodes";
const LINKS_COLLECTION = "telegramLinks";

/** Limpeza oportunista: códigos expirados removidos a cada chamada (barato —
 *  o webhook só roda em interação humana). Limite pequeno por execução. */
const EXPIRED_CODES_CLEANUP_LIMIT = 25;

async function cleanupExpiredCodes(nowMs: number): Promise<void> {
  try {
    const snap = await firestore
      .collection(LINK_CODES_COLLECTION)
      .where("expiresAtMs", "<=", nowMs)
      .limit(EXPIRED_CODES_CLEANUP_LIMIT)
      .get();
    if (snap.empty) return;
    const batch = firestore.batch();
    snap.docs.forEach(docSnap => batch.delete(docSnap.ref));
    await batch.commit();
    logger.info("Telegram: códigos de vinculação expirados removidos", { count: snap.size });
  } catch (error) {
    logger.warn("Telegram: falha na limpeza de códigos expirados", { error: String(error) });
  }
}

/**
 * Consome o código e grava o vínculo no MESMO commit (transação).
 * Retorna o uid vinculado ou o motivo da recusa.
 */
async function consumeLinkCode(params: {
  code: string;
  chatId: string;
  username: string;
  firstName: string;
  nowMs: number;
}): Promise<{ uid: string } | { reason: "missing" | "expired" | "invalid" }> {
  const codeRef = firestore.collection(LINK_CODES_COLLECTION).doc(params.code);
  return firestore.runTransaction(async tx => {
    const snap = await tx.get(codeRef);
    const check = checkLinkCodeDoc(
      snap.exists ? (snap.data() as { uid?: unknown; expiresAtMs?: unknown }) : undefined,
      params.nowMs,
    );
    if (!check.ok) {
      // Código vencido/corrompido: apaga para não acumular lixo.
      if (snap.exists) tx.delete(codeRef);
      return { reason: check.reason === "ok" ? "invalid" : check.reason };
    }
    const linkRef = firestore.collection(LINKS_COLLECTION).doc(check.uid);
    // `set` SEM merge: o vínculo deste uid é substituído pelo chat que
    // acabou de confirmar (revincular troca de dispositivo/conta Telegram).
    // Vínculos de OUTROS uids nunca são tocados — o doc é keyed pelo uid
    // dono do código.
    tx.set(linkRef, {
      chatId: params.chatId,
      username: params.username || "",
      firstName: params.firstName || "",
      linkedAtMs: params.nowMs,
    });
    tx.delete(codeRef); // uso único no MESMO commit
    return { uid: check.uid };
  });
}

// ============================================================================
// IMPORTAÇÃO DE COMPRA — "Responder → Comprado" (134ª).
// ============================================================================
// Decisões no telegramCore (puro/testável); aqui só Firestore + Bot API.
// Coleções: `notifyState/tgmsg_*` (payload congelado por notificação,
// gravado pelo watcher no envio), `telegramLinks/{uid}.pendingImport`
// (estado da conversa, TTL 15 min) e `telegramImports/{uid}` (fila que o
// APP consome no login/foco com o MESMO addCharacterFromBazaar do botão "+").
// ============================================================================

const NOTIFY_STATE_COLLECTION = "notifyState";
const IMPORTS_COLLECTION = "telegramImports";
const USER_CHARACTERS_COLLECTION = "userCharacters";

/** Vínculo deste chat: uid + estado da conversa, em UMA query (limit 1). */
async function findLinkByChatId(chatId: string): Promise<{ uid: string; pendingImportRaw: unknown } | null> {
  const snap = await firestore
    .collection(LINKS_COLLECTION)
    .where("chatId", "==", chatId)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const docSnap = snap.docs[0];
  return { uid: docSnap.id, pendingImportRaw: (docSnap.data() as { pendingImport?: unknown }).pendingImport };
}

/** Contas da lista pessoal + dedupe por nome — UM get em userCharacters/{uid}. */
async function readPersonalListFacts(uid: string, characterName: string): Promise<{ accounts: string[]; alreadyInList: boolean }> {
  const snap = await firestore.collection(USER_CHARACTERS_COLLECTION).doc(uid).get();
  const characters = snap.exists && Array.isArray((snap.data() as { characters?: unknown }).characters)
    ? ((snap.data() as { characters: unknown[] }).characters)
    : [];
  const nameKey = purchaseNameKey(characterName);
  const accounts = new Set<string>();
  let alreadyInList = false;
  characters.forEach(item => {
    const data = item && typeof item === "object" ? (item as { account?: unknown; personagem?: unknown }) : {};
    const account = String(data.account || "").trim();
    if (account) accounts.add(account);
    // MESMO dedupe do addCharacterFromBazaar do app (nome normalizado).
    if (nameKey && purchaseNameKey(String(data.personagem || "")) === nameKey) alreadyInList = true;
  });
  return { accounts: Array.from(accounts).sort((a, b) => a.localeCompare(b, "pt-BR")), alreadyInList };
}

async function savePendingImport(uid: string, pending: PendingTelegramImport | null): Promise<void> {
  await firestore.collection(LINKS_COLLECTION).doc(uid).set(
    { pendingImport: pending === null ? FieldValue.delete() : pending },
    { merge: true },
  );
}

/**
 * "Comprado" respondendo uma notificação: identifica o personagem (marcador
 * `tgmsg` gravado no envio; fallback = URL do botão × lista oficial), valida
 * duplicações e inicia a conversa. Devolve o texto de resposta.
 */
async function startPurchaseImport(command: ParsedTelegramCommand, uid: string, nowMs: number): Promise<string> {
  // 1. Payload CONGELADO da notificação (get direto por id determinístico).
  const markerDocId = purchaseMsgMarkerId(command.chatId, command.replyToMessageId);
  const markerSnap = await firestore.collection(NOTIFY_STATE_COLLECTION).doc(markerDocId).get();
  let payload: TelegramPurchasePayload | null = null;
  let markerFound = false;
  if (markerSnap.exists) {
    const data = markerSnap.data() as { importedAtMs?: unknown } | undefined;
    payload = purchasePayloadFromDoc(data);
    if (payload) {
      markerFound = true;
      // Anti-duplicação: a MESMA notificação só registra UMA compra.
      if (Number((data || {}).importedAtMs || 0) > 0) return purchaseAlreadyImportedMessage(payload.name);
    }
  }
  // 2. Fallback (notificações anteriores ao marcador): id do leilão pela URL
  //    do botão × lista oficial vigente. Leilão fora da lista = sem dados.
  if (!payload) {
    const auctionId = extractAuctionIdFromUrls(command.replyUrls);
    if (auctionId) {
      const bazaarSnap = await firestore.collection("bazaar").doc("current").get();
      const characters = bazaarSnap.exists && Array.isArray((bazaarSnap.data() as { characters?: unknown }).characters)
        ? ((bazaarSnap.data() as { characters: unknown[] }).characters)
        : [];
      const found = characters.find(item => String((item as { id?: unknown })?.id || "") === auctionId);
      if (found) {
        payload = purchasePayloadFromDoc({ ...(found as Record<string, unknown>), origin: "quest", auctionId });
      }
    }
  }
  if (!payload) return purchaseNotFoundMessage();

  // 3. Lista pessoal: dedupe por nome + contas para a conversa (1 get).
  const facts = await readPersonalListFacts(uid, payload.name);
  if (facts.alreadyInList) return purchaseAlreadyInListMessage(payload.name);

  // 4. Abre (ou substitui) a conversa deste chat e pergunta a conta.
  const pending = beginPendingImport({
    payload,
    markerDocId: markerFound ? markerDocId : "",
    accounts: facts.accounts,
    nowMs,
  });
  await savePendingImport(uid, pending);
  return purchaseAccountsMessage(payload, facts.accounts);
}

/**
 * Mensagem comum com conversa ativa: avança a etapa (conta → valor →
 * confirmação). Na confirmação, grava a pendência em `telegramImports/{uid}`
 * (arrayUnion), carimba o marcador como importado e encerra a conversa —
 * tudo num ÚNICO batch (atômico).
 */
async function continuePurchaseImport(uid: string, pending: PendingTelegramImport, text: string, nowMs: number): Promise<string> {
  const step = advancePendingImport(pending, text);
  if (step.action === "cancelled") {
    await savePendingImport(uid, null);
    return step.reply;
  }
  if (step.action === "retry") return step.reply;
  if (step.action === "advance") {
    await savePendingImport(uid, step.pending);
    return step.reply;
  }
  // confirmed — registro final. A confirmação de sucesso SÓ é enviada após
  // o commit do batch (atômico: fila + dedupe do marcador + fim da
  // conversa). Falha = conversa intacta (o pendingImport só sai no mesmo
  // batch) + erro EXPLÍCITO ao usuário — nunca confirmar gravação que não
  // aconteceu (auditoria).
  const entry = buildImportEntry({ pending, account: step.account, valueRc: step.valueRc, nowMs });
  const batch = firestore.batch();
  batch.set(
    firestore.collection(IMPORTS_COLLECTION).doc(uid),
    { pending: FieldValue.arrayUnion(entry), updatedAtMs: nowMs },
    { merge: true },
  );
  if (pending.markerDocId) {
    batch.set(
      firestore.collection(NOTIFY_STATE_COLLECTION).doc(pending.markerDocId),
      { importedAtMs: nowMs },
      { merge: true },
    );
  }
  batch.set(
    firestore.collection(LINKS_COLLECTION).doc(uid),
    { pendingImport: FieldValue.delete() },
    { merge: true },
  );
  try {
    await batch.commit();
  } catch (error) {
    logger.error("Telegram: falha ao gravar compra confirmada na fila", { uid, error: String(error) });
    return purchaseSaveFailedMessage();
  }
  return step.reply;
}

/** Desfaz TODOS os vínculos deste chat (normalmente 0 ou 1). */
async function unlinkByChatId(chatId: string): Promise<number> {
  const snap = await firestore
    .collection(LINKS_COLLECTION)
    .where("chatId", "==", chatId)
    .limit(20)
    .get();
  if (snap.empty) return 0;
  const batch = firestore.batch();
  snap.docs.forEach(docSnap => batch.delete(docSnap.ref));
  await batch.commit();
  return snap.size;
}

export const telegramWebhook = onRequest(
  { secrets: [TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET] },
  async (req, res) => {
    // Só o Telegram chama este endpoint — e sempre via POST com o segredo.
    if (req.method !== "POST") {
      res.status(405).send("method not allowed");
      return;
    }
    const expectedSecret = String(TELEGRAM_WEBHOOK_SECRET.value() || "").trim();
    const receivedSecret = String(req.get("x-telegram-bot-api-secret-token") || "").trim();
    if (!expectedSecret || receivedSecret !== expectedSecret) {
      logger.warn("Telegram: webhook com segredo ausente/incorreto — requisição descartada");
      res.status(401).send("unauthorized");
      return;
    }

    const botToken = String(TELEGRAM_BOT_TOKEN.value() || "").trim();
    const nowMs = Date.now();

    try {
      const command = parseTelegramUpdate(req.body);
      if (command.kind === "none" || !command.chatId) {
        res.status(200).send("ok");
        return;
      }

      const reply = async (text: string) => {
        if (!botToken) return;
        await sendTelegramMessage({ botToken, chatId: command.chatId, text });
      };

      if (command.kind === "start") {
        if (!command.startPayload) {
          await reply(startWithoutCodeMessage());
        } else if (!isLinkCodeFormatValid(command.startPayload)) {
          // Formato fora do padrão nem toca o Firestore (endpoint público).
          await reply(linkInvalidMessage("invalid"));
        } else {
          const result = await consumeLinkCode({
            code: command.startPayload,
            chatId: command.chatId,
            username: command.username,
            firstName: command.firstName,
            nowMs,
          });
          if ("uid" in result) {
            logger.info("Telegram: conta vinculada", { uid: result.uid });
            await reply(linkSuccessMessage(command.firstName));
          } else {
            logger.info("Telegram: código de vinculação recusado", { reason: result.reason });
            await reply(linkInvalidMessage(result.reason));
          }
        }
        await cleanupExpiredCodes(nowMs);
      } else if (command.kind === "stop") {
        const removed = await unlinkByChatId(command.chatId);
        if (removed > 0) logger.info("Telegram: vínculo desfeito via /stop", { removed });
        await reply(stopDoneMessage(removed));
      } else {
        // ── IMPORTAÇÃO DE COMPRA (134ª): "Responder → Comprado" + conversa ──
        // UMA query resolve uid E estado da conversa (mesmo doc do vínculo).
        const isTrigger = isPurchaseTriggerText(command.text);
        const link = await findLinkByChatId(command.chatId);
        if (isTrigger && command.replyToMessageId > 0) {
          if (!link) {
            await reply(purchaseLinkRequiredMessage());
          } else {
            const text = await startPurchaseImport(command, link.uid, nowMs);
            await reply(text);
          }
        } else if (isTrigger) {
          // "Comprado" solto (sem Responder): orienta o uso correto.
          await reply(link ? purchaseReplyRequiredMessage() : purchaseLinkRequiredMessage());
        } else if (link) {
          const { pending, expired } = readPendingImport(link.pendingImportRaw, nowMs);
          if (pending) {
            const text = await continuePurchaseImport(link.uid, pending, command.text, nowMs);
            await reply(text);
          } else if (expired) {
            await savePendingImport(link.uid, null);
            await reply(purchaseExpiredMessage());
          } else {
            await reply(unknownCommandMessage());
          }
        } else {
          await reply(unknownCommandMessage());
        }
      }
    } catch (error) {
      // Erro interno NUNCA devolve ≠200: o Telegram reentregaria o update em
      // loop. Loga e segue — o usuário pode reenviar o comando.
      logger.error("Telegram: erro ao processar update do webhook", { error: String(error) });
    }
    res.status(200).send("ok");
  },
);
