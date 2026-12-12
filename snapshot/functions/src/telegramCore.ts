// ============================================================================
// TELEGRAM + WATCHER DE ENCERRAMENTO DO BAZAAR — NÚCLEO 100% PURO.
// ============================================================================
//
// Regras de janela/título/id ESPELHADAS de `src/utils/bazaarEndingAlerts.ts`
// e `src/utils/bazaarTime.ts` (o frontend não é importável daqui — mesmo
// padrão de duplicação documentada do ptNotifyCore). MANTER OS DOIS LADOS
// IGUAIS: antecedência 0–60 (0 = desativado, padrão 3), janela
// `0 < fim − agora ≤ antecedência`, id `bazaar_ending_{leilao}_{fim}_{uid}`
// e corpo `nome — servidor — Encerra às HH:MM`.
//
// A convenção de id é a MESMA do alerta local do dispositivo: quando o app
// está aberto, o alerta local e o documento criado pelo watcher COLIDEM no
// mesmo id e o dedup do centro de notificações mantém uma exibição única.
//
// Este módulo não importa NADA (nem firebase, nem logger) — é o alvo dos
// testes unitários e a fonte única das decisões do watcher e do webhook.
// ============================================================================

// ── Antecedência (espelho de utils/bazaarTime.ts) ───────────────────────────
export const BAZAAR_NOTIFY_MINUTES_MIN = 0;
export const BAZAAR_NOTIFY_MINUTES_MAX = 60;
export const BAZAAR_NOTIFY_MINUTES_DEFAULT = 3;

export function clampNotifyMinutes(value: unknown): number {
  const numeric = Math.round(Number(value));
  if (!Number.isFinite(numeric)) return BAZAAR_NOTIFY_MINUTES_DEFAULT;
  return Math.min(BAZAAR_NOTIFY_MINUTES_MAX, Math.max(BAZAAR_NOTIFY_MINUTES_MIN, numeric));
}

/** Título canônico (espelho de formatBazarNotifyTitle em bazaarTime.ts). */
export function formatBazarNotifyTitle(minutes: number): string {
  const safe = Math.max(1, clampNotifyMinutes(minutes));
  return `Leilão encerrando em ${safe} ${safe === 1 ? "minuto" : "minutos"}`;
}

// ── Antecedência EXCLUSIVA do Telegram (131ª) ───────────────────────────────
// Independente da antecedência do Painel Bazaar (`bazaarNotifyMinutes`, que
// segue governando alerta local + canal doc/FCM). Alterar uma NUNCA altera a
// outra. Sem valor sincronizado → padrão 5 min. Faixa 1–60 (desligar o canal
// é papel do toggle `telegramEnabled`, não de um zero mágico).
export const TELEGRAM_NOTIFY_MINUTES_MIN = 1;
export const TELEGRAM_NOTIFY_MINUTES_MAX = 60;
export const TELEGRAM_NOTIFY_MINUTES_DEFAULT = 5;

export function clampTelegramNotifyMinutes(value: unknown): number {
  const numeric = Math.round(Number(value));
  if (!Number.isFinite(numeric)) return TELEGRAM_NOTIFY_MINUTES_DEFAULT;
  return Math.min(TELEGRAM_NOTIFY_MINUTES_MAX, Math.max(TELEGRAM_NOTIFY_MINUTES_MIN, numeric));
}

/** Normaliza o encerramento para MILISSEGUNDOS (aceita segundos ou ms). */
export function normalizeEndingMs(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return numeric > 1_000_000_000_000 ? Math.floor(numeric) : Math.floor(numeric * 1000);
}

