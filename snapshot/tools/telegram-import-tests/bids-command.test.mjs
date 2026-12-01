// ============================================================================
// TESTES DO COMANDO /bids (137ª)
//
// Sem rede, sem Firestore, sem Bot API: importa o NÚCLEO PURO compilado
// (functions/lib/telegramCore.js — rodar `npm run build` em functions/ antes)
// e exercita as decisões que o webhook apenas executa:
//   • parser do comando /bids (variações, sufixo @bot);
//   • extração dos interesses POR UID do agregado (formatos atual e legado);
//   • construtor da lista: ordenação cronológica, filtro de encerrados,
//     ID exibido só em nomes duplicados, vocação resumida, valores,
//     paginação sem perda e numeração contínua;
//   • fuso do usuário na data/hora em destaque;
//   • resolução do Valor dos Itens (personalizado → fallback) — a MESMA
//     resolveItemsValueRc das notificações.
//
// Executar: node tools/telegram-import-tests/bids-command.test.mjs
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

const NOW = Date.UTC(2026, 10, 30, 20, 0, 0); // 30/11/2026 20:00 UTC
const TZ_BRT = -180; // America/Sao_Paulo

function entry(overrides = {}) {
  return {
    auctionId: "100",
    name: "Test Knight",
    level: 800,
    vocation: "Elite Knight",
    server: "Infernum",
    auctionEndMs: NOW + 60 * 60 * 1000,
    itemsValueRc: 125000,
    questStates: { soulwar: false, sanguine: true, crypt: false },
    ...overrides,
  };
}

// ── 1. Parser do comando ────────────────────────────────────────────────────
console.log("\n— Parser do /bids —");
{
  const update = text => core.parseTelegramUpdate({
    message: { message_id: 1, chat: { id: 7, type: "private" }, from: { id: 7 }, text },
  });
  check("/bids ⇒ kind bids", update("/bids").kind === "bids");
  check("/BIDS maiúsculo aceito", update("/BIDS").kind === "bids");
  check("/bids@ChernobylPTBot aceito", update("/bids@ChernobylPTBot").kind === "bids");
  check("/bids extra ⇒ other (não é o comando)", update("/bids agora").kind === "other");
  check("/bidsx ⇒ other", update("/bidsx").kind === "other");
  check("/start e /stop intactos", update("/start abc0123456789def").kind === "start" && update("/stop").kind === "stop");
}

// ── 2. Interesses por uid (agregado byAuction) ──────────────────────────────
console.log("\n— Interesses por uid —");
{
  const byAuction = {
    "100": { uidA: { markedAtMs: 1 }, uidB: { markedAtMs: 2 } }, // formato atual
    "200": [{ uid: "uidA" }],                                     // legado
    "300": { uidB: { markedAtMs: 3 } },
    "": { uidA: {} },                                             // id vazio ignorado
  };
  const parsed = core.interestedUidsFromByAuction(byAuction);
  const mineA = Object.entries(parsed).filter(([, uids]) => uids.includes("uidA")).map(([id]) => id);
  const mineB = Object.entries(parsed).filter(([, uids]) => uids.includes("uidB")).map(([id]) => id);
  check("uidA enxerga só os próprios (100, 200)", mineA.sort().join(",") === "100,200");
  check("uidB enxerga só os próprios (100, 300)", mineB.sort().join(",") === "100,300");
  check("listas de usuários DIFERENTES são diferentes", mineA.join() !== mineB.join());
  check("id vazio nunca entra", !("" in parsed));
}

