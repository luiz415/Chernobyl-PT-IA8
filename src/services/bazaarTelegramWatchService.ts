import { doc, setDoc } from "firebase/firestore";
import { db } from "../firebase/config";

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
//      Quests, POR USUÁRIO. UMA gravação consolidada ao FECHAR o modal (ou
//      desmontar com ele aberto) e SOMENTE quando o valor mudou em relação
//      ao último gravado — nunca por tecla, nunca duplicada. O watcher lê o
//      doc do PRÓPRIO destinatário para compor a mensagem (o valor de um
//      usuário jamais aparece para outro). A limpeza acompanha a rotação da
//      lista oficial (bazaarListCleanup) — ids de leilão mortos somem no
//      backend sem custo no cliente.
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

/** Teto do cache de valores enviados (ids de leilão rotacionam diariamente). */
const ITEM_VALUES_CACHE_MAX = 300;

export interface QuestsViewItemValue {
  /** Total (kk) exibido no modal "Ver" — personalizado ou automático. */
  kk: number;
  /** Conversão em RC pela cotação efetiva; null = sem cotação (nunca inventa). */
  rc: number | null;
}

interface SentValuesCache {
  /** Versão da lista oficial a que o cache pertence. */
  v: string;
  entries: { [auctionId: string]: { kk: number; rc: number | null; atMs: number } };
}

/**
 * O cache é POR VERSÃO da lista oficial: a rotação apaga o doc no backend
 * (bazaarListCleanup) e pode reutilizar ids de leilão — um cache de versão
 * diferente é descartado para a regravação acontecer na lista nova.
 */
function readSentValuesCache(uid: string, listVersion: string): SentValuesCache {
  const empty: SentValuesCache = { v: listVersion, entries: {} };
  try {
    const raw = localStorage.getItem(`${ITEM_VALUES_SENT_KEY_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
    if (String(parsed.v || "") !== listVersion) return empty;
    const entries = parsed.entries;
    return entries && typeof entries === "object" && !Array.isArray(entries)
      ? { v: listVersion, entries }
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
    localStorage.setItem(`${ITEM_VALUES_SENT_KEY_PREFIX}${uid}`, JSON.stringify({ v: cache.v, entries: trimmed }));
  } catch { /* cache é acessório — no pior caso haverá uma regravação igual */ }
}

/**
 * Persiste o "Valor dos Itens" de UM leilão visto no modal "Ver" — chamada
 * SOMENTE ao fechar o modal/desmontar o painel. Valor idêntico ao último
 * gravado por este dispositivo (nesta versão da lista) → ZERO escritas. A
 * gravação usa merge por entrada (`values.{auctionId}`): valores de outros
 * leilões/dispositivos do MESMO usuário nunca são sobrescritos.
 */
export async function persistQuestsViewItemValue(
  uid: string,
  auctionId: string,
  listVersion: string,
  value: QuestsViewItemValue,
): Promise<void> {
  const targetUid = String(uid || "").trim();
  const targetAuction = String(auctionId || "").trim();
  if (!targetUid || !targetAuction || !db) return;
  const kk = Number(value.kk);
  if (!Number.isFinite(kk) || kk < 0) return;
  const rc = value.rc !== null && Number.isFinite(Number(value.rc)) && Number(value.rc) >= 0
    ? Math.floor(Number(value.rc))
    : null;

  const version = String(listVersion || "");
  const cache = readSentValuesCache(targetUid, version);
  const sent = cache.entries[targetAuction];
  if (sent && sent.kk === kk && sent.rc === rc) return; // nada mudou — sem write

  try {
    const nowMs = Date.now();
    await setDoc(doc(db, ITEM_VALUES_COLLECTION, targetUid), {
      values: { [targetAuction]: { kk, rc, updatedAtMs: nowMs } },
      updatedAtMs: nowMs,
    }, { merge: true });
    cache.entries[targetAuction] = { kk, rc, atMs: nowMs };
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
