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

/** Id do documento `notifications` — MESMA convenção do alerta local. */
export function endingNotificationId(auctionId: string, auctionEndMs: number, uid: string): string {
  return `bazaar_ending_${auctionId}_${auctionEndMs}_${uid}`;
}

/**
 * Marcador `notifyState` do canal FCM/doc (um por leilão+fim+usuário).
 * Igual ao id do documento: o prefixo `bazaar_ending_` garante que a limpeza
 * por rotação da lista (bazaarListCleanup) o apague junto.
 */
export function endingDocMarkerId(auctionId: string, auctionEndMs: number, uid: string): string {
  return endingNotificationId(auctionId, auctionEndMs, uid);
}

/**
 * Marcador `notifyState` do canal TELEGRAM — separado do canal FCM/doc para
 * que uma falha em um canal nunca bloqueie o outro. Também começa com
 * `bazaar_ending_` de propósito: a limpeza por prefixo da rotação diária
 * (bazaarListCleanup) remove os dois canais sem precisar de query nova.
 */
export function telegramMarkerId(auctionId: string, auctionEndMs: number, uid: string): string {
  return `bazaar_ending_tg_${auctionId}_${auctionEndMs}_${uid}`;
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
}

export interface WatchUserPrefs {
  /** `bazaarNotifyMinutes` espelhado (null/undefined = nunca sincronizado). */
  notifyMinutes: number | null | undefined;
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

export interface EndingTelegramPlan {
  markerId: string;
  userId: string;
  chatId: string;
  auctionId: string;
  auctionEndMs: number;
  text: string;
  replyMarkup: TelegramInlineKeyboard;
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
 *   • janela: `fim − agora ≤ antecedência` (antecedência do PRÓPRIO usuário,
 *     espelhada em userNotificationPrefs; 0 = desativado; sem doc = padrão 3);
 *   • tipo `bazaar_interest_ending` ligado (default ON);
 *   • canal FCM/doc: pula se o marcador do doc já existe (create-if-absent);
 *   • canal Telegram: exige vínculo + `telegramEnabled` + marcador liberado
 *     (inexistente ou em retry com tentativas sobrando).
 *
 * Interesse removido/leilão fora da lista nunca chegam aqui: o chamador
 * monta `interestedUidsByAuction` a partir do agregado ATUAL a cada tick.
 */
export function planBazaarEndingWork(input: PlanBazaarEndingInput): PlanBazaarEndingResult {
  const notificationPlans: EndingNotificationPlan[] = [];
  const telegramPlans: EndingTelegramPlan[] = [];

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
      const minutes = clampNotifyMinutes(
        prefs && prefs.notifyMinutes !== null && prefs.notifyMinutes !== undefined
          ? prefs.notifyMinutes
          : BAZAAR_NOTIFY_MINUTES_DEFAULT,
      );
      if (minutes <= 0) return; // 0 = desativado (mesma regra do local)
      if (msUntilEnd > minutes * 60 * 1000) return; // fora da janela DESTE usuário
      if (prefs && prefs.bazaarEndingEnabled === false) return; // tipo desligado

      const offset = prefs && Number.isFinite(prefs.timezoneOffsetMinutes)
        ? Number(prefs.timezoneOffsetMinutes)
        : DEFAULT_TIMEZONE_OFFSET_MINUTES;
      const endTimeLabel = formatEndingHourMinute(auctionEndMs, offset);
      const name = String(character?.name || auctionId);
      const server = String(character?.server || "—");
      const url = String(character?.url || "");

      // ── Canal 1: documento `notifications` → listener (app aberto) + FCM ──
      const docMarkerId = endingDocMarkerId(auctionId, auctionEndMs, uid);
      if (!input.existingDocMarkerIds.has(docMarkerId)) {
        notificationPlans.push({
          notificationId: endingNotificationId(auctionId, auctionEndMs, uid),
          markerId: docMarkerId,
          userId: uid,
          type: "bazaar_interest_ending",
          title: formatBazarNotifyTitle(minutes),
          body: `${name} — ${server} — Encerra às ${endTimeLabel}`,
          createdAt: input.nowMs,
          scheduledTime: auctionEndMs,
          auctionId,
          url,
          status: "pending",
        });
      }

      // ── Canal 2: Telegram (independente do canal 1) ───────────────────────
      const chatId = String(input.telegramChatIdByUid[uid] || "").trim();
      if (!chatId) return;
      if (prefs && prefs.telegramEnabled === false) return;
      const tgMarkerId = telegramMarkerId(auctionId, auctionEndMs, uid);
      if (telegramMarkerBlocksSend(input.telegramMarkerStateById[tgMarkerId], input.nowMs)) return;
      const message = buildTelegramEndingMessage({
        name,
        level: Number(character?.level || 0),
        vocation: String(character?.vocation || ""),
        server,
        notifyMinutes: minutes,
        endTimeLabel,
        auctionUrl: url,
        appUrl: input.appUrl,
      });
      telegramPlans.push({
        markerId: tgMarkerId,
        userId: uid,
        chatId,
        auctionId,
        auctionEndMs,
        text: message.text,
        replyMarkup: message.replyMarkup,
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
