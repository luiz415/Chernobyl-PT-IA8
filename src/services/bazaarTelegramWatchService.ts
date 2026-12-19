import { doc, setDoc } from "firebase/firestore";
import { db } from "../firebase/config";

// Espelhos por usuário: valores por ID de leilão e linhas de interesse.
// Valores legados por nome não são usados nem migrados sem prova de origem.
const ITEM_VALUES_COLLECTION = "bazaarItemValues";
const ITEMS_WATCH_COLLECTION = "bazaarItemsWatch";
/** Hash local do último espelho gravado em `bazaarItemsWatch`. */
const ITEMS_WATCH_HASH_KEY_PREFIX = "rubinot_bazaar_items_watch_hash_";

export interface QuestsViewItemValue {
  /** Total (kk) exibido no modal "Ver" — personalizado ou automático. */
  kk: number;
  /** Conversão em RC pela cotação efetiva; null = sem cotação (nunca inventa). */
  rc: number | null;
}

/** Grava ao fechar: sem cache local, pois outro dispositivo pode ter alterado o valor. */
export async function persistQuestsViewItemValue(
  uid: string,
  auctionId: string,
  value: QuestsViewItemValue,
): Promise<void> {
  const targetUid = String(uid || "").trim();
  const charKey = String(auctionId || "").trim();
  if (!targetUid || !charKey || !db) return;
  const kk = Number(value.kk);
  if (!Number.isFinite(kk) || kk < 0) return;
  const rc = value.rc !== null && Number.isFinite(Number(value.rc)) && Number(value.rc) >= 0
    ? Math.floor(Number(value.rc))
    : null;

  try {
    const nowMs = Date.now();
    await setDoc(doc(db, ITEM_VALUES_COLLECTION, targetUid), {
      values: { [charKey]: { kk, rc, updatedAtMs: nowMs } },
      updatedAtMs: nowMs,
    }, { merge: true });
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
  /** Total efetivo, para conversão usando a cotação atual no servidor. */
  itemsValueKk: number;
}

/** Serialização estável p/ o hash de deduplicação (ordem por id). */
function itemsWatchHash(rows: BazaarItemsWatchRow[]): string {
  const stable = [...rows].sort((a, b) => a.id.localeCompare(b.id)).map(row => [
    row.id, row.name, row.level, row.vocation, row.server, row.url,
    row.auctionEndTs, row.soulwarCompleted, row.sanguineCompleted,
    row.cryptCompleted, row.itemsValueRc, row.itemsValueKk,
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
  const hash = `auction-v3-kk:${itemsWatchHash(rows)}`;
  const hashKey = `${ITEMS_WATCH_HASH_KEY_PREFIX}${targetUid}`;
  try {
    if (localStorage.getItem(hashKey) === hash) return; // espelho já atual
  } catch { /* sem localStorage: segue para a gravação (idempotente) */ }
  try {
    await setDoc(doc(db, ITEMS_WATCH_COLLECTION, targetUid), {
      rows,
      auctionIdentityVersion: 2,
      updatedAtMs: Date.now(),
    });
    try { localStorage.setItem(hashKey, hash); } catch { /* acessório */ }
  } catch { /* offline/sem permissão (não-Boss): silencioso por contrato */ }
}
