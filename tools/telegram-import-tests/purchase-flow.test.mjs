// ============================================================================
// TESTES DA IMPORTAÇÃO DE COMPRA VIA TELEGRAM (134ª)
//
// Sem rede, sem Firestore, sem Bot API: importa o NÚCLEO PURO compilado
// (functions/lib/telegramCore.js — rodar `npm run build` em functions/ antes)
// e exercita as decisões que o webhook apenas executa:
//   • parser do update com "Responder" (reply_to_message + botões inline);
//   • reconhecedores de texto (gatilho/cancelamento/confirmação/valor/conta);
//   • máquina de conversa completa (conta → valor → confirmar), inclusive
//     cancelamento em cada etapa, retries e expiração;
//   • marcador tgmsg (id determinístico, payload congelado, dedupe);
//   • fallback de id de leilão pela URL do botão;
//   • entrada final gravada na fila (buildImportEntry).
//
// Executar: node tools/telegram-import-tests/purchase-flow.test.mjs
// ============================================================================

import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const core = await import(
  "file://" + path.join(__dirname, "..", "..", "functions", "lib", "telegramCore.js")
);

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass });
  console.log(`  ${pass ? "✅" : "❌"} ${name}${!pass && detail ? ` — ${detail}` : ""}`);
}

const NOW = 1_760_000_000_000;

// ── 1. Parser do update com "Responder" ─────────────────────────────────────
console.log("\n— Parser do update (reply_to_message + botões) —");
{
  const update = {
    message: {
      message_id: 900,
      text: "Comprado",
      chat: { id: 123456, type: "private" },
      from: { username: "boss", first_name: "Boss" },
      reply_to_message: {
        message_id: 777,
        text: "⏳ Leilão encerrando…",
        reply_markup: {
          inline_keyboard: [
            [{ text: "⚔️ ABRIR PERSONAGEM NO BAZAAR", url: "https://rubinot.com.br/?subtopic=currentcharactertrades&page=details&auctionid=54321" }],
            [{ text: "📊 Abrir Chernobyl PT", url: "https://chernobyl-pt.web.app" }],
          ],
        },
      },
    },
  };
  const parsed = core.parseTelegramUpdate(update);
  check("reply: id da mensagem respondida extraído", parsed.replyToMessageId === 777, String(parsed.replyToMessageId));
  check("reply: URLs dos botões inline coletadas", parsed.replyUrls.length === 2 && parsed.replyUrls[0].includes("rubinot"), JSON.stringify(parsed.replyUrls));
  check("reply: texto/kind preservados (kind=other)", parsed.kind === "other" && parsed.text === "Comprado");

  const noReply = core.parseTelegramUpdate({ message: { text: "Comprado", chat: { id: 1, type: "private" }, from: {} } });
  check("sem reply: replyToMessageId=0 e replyUrls vazio", noReply.replyToMessageId === 0 && noReply.replyUrls.length === 0);

  const group = core.parseTelegramUpdate({ message: { text: "Comprado", chat: { id: 2, type: "group" }, from: {}, reply_to_message: { message_id: 5 } } });
  check("chat de grupo continua ignorado (kind=none)", group.kind === "none");

  const startCmd = core.parseTelegramUpdate({ message: { text: "/start abcdefghijklmnop", chat: { id: 3, type: "private" }, from: {} } });
  check("/start continua funcionando (regressão)", startCmd.kind === "start" && startCmd.startPayload === "abcdefghijklmnop");
}

