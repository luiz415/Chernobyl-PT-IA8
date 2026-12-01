// ============================================================================
// TESTES DOS BOTÕES INTERATIVOS DO BOT (136ª)
//
// Sem rede, sem Firestore, sem Bot API: importa o NÚCLEO PURO compilado
// (functions/lib/telegramCore.js — rodar `npm run build` em functions/ antes)
// e exercita as decisões que o webhook apenas executa:
//   • protocolo de callback_data (parse + rejeição de dados forjados);
//   • parser do update com callback_query (chat privado, autor == dono,
//     mensagem truncada >48h, URLs do teclado clicado);
//   • teclados inline de cada etapa (contas/valor/confirmação) e o botão
//     "🛒 Comprado" na notificação de encerramento;
//   • máquina de conversa via CLIQUE (applyPurchaseCallback): seleção de
//     conta, confirmar, cancelar, botões antigos (stale), etapa errada,
//     índice fora da lista — mesmos desfechos do fluxo por texto;
//   • compatibilidade: fluxo por texto intocado (número/nome/Sim/Cancelar).
//
// Executar: node tools/telegram-import-tests/callback-flow.test.mjs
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

const PAYLOAD = {
  origin: "quest",
  auctionId: "123456",
  name: "Test Knight",
  level: 500,
  vocation: "Elite Knight",
  server: "Spectrum",
  soulwarCompleted: false,
  sanguineCompleted: null,
  cryptCompleted: true,
  itemsValueRc: 1200,
};

function freshPending(stage = "account", extra = {}) {
  const pending = core.beginPendingImport({
    payload: PAYLOAD,
    markerDocId: "tgmsg_777_42",
    accounts: ["Conta Principal", "Conta PT"],
    nowMs: 1_000_000,
  });
  return { ...pending, stage, ...extra };
}

// ── 1. Protocolo de callback_data ───────────────────────────────────────────
console.log("\n— Protocolo de callback_data —");
{
  const p = core.parsePurchaseCallbackData;
  check("pt1:buy ⇒ buy", p("pt1:buy")?.kind === "buy");
  check("pt1:yes ⇒ confirm", p("pt1:yes")?.kind === "confirm");
  check("pt1:no ⇒ cancel", p("pt1:no")?.kind === "cancel");
  const acc = p("pt1:acc:1");
  check("pt1:acc:1 ⇒ account índice 1", acc?.kind === "account" && acc.index === 1);
  check("pt1:acc:0 ⇒ índice 0 válido", p("pt1:acc:0")?.index === 0);
  // Dados FORJADOS/corrompidos: NUNCA viram ação.
  const forged = ["", "pt1:", "pt1:acc:", "pt1:acc:-1", "pt1:acc:999", "pt1:acc:abc",
    "pt1:acc:1e2", "pt2:buy", "buy", "pt1:yes ", "pt1:acc:01x", "a".repeat(65),
    "pt1:buy\u0000", "{\"uid\":\"x\"}", "pt1:acc:1;drop"];
  check("15 variações forjadas/corrompidas ⇒ todas null",
    forged.every(data => p(data) === null),
    forged.filter(data => p(data) !== null).join("|"));
  check("constantes do protocolo ≤ 64 bytes",
    [core.PURCHASE_CB_BUY, core.PURCHASE_CB_CONFIRM, core.PURCHASE_CB_CANCEL, `${core.PURCHASE_CB_ACCOUNT_PREFIX}49`]
      .every(value => Buffer.byteLength(value, "utf8") <= 64));
}

