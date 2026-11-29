import { doc, setDoc } from "firebase/firestore";
import { db } from "../firebase/config";
import { bazaarCharacterKey } from "../utils/bazaarCharacterKey";

// ============================================================================
// ESPELHOS FIRESTORE DO WATCHER DE TELEGRAM (131ª)
// ============================================================================
//
// Duas escritas MÍNIMAS e CONSOLIDADAS que alimentam a Cloud Function
// `bazaarEndingWatch` (mensagens do Telegram com o app fechado). Nenhuma
// leitura ao Firestore acontece aqui — a deduplicação usa um cache local
// (localStorage) do que ESTE dispositivo já gravou:
//
//   1. `bazaarItemValues/{uid}` — "Valor dos Itens" do modal "Ver" da guia
//      Quests, POR USUÁRIO, com entradas chaveadas pela IDENTIDADE
//      `nome|servidor` (132ª — bazaarCharacterKey): o id de leilão morre a
//      cada repostagem e fazia a personalização "sumir"; a identidade
//      sobrevive a rotações, novas consultas e saídas/retornos da lista.
//      UMA gravação consolidada ao FECHAR o modal (ou desmontar com ele
//      aberto) e SOMENTE quando o valor mudou em relação ao último gravado
//      — nunca por tecla, nunca duplicada. O watcher lê o doc do PRÓPRIO
//      destinatário para compor a mensagem (o valor de um usuário jamais
//      aparece para outro). O backend NÃO apaga mais estes docs na rotação
//      — apenas APARA cada um ao teto de 300 entradas (bazaarListCleanup);
//      o cache local guarda 250 (< 300): o cliente esquece antes do backend
//      e regrava sozinho quando preciso.
//
//   2. `bazaarItemsWatch/{uid}` — espelho da guia "Personagens com Itens"
//      (EXCLUSIVA do Boss; as Rules rejeitam qualquer outro papel). UM doc
//      por usuário com as linhas de interesse ainda abertas, cada uma já com
//      fim/quests/RC resolvidos — o watcher NÃO precisa de nenhuma leitura
//      individual por personagem. Regravado por completo (sem merge) apenas
//      quando o conteúdo mudou (hash local), com debounce de quem chama.
//
// Falha de rede/permissão é SILENCIOSA (mesmo contrato dos espelhos de
// preferências): o app continua funcionando só com o estado local.
// ============================================================================

const ITEM_VALUES_COLLECTION = "bazaarItemValues";
const ITEMS_WATCH_COLLECTION = "bazaarItemsWatch";

/** Cache local do que este dispositivo já gravou em `bazaarItemValues`. */
const ITEM_VALUES_SENT_KEY_PREFIX = "rubinot_bazaar_item_values_sent_";
/** Hash local do último espelho gravado em `bazaarItemsWatch`. */
const ITEMS_WATCH_HASH_KEY_PREFIX = "rubinot_bazaar_items_watch_hash_";

/**
 * Teto do cache local — MENOR que o teto de 300 que o bazaarListCleanup
 * apara no backend: se o backend descartar uma entrada antiga, o cache já a
 * esqueceu antes e o próximo fechamento do modal regrava normalmente.
 */
const ITEM_VALUES_CACHE_MAX = 250;

export interface QuestsViewItemValue {
  /** Total (kk) exibido no modal "Ver" — personalizado ou automático. */
  kk: number;
  /** Conversão em RC pela cotação efetiva; null = sem cotação (nunca inventa). */
  rc: number | null;
}

interface SentValuesCache {
  /** Entradas por IDENTIDADE `nome|servidor` (bazaarCharacterKey). */
  entries: { [charKey: string]: { kk: number; rc: number | null; atMs: number } };
}