// ── 2. Reconhecedores de texto ──────────────────────────────────────────────
console.log("\n— Reconhecedores de texto —");
{
  check("gatilho: 'Comprado' / '/comprado' / ' COMPRADO ' aceitos",
    core.isPurchaseTriggerText("Comprado") && core.isPurchaseTriggerText("/comprado") && core.isPurchaseTriggerText(" COMPRADO "));
  check("gatilho: frases maiores NÃO disparam",
    !core.isPurchaseTriggerText("comprado o personagem") && !core.isPurchaseTriggerText("ja comprei"));
  check("cancelar: 'cancelar'/'não'/'nao'/'cancel'",
    core.isCancelText("Cancelar") && core.isCancelText("não") && core.isCancelText("nao") && core.isCancelText("/cancel"));
  check("confirmar: 'sim'/'confirmar'/'ok'; 'talvez' não",
    core.isConfirmText("Sim") && core.isConfirmText("confirmar") && core.isConfirmText("OK") && !core.isConfirmText("talvez"));
  check("valor: '15000'→15000, '15.000'→15000, '15 000'→15000",
    core.parsePaidValueText("15000") === 15000 && core.parsePaidValueText("15.000") === 15000 && core.parsePaidValueText("15 000") === 15000);
  check("valor: '0' aceito (mesma regra do app: inteiro ≥ 0)", core.parsePaidValueText("0") === 0);
  check("valor: SEM teto — '250000', '2.500.000' e '1500000000' aceitos",
    core.parsePaidValueText("250000") === 250000 && core.parsePaidValueText("2.500.000") === 2500000 && core.parsePaidValueText("1500000000") === 1500000000);
  check("valor: limite = inteiro seguro do JS (9.007.199.254.740.991)",
    core.parsePaidValueText("9007199254740991") === 9007199254740991 && core.parsePaidValueText("9007199254740992") === null);
  check("valor: 'abc', '15k', '-5', vazio rejeitados",
    core.parsePaidValueText("abc") === null && core.parsePaidValueText("15k") === null && core.parsePaidValueText("-5") === null && core.parsePaidValueText("") === null);
  // 140ª: a escolha DIGITADA de conta foi removida — só botões.
  check("conta digitada: função legada resolveAccountChoice removida", core.resolveAccountChoice === undefined);
}

// ── 3. Marcador tgmsg + payload congelado ───────────────────────────────────
console.log("\n— Marcador tgmsg (payload congelado) —");
{
  check("id determinístico: tgmsg_{chatId}_{messageId}", core.purchaseMsgMarkerId("123456", 777) === "tgmsg_123456_777");
  const doc = {
    kind: "telegram_purchase_msg", origin: "item", auctionId: "54321",
    name: "Sir Boss", level: 600, vocation: "Elite Knight", server: "Mystera",
    soulwarCompleted: true, sanguineCompleted: false, cryptCompleted: null, itemsValueRc: 1200,
  };
  const payload = core.purchasePayloadFromDoc(doc);
  check("payload válido lido do marcador", payload !== null && payload.name === "Sir Boss" && payload.origin === "item" && payload.itemsValueRc === 1200);
  check("quests preservam true/false/null", payload.soulwarCompleted === true && payload.sanguineCompleted === false && payload.cryptCompleted === null);
  check("payload sem nome/auctionId = null (corrompido)",
    core.purchasePayloadFromDoc({ auctionId: "1" }) === null && core.purchasePayloadFromDoc({ name: "X" }) === null && core.purchasePayloadFromDoc(null) === null);
  check("TTL do marcador = 30 dias", core.PURCHASE_MSG_TTL_MS === 30 * 24 * 60 * 60 * 1000);
}

// ── 4. Fallback: id do leilão pela URL do botão ─────────────────────────────
console.log("\n— Fallback de id do leilão (URLs dos botões) —");
{
  check("URL do bazaar com path numérico", core.extractAuctionIdFromUrls(["https://rubinot.com.br/bazaar/98765"]) === "98765");
  check("URL com query/fragmento ignorados no corte", core.extractAuctionIdFromUrls(["https://rubinot.com.br/bazaar/555?x=1#frag"]) === "555");
  check("URL que NÃO é rubinot nunca entrega id", core.extractAuctionIdFromUrls(["https://chernobyl-pt.web.app/123", "https://evil.com/999"]) === "");
  check("lista vazia/sem número = \"\"", core.extractAuctionIdFromUrls([]) === "" && core.extractAuctionIdFromUrls(["https://rubinot.com.br/bazaar"]) === "");
}

