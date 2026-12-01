import { getApps, initializeApp } from "firebase-admin/app";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onDocumentWritten } from "firebase-functions/v2/firestore";

if (getApps().length === 0) {
  initializeApp();
}

// ============================================================================
// LIMPEZA GLOBAL DA CONSULTA ANTERIOR DO BAZAAR — disparada pela publicação.
// ============================================================================
//
// Por que é uma Cloud Function (e não código no cliente que publicou):
// a publicação parte do Boss, mas a limpeza é GLOBAL e precisa acontecer
// mesmo se o cliente do Boss cair logo após o commit, e independentemente de
// outros usuários estarem online. Um trigger em `bazaar/current` roda no
// servidor no mesmo instante da escrita, sempre.
//
// O que ela limpa a cada NOVA lista publicada (versão diferente da anterior):
//   1. Marcadores `notifyState/bazaar_ending_*` — resíduo do antigo watcher
//      de encerramento (removido: o alerta agora é agendado no dispositivo).
//   2. Notificações `notifications` do tipo `bazaar_interest_ending` ainda
//      pendentes — avisos de leilões que deixaram de existir com a rotação
//      diária; sem dono que os leia a tempo, viram lixo nas listas.
//
// O ZERAMENTO dos interesses (`bazaarInterests/current`) acontece no MESMO
// batch da publicação (bazaarOfficialService.ts) — não aqui.
//
// Custo: uma execução por publicação (~1×/dia), leituras/escritas pontuais e
// limitadas (lotes de até 450 exclusões, teto de 5 lotes por alvo).
// ============================================================================

const firestore = getFirestore();

const NOTIFY_STATE_COLLECTION = "notifyState";
const NOTIFICATIONS_COLLECTION = "notifications";
/** Valores do modal "Ver" por usuário — entradas por `nome|servidor` (132ª). */
const ITEM_VALUES_COLLECTION = "bazaarItemValues";
/** Teto de entradas por doc de valores (> cache local de 250 do cliente). */
const ITEM_VALUES_MAX_ENTRIES = 300;

/**
 * Prefixo dos marcadores do watcher de leilões (canal de quests). O range
 * por prefixo também cobre os marcadores do aviso "30 segundos antes"
 * (140ª: `bazaar_ending_final30_*`) — limpos aqui sem código extra.
 */
const BAZAAR_ENDING_MARKER_PREFIX = "bazaar_ending_";
/** Prefixo dos marcadores do canal de itens (Personagens com Itens, 131ª). */
const BAZAAR_ITEMS_ENDING_MARKER_PREFIX = "bazaar_items_ending_";

/** Teto por execução — lotes de até 450 (limite do Firestore é 500). */
const MAX_DOCS_PER_TARGET = 450 * 5;

async function deleteInBatches(
  refs: FirebaseFirestore.DocumentReference[],
  label: string,
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < refs.length; i += 450) {
    const slice = refs.slice(i, i + 450);
    const batch = firestore.batch();
    slice.forEach(ref => batch.delete(ref));
    await batch.commit();
    deleted += slice.length;
  }
  if (deleted > 0) logger.info(`Bazaar: limpeza de ${label}`, { deleted });
  return deleted;
}

