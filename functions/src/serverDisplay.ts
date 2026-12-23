import type { Firestore } from "firebase-admin/firestore";
import { buildDisplayServerResolver, type DisplayServerResolver } from "./serverDisplayCore.js";

/**
 * Por padrão, nenhuma leitura extra. Ativação futura exige configuração do
 * backend E flag em metadados protegidos por rules, após corte dos clientes.
 * Falhas com a função ativada propagam erro em vez de inventar associações.
 */
export async function loadTelegramServerDisplay(db: Firestore): Promise<DisplayServerResolver> {
  if (process.env.SERVER_CATALOG_TELEGRAM_ENABLED !== "true") return value => value;
  const meta = await db.collection("serverCatalogMetadata").doc("current").get();
  if (!meta.exists || meta.get("telegramDisplayEnabled") !== true) return value => value;
  const snapshots = await db.collection("serverCatalog").get();
  const entries = snapshots.docs.map(snapshot => {
    const data = snapshot.data();
    if (data.id !== snapshot.id) throw new Error("ID do catálogo inconsistente.");
    return data;
  });
  return buildDisplayServerResolver(entries);
}
