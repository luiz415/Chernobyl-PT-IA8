import { getApps, initializeApp } from "firebase-admin/app";
import { loadTelegramServerDisplay } from "./serverDisplay.js";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onRequest } from "firebase-functions/v2/https";
import {
  advancePendingImport,
  applyPurchaseCallback,
  auctionItemValue,
  trustedItemsWatchRows,
  beginPendingImport,
  bidsLinkRequiredMessage,
  buildBidsMessages,
  buildImportEntry,
  checkLinkCodeDoc,
  DEFAULT_TIMEZONE_OFFSET_MINUTES,
  extractAuctionIdFromUrls,
  hasRelevantLootCore,
  isLinkCodeFormatValid,
  isPurchaseTriggerText,
  linkInvalidMessage,
  linkSuccessMessage,
  parsePurchaseCallbackData,
  parseTelegramUpdate,
  purchaseAccountsMessage,
  purchaseNoAccountsMessage,
  selectBidsQuestCharacters,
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
  purchaseStageKeyboard,
  readPendingImport,
  resolveItemsValueRc,
  sanitizeServerCoinRates,
  serverCoinRateOf,
  normalizeEndingMs,
  startWithoutCodeMessage,
  stopDoneMessage,
  toWatchCharacter,
  unknownCommandMessage,
  type BidsEntry,
  type ParsedTelegramCommand,
  type PendingTelegramImport,
  type TelegramInlineKeyboard,
  type TelegramPurchasePayload,
} from "./telegramCore.js";
import {
  answerTelegramCallbackQuery,
  editTelegramMessageReplyMarkup,
  sendTelegramMessage,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_WEBHOOK_SECRET,
} from "./telegramApi.js";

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
 * Envia um prompt da conversa (texto + teclado inline) e devolve o
 * message_id — usado para amarrar os botões ao estado (`promptMessageId`).
 * 0 = envio falhou ou id indisponível.
 */
async function sendPurchasePrompt(botToken: string, chatId: string, text: string, keyboard?: TelegramInlineKeyboard): Promise<number> {
  if (!botToken) return 0;
  const result = await sendTelegramMessage({ botToken, chatId, text, replyMarkup: keyboard });
  return result.ok && result.messageId ? result.messageId : 0;
}

/**
 * Grava o estado da conversa e, quando o prompt correspondente já foi
 * enviado, amarra os botões a ele. ORDEM (136ª): gravar o estado ANTES de
 * enviar o prompt (o texto digitado em seguida precisa ser interpretado na
 * etapa certa) e, com o message_id em mãos, um segundo merge pequeno
 * registra o `promptMessageId`. Falha do segundo merge é tolerada: estado
 * fica com amarração 0 (verificação de etapa continua valendo).
 */
async function savePendingWithPrompt(uid: string, pending: PendingTelegramImport, botToken: string, chatId: string, text: string, keyboard: TelegramInlineKeyboard): Promise<void> {
  await savePendingImport(uid, { ...pending, promptMessageId: 0 });
  const promptMessageId = await sendPurchasePrompt(botToken, chatId, text, keyboard);
  if (promptMessageId > 0) {
    await savePendingImport(uid, { ...pending, promptMessageId }).catch(() => undefined);
  }
}

/**
 * Resolve a notificação de origem de um "Comprado" (texto respondido OU
 * botão clicado): payload congelado do marcador `tgmsg`; fallback = URL dos
 * botões × lista oficial. Valida duplicações. NÃO grava nada.
 */