export const bazaarListCleanup = onDocumentWritten(
  { document: "bazaar/current" },
  async event => {
    const beforeVersion = String(event.data?.before?.data()?.version || "");
    const afterVersion = String(event.data?.after?.data()?.version || "");
    if (!afterVersion) return; // documento removido: nada a limpar
    if (beforeVersion === afterVersion) return; // mesma versão: não rotacionou

    // 1. Marcadores do watcher (consulta por PREFIXO do id do doc) — os dois
    //    canais de origem: quests (`bazaar_ending_*`, inclui os `..._tg_...`)
    //    e itens (`bazaar_items_ending_*`), que viram lixo com a rotação.
    for (const markerPrefix of [BAZAAR_ENDING_MARKER_PREFIX, BAZAAR_ITEMS_ENDING_MARKER_PREFIX]) {
      try {
        const prefixUpper = markerPrefix + "\uf8ff";
        const markerSnap = await firestore
          .collection(NOTIFY_STATE_COLLECTION)
          .where(FieldPath.documentId(), ">=", markerPrefix)
          .where(FieldPath.documentId(), "<", prefixUpper)
          .limit(MAX_DOCS_PER_TARGET)
          .get();
        await deleteInBatches(markerSnap.docs.map(doc => doc.ref), `marcadores ${markerPrefix}*`);
      } catch (error) {
        logger.warn("Bazaar: falha ao limpar marcadores antigos", { markerPrefix, error: String(error) });
      }
    }

    // 2. Notificações pendentes de encerramento da consulta anterior.
    try {
      const notifSnap = await firestore
        .collection(NOTIFICATIONS_COLLECTION)
        .where("type", "==", "bazaar_interest_ending")
        .limit(MAX_DOCS_PER_TARGET)
        .get();
      await deleteInBatches(notifSnap.docs.map(doc => doc.ref), "notificações de encerramento antigas");
    } catch (error) {
      logger.warn("Bazaar: falha ao limpar notificações antigas", { error: String(error) });
    }

    // 3. Valores do modal "Ver" (132ª): as entradas são chaveadas pela
    //    IDENTIDADE `nome|servidor` — estável entre rotações/repostagens —
    //    então os docs NÃO são apagados (apagar era a causa-raiz de
    //    notificações sem "Valor dos Itens": a personalização morria com a
    //    lista). Aqui apenas APARAMOS cada doc ao teto de entradas, das mais
    //    antigas para as mais novas (updatedAtMs), para o doc nunca crescer
    //    sem limite. O teto (300) é MAIOR que o cache local do cliente
    //    (250): o cliente "esquece" antes do backend e regrava sozinho.
    //    `bazaarItemsWatch` NÃO entra: a guia de itens tem consulta própria
    //    (linhas expiram pelo fim do leilão; cada regravação substitui o doc).
    try {
      const valuesSnap = await firestore
        .collection(ITEM_VALUES_COLLECTION)
        .limit(MAX_DOCS_PER_TARGET)
        .get();
      let trimmed = 0;
      for (const docSnap of valuesSnap.docs) {
        const data = docSnap.data() as { values?: unknown };
        const values = data?.values && typeof data.values === "object" && !Array.isArray(data.values)
          ? (data.values as Record<string, { updatedAtMs?: unknown }>)
          : {};
        const entries = Object.entries(values);
        if (entries.length <= ITEM_VALUES_MAX_ENTRIES) continue;
        const kept = Object.fromEntries(
          entries
            .sort((a, b) => Number(b[1]?.updatedAtMs || 0) - Number(a[1]?.updatedAtMs || 0))
            .slice(0, ITEM_VALUES_MAX_ENTRIES),
        );
        await docSnap.ref.set({ values: kept, updatedAtMs: Date.now() });
        trimmed += 1;
      }
      if (trimmed > 0) logger.info("Bazaar: valores do modal Ver aparados ao teto", { trimmed });
    } catch (error) {
      logger.warn("Bazaar: falha ao aparar valores do modal Ver", { error: String(error) });
    }

    // 4. Marcadores de compra via Telegram (`notifyState/tgmsg_*`, 134ª):
    //    eles NÃO morrem na rotação (o "Responder → Comprado" precisa
    //    funcionar com o leilão já fora da lista) — expiram SÓ pelo próprio
    //    TTL (campo `expiresAtMs`, 30 dias). Os passos 1/2 não os tocam (o
    //    prefixo `tgmsg_` está fora dos ranges `bazaar_ending_*`); aqui a
    //    query por `expiresAtMs` (índice single-field automático; nenhum
    //    outro doc da coleção tem o campo) remove apenas os vencidos.
    try {
      const expiredSnap = await firestore
        .collection(NOTIFY_STATE_COLLECTION)
        .where("expiresAtMs", "<=", Date.now())
        .limit(MAX_DOCS_PER_TARGET)
        .get();
      await deleteInBatches(expiredSnap.docs.map(doc => doc.ref), "marcadores de compra expirados (tgmsg)");
    } catch (error) {
      logger.warn("Bazaar: falha ao limpar marcadores de compra expirados", { error: String(error) });
    }
  },
);