// ── 3. Construtor da lista ──────────────────────────────────────────────────
console.log("\n— buildBidsMessages —");
{
  // Ordenação cronológica: entra fora de ordem, sai por encerramento.
  const unordered = [
    entry({ auctionId: "3", name: "Charlie", auctionEndMs: NOW + 3 * 3600_000 }),
    entry({ auctionId: "1", name: "Alpha", auctionEndMs: NOW + 30 * 60_000 }),
    entry({ auctionId: "2", name: "Bravo", auctionEndMs: NOW + 2 * 3600_000 }),
  ];
  const [sortedMsg] = core.buildBidsMessages(unordered, TZ_BRT, NOW);
  const posAlpha = sortedMsg.indexOf("Alpha");
  const posBravo = sortedMsg.indexOf("Bravo");
  const posCharlie = sortedMsg.indexOf("Charlie");
  check("ordem cronológica (mais cedo primeiro)", posAlpha < posBravo && posBravo < posCharlie);
  const sortedPlain = sortedMsg.replace(/<[^>]+>/g, ""); // 139ª: nomes agora são âncoras
  check("numeração 1./2./3. segue a ordem", sortedPlain.indexOf("1. Alpha") >= 0 && sortedPlain.indexOf("2. Bravo") >= 0 && sortedPlain.indexOf("3. Charlie") >= 0);
  check("cabeçalho informa o total", sortedMsg.includes("3 leilões acompanhados"));

  // Encerrado/removido: nunca aparece.
  const withEnded = [entry(), entry({ auctionId: "9", name: "Ended", auctionEndMs: NOW - 1000 })];
  const [aliveMsg] = core.buildBidsMessages(withEnded, TZ_BRT, NOW);
  check("leilão já encerrado fica de fora", !aliveMsg.includes("Ended") && aliveMsg.includes("1 leilão acompanhado"));

  // Vazio.
  const [emptyMsg] = core.buildBidsMessages([], TZ_BRT, NOW);
  check("sem interesses ⇒ mensagem simples", emptyMsg.includes("não tem nenhum leilão"));
  const [allEndedMsg] = core.buildBidsMessages([entry({ auctionEndMs: NOW - 1 })], TZ_BRT, NOW);
  check("só encerrados ⇒ mesma mensagem de vazio", allEndedMsg.includes("não tem nenhum leilão"));

  // Mesmo personagem em leilões diferentes (IDs distintos) ⇒ ID exibido.
  const dupes = [
    entry({ auctionId: "111", name: "Same Char", auctionEndMs: NOW + 3600_000 }),
    entry({ auctionId: "222", name: "Same Char", auctionEndMs: NOW + 7200_000 }),
    entry({ auctionId: "333", name: "Unique Char", auctionEndMs: NOW + 9000_000 }),
  ];
  const [dupMsg] = core.buildBidsMessages(dupes, TZ_BRT, NOW);
  check("nome duplicado exibe os DOIS IDs", dupMsg.includes("ID 111") && dupMsg.includes("ID 222"));
  check("nome único NÃO exibe ID", !dupMsg.includes("ID 333"));

  // Formatação do bloco.
  const [block] = core.buildBidsMessages([entry()], TZ_BRT, NOW);
  check("nome em negrito (com âncora do leilão — 139ª)", block.includes("<b>1. <a href=") && block.includes("Test Knight</a></b>"));
  check("servidor · level · vocação resumida", block.includes("Infernum · Lv 800 · EK"));
  check("encerramento em destaque com data e hora no fuso", block.includes("<b>Encerra: 30/11 às 18:00</b>"));
  check("valor em RC formato pt-BR", block.includes("Itens: 125.000 RC"));
  check("linha de quests com emojis", block.includes("SW 🟢 | SG 🔴 | GB 🟢"));
  const [noValue] = core.buildBidsMessages([entry({ itemsValueRc: null })], TZ_BRT, NOW);
  check("sem valor confiável ⇒ — (nunca inventa)", noValue.includes("Itens: —"));

  // HTML escapado em dados vindos do site.
  const [escaped] = core.buildBidsMessages([entry({ name: "A<b>&X", server: "S<i>" })], TZ_BRT, NOW);
  check("nome/servidor escapados", escaped.includes("A&lt;b&gt;&amp;X") && escaped.includes("S&lt;i&gt;"));

  // 139ª — link direto para o leilão exato, junto ao nome.
  const [linked] = core.buildBidsMessages([entry({ url: "https://rubinot.com.br/bazaar/100" })], TZ_BRT, NOW);
  check("nome vira âncora para a URL do leilão",
    linked.includes('<b>1. <a href="https://rubinot.com.br/bazaar/100">Test Knight</a></b>'));
  const [rebuilt] = core.buildBidsMessages([entry({ url: "" })], TZ_BRT, NOW);
  check("sem URL embutida: link reconstruído pelo ID exato",
    rebuilt.includes('<a href="https://rubinot.com.br/bazaar/100">Test Knight</a>'));
  const [noLink] = core.buildBidsMessages([entry({ url: "", auctionId: "abc" })], TZ_BRT, NOW);
  check("sem URL e ID não numérico: nome em texto puro (nunca inventa destino)",
    !noLink.includes("<a href") && noLink.includes("<b>1. Test Knight</b>"));
  const [httpOnly] = core.buildBidsMessages([entry({ url: "http://inseguro.com/x" })], TZ_BRT, NOW);
  check("URL não-https ignorada (cai no ID)", httpOnly.includes('href="https://rubinot.com.br/bazaar/100"'));
  const twoDiff = [
    entry({ auctionId: "111", name: "Same Char", url: "", auctionEndMs: NOW + 3600_000 }),
    entry({ auctionId: "222", name: "Same Char", url: "", auctionEndMs: NOW + 7200_000 }),
  ];
  const [diffLinks] = core.buildBidsMessages(twoDiff, TZ_BRT, NOW);
  check("IDs distintos do mesmo nome ⇒ links distintos (leilão exato)",
    diffLinks.includes("/bazaar/111") && diffLinks.includes("/bazaar/222"));
  check("nome escapado DENTRO da âncora",
    core.buildBidsMessages([entry({ name: "A<b>&X", url: "https://rubinot.com.br/bazaar/100" })], TZ_BRT, NOW)[0]
      .includes('<a href="https://rubinot.com.br/bazaar/100">A&lt;b&gt;&amp;X</a>'));
}

