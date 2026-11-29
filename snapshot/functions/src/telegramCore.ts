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

export interface TelegramInlineKeyboard {
  inline_keyboard: { text: string; url: string }[][];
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
  const rows: { text: string; url: string }[][] = [];
  if (isHttpsUrl(input.auctionUrl)) {
    rows.push([{ text: "⚔️ ABRIR PERSONAGEM NO BAZAAR", url: String(input.auctionUrl).trim() }]);
  }
  if (isHttpsUrl(input.appUrl)) {
    rows.push([{ text: "📊 Abrir Chernobyl PT", url: String(input.appUrl).trim() }]);
  }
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
  kind: "start" | "stop" | "other" | "none";
  chatId: string;
  startPayload: string;
  username: string;
  firstName: string;
  text: string;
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
export function parseTelegramUpdate(update: unknown): ParsedTelegramCommand {
  const root = asRecord(update);
  // `message` cobre /start e /stop; `edited_message` é ignorado de propósito
  // (editar um comando antigo não deve re-executá-lo).
  const message = asRecord(root.message);
  const chat = asRecord(message.chat);
  const from = asRecord(message.from);
  const chatId = chat.id !== undefined && chat.id !== null ? String(chat.id) : "";
  const none: ParsedTelegramCommand = { kind: "none", chatId: "", startPayload: "", username: "", firstName: "", text: "" };
  if (!chatId) return none;
  if (String(chat.type || "") !== "private") return none;
  const text = String(message.text || "").trim();
  const base: Omit<ParsedTelegramCommand, "kind"> = {
    chatId,
    startPayload: "",
    username: String(from.username || ""),
    firstName: String(from.first_name || ""),
    text,
  };
  if (!text) return { ...base, kind: "other" };
  // Comandos aceitam o sufixo @NomeDoBot (padrão do Telegram).
  const startMatch = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/i);
  if (startMatch) return { ...base, kind: "start", startPayload: String(startMatch[1] || "") };
  if (/^\/stop(?:@\w+)?\s*$/i.test(text)) return { ...base, kind: "stop" };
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

export function linkSuccessMessage(firstName: string): string {
  const who = String(firstName || "").trim();
  return [
    `✅ <b>Conta vinculada${who ? `, ${escapeTelegramHtml(who)}` : ""}!</b>`,
    "",
    "Você vai receber aqui os alertas de encerramento dos leilões marcados com <b>Tenho Interesse</b> no Painel Bazaar do Chernobyl PT.",
    "",
    "A antecedência do aviso é a mesma configurada no painel (\u201CNotificar com X min\u201D).",
    "Para parar de receber e desfazer o vínculo, envie /stop a qualquer momento.",
  ].join("\n");
}

export function linkInvalidMessage(reason: "missing" | "expired" | "invalid"): string {
  const motivo = reason === "expired"
    ? "Este código de vinculação <b>expirou</b>."
    : "Este código de vinculação é <b>inválido ou já foi utilizado</b>.";
  return [
    `⚠️ ${motivo}`,
    "",
    "Abra o Chernobyl PT → <b>Configurar Notificações</b> → <b>Vincular Telegram</b> para gerar um novo código (validade de 10 minutos).",
  ].join("\n");
}

export function startWithoutCodeMessage(): string {
  return [
    "👋 <b>Chernobyl PT</b>",
    "",
    "Para vincular sua conta e receber os alertas de leilão, abra o Chernobyl PT → <b>Configurar Notificações</b> → <b>Vincular Telegram</b> e toque no link gerado.",
  ].join("\n");
}

export function stopDoneMessage(removedCount: number): string {
  return removedCount > 0
    ? "🔕 <b>Vínculo desfeito.</b> Você não receberá mais alertas do Chernobyl PT neste chat. Para religar, vincule novamente pelo aplicativo."
    : "Este chat não possui vínculo ativo com o Chernobyl PT. Nada foi alterado.";
}

export function unknownCommandMessage(): string {
  return [
    "🤖 Comandos disponíveis:",
    "/stop — desfazer o vínculo e parar os alertas.",
    "",
    "A vinculação é feita pelo aplicativo: Configurar Notificações → Vincular Telegram.",
  ].join("\n");
}