/** hh:mm no fuso configurado pelo usuário (offset em minutos, ex.: -180). */
export function formatEndingHourMinute(auctionEndMs: number, offsetMinutes: number): string {
  const shifted = new Date(auctionEndMs + offsetMinutes * 60 * 1000);
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** "30/11" no fuso do usuário — par do formatEndingHourMinute (137ª). */
export function formatEndingDayMonth(auctionEndMs: number, offsetMinutes: number): string {
  const shifted = new Date(auctionEndMs + offsetMinutes * 60 * 1000);
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}`;
}

// ── Ids determinísticos (idempotência entre canais e execuções) ─────────────

/**
 * Prefixos por CANAL DE ORIGEM (mesma convenção do agendador local):
 *   • quests (lista oficial): `bazaar_ending_` — id colide de propósito com
 *     o alerta local (dedup único por evento);
 *   • itens ("Personagens com Itens", Boss): `bazaar_items_ending_` — o
 *     MESMO prefixo que o canal local de itens usa, pela mesma razão.
 */
export const DEFAULT_ENDING_ID_PREFIX = "bazaar_ending_";
export const ITEMS_ENDING_ID_PREFIX = "bazaar_items_ending_";

/** Id do documento `notifications` — MESMA convenção do alerta local. */
export function endingNotificationId(auctionId: string, auctionEndMs: number, uid: string, idPrefix: string = DEFAULT_ENDING_ID_PREFIX): string {
  return `${idPrefix}${auctionId}_${auctionEndMs}_${uid}`;
}

/**
 * Marcador `notifyState` do canal FCM/doc (um por leilão+fim+usuário).
 * Igual ao id do documento: o prefixo `bazaar_ending_` garante que a limpeza
 * por rotação da lista (bazaarListCleanup) o apague junto.
 */
export function endingDocMarkerId(auctionId: string, auctionEndMs: number, uid: string, idPrefix: string = DEFAULT_ENDING_ID_PREFIX): string {
  return endingNotificationId(auctionId, auctionEndMs, uid, idPrefix);
}

/**
 * Marcador `notifyState` do canal TELEGRAM — separado do canal FCM/doc para
 * que uma falha em um canal nunca bloqueie o outro. Mantém o prefixo do
 * canal de origem (`bazaar_ending_`/`bazaar_items_ending_`) de propósito: a
 * limpeza por prefixo da rotação diária (bazaarListCleanup) remove tudo
 * sem precisar de query nova.
 */
export function telegramMarkerId(auctionId: string, auctionEndMs: number, uid: string, idPrefix: string = DEFAULT_ENDING_ID_PREFIX): string {
  return `${idPrefix}tg_${auctionId}_${auctionEndMs}_${uid}`;
}

// ── Mensagem do Telegram (parse_mode HTML) ──────────────────────────────────

/** Escapa o que o parse_mode HTML do Telegram exige (&, <, >). */
export function escapeTelegramHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Botão inline do Bot API — URL (abre link) OU callback (clique entregue ao
 * webhook como `callback_query`). Exatamente um dos dois por botão.
 */
export interface TelegramInlineButton {
  text: string;
  url?: string;
  callback_data?: string;
}

export interface TelegramInlineKeyboard {
  inline_keyboard: TelegramInlineButton[][];
}

// ── PROTOCOLO DE CALLBACK (botões clicáveis — 136ª) ─────────────────────────
//
// SEGURANÇA POR DESENHO: o `callback_data` (limite de 64 bytes do Bot API)
// carrega APENAS a ação, opaca e sem dado algum — "quem" (uid), "qual
// personagem" e "qual leilão" são SEMPRE resolvidos no servidor:
//   • uid      ← `telegramLinks` pelo chat_id da mensagem clicada;
//   • leilão   ← marcador `tgmsg_{chatId}_{messageId}` gravado NO ENVIO da
//                notificação (payload congelado, servidor-only);
//   • conversa ← `pendingImport` do vínculo, amarrada ao message_id do
//                ÚLTIMO prompt (botões antigos são recusados).
// Forjar callback_data não dá acesso a nada: um dado fora do protocolo é
// ignorado, e um dado válido só opera na conversa do PRÓPRIO chat clicado —
// o mesmo poder que o usuário já tem digitando texto. Mensagem encaminhada
// perde o teclado inline (comportamento do Telegram) e, ainda que um clique
// chegasse, o chat de origem não teria vínculo/marcador correspondente.
//
// Ações do fluxo de compra (prefixo versionado p/ evolução segura):
export const PURCHASE_CB_PREFIX = "pt1:";
/** Notificação → inicia a importação ("🛒 Comprado"). */
export const PURCHASE_CB_BUY = `${PURCHASE_CB_PREFIX}buy`;
/** Prompt de contas → escolhe a conta pelo ÍNDICE na lista congelada. */
export const PURCHASE_CB_ACCOUNT_PREFIX = `${PURCHASE_CB_PREFIX}acc:`;
/** Resumo → confirma a importação. */
export const PURCHASE_CB_CONFIRM = `${PURCHASE_CB_PREFIX}yes`;
/** Qualquer etapa → cancela a conversa. */
export const PURCHASE_CB_CANCEL = `${PURCHASE_CB_PREFIX}no`;

export type PurchaseCallbackAction =
  | { kind: "buy" }
  | { kind: "account"; index: number }
  | { kind: "confirm" }
  | { kind: "cancel" };

/**
 * Interpreta o callback_data recebido. QUALQUER coisa fora do protocolo →
 * null (clique ignorado com resposta neutra — dado forjado/corrompido nunca
 * executa ação). O índice de conta aceita só inteiro 0..49 (teto da lista
 * congelada em `beginPendingImport`).
 */
export function parsePurchaseCallbackData(data: unknown): PurchaseCallbackAction | null {
  // ESTRITO de propósito: sem trim, sem tolerância — os botões reais enviam
  // exatamente estas strings; qualquer desvio é forja/corrupção e é ignorado.
  const raw = typeof data === "string" ? data : "";
  if (!raw || raw.length > 64) return null;
  if (raw === PURCHASE_CB_BUY) return { kind: "buy" };
  if (raw === PURCHASE_CB_CONFIRM) return { kind: "confirm" };
  if (raw === PURCHASE_CB_CANCEL) return { kind: "cancel" };
  if (raw.startsWith(PURCHASE_CB_ACCOUNT_PREFIX)) {
    const suffix = raw.slice(PURCHASE_CB_ACCOUNT_PREFIX.length);
    if (!/^\d{1,2}$/.test(suffix)) return null;
    const index = Number(suffix);
    return index >= 0 && index < 50 ? { kind: "account", index } : null;
  }
  return null;
}

// ── Quests SW/SG/GB e Valor dos Itens na mensagem (131ª) ────────────────────

/**
 * Estado de quest — MESMA semântica da tabela do painel (128ª):
 * true = CONCLUÍDA (indisponível p/ farmar), false = DISPONÍVEL,
 * null/undefined = sem dado conclusivo ("?" / "—" na tabela).
 */
export type QuestState = boolean | null | undefined;

export interface QuestStates {
  soulwar: QuestState;
  sanguine: QuestState;
  crypt: QuestState;
}

/**
 * Emoji por estado: 🟢 disponível, 🔴 indisponível (concluída), ⚪ sem dado.
 * O "sem dado" NUNCA vira 🟢/🔴 — a mensagem respeita exatamente o estado
 * registrado, como a coluna da tabela (que mostra "?" em vez de presumir).
 */
export function questStateEmoji(state: QuestState): string {
  if (state === true) return "🔴";
  if (state === false) return "🟢";
  return "⚪";
}

/** Linha "SW 🟢 | SG 🔴 | GB ⚪" (GB = The Roost of the Graveborn). */
export function formatQuestStatesLine(states: QuestStates | undefined): string {
  const sw = questStateEmoji(states?.soulwar);
  const sg = questStateEmoji(states?.sanguine);
  const gb = questStateEmoji(states?.crypt);
  return `SW ${sw} | SG ${sg} | GB ${gb}`;
}

/**
 * RC inteiro no formato pt-BR ("4.533 RC") — espelho de formatItemRcText
 * (utils/itemSale.ts). Sem valor persistido/cotação → "—" (nunca inventa
 * valor global nem de outro usuário).
 */
export function formatRcLabel(rc: number | null | undefined): string {
  const value = Number(rc);
  if (!Number.isFinite(value) || value < 0 || rc === null || rc === undefined) return "—";
  const rounded = Math.floor(value);
  return `${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} RC`;
}

// ── "Valor dos Itens" — resolução personalizado → fallback (132ª) ──────────

/**
 * IDENTIDADE ESTÁVEL de personagem: `nome|servidor` normalizado — ESPELHO
 * EXATO de bazaarCharacterKey (src/utils/bazaarCharacterKey.ts). É a chave
 * das entradas de `bazaarItemValues/{uid}.values`: o id de leilão morre a
 * cada repostagem, a identidade não (um personagem tem UM leilão por vez).
 */
export function bazaarCharacterValueKey(name?: string | null, server?: string | null): string {
  const normalizedName = String(name || "").replace(/\s+/g, " ").trim().toLowerCase();
  const normalizedServer = String(server || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalizedName || !normalizedServer) return "";
  return `${normalizedName}|${normalizedServer}`;
}

/** Nunca associar valores legados por nome a um leilão. */
export function auctionItemValue(values: Record<string, unknown> | undefined, auctionId: string): { kk?: unknown; rc?: unknown } | null {
  const id = String(auctionId || "").trim();
  if (!id) return null;
  const entry = values?.[id];
  return entry && typeof entry === "object" && !Array.isArray(entry)
    ? entry as { kk?: unknown; rc?: unknown } : null;
}

/** Espelhos antigos podem conter valores herdados por nome; não são confiáveis. */
export function trustedItemsWatchRows(data: Record<string, unknown>): unknown[] {
  return data.auctionIdentityVersion === 2 && Array.isArray(data.rows) ? data.rows : [];
}

/** Conversão kk → RC — espelho EXATO de computeItemRC (utils/itemSale.ts). */
export function computeItemRcCore(rateKk: number, totalKk: number): number {
  if (!Number.isFinite(rateKk) || rateKk <= 0) return 0;
  if (!Number.isFinite(totalKk) || totalKk <= 0) return 0;
  return Math.floor((totalKk / rateKk) * 1000);
}

/**
 * Relevância do resultado de itens — espelho EXATO de hasRelevantLoot
 * (utils/bazaarItemsDetailView.ts): ao menos UM item encontrado OU Ouro
 * acima de 1kk. Sem relevância a coluna mostra "—" — o fallback da mensagem
 * segue a MESMA regra (nunca manda "0 RC" para personagem sem dados).
 */
export function hasRelevantLootCore(matchCount: number, goldKk: number): boolean {
  const gold = Number(goldKk || 0);
  return Number(matchCount || 0) > 0 || (Number.isFinite(gold) && gold > 1);
}

export interface ResolveItemsValueInput {
  /**
   * Entrada personalizada do PRÓPRIO destinatário (doc bazaarItemValues
   * dele): { kk, rc } gravados ao fechar o modal "Ver". Ausente/undefined =
   * SEM personalização (cai no fallback) — nunca confundir com kk/rc = 0,
   * que são valores personalizados VÁLIDOS.
   */
  personalized?: { kk?: unknown; rc?: unknown } | null;
  /**
   * Total CALCULADO pela consulta, embutido na lista oficial
   * (itemsTotalKk) — já filtrado por hasRelevantLootCore pelo chamador.
   * null = sem dados de itens para este personagem.
   */
  fallbackTotalKk: number | null;
  /** Cotação global do servidor (appSettings/global.serverCoinRates); 0 = sem. */
  coinRate: number;
}

/**
 * Resolve o RC da mensagem na ORDEM exigida:
 *   1. personalizado: rc gravado pelo usuário (inclusive 0); se o rc foi
 *      gravado null (sem cotação na hora do fechamento), converte o kk
 *      PERSONALIZADO dele pela cotação global atual — o TOTAL continua
 *      sendo o do usuário, nunca recalculado com valores de terceiros;
 *   2. fallback: total calculado da consulta × cotação global do servidor;
 *   3. sem dados/sem cotação → null (a mensagem mostra "—").
 */
export function resolveItemsValueRc(input: ResolveItemsValueInput): number | null {
  const personalized = input.personalized;
  if (personalized && typeof personalized === "object") {
    const rc = Number(personalized.rc);
    if (personalized.rc !== null && personalized.rc !== undefined && Number.isFinite(rc) && rc >= 0) {
      return Math.floor(rc);
    }
    const kk = Number(personalized.kk);
    if (personalized.kk !== null && personalized.kk !== undefined && Number.isFinite(kk) && kk >= 0) {
      if (kk === 0) return 0; // total personalizado zero → 0 RC, com ou sem cotação
      if (input.coinRate > 0) return computeItemRcCore(input.coinRate, kk);
      // kk personalizado sem NENHUMA cotação: melhor o fallback nulo do que
      // inventar conversão — cai para o padrão abaixo (mesma situação).
    }
  }
  const fallbackKk = input.fallbackTotalKk;
  if (fallbackKk !== null && fallbackKk !== undefined && Number.isFinite(Number(fallbackKk)) && Number(fallbackKk) >= 0) {
    if (Number(fallbackKk) === 0) return 0;
    if (input.coinRate > 0) return computeItemRcCore(input.coinRate, Number(fallbackKk));
  }
  return null;
}

export interface TelegramEndingMessageInput {
  name: string;
  level: number;
  vocation: string;
  server: string;
  /** Antecedência CONFIGURADA (a mesma que abriu a janela de disparo). */
  notifyMinutes: number;
  /** "HH:MM" já no fuso do usuário. */
  endTimeLabel: string;
  /** Link do leilão no site oficial (botão principal). */
  auctionUrl: string;
  /** Link do app (Painel Bazaar). */
  appUrl: string;
  /**
   * Valor dos Itens em RC — EXCLUSIVAMENTE o total personalizado pelo
   * PRÓPRIO usuário (modal "Ver" persistido / consulta de itens do Boss).
   * null/undefined → "—" (nunca o valor global nem o de outro usuário).
   */
  itemsValueRc?: number | null;
  /** Estados SW/SG/GB registrados para o personagem. */
  questStates?: QuestStates;
}

/** Só URLs https são aceitas em botões inline do Telegram. */
function isHttpsUrl(value: string): boolean {
  return /^https:\/\//i.test(String(value || "").trim());
}

/**
 * Mensagem do alerta de encerramento: texto HTML + botões inline.
 * O tempo informado é SEMPRE a antecedência configurada (mesma regra do
 * título local) — nunca o tempo restante recalculado no instante do envio.
 */
export function buildTelegramEndingMessage(input: TelegramEndingMessageInput): {
  text: string;
  replyMarkup: TelegramInlineKeyboard;
} {
  const minutes = Math.max(1, clampNotifyMinutes(input.notifyMinutes));
  const minutesLabel = `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
  const level = Number(input.level);
  const lines = [
    "⚔️ <b>LEILÃO PRÓXIMO DO ENCERRAMENTO!</b>",
    "",
    `<b>Personagem:</b> ${escapeTelegramHtml(input.name || "—")}`,
    `<b>Level:</b> ${Number.isFinite(level) && level > 0 ? level : "—"}`,
    `<b>Vocação:</b> ${escapeTelegramHtml(input.vocation || "—")}`,
    `<b>Servidor:</b> ${escapeTelegramHtml(input.server || "—")}`,
    `<b>Valor dos Itens:</b> ${escapeTelegramHtml(formatRcLabel(input.itemsValueRc))}`,
    `<b>Quests:</b> ${formatQuestStatesLine(input.questStates)}`,
    "",
    `⏰ <b>Encerra em ${minutesLabel}!</b>`,
    `🕒 Horário de encerramento: ${escapeTelegramHtml(input.endTimeLabel)}`,
  ];
  const rows: TelegramInlineButton[][] = [];
  if (isHttpsUrl(input.auctionUrl)) {
    rows.push([{ text: "⚔️ ABRIR PERSONAGEM NO BAZAAR", url: String(input.auctionUrl).trim() }]);
  }
  // 140ª: botão "Abrir Chernobyl PT" REMOVIDO a pedido (o campo appUrl segue
  // aceito na entrada por compatibilidade, mas não gera mais botão).
  // 136ª — "🛒 Comprado" clicável: inicia a importação com UM toque (o
  // "Responder → Comprado" por texto segue aceito). O botão não carrega
  // dado algum: o webhook identifica o leilão pelo marcador tgmsg gravado
  // no envio desta mensagem (e, sem marcador, pela URL do botão acima).
  rows.push([{ text: "🛒 Comprado", callback_data: PURCHASE_CB_BUY }]);
  return { text: lines.join("\n"), replyMarkup: { inline_keyboard: rows } };
}

