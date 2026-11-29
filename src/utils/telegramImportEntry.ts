// ============================================================================
// ENTRADAS DA FILA DO TELEGRAM — núcleo PURO do lado cliente (134ª/auditoria)
// ============================================================================
//
// O webhook do bot grava em `telegramImports/{uid}.pending[]` cada compra
// confirmada na conversa "Responder → Comprado" (buildImportEntry, nas
// functions). Este módulo é o ESPELHO de leitura no app: valida/normaliza
// cada entrada bruta e monta a BASE do payload que vai para o MESMO
// addCharacterFromBazaar do botão "+" do Painel Bazaar.
//
// É deliberadamente livre de dependências (sem Firebase, sem React): o
// harness tools/telegram-import-tests/client-sync.test.mjs transpila este
// arquivo e faz o ROUND-TRIP completo contra o código compilado das
// functions (entrada gravada pelo bot → parse do app → payload do "+"),
// garantindo que os dois lados nunca divirjam em silêncio.
//
// REGRAS (idênticas às do fluxo "+"):
//   • validação ESTRUTURAL mínima aqui (nome/servidor/vocação/level/conta/
//     valor presentes); o resto — conta ≤ 40, inteiro seguro ≥ 0, dedupe por
//     nome, canonização de servidor/vocação — é o próprio
//     addCharacterFromBazaar (fonte única de regra de negócio);
//   • quests preservam true/false/null (true = feita ⇒ indisponível;
//     null = inconclusivo ⇒ padrão "disponível", como o prefill do modal);
//   • entrada corrompida vira `data: null` mas PRESERVA `raw` (para a baixa
//     via arrayRemove) e um nome exibível para o aviso ao usuário.
// ============================================================================

/** Entrada da fila já validada — espelho 1:1 do TelegramImportEntry do bot. */
export interface TelegramImportEntryData {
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
  /** RC congelado na notificação (regra de uso em telegramImportItemsValueRc). */
  itemsValueRc: number | null;
  account: string;
  valorPago: number;
  requestedAtMs: number;
}

export interface ParsedTelegramImportEntry {
  /** Id único da solicitação (dedupe de processamento na sessão). */
  requestId: string;
  /** Objeto BRUTO lido do array — devolvido em arrayRemove na baixa. */
  raw: unknown;
  /** Nome exibível mesmo com a entrada corrompida. */
  name: string;
  /** null = corrompida (nunca importável — sai da fila com aviso). */
  data: TelegramImportEntryData | null;
}

function questStateFrom(value: unknown): boolean | null {
  return value === true ? true : value === false ? false : null;
}

/** Normaliza o array `pending` lido do doc da fila (fonte externa ⇒ validar tudo). */
export function parseTelegramImportEntries(rawPending: unknown): ParsedTelegramImportEntry[] {
  const list = Array.isArray(rawPending) ? rawPending : [];
  return list.map((raw, index) => {
    const data = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const name = String(data.name || "").trim();
    const requestId = String(data.requestId || "").trim() || `tgimport_pos_${index}`;
    const level = Math.floor(Number(data.level) || 0);
    const server = String(data.server || "").trim();
    const vocation = String(data.vocation || "").trim();
    const account = String(data.account || "").trim();
    const valorPago = Number(data.valorPago);
    if (!name || !server || !vocation || level <= 0 || !account || !Number.isFinite(valorPago)) {
      return { requestId, raw, name: name || "(entrada inválida)", data: null };
    }
    const rc = Number(data.itemsValueRc);
    return {
      requestId,
      raw,
      name,
      data: {
        requestId,
        origin: data.origin === "item" ? "item" : "quest",
        auctionId: String(data.auctionId || "").trim(),
        name,
        level,
        vocation,
        server,
        soulwarCompleted: questStateFrom(data.soulwarCompleted),
        sanguineCompleted: questStateFrom(data.sanguineCompleted),
        cryptCompleted: questStateFrom(data.cryptCompleted),
        itemsValueRc: Number.isFinite(rc) && rc >= 0 ? Math.floor(rc) : null,
        account,
        valorPago,
        requestedAtMs: Number(data.requestedAtMs || 0),
      },
    };
  });
}

/**
 * BASE do payload do addCharacterFromBazaar (sem o snapshot de itens, que o
 * serviço resolve à parte) — estruturalmente idêntica ao que os formulários
 * "+" das guias Quests e Itens enviam.
 */
export interface TelegramImportPurchaseBase {
  name: string;
  level: number;
  server: string;
  vocation: string;
  account: string;
  valorPago: number;
  soulwarCompleted: boolean | null;
  sanguineCompleted: boolean | null;
  cryptCompleted: boolean | null;
}

export function buildTelegramImportPurchaseBase(data: TelegramImportEntryData): TelegramImportPurchaseBase {
  return {
    name: data.name,
    level: data.level,
    server: data.server,
    vocation: data.vocation,
    account: data.account,
    valorPago: data.valorPago,
    soulwarCompleted: data.soulwarCompleted,
    sanguineCompleted: data.sanguineCompleted,
    cryptCompleted: data.cryptCompleted,
  };
}

/**
 * Valor Itens (RC) efetivo quando a importação TEM snapshot de itens:
 * o RC CONGELADO na notificação (mesmo valor que o usuário viu e confirmou
 * no Telegram); ausente/negativo ⇒ 0 (mesma semântica do "+": campo existe
 * junto do snapshot, 0 = sem cotação no momento).
 */
export function telegramImportItemsValueRc(data: TelegramImportEntryData): number {
  return typeof data.itemsValueRc === "number" && Number.isFinite(data.itemsValueRc) && data.itemsValueRc > 0
    ? Math.floor(data.itemsValueRc)
    : 0;
}