// ── 5. Máquina de conversa (feliz + cancelamentos + retries) ────────────────
console.log("\n— Máquina de conversa —");
const payload = core.purchasePayloadFromDoc({
  origin: "quest", auctionId: "54321", name: "Sir Boss", level: 600,
  vocation: "Elite Knight", server: "Mystera",
  soulwarCompleted: false, sanguineCompleted: null, cryptCompleted: true, itemsValueRc: 800,
});
const accounts = ["Conta Principal", "Conta PT"];
{
  // Caminho feliz: número da conta → valor com pontos → "sim".
  let pending = core.beginPendingImport({ payload, markerDocId: "tgmsg_123456_777", accounts, nowMs: NOW });
  check("início: etapa 'account' com TTL de 15 min", pending.stage === "account" && pending.expiresAtMs === NOW + 15 * 60 * 1000);

  // 140ª: conta SÓ por botão — texto nesta etapa reorienta aos botões.
  const typedAtAccount = core.advancePendingImport(pending, "1");
  check("texto na etapa de conta = retry orientando os botões",
    typedAtAccount.action === "retry" && typedAtAccount.reply.includes("botões") && typedAtAccount.reply.includes("Cancelar"));
  let step = core.applyPurchaseCallback(pending, { kind: "account", index: 0 }, 0);
  check("conta pelo BOTÃO avança para 'value'", step.action === "advance" && step.pending.stage === "value" && step.pending.account === "Conta Principal");
  pending = step.pending;

  step = core.advancePendingImport(pending, "15.000");
  check("valor avança para 'confirm' com 15000", step.action === "advance" && step.pending.stage === "confirm" && step.pending.valueRc === 15000);
  check("resumo mostra personagem, conta e valor", step.reply.includes("Sir Boss") && step.reply.includes("Conta Principal") && step.reply.includes("15.000"));
  pending = step.pending;

  step = core.advancePendingImport(pending, "sim");
  check("'sim' confirma com conta e valor finais", step.action === "confirmed" && step.account === "Conta Principal" && step.valueRc === 15000);

  // Valor MILIONÁRIO atravessa a conversa inteira sem truncar.
  let big = core.beginPendingImport({ payload, markerDocId: "tgmsg_1_2", accounts, nowMs: NOW });
  big = core.applyPurchaseCallback(big, { kind: "account", index: 0 }, 0).pending;
  const bigStep = core.advancePendingImport(big, "2.500.000");
  check("valor 2.500.000 avança e aparece íntegro no resumo",
    bigStep.action === "advance" && bigStep.pending.valueRc === 2500000 && bigStep.reply.includes("2.500.000"));
  const bigConfirm = core.advancePendingImport(bigStep.pending, "sim");
  const bigEntry = core.buildImportEntry({ pending: bigStep.pending, account: bigConfirm.account, valueRc: bigConfirm.valueRc, nowMs: NOW });
  check("entrada final preserva o valor milionário", bigConfirm.action === "confirmed" && bigEntry.valorPago === 2500000);

  // Entrada final da fila.
  const entry = core.buildImportEntry({ pending, account: step.account, valueRc: step.valueRc, nowMs: NOW });
  check("entrada: requestId = marcador (dedupe no consumo)", entry.requestId === "tgmsg_123456_777");
  check("entrada: dados completos do personagem", entry.name === "Sir Boss" && entry.level === 600 && entry.server === "Mystera" && entry.vocation === "Elite Knight" && entry.auctionId === "54321");
  check("entrada: conta/valor/quests da conversa", entry.account === "Conta Principal" && entry.valorPago === 15000 && entry.soulwarCompleted === false && entry.cryptCompleted === true);

  // requestId sem marcador (fallback por URL) ganha id sintético único.
  const noMarker = core.beginPendingImport({ payload, markerDocId: "", accounts, nowMs: NOW });
  const fallbackEntry = core.buildImportEntry({ pending: noMarker, account: "X", valueRc: 1, nowMs: NOW });
  check("entrada sem marcador: requestId sintético", fallbackEntry.requestId === `tgimport_54321_${NOW}`);
}
{
  // Retries: texto na etapa de conta, valor inválido, confirmação não reconhecida.
  let pending = core.beginPendingImport({ payload, markerDocId: "", accounts, nowMs: NOW });
  check("qualquer texto na etapa de conta = retry (só botões)", core.advancePendingImport(pending, "7").action === "retry");
  check("nome de conta digitado NÃO avança nem vira conta", core.advancePendingImport(pending, "Conta Nova").action === "retry");
  check("botão com índice inexistente = stale (não avança)", core.applyPurchaseCallback(pending, { kind: "account", index: 9 }, 0).action === "stale");
  pending = core.applyPurchaseCallback(pending, { kind: "account", index: 1 }, 0).pending;
  check("valor inválido = retry", core.advancePendingImport(pending, "quinze mil").action === "retry");
  pending = core.advancePendingImport(pending, "0").pending;
  check("'talvez' na confirmação = retry", core.advancePendingImport(pending, "talvez").action === "retry");
}
{
  // Cancelamento em TODAS as etapas.
  let p1 = core.beginPendingImport({ payload, markerDocId: "", accounts, nowMs: NOW });
  check("cancelar na etapa conta", core.advancePendingImport(p1, "cancelar").action === "cancelled");
  let p2 = core.applyPurchaseCallback(p1, { kind: "account", index: 0 }, 0).pending;
  check("cancelar na etapa valor", core.advancePendingImport(p2, "não").action === "cancelled");
  let p3 = core.advancePendingImport(p2, "500").pending;
  check("cancelar na confirmação", core.advancePendingImport(p3, "nao").action === "cancelled");
}