// ── Planejamento do watcher (decisão pura dos dois canais) ──────────────────

export interface WatchCharacter {
  id: string;
  name: string;
  level: number;
  vocation: string;
  server: string;
  auctionEndTs: number | null;
  url: string;
  /** Estados SW/SG/GB embutidos (lista oficial ou espelho de itens). */
  soulwarCompleted?: QuestState;
  sanguineCompleted?: QuestState;
  cryptCompleted?: QuestState;
  /**
   * Valor dos Itens (RC) JÁ RESOLVIDO para o destinatário — presente apenas
   * no canal de ITENS (o espelho é por usuário). No canal de quests o valor
   * é por usuário (bazaarItemValues) e o chamador o injeta no plano depois.
   */
  itemsValueRc?: number | null;
  /**
   * Campos de itens EMBUTIDOS na lista oficial (canal de quests) — base do
   * FALLBACK do "Valor dos Itens" quando o usuário não personalizou:
   * `itemsTotalKk` é o total CALCULADO na consulta (o mesmo exibido por
   * padrão na coluna); matchesCount/goldKk alimentam hasRelevantLootCore.
   */
  itemsTotalKk?: number | null;
  itemsGoldKk?: number;
  itemsMatchesCount?: number;
}

// ── Conversores compartilhados (promovidos do watcher na 137ª) ──────────────
// Fonte ÚNICA de interpretação dos docs `bazaar/current`, `bazaarInterests/
// current`, `bazaarItemsWatch/{uid}` e das cotações globais — usados pelo
// watcher de notificações E pelo comando /bids (mesmas regras, zero
// duplicação).

// O backend é compilado separadamente do cliente; mantém apenas os aliases
// externos necessários aqui, sem alterar os nomes armazenados no Firestore.
function normalizeBazaarServer(value: unknown): string {
  const server = String(value || "").trim();
  const match = /^asterian\s+(i|ii|iii|iv|v|[1-5])$/i.exec(server);
  if (!match) return server;
  const numerals: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5" };
  const number = match[1].toLowerCase();
  return `Asterian ${numerals[number] || number}`;
}

/** true/false/null preservados; qualquer outra coisa → undefined ("—"). */
export function toQuestState(value: unknown): QuestState {
  if (value === true || value === false || value === null) return value;
  return undefined;
}

export function toWatchCharacter(raw: unknown): WatchCharacter {
  const data = asRecord(raw);
  return {
    id: String(data.id || "").trim(),
    name: String(data.name || ""),
    level: Number(data.level || 0),
    vocation: String(data.vocation || ""),
    server: normalizeBazaarServer(data.server),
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
    itemsMatchesCount: Array.isArray(data.itemsMatches) ? (data.itemsMatches as unknown[]).length : 0,
  };
}

/**
 * `byAuction[auctionId]` → uid[]. Aceita o formato atual (map keyed por uid)
 * e o legado (array de { uid, ... }) — mesma tolerância do frontend.
 */
export function interestedUidsFromByAuction(byAuction: unknown): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  Object.entries(asRecord(byAuction)).forEach(([auctionId, rawEntries]) => {
    const id = String(auctionId || "").trim();
    if (!id) return;
    const uids = new Set<string>();
    if (Array.isArray(rawEntries)) {
      rawEntries.forEach(entry => {
        const uid = String(asRecord(entry).uid || "").trim();
        if (uid) uids.add(uid);
      });
    } else {
      Object.keys(asRecord(rawEntries)).forEach(uid => {
        const key = String(uid || "").trim();
        if (key) uids.add(key);
      });
    }
    if (uids.size > 0) result[id] = Array.from(uids);
  });
  return result;
}

/**
 * Cotações GLOBAIS por servidor (appSettings/global.serverCoinRates) — a
 * MESMA fonte da coluna RC do painel. Espelho de sanitizeCoinRates +
 * getServerCoinRate do frontend: só pares chave→número finito > 0 valem; a
 * chave é o nome do servidor normalizado em minúsculas (serverKey).
 */
export function sanitizeServerCoinRates(raw: unknown): Record<string, number> {
  const clean: Record<string, number> = {};
  Object.entries(asRecord(raw)).forEach(([key, value]) => {
    const rate = Number(value);
    const normalized = normalizeBazaarServer(key).replace(/\s+/g, " ").trim().toLowerCase();
    if (normalized && Number.isFinite(rate) && rate > 0) clean[normalized] = rate;
  });
  return clean;
}

export function serverCoinRateOf(rates: Record<string, number>, server: string): number {
  const key = normalizeBazaarServer(server).replace(/\s+/g, " ").trim().toLowerCase();
  const rate = key ? rates[key] : undefined;
  return Number.isFinite(rate) && (rate as number) > 0 ? (rate as number) : 0;
}

export interface WatchUserPrefs {
  /** `bazaarNotifyMinutes` espelhado (null/undefined = nunca sincronizado). */
  notifyMinutes: number | null | undefined;
  /**
   * `telegramNotifyMinutes` espelhado — antecedência EXCLUSIVA do Telegram
   * (131ª), independente da do Painel Bazaar. null/undefined = padrão 5.
   */
  telegramNotifyMinutes: number | null | undefined;
  /** `typeEnabled.bazaar_interest_ending` (default ON). */
  bazaarEndingEnabled: boolean;
  /** `telegramEnabled` (default ON — só vale para quem tem vínculo). */
  telegramEnabled: boolean;
  /** `telegramFinal30` (140ª) — aviso 30s antes do fim. Default OFF (opt-in). */
  telegramFinal30: boolean;
  /** `bazaarTimezoneOffsetMinutes` (default -180). */
  timezoneOffsetMinutes: number;
}

export const DEFAULT_TIMEZONE_OFFSET_MINUTES = -180;

/** Estado do marcador do canal Telegram (para decidir retry). */
export interface TelegramMarkerState {
  status: string;
  attempts: number;
  claimedAtMs: number;
}

export const TELEGRAM_MAX_ATTEMPTS = 5;
/** "sending" mais velho que isso é um claim órfão (execução que morreu). */
export const TELEGRAM_STALE_CLAIM_MS = 5 * 60 * 1000;

/**
 * Um marcador de Telegram BLOQUEIA novo envio quando está em estado final
 * ("sent", "blocked", "failed"), quando esgotou as tentativas ou quando há
 * um claim "sending" recente (outra execução está enviando agora).
 */
export function telegramMarkerBlocksSend(state: TelegramMarkerState | undefined, nowMs: number): boolean {
  if (!state) return false;
  const status = String(state.status || "");
  if (status === "sent" || status === "blocked" || status === "failed") return true;
  const attempts = Number(state.attempts || 0);
  if (attempts >= TELEGRAM_MAX_ATTEMPTS) return true;
  if (status === "sending") {
    const claimedAtMs = Number(state.claimedAtMs || 0);
    return nowMs - claimedAtMs < TELEGRAM_STALE_CLAIM_MS;
  }
  return false; // "retry" com tentativas sobrando → pode reenviar
}

export interface EndingNotificationPlan {
  notificationId: string;
  markerId: string;
  userId: string;
  type: "bazaar_interest_ending";
  title: string;
  body: string;
  createdAt: number;
  scheduledTime: number;
  auctionId: string;
  url: string;
  status: "pending";
}

/**
 * Plano de envio do Telegram com os DADOS CRUS do alerta — o texto final é
 * montado pelo chamador (buildTelegramEndingMessage) DEPOIS de resolver o
 * "Valor dos Itens" do destinatário (canal de quests: doc bazaarItemValues
 * do próprio usuário, lido só para quem tem envio devido — economia).
 */
export interface EndingTelegramPlan {
  markerId: string;
  userId: string;
  chatId: string;
  /**
   * Canal de ORIGEM do alerta (134ª): "quest" = lista oficial (Tenho
   * Interesse), "item" = espelho da guia Personagens com Itens. Viaja no
   * marcador `tgmsg` para a importação de compra reconstruir o personagem
   * pelas MESMAS fontes da guia correspondente.
   */
  origin: "quest" | "item";
  auctionId: string;
  auctionEndMs: number;
  name: string;
  level: number;
  vocation: string;
  server: string;
  auctionUrl: string;
  /** Antecedência EXCLUSIVA do Telegram usada na janela/na mensagem. */
  notifyMinutes: number;
  endTimeLabel: string;
  questStates: QuestStates;
  /** RC resolvido no plano (canal de itens) ou null (quests → chamador). */
  itemsValueRc: number | null;
}

export interface PlanBazaarEndingInput {
  nowMs: number;
  characters: WatchCharacter[];
  /** uid[] com "Tenho Interesse" por id de leilão (agregado já normalizado). */
  interestedUidsByAuction: Record<string, string[]>;
  prefsByUid: Record<string, WatchUserPrefs | undefined>;
  /** chatId por uid (só quem tem Telegram vinculado). */
  telegramChatIdByUid: Record<string, string | undefined>;
  /** Marcadores do canal FCM/doc que JÁ existem (qualquer estado = feito). */
  existingDocMarkerIds: Set<string>;
  /** Estado dos marcadores do canal Telegram (decisão de retry). */
  telegramMarkerStateById: Record<string, TelegramMarkerState | undefined>;
  appUrl: string;
  /**
   * Prefixo do canal de ORIGEM: `bazaar_ending_` (quests, padrão) ou
   * `bazaar_items_ending_` (Personagens com Itens).
   */
  idPrefix?: string;
  /**
   * false = canal doc/FCM DESLIGADO (canal de itens: os dados são restritos
   * ao Boss e a coleção `notifications` é legível por qualquer usuário
   * aprovado — itens saem SÓ pelo Telegram, que é 1:1 com o dono).
   */
  createNotificationDocs?: boolean;
}

