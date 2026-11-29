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
/** Valores do modal "Ver" por usuário (131ª) — indexados por id de leilão. */
const ITEM_VALUES_COLLECTION = "bazaarItemValues";

/** Prefixo dos marcadores do watcher de leilões (canal de quests). */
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

    // 3. Valores do modal "Ver" (131ª): indexados por ID DE LEILÃO, que morre
    //    com a rotação — os docs inteiros viram lixo quando a lista troca.
    //    Apagar aqui (1×/dia, um doc por usuário que personalizou) evita
    //    crescimento sem limite e poupa o cliente de qualquer poda remota.
    //    `bazaarItemsWatch` NÃO entra: a guia de itens tem consulta própria,
    //    independente da rotação da lista oficial (as linhas expiram pelo
    //    próprio fim do leilão e cada regravação substitui o doc).
    try {
      const valuesSnap = await firestore
        .collection(ITEM_VALUES_COLLECTION)
        .limit(MAX_DOCS_PER_TARGET)
        .get();
      await deleteInBatches(valuesSnap.docs.map(doc => doc.ref), "valores do modal Ver da lista anterior");
    } catch (error) {
      logger.warn("Bazaar: falha ao limpar valores do modal Ver", { error: String(error) });
    }
  },
);