// ── 2. Parser do update com callback_query ──────────────────────────────────
console.log("\n— parseTelegramUpdate: callback_query —");
{
  const baseQuery = {
    id: "cbq-1",
    from: { id: 777, username: "user", first_name: "User" },
    message: {
      message_id: 42,
      chat: { id: 777, type: "private" },
      reply_markup: { inline_keyboard: [[{ text: "Abrir", url: "https://rubinot.com.br/bazaar/123456" }], [{ text: "🛒 Comprado", callback_data: "pt1:buy" }]] },
    },
    data: "pt1:buy",
  };
  const parsed = core.parseTelegramUpdate({ callback_query: baseQuery });
  check("kind = callback", parsed.kind === "callback");
  check("chatId/fromId resolvidos (chat da mensagem clicada)", parsed.chatId === "777");
  check("callbackId presente (obrigatório p/ answerCallbackQuery)", parsed.callbackId === "cbq-1");
  check("callbackData cru preservado", parsed.callbackData === "pt1:buy");
  check("callbackMessageId = mensagem com o botão", parsed.callbackMessageId === 42);
  check("URLs do teclado clicado coletadas (fallback de id)",
    parsed.callbackUrls.length === 1 && parsed.callbackUrls[0].includes("123456"));

  // SEGURANÇA: clique de OUTRO usuário (from ≠ dono do chat) é descartado.
  const foreign = core.parseTelegramUpdate({ callback_query: { ...baseQuery, from: { id: 999 } } });
  check("autor ≠ dono do chat privado ⇒ none (nunca opera por outro)", foreign.kind === "none");
  // Grupo: descartado (mesma regra das mensagens).
  const group = core.parseTelegramUpdate({ callback_query: { ...baseQuery, message: { ...baseQuery.message, chat: { id: -100, type: "group" } } } });
  check("chat não-privado ⇒ none", group.kind === "none");
  // Mensagem antiga (>48h): Bot API entrega truncada, sem reply_markup.
  const truncated = core.parseTelegramUpdate({ callback_query: { ...baseQuery, message: { message_id: 42, chat: { id: 777, type: "private" }, date: 0 } } });
  check("mensagem truncada (>48h) ⇒ ainda parseia (sem URLs)", truncated.kind === "callback" && truncated.callbackMessageId === 42 && truncated.callbackUrls.length === 0);
  // Updates comuns seguem intactos.
  const textUpdate = core.parseTelegramUpdate({ message: { message_id: 7, chat: { id: 777, type: "private" }, from: { id: 777 }, text: "Comprado" } });
  check("update de texto comum segue parseando (kind=other)", textUpdate.kind === "other" && textUpdate.text === "Comprado");
}

// ── 3. Teclados inline ──────────────────────────────────────────────────────
console.log("\n— Teclados inline —");
{
  const accounts = core.purchaseAccountsKeyboard(["Conta Principal", "Conta PT"]);
  check("contas: 1 botão por conta + cancelar", accounts.inline_keyboard.length === 3
    && accounts.inline_keyboard[0][0].callback_data === "pt1:acc:0"
    && accounts.inline_keyboard[1][0].callback_data === "pt1:acc:1"
    && accounts.inline_keyboard[2][0].callback_data === "pt1:no");
  check("contas: rótulo traz o nome", accounts.inline_keyboard[0][0].text.includes("Conta Principal"));
  check("contas: nenhum botão carrega dado sensível",
    accounts.inline_keyboard.flat().every(button => !button.callback_data || /^pt1:(acc:\d+|no)$/.test(button.callback_data)));
  const semContas = core.purchaseAccountsKeyboard([]);
  check("sem contas cadastradas: só cancelar (nome vem por texto)", semContas.inline_keyboard.length === 1);
  const muitos = core.purchaseAccountsKeyboard(Array.from({ length: 80 }, (_, index) => `Conta ${index}`));
  check("teto de 50 contas respeitado (50 + cancelar)", muitos.inline_keyboard.length === 51);

  const value = core.purchaseValueKeyboard();
  check("valor: só cancelar (valor é texto por necessidade)", value.inline_keyboard.length === 1 && value.inline_keyboard[0][0].callback_data === "pt1:no");
  const confirm = core.purchaseConfirmKeyboard();
  check("confirmação: Confirmar + Cancelar", confirm.inline_keyboard[0][0].callback_data === "pt1:yes" && confirm.inline_keyboard[0][1].callback_data === "pt1:no");
  check("purchaseStageKeyboard roteia por etapa",
    core.purchaseStageKeyboard("account", ["A"]).inline_keyboard.length === 2
    && core.purchaseStageKeyboard("value", []).inline_keyboard.length === 1
    && core.purchaseStageKeyboard("confirm", []).inline_keyboard[0].length === 2);
}