export interface PlanBazaarEndingResult {
  notificationPlans: EndingNotificationPlan[];
  telegramPlans: EndingTelegramPlan[];
}

/**
 * Decide TUDO que o watcher deve fazer neste tick, para os dois canais.
 *
 * Regras por usuário (mesmas do alerta local do dispositivo):
 *   • leilão com interesse do usuário, ainda ABERTO (fim > agora);
 *   • canal FCM/doc: janela pela antecedência do PAINEL BAZAAR
 *     (`bazaarNotifyMinutes`; 0 = desativado; sem doc = padrão 3) e pula se
 *     o marcador do doc já existe (create-if-absent);
 *   • canal Telegram: janela pela antecedência EXCLUSIVA DO TELEGRAM
 *     (`telegramNotifyMinutes`; sem valor = padrão 5) — INDEPENDENTE da do
 *     painel; exige vínculo + `telegramEnabled` + marcador liberado
 *     (inexistente ou em retry com tentativas sobrando);
 *   • tipo `bazaar_interest_ending` ligado (default ON) vale para os dois.
 *
 * Interesse removido/leilão fora da lista nunca chegam aqui: o chamador
 * monta `interestedUidsByAuction` a partir do agregado ATUAL a cada tick.
 */
export function planBazaarEndingWork(input: PlanBazaarEndingInput): PlanBazaarEndingResult {
  const notificationPlans: EndingNotificationPlan[] = [];
  const telegramPlans: EndingTelegramPlan[] = [];
  const idPrefix = input.idPrefix || DEFAULT_ENDING_ID_PREFIX;
  const docChannelEnabled = input.createNotificationDocs !== false;

  (input.characters || []).forEach(character => {
    const auctionId = String(character?.id || "").trim();
    if (!auctionId) return;
    const uids = input.interestedUidsByAuction[auctionId] || [];
    if (uids.length === 0) return;
    const auctionEndMs = normalizeEndingMs(character?.auctionEndTs);
    if (!auctionEndMs) return;
    const msUntilEnd = auctionEndMs - input.nowMs;
    if (msUntilEnd <= 0) return; // encerrado: NUNCA alertar atrasado

    uids.forEach(rawUid => {
      const uid = String(rawUid || "").trim();
      if (!uid) return;
      const prefs = input.prefsByUid[uid];
      if (prefs && prefs.bazaarEndingEnabled === false) return; // tipo desligado

      const offset = prefs && Number.isFinite(prefs.timezoneOffsetMinutes)
        ? Number(prefs.timezoneOffsetMinutes)
        : DEFAULT_TIMEZONE_OFFSET_MINUTES;
      const endTimeLabel = formatEndingHourMinute(auctionEndMs, offset);
      const name = String(character?.name || auctionId);
      const server = String(character?.server || "—");
      const url = String(character?.url || "");

      // ── Canal 1: doc `notifications` → listener + FCM (janela do PAINEL) ──
      const bazaarMinutes = clampNotifyMinutes(
        prefs && prefs.notifyMinutes !== null && prefs.notifyMinutes !== undefined
          ? prefs.notifyMinutes
          : BAZAAR_NOTIFY_MINUTES_DEFAULT,
      );
      if (docChannelEnabled && bazaarMinutes > 0 && msUntilEnd <= bazaarMinutes * 60 * 1000) {
        const docMarkerId = endingDocMarkerId(auctionId, auctionEndMs, uid, idPrefix);
        if (!input.existingDocMarkerIds.has(docMarkerId)) {
          notificationPlans.push({
            notificationId: endingNotificationId(auctionId, auctionEndMs, uid, idPrefix),
            markerId: docMarkerId,
            userId: uid,
            type: "bazaar_interest_ending",
            title: formatBazarNotifyTitle(bazaarMinutes),
            body: `${name} — ${server} — Encerra às ${endTimeLabel}`,
            createdAt: input.nowMs,
            scheduledTime: auctionEndMs,
            auctionId,
            url,
            status: "pending",
          });
        }
      }

      // ── Canal 2: Telegram (janela EXCLUSIVA, independente do canal 1) ────
      const chatId = String(input.telegramChatIdByUid[uid] || "").trim();
      if (!chatId) return;
      if (prefs && prefs.telegramEnabled === false) return;
      const telegramMinutes = clampTelegramNotifyMinutes(
        prefs && prefs.telegramNotifyMinutes !== null && prefs.telegramNotifyMinutes !== undefined
          ? prefs.telegramNotifyMinutes
          : TELEGRAM_NOTIFY_MINUTES_DEFAULT,
      );
      if (msUntilEnd > telegramMinutes * 60 * 1000) return; // fora da janela DO TELEGRAM
      const tgMarkerId = telegramMarkerId(auctionId, auctionEndMs, uid, idPrefix);
      if (telegramMarkerBlocksSend(input.telegramMarkerStateById[tgMarkerId], input.nowMs)) return;
      telegramPlans.push({
        markerId: tgMarkerId,
        userId: uid,
        chatId,
        origin: idPrefix === ITEMS_ENDING_ID_PREFIX ? "item" : "quest",
        auctionId,
        auctionEndMs,
        name,
        level: Number(character?.level || 0),
        vocation: String(character?.vocation || ""),
        server,
        auctionUrl: url,
        notifyMinutes: telegramMinutes,
        endTimeLabel,
        questStates: {
          soulwar: character?.soulwarCompleted,
          sanguine: character?.sanguineCompleted,
          crypt: character?.cryptCompleted,
        },
        itemsValueRc: typeof character?.itemsValueRc === "number" && Number.isFinite(character.itemsValueRc)
          ? character.itemsValueRc
          : null,
      });
    });
  });

  return { notificationPlans, telegramPlans };
}

// ── Webhook: parsing do update e validação do código de vinculação ─────────

export interface ParsedTelegramCommand {
  kind: "start" | "stop" | "bids" | "other" | "callback" | "none";
  chatId: string;
  startPayload: string;
  username: string;
  firstName: string;
  text: string;
  /**
   * RESPOSTA (134ª): quando o usuário usa "Responder" numa mensagem, o update
   * traz a mensagem original em `reply_to_message`. O id dela identifica QUAL
   * notificação foi respondida (marcador `tgmsg_{chatId}_{messageId}` gravado
   * no envio); 0 = mensagem sem resposta.
   */
  replyToMessageId: number;
  /**
   * URLs dos botões inline da mensagem RESPONDIDA (`reply_to_message.
   * reply_markup` é campo documentado do objeto Message do Bot API) —
   * fallback para recuperar o id do leilão de notificações enviadas ANTES
   * do marcador existir (o botão "ABRIR PERSONAGEM NO BAZAAR" carrega a URL
   * com o id).
   */
  replyUrls: string[];
  // ── Campos exclusivos de kind === "callback" (clique em botão — 136ª) ────
  /** id do callback_query — OBRIGATÓRIO responder (answerCallbackQuery). */
  callbackId: string;
  /** callback_data cru do botão clicado (interpretado pelo protocolo). */
  callbackData: string;
  /**
   * message_id da mensagem QUE CONTÉM o botão clicado — identifica a
   * notificação (marcador tgmsg) no "Comprado" e amarra os prompts da
   * conversa (botões de mensagens antigas são recusados).
   */
  callbackMessageId: number;
  /**
   * URLs do teclado da mensagem clicada — MESMO fallback de id de leilão do
   * fluxo por resposta (notificações sem marcador).
   */
  callbackUrls: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Extrai o comando relevante de um update do Telegram. Só mensagens de texto
 * em chat PRIVADO interessam (o bot é 1:1 por usuário); o resto vira "none"
 * e o webhook responde 200 sem efeito.
 */
/** Coleta as URLs dos botões de um reply_markup (campo documentado). */
function collectKeyboardUrls(markup: unknown): string[] {
  const urls: string[] = [];
  const keyboard = asRecord(markup).inline_keyboard;
  if (Array.isArray(keyboard)) {
    keyboard.forEach(row => {
      if (!Array.isArray(row)) return;
      row.forEach(button => {
        const url = String(asRecord(button).url || "").trim();
        if (url) urls.push(url);
      });
    });
  }
  return urls;
}

export function parseTelegramUpdate(update: unknown): ParsedTelegramCommand {
  const root = asRecord(update);
  const none: ParsedTelegramCommand = { kind: "none", chatId: "", startPayload: "", username: "", firstName: "", text: "", replyToMessageId: 0, replyUrls: [], callbackId: "", callbackData: "", callbackMessageId: 0, callbackUrls: [] };

  // ── CLIQUE EM BOTÃO (callback_query — 136ª) ───────────────────────────────
  // Validações estruturais ANTES de qualquer uso:
  //   • só chat PRIVADO (mesma regra das mensagens);
  //   • o AUTOR do clique (from.id) deve ser o DONO do chat privado
  //     (chat.id) — num privado com o bot são sempre iguais; a checagem
  //     barra por construção qualquer caminho exótico de clique vindo de
  //     outra pessoa (requisito: botão de um usuário nunca opera por outro).
  // `callback_query.message` pode vir truncado em mensagens antigas (>48h,
  // "InaccessibleMessage") — chat.id e message_id continuam presentes, que
  // é o que o fluxo usa; o teclado ausente só desliga o fallback por URL.
  const callbackQuery = asRecord(root.callback_query);
  if (callbackQuery.id !== undefined && callbackQuery.id !== null) {
    const cbMessage = asRecord(callbackQuery.message);
    const cbChat = asRecord(cbMessage.chat);
    const cbFrom = asRecord(callbackQuery.from);
    const cbChatId = cbChat.id !== undefined && cbChat.id !== null ? String(cbChat.id) : "";
    const cbFromId = cbFrom.id !== undefined && cbFrom.id !== null ? String(cbFrom.id) : "";
    const cbMessageId = Number(cbMessage.message_id || 0);
    if (!cbChatId || !cbFromId) return none;
    if (String(cbChat.type || "") !== "private") return none;
    if (cbChatId !== cbFromId) return none;
    return {
      ...none,
      kind: "callback",
      chatId: cbChatId,
      username: String(cbFrom.username || ""),
      firstName: String(cbFrom.first_name || ""),
      callbackId: String(callbackQuery.id),
      callbackData: String(callbackQuery.data || ""),
      callbackMessageId: Number.isFinite(cbMessageId) && cbMessageId > 0 ? Math.floor(cbMessageId) : 0,
      callbackUrls: collectKeyboardUrls(cbMessage.reply_markup),
    };
  }

  // `message` cobre /start e /stop; `edited_message` é ignorado de propósito
  // (editar um comando antigo não deve re-executá-lo).
  const message = asRecord(root.message);
  const chat = asRecord(message.chat);
  const from = asRecord(message.from);
  const chatId = chat.id !== undefined && chat.id !== null ? String(chat.id) : "";
  if (!chatId) return none;
  if (String(chat.type || "") !== "private") return none;
  const text = String(message.text || "").trim();
  // Mensagem RESPONDIDA (reply_to_message): id + URLs dos botões inline.
  const replied = asRecord(message.reply_to_message);
  const repliedId = Number(replied.message_id || 0);
  const base: Omit<ParsedTelegramCommand, "kind"> = {
    ...none,
    chatId,
    username: String(from.username || ""),
    firstName: String(from.first_name || ""),
    text,
    replyToMessageId: Number.isFinite(repliedId) && repliedId > 0 ? Math.floor(repliedId) : 0,
    replyUrls: collectKeyboardUrls(replied.reply_markup),
  };
  if (!text) return { ...base, kind: "other" };
  // Comandos aceitam o sufixo @NomeDoBot (padrão do Telegram).
  const startMatch = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/i);
  if (startMatch) return { ...base, kind: "start", startPayload: String(startMatch[1] || "") };
  if (/^\/stop(?:@\w+)?\s*$/i.test(text)) return { ...base, kind: "stop" };
  // /bids (137ª): lista dos leilões com "Tenho Interesse" do usuário.
  if (/^\/bids(?:@\w+)?\s*$/i.test(text)) return { ...base, kind: "bids" };
  return { ...base, kind: "other" };
}

