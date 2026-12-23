import { BAZAAR_WATCHED_ITEMS_BY_SERVER_KEY } from "./bazaarWatchedItems";
import { previewItemListImport, type PreviewItem } from "./serverMergePreview";

/** Leitura literal: não migra, limpa ou combina listas locais. */
export function readLocalItemListCandidates(storage: Pick<Storage,"getItem">): Record<string, unknown> {
  const serialized = storage.getItem(BAZAAR_WATCHED_ITEMS_BY_SERVER_KEY);
  if (!serialized) return {};
  let raw: unknown;
  try { raw = JSON.parse(serialized); } catch { throw new Error("Lista local ilegível; nenhuma alteração foi feita."); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Formato da lista local inválido.");
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>));
}
export function previewLocalItemList(sourceName: string, candidates: Record<string, unknown>): PreviewItem[] {
  if (!sourceName || !Object.prototype.hasOwnProperty.call(candidates, sourceName)) throw new Error("Selecione uma lista local existente.");
  return previewItemListImport(sourceName, sourceName, candidates[sourceName]);
}