// ── 4. Botão "Comprado" na notificação ──────────────────────────────────────
console.log("\n— Notificação de encerramento —");
{
  const message = core.buildTelegramEndingMessage({
    name: "Test Knight", level: 500, vocation: "Elite Knight", server: "Spectrum",
    notifyMinutes: 5, endTimeLabel: "21:30", auctionUrl: "https://rubinot.com.br/bazaar/123456",
    appUrl: "https://chernobyl-pt.web.app", itemsValueRc: 1200,
    questStates: { soulwar: false, sanguine: null, crypt: true },
  });
  const buttons = message.replyMarkup.inline_keyboard.flat();
  check("conteúdo preservado (personagem/servidor/valor/quests)",
    message.text.includes("Test Knight") && message.text.includes("Spectrum") && message.text.includes("21:30"));
  // 140ª: o botão "Abrir Chernobyl PT" foi removido das notificações —
  // o do Bazaar permanece.
  check("botão do Bazaar preservado; 'Abrir Chernobyl PT' removido",
    buttons.some(button => button.url && button.url.includes("/bazaar/123456"))
    && !buttons.some(button => (button.text || "").includes("Chernobyl PT")));
  const buy = buttons.find(button => button.callback_data === "pt1:buy");
  check("botão 🛒 Comprado presente, sem dado embutido", !!buy && buy.text.includes("Comprado") && !buy.url);
  // Sem URL https válida, o Comprado continua presente (marcador identifica).
  const noUrl = core.buildTelegramEndingMessage({
    name: "X", level: 1, vocation: "", server: "", notifyMinutes: 5, endTimeLabel: "0:00",
    auctionUrl: "", appUrl: "", questStates: {},
  });
  check("sem URLs: teclado ainda tem o Comprado", noUrl.replyMarkup.inline_keyboard.flat().some(button => button.callback_data === "pt1:buy"));
}

// ── 5. Conversa via clique (applyPurchaseCallback) ──────────────────────────
console.log("\n— applyPurchaseCallback —");
{
  const apply = core.applyPurchaseCallback;

  // Seleção de conta (etapa account, prompt amarrado à mensagem 90).
  const atAccount = freshPending("account", { promptMessageId: 90 });
  const picked = apply(atAccount, { kind: "account", index: 1 }, 90);
  check("conta clicada ⇒ advance p/ value com a conta certa",
    picked.action === "advance" && picked.pending.stage === "value" && picked.pending.account === "Conta PT");
  check("texto do prompt seguinte = mesmo do fluxo por texto", picked.reply.includes("valor pago em RC"));

  // Botão ANTIGO: clique numa mensagem que não é o último prompt.
  const old = apply(atAccount, { kind: "account", index: 1 }, 55);
  check("prompt antigo ⇒ stale (sem efeito)", old.action === "stale");

  // Estado sem amarração (gravado pela versão anterior): só etapa vale.
  const untied = apply(freshPending("account", { promptMessageId: 0 }), { kind: "account", index: 0 }, 1234);
  check("estado legado sem promptMessageId ⇒ aceita pela etapa", untied.action === "advance" && untied.pending.account === "Conta Principal");

  // Índice fora da lista congelada (forjado): stale, nunca inventa conta.
  const outOfRange = apply(atAccount, { kind: "account", index: 7 }, 90);
  check("índice fora da lista ⇒ stale", outOfRange.action === "stale");

  // Conta na etapa errada.
  const wrongStage = apply(freshPending("confirm", { promptMessageId: 90, account: "Conta PT", valueRc: 5000 }), { kind: "account", index: 0 }, 90);
  check("clique de conta na etapa confirm ⇒ stale", wrongStage.action === "stale");

  // Confirmar na etapa certa.
  const atConfirm = freshPending("confirm", { promptMessageId: 91, account: "Conta PT", valueRc: 5000 });
  const confirmed = apply(atConfirm, { kind: "confirm" }, 91);
  check("✅ Confirmar ⇒ confirmed com conta/valor do estado (nunca do botão)",
    confirmed.action === "confirmed" && confirmed.account === "Conta PT" && confirmed.valueRc === 5000);
  check("confirmar em prompt antigo ⇒ stale", apply(atConfirm, { kind: "confirm" }, 90).action === "stale");
  check("confirmar fora da etapa ⇒ stale", apply(freshPending("value", { promptMessageId: 91 }), { kind: "confirm" }, 91).action === "stale");

  // Cancelar: válido em QUALQUER etapa e mesmo em prompt antigo (seguro).
  check("cancelar na etapa account", apply(atAccount, { kind: "cancel" }, 90).action === "cancelled");
  check("cancelar na etapa confirm, prompt antigo", apply(atConfirm, { kind: "cancel" }, 12).action === "cancelled");

  // buy com conversa aberta não é tratado aqui (o webhook reinicia).
  check("buy dentro da conversa ⇒ stale (webhook trata como novo início)", apply(atAccount, { kind: "buy" }, 90).action === "stale");
}