// ── Código de vinculação ────────────────────────────────────────────────────

export const LINK_CODE_TTL_MS = 10 * 60 * 1000;
/** Formato aceito (o frontend gera 32 chars base62; o payload do deep link
 *  aceita A-Za-z0-9_- até 64). Qualquer outra coisa é rejeitada ANTES de
 *  tocar o Firestore — o webhook é público e não pode virar vetor de leitura. */
export const LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isLinkCodeFormatValid(code: unknown): boolean {
  return LINK_CODE_PATTERN.test(String(code || ""));
}

export interface LinkCodeCheck {
  ok: boolean;
  uid: string;
  reason: "ok" | "missing" | "expired" | "invalid";
}

/**
 * Valida o DOCUMENTO do código (já lido). Uso único é garantido fora daqui:
 * o webhook consome o doc numa transação (vincula + apaga no mesmo commit),
 * então duas entregas do mesmo código nunca vinculam duas contas.
 */
export function checkLinkCodeDoc(
  data: { uid?: unknown; expiresAtMs?: unknown } | undefined,
  nowMs: number,
): LinkCodeCheck {
  if (!data) return { ok: false, uid: "", reason: "missing" };
  const uid = String(data.uid || "").trim();
  const expiresAtMs = Number(data.expiresAtMs || 0);
  if (!uid || !Number.isFinite(expiresAtMs) || expiresAtMs <= 0) {
    return { ok: false, uid: "", reason: "invalid" };
  }
  if (nowMs >= expiresAtMs) return { ok: false, uid: "", reason: "expired" };
  return { ok: true, uid, reason: "ok" };
}

// ── Textos das respostas do bot (fonte única, testável) ─────────────────────

// 138ª — PADRÃO DAS RESPOSTAS: curtas, diretas e profissionais. Estrutura:
// 1ª linha = status/título (no máx. 1 emoji identificador); linhas seguintes
// = só o essencial (próxima ação do usuário). Sem repetições.

export function linkSuccessMessage(firstName: string): string {
  const who = String(firstName || "").trim();
  return [
    `✅ <b>Conta vinculada${who ? `, ${escapeTelegramHtml(who)}` : ""}.</b>`,
    "",
    "Você receberá aqui os alertas dos leilões marcados com <b>Tenho Interesse</b>.",
    "Comandos: /bids — seus leilões acompanhados · /stop — desfazer o vínculo.",
  ].join("\n");
}

export function linkInvalidMessage(reason: "missing" | "expired" | "invalid"): string {
  const motivo = reason === "expired" ? "Código expirado." : "Código inválido ou já utilizado.";
  return [
    `⚠️ <b>${motivo}</b>`,
    "Gere um novo no app: <b>Configurar Notificações → Vincular Telegram</b> (validade de 10 minutos).",
  ].join("\n");
}

export function startWithoutCodeMessage(): string {
  return [
    "👋 <b>Chernobyl PT</b>",
    "Para vincular sua conta, abra o app em <b>Configurar Notificações → Vincular Telegram</b> e toque no link gerado.",
  ].join("\n");
}

export function stopDoneMessage(removedCount: number): string {
  return removedCount > 0
    ? "🔕 <b>Vínculo desfeito.</b> Este chat não receberá mais alertas. Para voltar, vincule novamente pelo app."
    : "Este chat não possui vínculo ativo. Nada foi alterado.";
}

export function unknownCommandMessage(): string {
  return [
    "🤖 <b>Comandos</b>",
    "/bids — seus leilões com Tenho Interesse",
    "/stop — desfazer o vínculo",
    "",
    "Para registrar uma compra, toque em <b>🛒 Comprado</b> na notificação do personagem.",
  ].join("\n");
}

// ============================================================================
// IMPORTAÇÃO DE COMPRA VIA TELEGRAM (134ª) — núcleo PURO e testável.
// ============================================================================
//
// FLUXO: o usuário usa "Responder" numa notificação de leilão enviada pelo
// bot e escreve "Comprado". O webhook identifica a notificação pelo marcador
// `notifyState/tgmsg_{chatId}_{messageId}` (gravado NO ENVIO com o payload
// CONGELADO do personagem — funciona mesmo com o leilão já encerrado ou fora
// da lista), conduz uma conversa curta (conta → valor pago → confirmação,
// com cancelamento a qualquer momento e expiração automática) e, ao
// confirmar, grava a pendência em `telegramImports/{uid}`. O APLICATIVO
// materializa a importação no próximo login/foco chamando o MESMO
// addCharacterFromBazaar do botão "+" do Painel Bazaar — nenhuma regra de
// negócio é duplicada e a lista pessoal (doc único de autoridade do cliente)
// nunca sofre escrita concorrente do backend.
//
// Tudo aqui é puro (decisões + textos); Firestore/Bot API ficam no webhook.
// ============================================================================

/** Prefixo dos marcadores notificação→personagem (um por mensagem enviada). */
export const PURCHASE_MSG_MARKER_PREFIX = "tgmsg_";
/** Validade do marcador: a compra pode ser respondida até 30 dias depois. */
export const PURCHASE_MSG_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Conversa de importação abandonada expira sozinha (verificado na próxima mensagem). */
export const PENDING_IMPORT_TTL_MS = 15 * 60 * 1000;
/** Mesmo limite do formulário "+" do app (conta ≤ 40 caracteres). */
export const PURCHASE_ACCOUNT_MAX_LENGTH = 40;

/** Id determinístico do marcador: lookup por GET direto, sem query/índice. */
export function purchaseMsgMarkerId(chatId: string, messageId: number): string {
  return `${PURCHASE_MSG_MARKER_PREFIX}${String(chatId || "").trim()}_${Math.floor(Number(messageId) || 0)}`;
}

/**
 * Payload CONGELADO no envio da notificação — exatamente o que a mensagem
 * exibiu. `itemsValueRc` é informativo (o app recalcula na materialização
 * com as fontes locais; este fica de registro/resumo da conversa).
 */
export interface TelegramPurchasePayload {
  origin: "quest" | "item";
  auctionId: string;
  name: string;
  level: number;
  vocation: string;
  server: string;
  soulwarCompleted: boolean | null;
  sanguineCompleted: boolean | null;
  cryptCompleted: boolean | null;
  itemsValueRc: number | null;
}

function questStateFrom(value: unknown): boolean | null {
  return value === true ? true : value === false ? false : null;
}

/** Sanitiza o payload lido do marcador (doc externo = sempre validar). */
export function purchasePayloadFromDoc(raw: unknown): TelegramPurchasePayload | null {
  const data = asRecord(raw);
  const name = String(data.name || "").trim();
  const auctionId = String(data.auctionId || "").trim();
  if (!name || !auctionId) return null;
  const rc = Number(data.itemsValueRc);
  return {
    origin: data.origin === "item" ? "item" : "quest",
    auctionId,
    name,
    level: Math.max(0, Math.floor(Number(data.level) || 0)),
    vocation: String(data.vocation || "").trim(),
    server: String(data.server || "").trim(),
    soulwarCompleted: questStateFrom(data.soulwarCompleted),
    sanguineCompleted: questStateFrom(data.sanguineCompleted),
    cryptCompleted: questStateFrom(data.cryptCompleted),
    itemsValueRc: Number.isFinite(rc) && rc >= 0 ? Math.floor(rc) : null,
  };
}

/**
 * Id do leilão a partir das URLs dos botões da mensagem respondida —
 * MESMA extração do app (último segmento numérico do caminho, ex.:
 * https://rubinot.com.br/bazaar/12345). Fallback para notificações antigas.
 */
export function extractAuctionIdFromUrls(urls: string[]): string {
  for (const raw of urls || []) {
    const clean = String(raw || "").split("#")[0].split("?")[0];
    if (!/rubinot\./i.test(clean)) continue; // só URLs do Bazaar
    const segments = clean.split("/").map(part => part.trim()).filter(Boolean);
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      if (/^\d+$/.test(segments[index])) return segments[index];
    }
  }
  return "";
}

