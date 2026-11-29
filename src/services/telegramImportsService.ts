import { arrayRemove, doc, getDoc, updateDoc } from "firebase/firestore";
import { db } from "../firebase/config";
import type { CharacterBazaarItemsSnapshot } from "../types";
import { readOfficialBazaarCache } from "./bazaarOfficialService";
import { buildPurchaseItemsSnapshot, type PurchaseEmbeddedItemsSource } from "../utils/bazaarPurchaseSnapshot";

// ============================================================================
// FILA DE COMPRAS REGISTRADAS PELO BOT DO TELEGRAM (134ª)
// ============================================================================
//
// O webhook do bot (Cloud Function, Admin SDK) grava em `telegramImports/{uid}`
// cada compra CONFIRMADA na conversa "Responder → Comprado" do Telegram:
// UM doc por usuário com o array `pending` de entradas (personagem, conta,
// valor pago e quests congelados na notificação). O backend NUNCA toca em
// `userCharacters/{uid}` — a lista pessoal é doc de autoridade exclusiva do
// cliente (load único no login + debounce), e uma escrita concorrente do
// servidor poderia ser sobrescrita ou corromper o estado local.
//
// Este serviço é o lado CLIENTE da fila:
//   • `prepareTelegramImports` — UM get no doc da fila; para cada entrada
//     monta o MESMO payload do formulário "+" do Painel Bazaar (o App chama
//     o MESMO addCharacterFromBazaar — nenhuma regra de negócio duplicada).
//     O snapshot de itens é reconstruído das fontes JÁ disponíveis: cache
//     local da lista oficial e, só se necessário, UM get em bazaar/current
//     (leilão já fora da lista = personagem importado sem o detalhe "Ver",
//     limitação aceita na proposta).
//   • `removeTelegramImportEntries` — remove as entradas processadas com
//     `arrayRemove` dos objetos BRUTOS lidos (igualdade profunda): uma
//     compra confirmada no Telegram DURANTE o processamento (arrayUnion
//     concorrente do webhook) nunca é perdida por regravação do array.
//
// CONTRATO DE CONSUMO (exigência do usuário — lista pessoal sem erros): o
// App só chama `removeTelegramImportEntries` DEPOIS que `userCharacters`
// foi persistido com sucesso (persistUserCharactersNow). Falha de rede =
// entradas intactas = nova tentativa no próximo login/foco; o dedupe por
// nome do addCharacterFromBazaar impede duplicação na retentativa.
//
// Falha de leitura é SILENCIOSA (lista vazia): o app funciona normalmente
// e a fila volta a ser tentada depois.
// ============================================================================

const IMPORTS_COLLECTION = "telegramImports";

/** Payload estruturalmente idêntico ao `BazaarCharacterPurchase` do App. */
export interface TelegramImportPurchase {
  name: string;
  level: number;
  server: string;
  vocation: string;
  account: string;
  valorPago: number;
  soulwarCompleted?: boolean | null;
  sanguineCompleted?: boolean | null;
  cryptCompleted?: boolean | null;
  items?: CharacterBazaarItemsSnapshot;
  itemsValueRc?: number;
}

export interface PreparedTelegramImport {
  /** Id único da solicitação (rastreio/log). */
  requestId: string;
  /** Objeto BRUTO lido do array — passado de volta em arrayRemove. */
  raw: unknown;
  /** Nome exibível mesmo quando a entrada está corrompida. */
  name: string;
  /** Payload pronto para addCharacterFromBazaar; null = entrada corrompida (descartar). */
  purchase: TelegramImportPurchase | null;
}

function questStateFrom(value: unknown): boolean | null {
  return value === true ? true : value === false ? false : null;
}

/**
 * Prepara as importações pendentes do usuário. UM get na fila; cache local
 * da lista oficial para os itens; no máximo UM get extra em bazaar/current
 * (apenas quando alguma entrada tem leilão fora do cache).
 */