// ── 4. Paginação ────────────────────────────────────────────────────────────
console.log("\n— Paginação —");
{
  const many = Array.from({ length: 60 }, (_, index) => entry({
    auctionId: String(1000 + index),
    name: `Personagem Numero ${String(index).padStart(2, "0")} Com Nome Comprido`,
    auctionEndMs: NOW + (index + 1) * 10 * 60_000,
  }));
  const messages = core.buildBidsMessages(many, TZ_BRT, NOW);
  check("lista grande vira várias mensagens", messages.length > 1, String(messages.length));
  check("todas respeitam o limite de tamanho", messages.every(message => message.length <= core.BIDS_MESSAGE_CHAR_LIMIT));
  const joined = messages.join("\n");
  const missing = many.filter(item => !joined.includes(item.name));
  check("NENHUM personagem perdido entre as partes", missing.length === 0, missing.map(item => item.name).join("|"));
  const joinedPlain = joined.replace(/<[^>]+>/g, ""); // âncoras fora (139ª)
  check("numeração contínua entre as partes (1..60)",
    Array.from({ length: 60 }, (_, index) => joinedPlain.includes(`${index + 1}. Personagem Numero`)).every(Boolean));
  check("continuações têm cabeçalho próprio", messages.slice(1).every(message => message.includes("(continuação)")));
}

// ── 5. Fuso e vocações ──────────────────────────────────────────────────────
console.log("\n— Fuso e vocações —");
{
  // 30/11 23:45 BRT = 01/12 02:45 UTC — a data muda com o fuso.
  const utcMs = Date.UTC(2026, 11, 1, 2, 45, 0);
  check("formatEndingDayMonth respeita o fuso (01/12 UTC ⇒ 30/11 BRT)",
    core.formatEndingDayMonth(utcMs, TZ_BRT) === "30/11" && core.formatEndingHourMinute(utcMs, TZ_BRT) === "23:45");
  check("formatEndingDayMonth em UTC puro", core.formatEndingDayMonth(utcMs, 0) === "01/12");
  const abbrev = core.abbreviateVocation;
  check("vocações resumidas", abbrev("Elite Knight") === "EK" && abbrev("Royal Paladin") === "RP"
    && abbrev("Elder Druid") === "ED" && abbrev("Master Sorcerer") === "MS");
  check("vocação desconhecida preservada", abbrev("Super Voc") === "Super Voc" && abbrev("") === "—");
}

// ── 6. Valor dos Itens — personalizado × fallback (mesma função do watcher) ─
console.log("\n— Valor dos Itens —");
{
  const resolve = core.resolveItemsValueRc;
  check("RC personalizado vence tudo", resolve({ personalized: { rc: 999 }, fallbackTotalKk: 50, coinRate: 100 }) === 999);
  check("kk personalizado × cotação", resolve({ personalized: { kk: 10 }, fallbackTotalKk: 50, coinRate: 100 }) === core.computeItemRcCore(100, 10));
  check("sem personalização ⇒ fallback total × cotação", resolve({ personalized: null, fallbackTotalKk: 50, coinRate: 100 }) === core.computeItemRcCore(100, 50));
  check("sem nada confiável ⇒ null", resolve({ personalized: null, fallbackTotalKk: null, coinRate: 100 }) === null);

  // 138ª — regra do canal de ITENS (watcher e /bids): personalizado vence o
  // RC do espelho; sem personalização aplicável (null) o espelho permanece
  // (decisão `personalizedRc !== null ? personalizedRc : mirrorRc`).
  check("itens: rc personalizado 0 é VÁLIDO (vence o espelho)", resolve({ personalized: { rc: 0 }, fallbackTotalKk: null, coinRate: 0 }) === 0);
  check("itens: kk personalizado 0 ⇒ 0 mesmo sem cotação", resolve({ personalized: { kk: 0 }, fallbackTotalKk: null, coinRate: 0 }) === 0);
  check("itens: sem personalização ⇒ null (espelho preservado pelo chamador)", resolve({ personalized: null, fallbackTotalKk: null, coinRate: 500 }) === null);
  check("itens: kk personalizado sem cotação ⇒ null (espelho preservado, nunca inventa)", resolve({ personalized: { kk: 10 }, fallbackTotalKk: null, coinRate: 0 }) === null);
}

// ── Resultado ───────────────────────────────────────────────────────────────
const failed = results.filter(result => !result.pass);
console.log(`\n${failed.length === 0 ? "✅" : "❌"} ${results.length - failed.length}/${results.length} testes passaram.`);
if (failed.length > 0) process.exit(1);