// ── Reconhecimento de texto (gatilho e etapas) ──────────────────────────────

/** "Comprado" (com ou sem /) dispara a importação — caixa-insensível. */
export function isPurchaseTriggerText(text: string): boolean {
  return /^\/?comprado\s*$/i.test(String(text || "").trim());
}

export function isCancelText(text: string): boolean {
  return /^\/?(cancelar|cancel|n[aã]o)\s*$/i.test(String(text || "").trim());
}

export function isConfirmText(text: string): boolean {
  return /^\/?(sim|confirmar|confirmo|ok)\s*$/i.test(String(text || "").trim());
}

/**
 * Valor pago em RC — MESMAS regras do formulário "+" do app
 * (getBazaarInlinePurchaseValidationError): somente dígitos, inteiro seguro
 * ≥ 0. Tolera separadores de milhar na digitação ("15.000" → 15000).
 * SEM TETO ARTIFICIAL: qualquer valor até o limite de inteiro seguro do JS
 * (9.007.199.254.740.991) é aceito — compras milionárias/bilionárias em RC
 * passam normalmente, idêntico ao que o app aceita no formulário "+".
 */
export function parsePaidValueText(text: string): number | null {
  const digits = String(text || "").trim().replace(/[.,\s]/g, "");
  if (!digits || !/^\d+$/.test(digits)) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// 140ª: resolveAccountChoice (número/nome digitado) foi REMOVIDA — a conta
// agora é escolhida exclusivamente pelos botões do prompt.

/** Espelho EXATO do dedupe por nome do app (normalizeBazaarCharacterNameForCompare). */
export function purchaseNameKey(name: string): string {
  return String(name || "").trim().toLowerCase();
}

// ── Estado da conversa (campo `pendingImport` em telegramLinks/{uid}) ───────

export interface PendingTelegramImport {
  stage: "account" | "value" | "confirm";
  payload: TelegramPurchasePayload;
  /** Id do marcador tgmsg que originou a conversa ("" = fallback sem marcador). */
  markerDocId: string;
  /** Contas já cadastradas na lista pessoal (apresentadas numeradas). */
  accounts: string[];
  account: string;
  valueRc: number;
  createdAtMs: number;
  expiresAtMs: number;
  /**
   * message_id do ÚLTIMO prompt com botões enviado nesta conversa (136ª).
   * Cliques em botões de mensagens com id DIFERENTE são recusados como
   * "botões antigos" — protege contra prompts obsoletos de conversas
   * anteriores. 0 = sem amarração (prompt enviado sem captura de id ou
   * estado gravado por versão anterior) → só a validação de etapa se aplica.
   */
  promptMessageId: number;
}

/** Lê/valida o estado persistido; expirado ou corrompido = inexistente. */
export function readPendingImport(raw: unknown, nowMs: number): { pending: PendingTelegramImport | null; expired: boolean } {
  const data = asRecord(raw);
  const payload = purchasePayloadFromDoc(data.payload);
  const stage = String(data.stage || "");
  if (!payload || (stage !== "account" && stage !== "value" && stage !== "confirm")) {
    return { pending: null, expired: false };
  }
  const expiresAtMs = Number(data.expiresAtMs || 0);
  if (!Number.isFinite(expiresAtMs) || nowMs >= expiresAtMs) return { pending: null, expired: true };
  return {
    pending: {
      stage,
      payload,
      markerDocId: String(data.markerDocId || ""),
      accounts: Array.isArray(data.accounts) ? (data.accounts as unknown[]).map(item => String(item || "")).filter(Boolean).slice(0, 50) : [],
      account: String(data.account || ""),
      valueRc: Math.max(0, Math.floor(Number(data.valueRc) || 0)),
      createdAtMs: Number(data.createdAtMs || 0),
      expiresAtMs,
      // Tolerante a estados gravados antes da 136ª (campo ausente → 0).
      promptMessageId: Math.max(0, Math.floor(Number(data.promptMessageId) || 0)),
    },
    expired: false,
  };
}

export function beginPendingImport(params: {
  payload: TelegramPurchasePayload;
  markerDocId: string;
  accounts: string[];
  nowMs: number;
}): PendingTelegramImport {
  return {
    stage: "account",
    payload: params.payload,
    markerDocId: String(params.markerDocId || ""),
    accounts: (params.accounts || []).slice(0, 50),
    account: "",
    valueRc: 0,
    createdAtMs: params.nowMs,
    expiresAtMs: params.nowMs + PENDING_IMPORT_TTL_MS,
    promptMessageId: 0,
  };
}

/** Resultado puro de UM passo da conversa — o webhook só executa a decisão. */
export type PendingImportStep =
  | { action: "cancelled"; reply: string }
  | { action: "retry"; reply: string }
  | { action: "advance"; pending: PendingTelegramImport; reply: string }
  | { action: "confirmed"; account: string; valueRc: number; reply: string };

/**
 * Avança a conversa com a mensagem recebida. NUNCA grava nada — devolve a
 * decisão (novo estado/registro/cancelamento) e o texto de resposta.
 */
export function advancePendingImport(pending: PendingTelegramImport, text: string): PendingImportStep {
  if (isCancelText(text)) {
    return { action: "cancelled", reply: purchaseCancelledMessage() };
  }
  if (pending.stage === "account") {
    // 140ª: conta SÓ por botão — qualquer texto (exceto Cancelar, tratado
    // acima) reorienta aos botões do prompt. O vínculo e-mail↔conta não
    // muda: as opções continuam vindo da lista pessoal do usuário.
    return { action: "retry", reply: purchaseAccountButtonsOnlyMessage() };
  }
  if (pending.stage === "value") {
    const value = parsePaidValueText(text);
    if (value === null) return { action: "retry", reply: purchaseValueRetryMessage() };
    const next: PendingTelegramImport = { ...pending, stage: "confirm", valueRc: value };
    return { action: "advance", pending: next, reply: purchaseSummaryMessage(next) };
  }
  // stage === "confirm"
  if (isConfirmText(text)) {
    return { action: "confirmed", account: pending.account, valueRc: pending.valueRc, reply: purchaseDoneMessage(pending.payload.name) };
  }
  return { action: "retry", reply: purchaseConfirmRetryMessage() };
}

// ── Passo da conversa via CLIQUE EM BOTÃO (136ª — decisão pura) ─────────────

/** Resultado de um clique: os mesmos desfechos do texto + "stale" (botão
 *  antigo/fora de etapa — respondido só no toast, sem poluir o chat). */
export type PurchaseCallbackStep =
  | PendingImportStep
  | { action: "stale"; notice: string };

/**
 * Aplica um clique de botão à conversa. NUNCA grava nada. Regras:
 *   • a ação precisa corresponder à ETAPA atual (conta em "account",
 *     confirmar em "confirm"); cancelar vale em qualquer etapa;
 *   • quando o estado tem `promptMessageId`, o clique precisa vir DA
 *     mensagem desse prompt — botões de prompts anteriores são "stale";
 *   • índice de conta fora da lista congelada → "stale" (nunca inventa).
 * Os desfechos reaproveitam EXATAMENTE os textos/transições do fluxo por
 * texto — um único comportamento, duas formas de entrada.
 */
export function applyPurchaseCallback(
  pending: PendingTelegramImport,
  action: PurchaseCallbackAction,
  clickedMessageId: number,
): PurchaseCallbackStep {
  const staleNotice = "Botões antigos — use a mensagem mais recente da conversa.";
  if (action.kind === "buy") {
    // "Comprado" não opera conversa aberta — o chamador trata como novo início.
    return { action: "stale", notice: staleNotice };
  }
  if (action.kind === "cancel") {
    // Cancelar é aceito de QUALQUER prompt da conversa (mesmo um antigo):
    // desistir nunca deve ser burocrático, e cancelar é sempre seguro.
    return { action: "cancelled", reply: purchaseCancelledMessage() };
  }
  const tied = pending.promptMessageId > 0;
  if (tied && Math.floor(Number(clickedMessageId) || 0) !== pending.promptMessageId) {
    return { action: "stale", notice: staleNotice };
  }
  if (action.kind === "account") {
    if (pending.stage !== "account") return { action: "stale", notice: staleNotice };
    const account = pending.accounts[action.index];
    if (!account) return { action: "stale", notice: staleNotice };
    const next: PendingTelegramImport = { ...pending, stage: "value", account };
    return { action: "advance", pending: next, reply: purchaseValueMessage(account) };
  }
  // action.kind === "confirm"
  if (pending.stage !== "confirm") return { action: "stale", notice: staleNotice };
  return { action: "confirmed", account: pending.account, valueRc: pending.valueRc, reply: purchaseDoneMessage(pending.payload.name) };
}

// ── Pendência gravada em `telegramImports/{uid}` (consumida pelo app) ───────

export interface TelegramImportEntry {
  /** Id único da solicitação (dedupe no consumo do app). */
  requestId: string;
  origin: "quest" | "item";
  auctionId: string;
  name: string;
  level: number;
  vocation: string;
  server: string;
  soulwarCompleted: boolean | null;
  sanguineCompleted: boolean | null;
  cryptCompleted: boolean | null;
  /** RC exibido na notificação (informativo — o app recalcula localmente). */
  itemsValueRc: number | null;
  account: string;
  valorPago: number;
  requestedAtMs: number;
}

export function buildImportEntry(params: {
  pending: PendingTelegramImport;
  account: string;
  valueRc: number;
  nowMs: number;
}): TelegramImportEntry {
  const { payload } = params.pending;
  return {
    requestId: params.pending.markerDocId || `tgimport_${payload.auctionId}_${params.nowMs}`,
    origin: payload.origin,
    auctionId: payload.auctionId,
    name: payload.name,
    level: payload.level,
    vocation: payload.vocation,
    server: payload.server,
    soulwarCompleted: payload.soulwarCompleted,
    sanguineCompleted: payload.sanguineCompleted,
    cryptCompleted: payload.cryptCompleted,
    itemsValueRc: payload.itemsValueRc,
    account: params.account,
    valorPago: params.valueRc,
    requestedAtMs: params.nowMs,
  };
}

// ── Textos da conversa (fonte única, testável) ──────────────────────────────

function purchaseHeader(payload: TelegramPurchasePayload): string {
  const level = payload.level > 0 ? ` (Lv ${payload.level}${payload.vocation ? ` ${escapeTelegramHtml(payload.vocation)}` : ""})` : "";
  return `🛒 <b>Importar compra:</b> ${escapeTelegramHtml(payload.name)}${level} — ${escapeTelegramHtml(payload.server || "—")}`;
}

// 140ª: a seleção de conta é EXCLUSIVAMENTE por botões — sem lista numerada
// nem instrução de digitar. A mensagem só orienta o toque; quem digitar
// nesta etapa recebe purchaseAccountButtonsOnlyMessage (Cancelar por texto
// continua aceito em qualquer etapa).
export function purchaseAccountsMessage(payload: TelegramPurchasePayload, _accounts: string[]): string {
  return [
    purchaseHeader(payload),
    "",
    "<b>Conta da compra?</b> Toque em uma das opções abaixo.",
    "",
    "Para desistir, toque em ❌ ou envie <b>Cancelar</b>.",
  ].join("\n");
}

/** Sem contas cadastradas: a importação não abre (nada de digitar e-mail). */
export function purchaseNoAccountsMessage(): string {
  return [
    "⚠️ <b>Nenhuma conta disponível para seleção.</b>",
    "Cadastre o personagem pelo botão \"+\" da coluna Comprado, no Painel Bazaar do app.",
  ].join("\n");
}

/** Texto digitado na etapa de conta (exceto Cancelar): reorienta aos botões. */
export function purchaseAccountButtonsOnlyMessage(): string {
  return "Toque em um dos botões acima para escolher a conta — ou envie <b>Cancelar</b> para desistir.";
}

// ── Teclados inline da conversa (136ª) ──────────────────────────────────────
// Os botões NUNCA carregam dados — só ações do protocolo (ver topo do
// arquivo). Desde a 140ª a CONTA é escolhida só por botão; por texto seguem
// valendo apenas o valor pago (entrada livre), Sim e Cancelar.

/** Rótulo de botão: o Telegram trunca sozinho, mas cortamos defensivamente. */
function buttonLabel(text: string, max = 48): string {
  const clean = String(text || "").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Prompt de contas: um botão por conta cadastrada + cancelar. */
export function purchaseAccountsKeyboard(accounts: string[]): TelegramInlineKeyboard {
  const rows: TelegramInlineButton[][] = (accounts || [])
    .slice(0, 50)
    .map((account, index) => [{
      text: `💼 ${buttonLabel(account)}`,
      callback_data: `${PURCHASE_CB_ACCOUNT_PREFIX}${index}`,
    }]);
  rows.push([{ text: "❌ Cancelar", callback_data: PURCHASE_CB_CANCEL }]);
  return { inline_keyboard: rows };
}

/** Prompt do valor pago (entrada é texto por necessidade — valor livre). */
export function purchaseValueKeyboard(): TelegramInlineKeyboard {
  return { inline_keyboard: [[{ text: "❌ Cancelar", callback_data: PURCHASE_CB_CANCEL }]] };
}

/** Resumo: confirmar/cancelar com um toque. */
export function purchaseConfirmKeyboard(): TelegramInlineKeyboard {
  return {
    inline_keyboard: [[
      { text: "✅ Confirmar", callback_data: PURCHASE_CB_CONFIRM },
      { text: "❌ Cancelar", callback_data: PURCHASE_CB_CANCEL },
    ]],
  };
}

/** Teclado do prompt adequado à ETAPA do estado (fonte única p/ o webhook). */
export function purchaseStageKeyboard(stage: PendingTelegramImport["stage"], accounts: string[]): TelegramInlineKeyboard {
  if (stage === "account") return purchaseAccountsKeyboard(accounts);
  if (stage === "confirm") return purchaseConfirmKeyboard();
  return purchaseValueKeyboard();
}

export function purchaseValueMessage(account: string): string {
  return [
    `Conta: <b>${escapeTelegramHtml(account)}</b> ✅`,
    "",
    "Qual foi o <b>valor pago em RC</b>? Responda apenas com números (ex.: 15000 ou 2.500.000).",
  ].join("\n");
}

export function purchaseValueRetryMessage(): string {
  return "⚠️ Valor inválido. Envie apenas números (ex.: 15000 ou 2.500.000) — ou <b>Cancelar</b>.";
}

export function purchaseSummaryMessage(pending: PendingTelegramImport): string {
  const { payload } = pending;
  const lines = [
    "📋 <b>Confirme a importação:</b>",
    "",
    `<b>Personagem:</b> ${escapeTelegramHtml(payload.name)}`,
    `<b>Level:</b> ${payload.level > 0 ? payload.level : "—"}`,
    `<b>Vocação:</b> ${escapeTelegramHtml(payload.vocation || "—")}`,
    `<b>Servidor:</b> ${escapeTelegramHtml(payload.server || "—")}`,
    `<b>Conta:</b> ${escapeTelegramHtml(pending.account)}`,
    `<b>Valor pago:</b> ${pending.valueRc.toLocaleString("de-DE")} RC`,
  ];
  if (payload.itemsValueRc !== null) {
    lines.push(`<b>Valor dos Itens:</b> ${escapeTelegramHtml(formatRcLabel(payload.itemsValueRc))}`);
  }
  lines.push("", "Toque em <b>✅ Confirmar</b> ou <b>❌ Cancelar</b> — responder <b>Sim</b>/<b>Cancelar</b> também vale.");
  return lines.join("\n");
}

export function purchaseConfirmRetryMessage(): string {
  return "Responda <b>Sim</b> para confirmar ou <b>Cancelar</b> para desistir.";
}

export function purchaseDoneMessage(name: string): string {
  return [
    "✅ <b>Compra registrada.</b>",
    `<b>${escapeTelegramHtml(name)}</b> está adicionado na sua lista do aplicativo <b>Chernobyl PT</b>.`,
  ].join("\n");
}

/**
 * Falha REAL na gravação da fila (auditoria): NUNCA confirmar uma importação
 * que não foi persistida. A conversa permanece aberta (o estado pendente só
 * é removido no mesmo batch da gravação) — basta responder Sim de novo.
 */
export function purchaseSaveFailedMessage(): string {
  return [
    "⚠️ <b>Falha ao registrar — nada foi gravado.</b>",
    "Responda <b>Sim</b> para tentar novamente ou <b>Cancelar</b> para desistir.",
  ].join("\n");
}

export function purchaseCancelledMessage(): string {
  return "❌ Importação cancelada. Nada foi registrado.";
}

// ============================================================================
// NOTIFICAÇÃO ANTECIPADA "30 SEGUNDOS ANTES" (140ª) — decisão pura.
// ============================================================================
// Opt-in por usuário (userNotificationPrefs.telegramFinal30). O watcher
// (1×/min) planeja no tick os grupos cujo INSTANTE DE ENVIO (fim − 35s) cai
// na janela do próprio tick e aguarda até o instante exato antes de enviar.
// AGRUPAMENTO: por usuário + horário de fim — N leilões do mesmo usuário
// terminando no MESMO horário geram UMA única mensagem.
// DEDUPE: marcador `bazaar_ending_final30_{fim}_{uid}` reivindicado com
// create() ANTES da espera — reexecuções/instâncias paralelas perdem o
// claim e desistem. O prefixo começa com `bazaar_ending_`, então a limpeza
// por rotação existente (bazaarListCleanup) já o varre sem mudança alguma.

/** Antecedência REAL do envio: 35s antes do fim (mensagem fala em 30s). */
export const FINAL_COUNTDOWN_LEAD_MS = 35_000;
/** Texto EXATO exigido. */
export const FINAL_COUNTDOWN_MESSAGE = "⚠️ Faltam 30 segundos para o Bid! ⚠️";
/** Tolerância p/ tick atrasado: envia mesmo um pouco após T−35s. */
export const FINAL_COUNTDOWN_GRACE_MS = 5_000;

export function finalCountdownMarkerId(auctionEndMs: number, uid: string): string {
  return `bazaar_ending_final30_${Math.floor(Number(auctionEndMs) || 0)}_${String(uid || "").trim()}`;
}

export interface FinalCountdownCandidate {
  uid: string;
  chatId: string;
  /** Fim do leilão em ms (já normalizado). */
  auctionEndMs: number;
}

export interface FinalCountdownPlan {
  uid: string;
  chatId: string;
  auctionEndMs: number;
  /** Instante ideal do envio (fim − 35s), nunca antes de nowMs. */
  sendAtMs: number;
  markerId: string;
}

/**
 * Agrupa e filtra os candidatos do tick. Regras:
 *   • grupo = uid + fim exato (vários leilões no mesmo horário ⇒ 1 plano);
 *   • entra no tick o grupo cujo envio (fim − 35s) cai em
 *     [nowMs − graça, nowMs + windowMs) — atraso pequeno ainda envia, e o
 *     que fica fora pertence a um tick futuro;
 *   • leilão já encerrado nunca gera plano;
 *   • saída ordenada pelo instante de envio (as esperas são sequenciais).
 */
export function planFinalCountdownAlerts(input: {
  nowMs: number;
  windowMs: number;
  candidates: FinalCountdownCandidate[];
}): FinalCountdownPlan[] {
  const groups = new Map<string, FinalCountdownPlan>();
  (input.candidates || []).forEach(candidate => {
    const uid = String(candidate.uid || "").trim();
    const chatId = String(candidate.chatId || "").trim();
    const endMs = Math.floor(Number(candidate.auctionEndMs) || 0);
    if (!uid || !chatId || endMs <= input.nowMs) return;
    const idealSendMs = endMs - FINAL_COUNTDOWN_LEAD_MS;
    if (idealSendMs < input.nowMs - FINAL_COUNTDOWN_GRACE_MS) return; // tarde demais
    if (idealSendMs >= input.nowMs + input.windowMs) return;          // tick futuro
    const markerId = finalCountdownMarkerId(endMs, uid);
    if (groups.has(markerId)) return; // mesmo usuário + mesmo horário ⇒ 1 mensagem
    groups.set(markerId, {
      uid,
      chatId,
      auctionEndMs: endMs,
      sendAtMs: Math.max(idealSendMs, input.nowMs),
      markerId,
    });
  });
  return Array.from(groups.values()).sort((a, b) => a.sendAtMs - b.sendAtMs);
}

// ============================================================================
// COMANDO /bids (137ª) — lista dos leilões com "Tenho Interesse" do usuário.
// ============================================================================
// Decisão/formatção puras; o webhook só lê os docs (os MESMOS do watcher:
// agregado de interesses × lista oficial × espelho de itens × valores do
// próprio usuário × cotações globais) e envia o resultado.

/** Limite real do sendMessage é 4096 chars; folga para nunca estourar. */
export const BIDS_MESSAGE_CHAR_LIMIT = 3800;

/**
 * Seleciona os personagens de QUESTS do /bids (141ª) — decisão PURA.
 *
 * Regras (nesta ordem, todas obrigatórias):
 *   1. INTERESSE DO PRÓPRIO uid, casado por ID EXATO de leilão. O ID é a
 *      identidade do leilão no Bazaar: uma repostagem do MESMO personagem
 *      gera ID novo e NUNCA herda o interesse do ID antigo — por isso o
 *      cruzamento dispensa o antigo gate de igualdade de versão
 *      (`bazaarVersion` × `bazaar/current.version`), que fazia o comando
 *      IGNORAR interesses legítimos sempre que o agregado dessincronizava
 *      (ex.: clique vindo de um app com lista local defasada) e só se
 *      recuperar na publicação seguinte da lista.
 *   2. O personagem precisa estar na LISTA OFICIAL VIGENTE (`characters`) —
 *      interesse órfão de uma versão anterior não encontra o ID e some
 *      naturalmente; nada de versão antiga é apresentado como atual.
 *   3. Encerramento REAL no futuro: `auctionEndTs` é epoch ABSOLUTO (s ou
 *      ms, normalizado) — a comparação com `nowMs` independe de fuso (o
 *      fuso só entra na FORMATAÇÃO do horário, nunca no corte). Sem
 *      encerramento confirmável (ausente/0/inválido) a linha NÃO entra:
 *      melhor omitir do que apresentar dado desatualizado como atual.
 */
export function selectBidsQuestCharacters(input: {
  characters: unknown[];
  byAuction: unknown;
  uid: string;
  nowMs: number;
}): WatchCharacter[] {
  const uid = String(input.uid || "").trim();
  if (!uid || !Array.isArray(input.characters)) return [];
  const byAuction = interestedUidsFromByAuction(input.byAuction);
  const myAuctionIds = new Set<string>();
  Object.entries(byAuction).forEach(([auctionId, uids]) => {
    if (uids.includes(uid)) myAuctionIds.add(auctionId);
  });
  if (myAuctionIds.size === 0) return [];
  return input.characters
    .map(toWatchCharacter)
    .filter(character => character.id
      && myAuctionIds.has(character.id)
      && normalizeEndingMs(character.auctionEndTs) > input.nowMs);
}

export interface BidsEntry {
  auctionId: string;
  name: string;
  level: number;
  vocation: string;
  server: string;
  auctionEndMs: number;
  /** RC do PRÓPRIO usuário (personalizado → fallback) — null = "—". */
  itemsValueRc: number | null;
  questStates: QuestStates;
  /** Link do leilão no Bazaar (139ª) — o nome vira âncora quando válido. */
  url?: string;
}

/**
 * URL do leilão para a lista do /bids (139ª): usa a URL embutida na fonte
 * (lista oficial/espelho — a MESMA do botão das notificações); sem URL
 * válida, reconstrói pelo ID numérico no padrão oficial do Bazaar. "" = sem
 * link (nome fica texto puro — nunca inventa destino).
 */
export function bidsAuctionUrl(entry: { auctionId: string; url?: string }): string {
  const url = String(entry.url || "").trim();
  if (/^https:\/\//i.test(url)) return url;
  const id = String(entry.auctionId || "").trim();
  return /^\d+$/.test(id) ? `https://rubinot.com.br/bazaar/${id}` : "";
}

/** Vocação resumida (EK/RP/ED/MS…); desconhecida = texto original. */
export function abbreviateVocation(vocation: string): string {
  const key = String(vocation || "").replace(/\s+/g, " ").trim().toLowerCase();
  const map: Record<string, string> = {
    "elite knight": "EK", "knight": "EK",
    "royal paladin": "RP", "paladin": "RP",
    "elder druid": "ED", "druid": "ED",
    "master sorcerer": "MS", "sorcerer": "MS",
    "exalted monk": "EM", "monk": "EM",
  };
  return map[key] || String(vocation || "").trim() || "—";
}

export function bidsEmptyMessage(): string {
  return [
    "📋 <b>Seus próximos Bids</b>",
    "",
    "Você não tem nenhum leilão com <b>Tenho Interesse</b> no momento.",
    "Marque personagens no Painel Bazaar e consulte novamente com /bids.",
  ].join("\n");
}

export function bidsLinkRequiredMessage(): string {
  return [
    "⚠️ <b>Chat não vinculado.</b>",
    "Vincule pelo app em <b>Configurar Notificações → Vincular Telegram</b> e envie /bids novamente.",
  ].join("\n");
}

/**
 * Monta a(s) mensagem(ns) do /bids:
 *   • ordena pelo ENCERRAMENTO (mais cedo primeiro) — objetivo principal;
 *   • leilões já encerrados ficam de fora (nunca exibir histórico);
 *   • bloco compacto por personagem com o horário em DESTAQUE;
 *   • o ID do Bazaar aparece SÓ quando o mesmo nome tem mais de um leilão
 *     na lista (identificação sem poluir o layout);
 *   • divide em várias mensagens respeitando o limite do Telegram, sem
 *     perder personagens (numeração contínua entre as partes).
 */
export function buildBidsMessages(entries: BidsEntry[], offsetMinutes: number, nowMs: number): string[] {
  const alive = (entries || [])
    .filter(entry => entry && entry.auctionEndMs > nowMs)
    .sort((a, b) => a.auctionEndMs - b.auctionEndMs);
  if (alive.length === 0) return [bidsEmptyMessage()];

  // Nomes repetidos (MESMO personagem em leilões diferentes/IDs distintos):
  // só nesses casos o ID entra no bloco.
  const nameCounts = new Map<string, number>();
  alive.forEach(entry => {
    const key = purchaseNameKey(entry.name);
    nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  });

  const blocks = alive.map((entry, index) => {
    const showId = (nameCounts.get(purchaseNameKey(entry.name)) || 0) > 1 && entry.auctionId;
    const level = Number.isFinite(entry.level) && entry.level > 0 ? entry.level : "—";
    // 139ª — nome como LINK para o leilão exato (ID específico, não busca
    // por nome). O atributo href dispensa escape de URL além das aspas; a
    // prévia de link já é desativada no envio (link_preview_options).
    const auctionUrl = bidsAuctionUrl(entry);
    const nameLabel = escapeTelegramHtml(entry.name || "—");
    const nameHtml = auctionUrl ? `<a href="${auctionUrl}">${nameLabel}</a>` : nameLabel;
    return [
      `<b>${index + 1}. ${nameHtml}</b>${showId ? ` <i>(ID ${escapeTelegramHtml(entry.auctionId)})</i>` : ""}`,
      `🌍 ${escapeTelegramHtml(entry.server || "—")} · Lv ${level} · ${escapeTelegramHtml(abbreviateVocation(entry.vocation))}`,
      `⏰ <b>Encerra: ${formatEndingDayMonth(entry.auctionEndMs, offsetMinutes)} às ${formatEndingHourMinute(entry.auctionEndMs, offsetMinutes)}</b>`,
      `💰 Itens: ${escapeTelegramHtml(formatRcLabel(entry.itemsValueRc))}`,
      `📜 ${formatQuestStatesLine(entry.questStates)}`,
    ].join("\n");
  });

  const firstHeader = `📋 <b>Seus próximos Bids</b> — ${alive.length} ${alive.length === 1 ? "leilão acompanhado" : "leilões acompanhados"}`;
  const nextHeader = "📋 <b>Seus próximos Bids</b> (continuação)";
  const messages: string[] = [];
  let current = firstHeader;
  blocks.forEach(block => {
    const candidate = `${current}\n\n${block}`;
    if (candidate.length > BIDS_MESSAGE_CHAR_LIMIT && current.length > nextHeader.length) {
      messages.push(current);
      current = `${nextHeader}\n\n${block}`;
    } else {
      current = candidate;
    }
  });
  messages.push(current);
  return messages;
}

export function purchaseExpiredMessage(): string {
  return "⌛ A importação anterior expirou. Toque em <b>🛒 Comprado</b> na notificação para recomeçar.";
}

export function purchaseLinkRequiredMessage(): string {
  return [
    "⚠️ <b>Chat não vinculado.</b>",
    "Vincule pelo app em <b>Configurar Notificações → Vincular Telegram</b> e tente novamente.",
  ].join("\n");
}

export function purchaseReplyRequiredMessage(): string {
  return "Para registrar uma compra, toque em <b>🛒 Comprado</b> na notificação do personagem — ou use <b>Responder</b> nela e escreva <b>Comprado</b>.";
}

export function purchaseNotFoundMessage(): string {
  return [
    "⚠️ <b>Leilão não identificado</b> — a notificação é antiga e os dados não estão mais disponíveis.",
    "Adicione o personagem pelo botão \"+\" da coluna Comprado, no Painel Bazaar.",
  ].join("\n");
}

export function purchaseAlreadyImportedMessage(name: string): string {
  return `✅ A compra de <b>${escapeTelegramHtml(name)}</b> já foi registrada — nada foi duplicado.`;
}

export function purchaseAlreadyInListMessage(name: string): string {
  return `ℹ️ <b>${escapeTelegramHtml(name)}</b> já está na sua lista pessoal — nada a importar.`;
}
