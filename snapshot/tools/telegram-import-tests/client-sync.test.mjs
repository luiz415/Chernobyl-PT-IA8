// ============================================================================
// TESTES DE SINCRONIZAÇÃO DA FILA DO TELEGRAM COM O APP (auditoria da 134ª)
//
// ROUND-TRIP completo entre os DOIS lados reais, sem rede/Firestore:
//   • lado BOT: functions/lib/telegramCore.js (compilado — rodar
//     `npm run build` em functions/ antes) gera a entrada da fila
//     exatamente como o webhook grava (buildImportEntry);
//   • lado APP: src/utils/telegramImportEntry.ts (transpilado na hora com o
//     typescript do projeto — módulo PURO, sem dependências) faz o parse e
//     monta a base do payload do addCharacterFromBazaar.
//
// Garante que os dois lados nunca divirjam em silêncio: toda compra
// confirmada no Telegram precisa virar um payload EQUIVALENTE ao que os
// formulários "+" das guias Quests e Itens enviam.
//
// Executar: node tools/telegram-import-tests/client-sync.test.mjs
// ============================================================================

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..", "..");
const require = createRequire(import.meta.url);

// Lado BOT (compilado real).
const core = await import("file://" + path.join(ROOT, "functions", "lib", "telegramCore.js"));

// Lado APP (fonte real transpilada — CJS em memória).
const ts = require(path.join(ROOT, "node_modules", "typescript"));
const clientSource = fs.readFileSync(path.join(ROOT, "src", "utils", "telegramImportEntry.ts"), "utf8");
const transpiled = ts.transpileModule(clientSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const clientModule = { exports: {} };
new Function("exports", "module", "require", transpiled)(clientModule.exports, clientModule, require);
const client = clientModule.exports;

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass });
  console.log(`  ${pass ? "✅" : "❌"} ${name}${!pass && detail ? ` — ${detail}` : ""}`);
}

const NOW = 1_760_000_000_000;

/** Simula a viagem Firestore (serialização JSON — mesmo efeito prático). */
const roundTrip = value => JSON.parse(JSON.stringify(value));

/** Conversa completa no lado BOT → entrada da fila como o webhook grava. */
function entryFromConversation(payloadDoc, { account, valueText, markerDocId }) {
  const payload = core.purchasePayloadFromDoc(payloadDoc);
  const accounts = ["Conta Principal", "Conta PT"];
  let pending = core.beginPendingImport({ payload, markerDocId, accounts, nowMs: NOW });
  // 140ª: conta é escolhida pelo BOTÃO (índice na lista), nunca por texto.
  pending = core.applyPurchaseCallback(pending, { kind: "account", index: accounts.indexOf(account) }, 0).pending;
  const confirmStage = core.advancePendingImport(pending, valueText).pending;
  const step = core.advancePendingImport(confirmStage, "sim");
  return core.buildImportEntry({ pending: confirmStage, account: step.account, valueRc: step.valueRc, nowMs: NOW });
}

// ── 1. Round-trip QUESTS: bot → fila → parse do app → payload do "+" ───────
console.log("\n— Round-trip categoria QUESTS —");
{
  const entry = entryFromConversation({
    origin: "quest", auctionId: "304397", name: "Sir Boss", level: 712,
    vocation: "Royal Paladin", server: "Mystera",
    soulwarCompleted: false, sanguineCompleted: null, cryptCompleted: true, itemsValueRc: 800,
  }, { account: "Conta Principal", valueText: "2.500.000", markerDocId: "tgmsg_123_777" });

  const parsed = client.parseTelegramImportEntries(roundTrip([entry]));
  check("fila com 1 entrada → 1 parse válido", parsed.length === 1 && parsed[0].data !== null);
  const data = parsed[0].data;
  check("identidade preservada (requestId/origin/auctionId)", data.requestId === "tgmsg_123_777" && data.origin === "quest" && data.auctionId === "304397");

  const purchase = client.buildTelegramImportPurchaseBase(data);
  // EQUIVALÊNCIA com o formulário "+" da guia Quests: mesmos campos, mesmos
  // valores — addCharacterFromBazaar não distingue a origem.
  const expected = {
    name: "Sir Boss", level: 712, server: "Mystera", vocation: "Royal Paladin",
    account: "Conta Principal", valorPago: 2500000,
    soulwarCompleted: false, sanguineCompleted: null, cryptCompleted: true,
  };
  check("payload idêntico ao do botão \"+\" (campo a campo)", JSON.stringify(purchase) === JSON.stringify(expected), JSON.stringify(purchase));
  check("quests true/false/null intactas após JSON/Firestore", purchase.soulwarCompleted === false && purchase.sanguineCompleted === null && purchase.cryptCompleted === true);
  check("RC congelado disponível para quando houver snapshot", client.telegramImportItemsValueRc(data) === 800);
}