async function resolvePurchaseStart(params: {
  chatId: string;
  sourceMessageId: number;
  sourceUrls: string[];
  uid: string;
  nowMs: number;
}): Promise<{ text: string; pending: PendingTelegramImport | null }> {
  // 1. Payload CONGELADO da notificação (get direto por id determinístico).
  const markerDocId = purchaseMsgMarkerId(params.chatId, params.sourceMessageId);
  const markerSnap = await firestore.collection(NOTIFY_STATE_COLLECTION).doc(markerDocId).get();
  let payload: TelegramPurchasePayload | null = null;
  let markerFound = false;
  if (markerSnap.exists) {
    const data = markerSnap.data() as { importedAtMs?: unknown } | undefined;
    payload = purchasePayloadFromDoc(data);
    if (payload) {
      markerFound = true;
      // Anti-duplicação: a MESMA notificação só registra UMA compra.
      if (Number((data || {}).importedAtMs || 0) > 0) {
        return { text: purchaseAlreadyImportedMessage(payload.name), pending: null };
      }
    }
  }
  // 2. Fallback (notificações anteriores ao marcador): id do leilão pela URL
  //    do botão × lista oficial vigente. Leilão fora da lista = sem dados.
  if (!payload) {
    const auctionId = extractAuctionIdFromUrls(params.sourceUrls);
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
  if (!payload) return { text: purchaseNotFoundMessage(), pending: null };

  // 3. Lista pessoal: dedupe por nome + contas para a conversa (1 get).
  const facts = await readPersonalListFacts(params.uid, payload.name);
  if (facts.alreadyInList) return { text: purchaseAlreadyInListMessage(payload.name), pending: null };
  // 140ª: conta é escolhida SÓ por botão — sem contas cadastradas não há
  // botões possíveis, então a conversa nem abre (nada de pedir digitação).
  if (facts.accounts.length === 0) return { text: purchaseNoAccountsMessage(), pending: null };

  // 4. Conversa nova (substitui qualquer anterior deste chat).
  const pending = beginPendingImport({
    payload,
    markerDocId: markerFound ? markerDocId : "",
    accounts: facts.accounts,
    nowMs: params.nowMs,
  });
  return { text: purchaseAccountsMessage(payload, facts.accounts), pending };
}

/**
 * Inicia a conversa de compra: grava o estado, envia o prompt de contas COM
 * BOTÕES e amarra os botões ao prompt. Usado pelos DOIS gatilhos —
 * "Responder → Comprado" (texto) e botão "🛒 Comprado" (callback).
 */
async function beginPurchaseConversation(uid: string, chatId: string, start: { text: string; pending: PendingTelegramImport | null }, botToken: string): Promise<void> {
  if (!start.pending) {
    await sendPurchasePrompt(botToken, chatId, start.text);
    return;
  }
  await savePendingWithPrompt(uid, start.pending, botToken, chatId, start.text, purchaseStageKeyboard("account", start.pending.accounts));
}

/**
 * Registro FINAL da compra confirmada — TRANSAÇÃO (136ª; antes era batch):
 * relê o estado da conversa DENTRO da transação e só grava se ela ainda
 * estiver na etapa de confirmação do MESMO leilão. Clique duplo/callback
 * reentregue/Sim repetido: o primeiro commit apaga o pendingImport, o
 * segundo encontra outra coisa e devolve "already" — NUNCA duas entradas na
 * fila nem duas confirmações de sucesso. No mesmo commit: entrada na fila
 * `telegramImports/{uid}` (arrayUnion), carimbo `importedAtMs` no marcador
 * e remoção do estado da conversa.
 */
async function commitConfirmedImport(uid: string, expectedAuctionId: string, nowMs: number): Promise<"ok" | "already" | "failed"> {
  const linkRef = firestore.collection(LINKS_COLLECTION).doc(uid);
  try {
    return await firestore.runTransaction(async tx => {
      const linkSnap = await tx.get(linkRef);
      const raw = linkSnap.exists ? (linkSnap.data() as { pendingImport?: unknown }).pendingImport : undefined;
      const { pending } = readPendingImport(raw, nowMs);
      if (!pending || pending.stage !== "confirm" || pending.payload.auctionId !== expectedAuctionId) {
        return "already" as const;
      }
      const entry = buildImportEntry({ pending, account: pending.account, valueRc: pending.valueRc, nowMs });
      tx.set(
        firestore.collection(IMPORTS_COLLECTION).doc(uid),
        { pending: FieldValue.arrayUnion(entry), updatedAtMs: nowMs },
        { merge: true },
      );
      if (pending.markerDocId) {
        tx.set(
          firestore.collection(NOTIFY_STATE_COLLECTION).doc(pending.markerDocId),
          { importedAtMs: nowMs },
          { merge: true },
        );
      }
      tx.set(linkRef, { pendingImport: FieldValue.delete() }, { merge: true });
      return "ok" as const;
    });
  } catch (error) {
    logger.error("Telegram: falha ao gravar compra confirmada na fila", { uid, error: String(error) });
    return "failed";
  }
}

/**
 * Mensagem comum com conversa ativa (fluxo por TEXTO — preservado como
 * alternativa): avança a etapa (conta → valor → confirmação). Prompts das
 * etapas seguintes saem COM os botões correspondentes (136ª); respostas
 * digitadas continuam aceitas em todas as etapas.
 */
async function continuePurchaseImport(uid: string, chatId: string, pending: PendingTelegramImport, text: string, nowMs: number, botToken: string): Promise<void> {
  const step = advancePendingImport(pending, text);
  if (step.action === "cancelled") {
    await savePendingImport(uid, null);
    await sendPurchasePrompt(botToken, chatId, step.reply);
    return;
  }
  if (step.action === "retry") {
    // Reorientação sem teclado novo: os botões do último prompt continuam
    // valendo (promptMessageId inalterado) — nada a regravar.
    await sendPurchasePrompt(botToken, chatId, step.reply);
    return;
  }
  if (step.action === "advance") {
    await savePendingWithPrompt(uid, step.pending, botToken, chatId, step.reply, purchaseStageKeyboard(step.pending.stage, step.pending.accounts));
    return;
  }
  // confirmed — a confirmação de sucesso SÓ é enviada após o commit da
  // transação. Falha = conversa intacta + erro EXPLÍCITO (nunca confirmar
  // gravação que não aconteceu — auditoria).
  const result = await commitConfirmedImport(uid, pending.payload.auctionId, nowMs);
  if (result === "ok") {
    await sendPurchasePrompt(botToken, chatId, step.reply);
  } else if (result === "already") {
    await sendPurchasePrompt(botToken, chatId, purchaseAlreadyImportedMessage(pending.payload.name));
  } else {
    await sendPurchasePrompt(botToken, chatId, purchaseSaveFailedMessage());
  }
}

/**
 * CLIQUE EM BOTÃO (callback_query — 136ª). Garantias:
 *   • SEMPRE responde o callback (answerCallbackQuery) — botão nunca fica
 *     girando, inclusive em erro/ação desconhecida;
 *   • identidade: uid resolvido pelo vínculo do chat clicado (o parser já
 *     garantiu chat privado e autor == dono do chat);
 *   • dados do leilão/conversa 100% do servidor (marcador tgmsg + estado) —
 *     callback_data forjado no máximo opera a PRÓPRIA conversa, como texto;
 *   • botões antigos/etapa errada → toast "stale", sem efeito;
 *   • confirmação duplicada → transação devolve "already" (uma importação).
 */
async function handlePurchaseCallback(command: ParsedTelegramCommand, nowMs: number, botToken: string): Promise<void> {
  const answer = async (text?: string, showAlert?: boolean) => {
    await answerTelegramCallbackQuery({ botToken, callbackQueryId: command.callbackId, text, showAlert });
  };
  const disarmClickedKeyboard = async () => {
    if (command.callbackMessageId > 0) {
      await editTelegramMessageReplyMarkup({ botToken, chatId: command.chatId, messageId: command.callbackMessageId });
    }
  };

  const action = parsePurchaseCallbackData(command.callbackData);
  if (!action) {
    // Fora do protocolo (dado forjado/versão antiga): responde e ignora.
    await answer("Ação não reconhecida.");
    return;
  }

  const link = await findLinkByChatId(command.chatId);
  if (!link) {
    await answer();
    await sendPurchasePrompt(botToken, command.chatId, purchaseLinkRequiredMessage());
    return;
  }

  // ── "🛒 Comprado" na notificação: inicia (ou reinicia) a conversa ────────
  if (action.kind === "buy") {
    if (command.callbackMessageId <= 0) {
      await answer("Não foi possível identificar esta notificação.", true);
      return;
    }
    const start = await resolvePurchaseStart({
      chatId: command.chatId,
      sourceMessageId: command.callbackMessageId,
      sourceUrls: command.callbackUrls,
      uid: link.uid,
      nowMs,
    });
    await answer(start.pending ? "🛒 Vamos registrar a compra!" : undefined);
    await beginPurchaseConversation(link.uid, command.chatId, start, botToken);
    return;
  }

  // ── Botões da conversa (conta / confirmar / cancelar) ────────────────────
  const { pending, expired } = readPendingImport(link.pendingImportRaw, nowMs);
  if (!pending) {
    if (expired) {
      await savePendingImport(link.uid, null);
      await answer();
      await sendPurchasePrompt(botToken, command.chatId, purchaseExpiredMessage());
    } else {
      await answer("Nenhuma importação em andamento. Toque em 🛒 Comprado numa notificação para começar.");
    }
    return;
  }

  const step = applyPurchaseCallback(pending, action, command.callbackMessageId);
  if (step.action === "stale") {
    await answer(step.notice);
    return;
  }
  if (step.action === "retry") {
    // applyPurchaseCallback não produz retry; guarda defensiva.
    await answer(step.reply.replace(/<[^>]+>/g, "").slice(0, 200));
    return;
  }
  if (step.action === "cancelled") {
    await savePendingImport(link.uid, null);
    await answer("Importação cancelada.");
    await disarmClickedKeyboard();
    await sendPurchasePrompt(botToken, command.chatId, step.reply);
    return;
  }
  if (step.action === "advance") {
    await answer(`Conta: ${step.pending.account} ✅`);
    await disarmClickedKeyboard();
    await savePendingWithPrompt(link.uid, step.pending, botToken, command.chatId, step.reply, purchaseStageKeyboard(step.pending.stage, step.pending.accounts));
    return;
  }
  // step.action === "confirmed"
  const result = await commitConfirmedImport(link.uid, pending.payload.auctionId, nowMs);
  if (result === "ok") {
    await answer("✅ Compra registrada!");
    await disarmClickedKeyboard();
    await sendPurchasePrompt(botToken, command.chatId, step.reply);
  } else if (result === "already") {
    await answer("Esta importação já foi registrada.");
    await disarmClickedKeyboard();
  } else {
    await answer("⚠️ Falha ao gravar. Tente novamente.", true);
    await sendPurchasePrompt(botToken, command.chatId, purchaseSaveFailedMessage());
  }
}

// ============================================================================
// COMANDO /bids (137ª) — leilões com "Tenho Interesse" do usuário vinculado.
// ============================================================================
// FONTES = as MESMAS do watcher de notificações (nenhuma estrutura nova):
//   • quests: agregado `bazaarInterests/current` (byAuction × uid) cruzado
//     por ID EXATO com `bazaar/current` (141ª — sem gate de versão, ver
//     selectBidsQuestCharacters) — interesses removidos e leilões fora da
//     lista ou já encerrados somem naturalmente;
//   • itens (Boss): espelho `bazaarItemsWatch/{uid}` — SÓ o doc do próprio
//     usuário (keyed por uid; impossível ler o de outro trocando parâmetro,
//     o uid vem do vínculo autenticado, nunca do comando);
//   • Valor dos Itens: `bazaarItemValues/{uid}` (personalizado do PRÓPRIO
//     usuário, entrada por ID do leilão) → fallback com o total
//     CALCULADO embutido na lista × cotação global — ordem idêntica à das
//     notificações (resolveItemsValueRc).
// CUSTO: 4 leituras pontuais fixas + 2 condicionais (valores/cotações, só
// com candidatos de quests) — por EXECUÇÃO HUMANA do comando; zero
// listeners, zero gravações, zero consultas ao site oficial.

async function handleBidsCommand(chatId: string, uid: string, nowMs: number, botToken: string): Promise<void> {
  const [interestsSnap, bazaarSnap, itemsWatchSnap, prefsSnap] = await Promise.all([
    firestore.collection("bazaarInterests").doc("current").get(),
    firestore.collection("bazaar").doc("current").get(),
    firestore.collection("bazaarItemsWatch").doc(uid).get(),
    firestore.collection("userNotificationPrefs").doc(uid).get(),
  ]);

  const asRec = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

  // Fuso do usuário — o MESMO espelho usado nas notificações.
  const prefsData = asRec(prefsSnap.exists ? prefsSnap.data() : undefined);
  const tzRaw = Number(prefsData.bazaarTimezoneOffsetMinutes);
  const offsetMinutes = Number.isFinite(tzRaw) ? tzRaw : DEFAULT_TIMEZONE_OFFSET_MINUTES;

  // ── Origem QUESTS: interesses do uid × lista oficial (141ª) ────────────
  // Cruzamento por ID EXATO de leilão + corte pelo horário REAL de
  // encerramento — SEM o gate de igualdade de versão. O gate fazia o /bids
  // descartar TODOS os interesses de quests quando o agregado
  // dessincronizava da lista (ex.: clique de interesse vindo de um app com
  // lista local defasada regredia o `bazaarVersion` do agregado) e só se
  // recuperar na publicação seguinte — interesses recém-marcados sumiam do
  // comando sem motivo. A segurança que o gate tentava dar já é garantida
  // pelo próprio ID (repostagem = ID novo, nunca herda interesse) e pelo
  // cruzamento com a lista VIGENTE (ID fora dela não aparece). Decisão pura
  // em selectBidsQuestCharacters — coberta pelo harness.
  const interestsData = asRec(interestsSnap.exists ? interestsSnap.data() : undefined);
  const bazaarData = asRec(bazaarSnap.exists ? bazaarSnap.data() : undefined);
  const questCharacters = selectBidsQuestCharacters({
    characters: Array.isArray(bazaarData.characters) ? (bazaarData.characters as unknown[]) : [],
    byAuction: interestsData.byAuction,
    uid,
    nowMs,
  });

  // ── Origem ITENS: espelho do próprio uid (RC resolvido por linha) ───────
  let itemsRows = trustedItemsWatchRows(asRec(itemsWatchSnap.exists ? itemsWatchSnap.data() : undefined))
    .map(toWatchCharacter)
    .filter(row => row.id && normalizeEndingMs(row.auctionEndTs) > nowMs);

  // TRAVA DE CARGO NO BACKEND (138ª): "Personagens com Itens" é EXCLUSIVO
  // do Boss. As Rules impedem não-Boss de escrever o espelho, mas quem
  // PERDEU o cargo depois não pode continuar consultando os dados restritos
  // — o papel é reconferido aqui (1 leitura, só quando o espelho tem linhas
  // vivas). As quests do /bids não dependem de cargo.
  if (itemsRows.length > 0) {
    const userSnap = await firestore.collection("users").doc(uid).get();
    const role = String(asRec(userSnap.exists ? userSnap.data() : undefined).role || "");
    if (role !== "Boss") {
      logger.warn("Telegram /bids: espelho de itens ignorado (sem cargo Boss)", { uid });
      itemsRows = [];
    }
  }

  // ── Valor dos Itens (138ª: personalizado vale para AS DUAS origens) ─────
  // 1º o personalizado MAIS ATUALIZADO do próprio usuário (bazaarItemValues,
  // ID do leilão; zero = valor válido); 2º fallback — quests:
  // itemsTotalKk × cotação global; itens: RC do espelho (nunca substituído
  // por valor mais antigo/nulo). Leituras condicionais: só com candidatos.
  const questValueByAuction = new Map<string, number | null>();
  const itemsValueByAuction = new Map<string, number | null>();
  if (questCharacters.length > 0 || itemsRows.length > 0) {
    const [valuesSnap, settingsSnap] = await Promise.all([
      firestore.collection("bazaarItemValues").doc(uid).get(),
      firestore.collection("appSettings").doc("global").get(),
    ]);
    const values = asRec(asRec(valuesSnap.exists ? valuesSnap.data() : undefined).values);
    const coinRates = sanitizeServerCoinRates(
      settingsSnap.exists ? asRec(settingsSnap.data()).serverCoinRates : undefined,
    );
    const personalizedOf = (auctionId: string) => auctionItemValue(values, auctionId);
    questCharacters.forEach(character => {
      const fallbackTotalKk = typeof character.itemsTotalKk === "number"
        && hasRelevantLootCore(Number(character.itemsMatchesCount || 0), Number(character.itemsGoldKk || 0))
        ? character.itemsTotalKk
        : null;
      questValueByAuction.set(character.id, resolveItemsValueRc({
        personalized: personalizedOf(character.id),
        fallbackTotalKk,
        coinRate: serverCoinRateOf(coinRates, character.server),
      }));
    });
    itemsRows.forEach(row => {
      const resolved = resolveItemsValueRc({
        personalized: personalizedOf(row.id),
        fallbackTotalKk: row.itemsValueKk ?? null,
        coinRate: serverCoinRateOf(coinRates, row.server),
      });
      itemsValueByAuction.set(row.id, resolved);
    });
  }

  // ── Consolidação: dedupe por ID DE LEILÃO (quests + itens) ──────────────
  // O mesmo leilão marcado nas duas guias aparece UMA vez; RC nulo de uma
  // origem é completado pela outra. IDs distintos do mesmo personagem são
  // entradas distintas (o construtor exibe o ID nesses casos).
  const byAuctionId = new Map<string, BidsEntry>();
  questCharacters.forEach(character => {
    byAuctionId.set(character.id, {
      auctionId: character.id,
      name: character.name,
      level: character.level,
      vocation: character.vocation,
      server: character.server,
      url: character.url,
      auctionEndMs: normalizeEndingMs(character.auctionEndTs),
      itemsValueRc: questValueByAuction.get(character.id) ?? null,
      questStates: {
        soulwar: character.soulwarCompleted,
        sanguine: character.sanguineCompleted,
        crypt: character.cryptCompleted,
      },
    });
  });
  itemsRows.forEach(row => {
    const existing = byAuctionId.get(row.id);
    const rowRc = itemsValueByAuction.get(row.id) ?? null;
    if (existing) {
      if (existing.itemsValueRc === null && rowRc !== null) existing.itemsValueRc = rowRc;
      return;
    }
    byAuctionId.set(row.id, {
      auctionId: row.id,
      name: row.name,
      level: row.level,
      vocation: row.vocation,
      server: row.server,
      url: row.url,
      auctionEndMs: normalizeEndingMs(row.auctionEndTs),
      itemsValueRc: rowRc,
      questStates: {
        soulwar: row.soulwarCompleted,
        sanguine: row.sanguineCompleted,
        crypt: row.cryptCompleted,
      },
    });
  });

  // ── Montagem (ordenada/paginada no núcleo puro) e envio sequencial ──────
  let entries = Array.from(byAuctionId.values());
  if (entries.length > 0) {
    try {
      const displayServer = await loadTelegramServerDisplay(firestore);
      // Apenas apresentação. RC acima usa sempre o servidor original do leilão.
      entries = entries.map(entry => ({...entry, server:displayServer(entry.server)}));
    } catch (error) {
      logger.warn("Telegram /bids: catálogo indisponível", {error:String(error)});
      await sendTelegramMessage({botToken, chatId, text:"Não foi possível consultar os servidores agora. Tente novamente."});
      return;
    }
  }
  const messages = buildBidsMessages(entries, offsetMinutes, nowMs);
  for (const text of messages) {
    const result = await sendTelegramMessage({ botToken, chatId, text });
    if (!result.ok) {
      logger.warn("Telegram: falha ao enviar parte do /bids", { errorCode: result.errorCode || 0 });
      break; // não insistir num chat com erro — o usuário pode repetir o comando
    }
  }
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
      } else if (command.kind === "bids") {
        // ── /bids (137ª): lista dos interesses do PRÓPRIO usuário ──────────
        const link = await findLinkByChatId(command.chatId);
        if (!link) {
          await reply(bidsLinkRequiredMessage());
        } else {
          await handleBidsCommand(command.chatId, link.uid, nowMs, botToken);
        }
      } else if (command.kind === "callback") {
        // ── CLIQUE EM BOTÃO (136ª): fluxo completo em handlePurchaseCallback,
        // que SEMPRE responde o callback (botão nunca fica carregando).
        await handlePurchaseCallback(command, nowMs, botToken);
      } else {
        // ── IMPORTAÇÃO DE COMPRA (134ª): "Responder → Comprado" + conversa ──
        // Fluxo por TEXTO preservado como alternativa aos botões (136ª).
        // UMA query resolve uid E estado da conversa (mesmo doc do vínculo).
        const isTrigger = isPurchaseTriggerText(command.text);
        const link = await findLinkByChatId(command.chatId);
        if (isTrigger && command.replyToMessageId > 0) {
          if (!link) {
            await reply(purchaseLinkRequiredMessage());
          } else {
            const start = await resolvePurchaseStart({
              chatId: command.chatId,
              sourceMessageId: command.replyToMessageId,
              sourceUrls: command.replyUrls,
              uid: link.uid,
              nowMs,
            });
            await beginPurchaseConversation(link.uid, command.chatId, start, botToken);
          }
        } else if (isTrigger) {
          // "Comprado" solto (sem Responder): orienta o uso correto.
          await reply(link ? purchaseReplyRequiredMessage() : purchaseLinkRequiredMessage());
        } else if (link) {
          const { pending, expired } = readPendingImport(link.pendingImportRaw, nowMs);
          if (pending) {
            await continuePurchaseImport(link.uid, command.chatId, pending, command.text, nowMs, botToken);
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