// ── 6. Equivalência clique × texto ──────────────────────────────────────────
console.log("\n— Equivalência clique × texto —");
{
  // 140ª: conta SÓ por clique — texto na etapa de conta sempre reorienta.
  const base = freshPending("account", { promptMessageId: 90 });
  const byClick = core.applyPurchaseCallback(base, { kind: "account", index: 0 }, 90);
  const byText = core.advancePendingImport(base, "1");
  check("conta avança SÓ por clique (texto = retry)",
    byClick.action === "advance" && byClick.pending.account === "Conta Principal" && byText.action === "retry");

  const confirmState = freshPending("confirm", { promptMessageId: 91, account: "Conta Principal", valueRc: 777 });
  const clickConfirm = core.applyPurchaseCallback(confirmState, { kind: "confirm" }, 91);
  const textConfirm = core.advancePendingImport(confirmState, "Sim");
  check("confirmação por clique == por texto (conta/valor/reply)",
    clickConfirm.account === textConfirm.account && clickConfirm.valueRc === textConfirm.valueRc && clickConfirm.reply === textConfirm.reply);

  // Entrada final da fila idêntica à do fluxo por texto (mesmo buildImportEntry).
  const entry = core.buildImportEntry({ pending: confirmState, account: clickConfirm.account, valueRc: clickConfirm.valueRc, nowMs: 2_000_000 });
  check("entrada da fila: requestId = marcador (dedupe no app)", entry.requestId === "tgmsg_777_42");
  check("entrada da fila: payload congelado intacto", entry.name === "Test Knight" && entry.auctionId === "123456" && entry.valorPago === 777);

  // promptMessageId sobrevive à (re)leitura do estado persistido.
  const persisted = core.readPendingImport({ ...freshPending("value", { promptMessageId: 123 }) }, 1_100_000);
  check("promptMessageId persiste na releitura", persisted.pending?.promptMessageId === 123);
  const legacy = core.readPendingImport({ ...freshPending("value"), promptMessageId: undefined }, 1_100_000);
  check("estado da versão anterior (sem campo) ⇒ 0 (tolerante)", legacy.pending?.promptMessageId === 0);

  // 140ª: prompt de contas orienta SÓ os botões — nada de lista numerada.
  const msg = core.purchaseAccountsMessage(PAYLOAD, ["Conta Principal", "Conta PT"]);
  check("prompt de contas: só botões (sem lista numerada/digitação)",
    msg.includes("Toque em uma das opções") && !msg.includes("1)") && !msg.includes("Digite"));
}

// ── Resultado ───────────────────────────────────────────────────────────────
const failed = results.filter(result => !result.pass);
console.log(`\n${failed.length === 0 ? "✅" : "❌"} ${results.length - failed.length}/${results.length} testes passaram.`);
if (failed.length > 0) process.exit(1);
