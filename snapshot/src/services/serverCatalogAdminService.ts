import { collection, doc, getDocFromServer, getDocsFromServer } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import app, {db, emulatorHost, isSimulationMode, useFirebaseEmulators} from "../firebase/config";
import { projectServerCatalog, type CatalogProjection } from "../utils/serverCatalogProjection";

interface EmulatorGlobal { __serverCatalogFunctionsEmulatorConnected__?: boolean }

export interface ServerCatalogAdminSnapshot {
  exists: boolean;
  revision: number | null;
  writeEnabled: boolean;
  mergeEnabled: boolean;
  projection: CatalogProjection;
}
/** Apenas leitura explícita; não instala listener permanente. */
export async function fetchServerCatalogForAdmin(): Promise<ServerCatalogAdminSnapshot> {
  if (isSimulationMode || !db) throw new Error("Catálogo remoto indisponível no modo de simulação.");
  const [meta, docs] = await Promise.all([getDocFromServer(doc(db,"serverCatalogMetadata","current")), getDocsFromServer(collection(db,"serverCatalog"))]);
  const entries = docs.docs.map(snapshot => {
    const data = snapshot.data();
    if (data.id !== snapshot.id) throw new Error("ID do catálogo inconsistente.");
    return data;
  });
  const projection = projectServerCatalog(entries);
  const rawRevision = meta.exists() ? meta.data().revision : null;
  if (meta.exists() && (!Number.isSafeInteger(rawRevision) || rawRevision < 1)) throw new Error("Revisão do catálogo inválida.");
  if (!meta.exists() && entries.length) throw new Error("Catálogo incompleto: procure revisão administrativa.");
  return {exists:meta.exists(), revision:rawRevision, writeEnabled:meta.exists() && meta.data().writeEnabled === true, mergeEnabled:meta.exists() && meta.data().mergeEnabled === true, projection};
}
function catalogFunctions() {
  if (!app || isSimulationMode) throw new Error("Catálogo remoto indisponível no modo de simulação.");
  // Não correr o risco de enviar uma ação de teste para Functions reais.
  if (import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true" && !useFirebaseEmulators) throw new Error("Modo emulador não disponível nesta build.");
  const functions = getFunctions(app, "southamerica-east1");
  const global = globalThis as typeof globalThis & EmulatorGlobal;
  if (useFirebaseEmulators && !global.__serverCatalogFunctionsEmulatorConnected__) {
    connectFunctionsEmulator(functions, emulatorHost, 5001);
    global.__serverCatalogFunctionsEmulatorConnected__ = true;
  }
  return functions;
}
/** Apenas inicializa após confirmação explícita; o backend deixa as travas fechadas. */
export async function initializeCatalogForAdmin(): Promise<void> {
  await httpsCallable(catalogFunctions(), "initializeServerCatalog")({confirm:true});
}
/** Uma cópia explícita; revisão zero nunca substitui uma lista remota existente. */
export async function importLocalServerItemList(serverId: string, items: unknown[]): Promise<void> {
  await httpsCallable(catalogFunctions(), "saveServerItemList")({serverId, expectedRevision:0, items});
}
