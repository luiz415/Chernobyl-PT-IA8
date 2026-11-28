import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onRequest } from "firebase-functions/v2/https";
import {
  checkLinkCodeDoc,
  isLinkCodeFormatValid,
  linkInvalidMessage,
  linkSuccessMessage,
  parseTelegramUpdate,
  startWithoutCodeMessage,
  stopDoneMessage,
  unknownCommandMessage,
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
        await reply(unknownCommandMessage());
      }
    } catch (error) {
      // Erro interno NUNCA devolve ≠200: o Telegram reentregaria o update em
      // loop. Loga e segue — o usuário pode reenviar o comando.
      logger.error("Telegram: erro ao processar update do webhook", { error: String(error) });
    }
    res.status(200).send("ok");
  },
);