// ── 2. Round-trip ITENS: payload do canal do Boss ───────────────────────────
console.log("\n— Round-trip categoria ITENS —");
{
  const entry = entryFromConversation({
    origin: "item", auctionId: "558866", name: "Mage Alt", level: 350,
    vocation: "Master Sorcerer", server: "Bellum",
    soulwarCompleted: null, sanguineCompleted: false, cryptCompleted: null, itemsValueRc: 15400,
  }, { account: "Conta PT", valueText: "980000", markerDocId: "" });

  const parsed = client.parseTelegramImportEntries(roundTrip([entry]));
  const data = parsed[0].data;
  check("origem 'item' preservada", data !== null && data.origin === "item");
  check("conta escolhida pelo botão preservada", data.account === "Conta PT");
  check("valor pago preservado (980000)", data.valorPago === 980000);
  check("RC do canal de itens congelado (15400)", client.telegramImportItemsValueRc(data) === 15400);
  check("requestId sintético do fallback sem marcador", data.requestId === `tgimport_558866_${NOW}`);
  const purchase = client.buildTelegramImportPurchaseBase(data);
  check("payload de itens: level/vocação/servidor corretos", purchase.level === 350 && purchase.vocation === "Master Sorcerer" && purchase.server === "Bellum");
}

// ── 3. Entradas corrompidas e dedupe estrutural ─────────────────────────────
console.log("\n— Corrompidas, vazias e dedupe —");
{
  const good = entryFromConversation({
    origin: "quest", auctionId: "1", name: "Ok Char", level: 100,
    vocation: "Elite Knight", server: "Mystera",
    soulwarCompleted: null, sanguineCompleted: null, cryptCompleted: null, itemsValueRc: null,
  }, { account: "Conta PT", valueText: "5000", markerDocId: "tgmsg_1_1" });
  const broken = { requestId: "tg_x", name: "Semi", level: 0, server: "", vocation: "", account: "", valorPago: NaN };

  const parsed = client.parseTelegramImportEntries(roundTrip([good, broken, "lixo", null]));
  check("4 itens → 4 parses (raw SEMPRE preservado p/ baixa)", parsed.length === 4 && parsed.every(p => "raw" in p));
  check("válida importável; corrompidas com data=null", parsed[0].data !== null && parsed[1].data === null && parsed[2].data === null && parsed[3].data === null);
  check("corrompida mantém nome exibível p/ o aviso", parsed[1].name === "Semi" && parsed[2].name === "(entrada inválida)");
  check("requestId determinístico mesmo sem campo (posição)", parsed[2].requestId === "tgimport_pos_2" && parsed[3].requestId === "tgimport_pos_3");
  check("RC ausente (null) ⇒ 0 quando houver snapshot", client.telegramImportItemsValueRc(parsed[0].data) === 0);
  check("pending não-array/undefined ⇒ lista vazia", client.parseTelegramImportEntries(undefined).length === 0 && client.parseTelegramImportEntries({}).length === 0);

  // Dedupe de sessão (materializador): o MESMO requestId filtrado não
  // reimporta num snapshot atrasado da própria baixa.
  const processed = new Set([parsed[0].requestId]);
  const second = client.parseTelegramImportEntries(roundTrip([good])).filter(e => !processed.has(e.requestId));
  check("snapshot atrasado com entrada já processada ⇒ nada a fazer", second.length === 0);
}

// ── 4. Mensagens do bot (auditoria: confirmação honesta) ────────────────────
console.log("\n— Mensagens pós-auditoria —");
{
  // 138ª: textos padronizados (mais curtos) — as GARANTIAS continuam:
  // sucesso promete entrada automática na lista; falha deixa explícito que
  // nada foi gravado e instrui o retry com "Sim".
  const done = core.purchaseDoneMessage("X");
  check("sucesso: texto exato da 140ª (registrada + adicionado na lista do app)",
    done === "✅ <b>Compra registrada.</b>\n<b>X</b> está adicionado na sua lista do aplicativo <b>Chernobyl PT</b>.");
  const fail = core.purchaseSaveFailedMessage();
  check("falha de gravação: explícita (nada gravado) + instrução de retry", fail.includes("nada foi gravado") && fail.includes("Sim"));
}

// ── Resultado ───────────────────────────────────────────────────────────────
const failed = results.filter(r => !r.pass);
console.log(`\n${failed.length === 0 ? "✅" : "❌"} ${results.length - failed.length}/${results.length} testes passaram.`);
if (failed.length > 0) process.exit(1);