// ── 6. Persistência/expiração do estado da conversa ─────────────────────────
console.log("\n— Expiração e releitura do estado —");
{
  const pending = core.beginPendingImport({ payload, markerDocId: "m", accounts, nowMs: NOW });
  const roundTrip = JSON.parse(JSON.stringify(pending)); // como volta do Firestore
  const fresh = core.readPendingImport(roundTrip, NOW + 60 * 1000);
  check("estado persistido relido intacto (1 min depois)", fresh.pending !== null && !fresh.expired && fresh.pending.stage === "account" && fresh.pending.accounts.length === 2);

  const expired = core.readPendingImport(roundTrip, NOW + 16 * 60 * 1000);
  check("16 min depois: expirado (pending=null, expired=true)", expired.pending === null && expired.expired === true);

  const none = core.readPendingImport(undefined, NOW);
  check("campo ausente: sem conversa e SEM aviso de expiração", none.pending === null && none.expired === false);

  const corrupt = core.readPendingImport({ stage: "value" }, NOW); // sem payload
  check("estado corrompido tratado como inexistente", corrupt.pending === null && corrupt.expired === false);

  // Etapa intermediária sobrevive à releitura (conversa continua de onde parou).
  const mid = core.advancePendingImport(core.applyPurchaseCallback(pending, { kind: "account", index: 1 }, 0).pending, "900").pending;
  const midAgain = core.readPendingImport(JSON.parse(JSON.stringify(mid)), NOW + 1000).pending;
  check("etapa 'confirm' com conta/valor sobrevive à releitura", midAgain !== null && midAgain.stage === "confirm" && midAgain.account === "Conta PT" && midAgain.valueRc === 900);
}

// ── 7. Mensagens (conteúdo mínimo e escape) ─────────────────────────────────
console.log("\n— Mensagens —");
{
  const msg = core.purchaseAccountsMessage(payload, accounts);
  check("pergunta de conta orienta os BOTÕES (sem lista numerada, sem pedir digitação)",
    msg.includes("Toque em uma das opções") && msg.includes("Cancelar")
    && !msg.includes("1)") && !msg.includes("Digite") && !msg.toLowerCase().includes("responda com o número"));
  const noAccounts = core.purchaseNoAccountsMessage();
  check("sem contas: mensagem curta de indisponibilidade, sem pedir digitação",
    noAccounts.includes("Nenhuma conta disponível") && !noAccounts.includes("Digite"));
  check("retry da etapa de conta orienta os botões", core.purchaseAccountButtonsOnlyMessage().includes("botões"));
  const unsafe = core.purchasePayloadFromDoc({ ...payload, name: "<Sir & Boss>", auctionId: "1" });
  check("HTML escapado no nome do personagem", core.purchaseAccountsMessage(unsafe, []).includes("&lt;Sir &amp; Boss&gt;"));
  check("mensagem de duplicado cita o personagem", core.purchaseAlreadyImportedMessage("Sir Boss").includes("Sir Boss"));
  check("mensagens de orientação existem e são distintas", [
    core.purchaseLinkRequiredMessage(), core.purchaseReplyRequiredMessage(),
    core.purchaseNotFoundMessage(), core.purchaseExpiredMessage(), core.purchaseCancelledMessage(),
  ].every((text, index, list) => text.length > 20 && list.indexOf(text) === index));
}

// ── Resultado ───────────────────────────────────────────────────────────────
const failed = results.filter(r => !r.pass);
console.log(`\n${failed.length === 0 ? "✅" : "❌"} ${results.length - failed.length}/${results.length} testes passaram.`);
if (failed.length > 0) process.exit(1);