function readSentValuesCache(uid: string): SentValuesCache {
  const empty: SentValuesCache = { entries: {} };
  try {
    const raw = localStorage.getItem(`${ITEM_VALUES_SENT_KEY_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
    // Formato 131ª ({v, entries} por id de leilão) descartado de propósito:
    // as chaves mudaram para identidade — regravar uma vez é barato e
    // garante que o backend ganhe as entradas no formato novo.
    if (typeof parsed.v === "string") return empty;
    const entries = parsed.entries;
    return entries && typeof entries === "object" && !Array.isArray(entries)
      ? { entries }
      : empty;
  } catch {
    return empty;
  }
}

function writeSentValuesCache(uid: string, cache: SentValuesCache): void {
  try {
    const entries = Object.entries(cache.entries);
    // Poda pelo mais antigo — o cache nunca cresce sem limite.
    const trimmed = entries.length > ITEM_VALUES_CACHE_MAX
      ? Object.fromEntries(entries.sort((a, b) => b[1].atMs - a[1].atMs).slice(0, ITEM_VALUES_CACHE_MAX))
      : cache.entries;
    localStorage.setItem(`${ITEM_VALUES_SENT_KEY_PREFIX}${uid}`, JSON.stringify({ entries: trimmed }));
  } catch { /* cache é acessório — no pior caso haverá uma regravação igual */ }
}

/**
 * Persiste o "Valor dos Itens" de UM personagem visto no modal "Ver" —
 * chamada SOMENTE ao fechar o modal/desmontar o painel. A entrada é
 * chaveada pela IDENTIDADE `nome|servidor` (bazaarCharacterKey — 132ª):
 * sobrevive a rotações da lista e repostagens do leilão. Valor idêntico ao
 * último gravado por este dispositivo → ZERO escritas. A gravação usa merge
 * por entrada (`values.{charKey}`): valores de outros personagens/
 * dispositivos do MESMO usuário nunca são sobrescritos.
 */
export async function persistQuestsViewItemValue(
  uid: string,
  characterName: string,
  server: string,
  value: QuestsViewItemValue,
): Promise<void> {
  const targetUid = String(uid || "").trim();
  const charKey = bazaarCharacterKey(characterName, server);
  if (!targetUid || !charKey || !db) return;
  const kk = Number(value.kk);
  if (!Number.isFinite(kk) || kk < 0) return;
  const rc = value.rc !== null && Number.isFinite(Number(value.rc)) && Number(value.rc) >= 0
    ? Math.floor(Number(value.rc))
    : null;

  const cache = readSentValuesCache(targetUid);
  const sent = cache.entries[charKey];
  if (sent && sent.kk === kk && sent.rc === rc) return; // nada mudou — sem write

  try {
    const nowMs = Date.now();
    await setDoc(doc(db, ITEM_VALUES_COLLECTION, targetUid), {
      values: { [charKey]: { kk, rc, updatedAtMs: nowMs } },
      updatedAtMs: nowMs,
    }, { merge: true });
    cache.entries[charKey] = { kk, rc, atMs: nowMs };
    writeSentValuesCache(targetUid, cache);
  } catch { /* offline/sem permissão: o valor local continua valendo */ }
}

/**
 * Linha do espelho da guia de itens — tudo que a mensagem do Telegram
 * precisa, já resolvido para o DONO do espelho (RC pela personalização e
 * cotação DELE). Campos ausentes vão como null (Firestore rejeita undefined).
 */
export interface BazaarItemsWatchRow {
  id: string;
  name: string;
  level: number;
  vocation: string;
  server: string;
  url: string;
  /** Fim do leilão em ms (já normalizado). */
  auctionEndTs: number;
  soulwarCompleted: boolean | null;
  sanguineCompleted: boolean | null;
  cryptCompleted: boolean | null;
  /** "Valor dos Itens" em RC do DONO (tabela/modal dele); null = sem cotação. */
  itemsValueRc: number | null;
}

/** Serialização estável p/ o hash de deduplicação (ordem por id). */
function itemsWatchHash(rows: BazaarItemsWatchRow[]): string {
  const stable = [...rows].sort((a, b) => a.id.localeCompare(b.id)).map(row => [
    row.id, row.name, row.level, row.vocation, row.server, row.url,
    row.auctionEndTs, row.soulwarCompleted, row.sanguineCompleted,
    row.cryptCompleted, row.itemsValueRc,
  ]);
  return JSON.stringify(stable);
}

/**
 * Regrava o espelho `bazaarItemsWatch/{uid}` (Boss) — UM doc com TODAS as
 * linhas de interesse abertas. Conteúdo idêntico ao último gravado por este
 * dispositivo → ZERO escritas. O chamador é responsável pelo debounce e por
 * só chamar para usuário Boss (as Rules barram os demais de qualquer forma).
 */
export async function syncBazaarItemsWatchMirror(uid: string, rows: BazaarItemsWatchRow[]): Promise<void> {
  const targetUid = String(uid || "").trim();
  if (!targetUid || !db) return;
  const hash = itemsWatchHash(rows);
  const hashKey = `${ITEMS_WATCH_HASH_KEY_PREFIX}${targetUid}`;
  try {
    if (localStorage.getItem(hashKey) === hash) return; // espelho já atual
  } catch { /* sem localStorage: segue para a gravação (idempotente) */ }
  try {
    await setDoc(doc(db, ITEMS_WATCH_COLLECTION, targetUid), {
      rows,
      updatedAtMs: Date.now(),
    });
    try { localStorage.setItem(hashKey, hash); } catch { /* acessório */ }
  } catch { /* offline/sem permissão (não-Boss): silencioso por contrato */ }
}
