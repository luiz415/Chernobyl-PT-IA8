import { arrayRemove, doc, getDoc, onSnapshot, updateDoc } from "firebase/firestore";
import { db } from "../firebase/config";
import type { CharacterBazaarItemsSnapshot } from "../types";
import { readOfficialBazaarCache } from "./bazaarOfficialService";
import { buildPurchaseItemsSnapshot, type PurchaseEmbeddedItemsSource } from "../utils/bazaarPurchaseSnapshot";
import {
  buildTelegramImportPurchaseBase,
  telegramImportItemsValueRc,
  type ParsedTelegramImportEntry,
  type TelegramImportPurchaseBase,
} from "../utils/telegramImportEntry";

// ============================================================================
// FILA DE COMPRAS REGISTRADAS PELO BOT DO TELEGRAM (134ª — revisada na
// auditoria de sincronização)
// ============================================================================
//
// O webhook do bot (Cloud Function, Admin SDK) grava em `telegramImports/{uid}`
// cada compra CONFIRMADA na conversa "Responder → Comprado": UM doc por
// usuário com o array `pending` de entradas. O backend NUNCA toca em
// `userCharacters/{uid}` — a lista pessoal é doc de autoridade exclusiva do
// cliente (load único no login + debounce), e uma escrita concorrente do
// servidor poderia ser sobrescrita ou corromper o estado local.
//
// Este serviço é o lado CLIENTE da fila:
//   • `subscribeTelegramImports` — listener EM TEMPO REAL no doc único da
//     fila (correção da auditoria: antes era um GET no login/foco com
//     throttle de 60s, e o personagem só aparecia na próxima abertura/foco;
//     agora a confirmação no Telegram reflete em instantes com o app aberto,
//     sem logout, novo login ou atualização manual). UM listener de UM doc:
//     custo mínimo — 1 leitura inicial + 1 por mudança, MENOS que o antigo
//     get por foco.
//   • `resolveTelegramImportPurchases` — para cada entrada já validada
//     (parseTelegramImportEntries, núcleo puro em utils/telegramImportEntry)
//     monta o MESMO payload do formulário "+" do Painel Bazaar; o App chama
//     o MESMO addCharacterFromBazaar — nenhuma regra de negócio duplicada.
//     O snapshot de itens é reconstruído das fontes JÁ disponíveis: cache
//     local da lista oficial e, só se necessário, UM get em bazaar/current
//     (leilão já fora da lista = personagem importado sem o detalhe "Ver",
//     limitação aceita na proposta).
//   • `removeTelegramImportEntries` — baixa das entradas processadas com
//     `arrayRemove` dos objetos BRUTOS lidos (igualdade profunda): uma
//     compra confirmada no Telegram DURANTE o processamento (arrayUnion
//     concorrente do webhook) nunca é perdida por regravação do array.
//
// CONTRATO DE CONSUMO (exigência do usuário — lista pessoal sem erros): o
// App só chama `removeTelegramImportEntries` DEPOIS que `userCharacters`
// foi persistido com sucesso (persistUserCharactersNow). Falha de rede =
// entradas intactas = nova tentativa no próximo evento do listener/login;
// o dedupe por nome do addCharacterFromBazaar impede duplicação na
// retentativa.
// ============================================================================

const IMPORTS_COLLECTION = "telegramImports";

/** Payload estruturalmente idêntico ao `BazaarCharacterPurchase` do App. */
export interface TelegramImportPurchase extends TelegramImportPurchaseBase {
  items?: CharacterBazaarItemsSnapshot;
  itemsValueRc?: number;
}

export interface PreparedTelegramImport {
  /** Id único da solicitação (dedupe de processamento na sessão). */
  requestId: string;
  /** Objeto BRUTO lido do array — passado de volta em arrayRemove. */
  raw: unknown;
  /** Nome exibível mesmo quando a entrada está corrompida. */
  name: string;
  /** Payload pronto para addCharacterFromBazaar; null = entrada corrompida (descartar). */
  purchase: TelegramImportPurchase | null;
}

/**
 * Observa a fila do usuário em TEMPO REAL. O callback recebe o array bruto
 * `pending` (ou [] quando o doc não existe/está vazio) a cada mudança —
 * inclusive imediatamente na assinatura (materialização de login) e no
 * instante em que o webhook grava uma compra nova (materialização com o app
 * aberto). Erro de permissão/rede é silencioso: o app segue funcionando e o
 * próximo login tenta de novo.
 */
export function subscribeTelegramImports(uid: string, onPending: (pending: unknown[]) => void): () => void {
  if (!db || !uid) return () => {};
  return onSnapshot(
    doc(db, IMPORTS_COLLECTION, uid),
    snap => {
      const pending = snap.exists() ? (snap.data() as { pending?: unknown }).pending : [];
      onPending(Array.isArray(pending) ? pending : []);
    },
    () => { /* silencioso — mesmo contrato dos espelhos de preferências */ },
  );
}

/**
 * Monta os payloads de importação das entradas JÁ validadas. Itens: cache
 * local da lista oficial primeiro; no máximo UM get extra em bazaar/current
 * (apenas quando alguma entrada tem leilão fora do cache).
 */
export async function resolveTelegramImportPurchases(entries: ParsedTelegramImportEntry[]): Promise<PreparedTelegramImport[]> {
  // Índice leilão→itens embutidos, montado sob demanda.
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
  for (const entry of entries) {
    if (!entry.data) {
      prepared.push({ requestId: entry.requestId, raw: entry.raw, name: entry.name, purchase: null });
      continue;
    }
    // Snapshot de itens: mesmas fontes/prioridade do botão "+" da guia
    // Quests (fonte única buildPurchaseItemsSnapshot; aqui sem resultado
    // local nem personalizações — contexto do bot, dados publicados).
    const auction = await findAuction(entry.data.auctionId);
    const items = auction ? buildPurchaseItemsSnapshot(undefined, auction) : undefined;
    prepared.push({
      requestId: entry.requestId,
      raw: entry.raw,
      name: entry.name,
      purchase: {
        ...buildTelegramImportPurchaseBase(entry.data),
        // Snapshot presente ⇒ RC registrado na notificação (congelado na
        // compra — mesmo valor que o usuário viu e confirmou no Telegram).
        ...(items ? { items, itemsValueRc: telegramImportItemsValueRc(entry.data) } : {}),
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