export async function prepareTelegramImports(uid: string): Promise<PreparedTelegramImport[]> {
  if (!db || !uid) return [];
  let rawEntries: unknown[] = [];
  try {
    const snap = await getDoc(doc(db, IMPORTS_COLLECTION, uid));
    if (!snap.exists()) return [];
    const pending = (snap.data() as { pending?: unknown }).pending;
    rawEntries = Array.isArray(pending) ? pending : [];
  } catch {
    return []; // leitura falhou: tenta de novo no próximo login/foco
  }
  if (rawEntries.length === 0) return [];

  // Índice leilão→itens embutidos, montado sob demanda: cache local primeiro;
  // bazaar/current UMA vez só se alguma entrada precisar.
  const auctionIndex = new Map<string, PurchaseEmbeddedItemsSource>();
  (readOfficialBazaarCache()?.characters || []).forEach(character => {
    if (character?.id) auctionIndex.set(String(character.id), character);
  });
  let currentFetched = false;
  const findAuction = async (auctionId: string): Promise<PurchaseEmbeddedItemsSource | undefined> => {
    if (!auctionId) return undefined;
    if (auctionIndex.has(auctionId)) return auctionIndex.get(auctionId);
    if (currentFetched || !db) return undefined;
    currentFetched = true;
    try {
      const snap = await getDoc(doc(db, "bazaar", "current"));
      const characters = snap.exists() && Array.isArray((snap.data() as { characters?: unknown }).characters)
        ? ((snap.data() as { characters: unknown[] }).characters)
        : [];
      characters.forEach(item => {
        const data = item as { id?: unknown } & PurchaseEmbeddedItemsSource;
        if (data?.id) auctionIndex.set(String(data.id), data);
      });
    } catch {
      // sem a lista oficial: entradas seguem importáveis, só sem snapshot
    }
    return auctionIndex.get(auctionId);
  };

  const prepared: PreparedTelegramImport[] = [];
  for (const raw of rawEntries) {
    const data = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const name = String(data.name || "").trim();
    const requestId = String(data.requestId || "").trim() || `tgimport_${prepared.length}`;
    const level = Math.floor(Number(data.level) || 0);
    const server = String(data.server || "").trim();
    const vocation = String(data.vocation || "").trim();
    const account = String(data.account || "").trim();
    const valorPago = Number(data.valorPago);
    // Validação ESTRUTURAL mínima (o doc vem do backend, mas é externo ao
    // cliente): o resto — conta ≤ 40, inteiro seguro, dedupe por nome,
    // servidor/vocação canônicos — é exatamente o addCharacterFromBazaar.
    if (!name || !server || !vocation || level <= 0 || !account || !Number.isFinite(valorPago)) {
      prepared.push({ requestId, raw, name: name || "(entrada inválida)", purchase: null });
      continue;
    }
    // Snapshot de itens: mesmas fontes/prioridade do botão "+" da guia
    // Quests (fonte única buildPurchaseItemsSnapshot; aqui sem resultado
    // local nem personalizações — contexto do bot, dados publicados).
    const auction = await findAuction(String(data.auctionId || "").trim());
    const items = auction ? buildPurchaseItemsSnapshot(undefined, auction) : undefined;
    const frozenRc = Number(data.itemsValueRc);
    prepared.push({
      requestId,
      raw,
      name,
      purchase: {
        name,
        level,
        server,
        vocation,
        account,
        valorPago,
        soulwarCompleted: questStateFrom(data.soulwarCompleted),
        sanguineCompleted: questStateFrom(data.sanguineCompleted),
        cryptCompleted: questStateFrom(data.cryptCompleted),
        // Snapshot presente ⇒ RC registrado na notificação (congelado na
        // compra — mesmo valor que o usuário viu e confirmou no Telegram).
        ...(items ? { items, itemsValueRc: Number.isFinite(frozenRc) && frozenRc > 0 ? Math.floor(frozenRc) : 0 } : {}),
      },
    });
  }
  return prepared;
}

/**
 * Remove da fila as entradas processadas (chamar SÓ após persistência
 * confirmada de userCharacters). `arrayRemove` dos objetos brutos preserva
 * qualquer entrada nova gravada pelo webhook durante o processamento.
 */
export async function removeTelegramImportEntries(uid: string, raws: unknown[]): Promise<boolean> {
  if (!db || !uid || raws.length === 0) return raws.length === 0;
  try {
    await updateDoc(doc(db, IMPORTS_COLLECTION, uid), {
      pending: arrayRemove(...raws),
      updatedAtMs: Date.now(),
    });
    return true;
  } catch {
    return false; // fila intacta: retentativa futura é inofensiva (dedupe por nome)
  }
}
