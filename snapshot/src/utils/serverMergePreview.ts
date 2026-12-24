// Prévia isolada, sem I/O. NÃO executa nem autoriza migrações reais.
// Um futuro executor deve validar versões e gravar recibos atomicamente.
import { assertRegistryIdentityIntegrity, registryNameKey, resolveRegistryName, type ServerRegistry } from "./serverRegistryCore";

export interface CharacterMigrationReceipt {
  characterId: string;
  oldServer: string;
  originalServerId: string;
  previousCurrentServerId: string;
  targetServerId: string;
}
export interface CharacterMigrationReview {
  index: number;
  reason: "invalid-character" | "missing-id" | "duplicate-id" | "missing-server" | "unknown-server" | "target-server-unverified";
}
export interface CharacterMigrationPreview<T> {
  characters: T[];
  receipts: CharacterMigrationReceipt[];
  review: CharacterMigrationReview[];
}

/**
 * Prévia apenas para o campo `characters` de um documento de personagens.
 * Não percorre PTs, leilões, subdocumentos, histórico ou caches locais.
 * O registro utilizado é o catálogo ANTES de publicar o merge. Uma execução
 * real deve persistir os recibos de origem em operação transacional separada.
 */
export function previewCharacterMerge<T>(registryBefore: ServerRegistry, sourceIds: string[], target: {id:string; name:string}, characters: T[]): CharacterMigrationPreview<T> {
  assertRegistryIdentityIntegrity(registryBefore);
  const sources = new Set(sourceIds);
  if (sources.size < 2 || sources.size !== sourceIds.length) throw new Error("Origens inválidas.");
  if (!target.id || !target.name.trim() || registryBefore.servers.some(server => server.id === target.id) || resolveRegistryName(registryBefore, target.name)) throw new Error("Destino inválido.");
  for (const id of sources) if (!registryBefore.servers.some(server => server.id === id && !server.successorId)) throw new Error("Origem inativa ou inexistente.");
  const idCounts = new Map<string, number>();
  for (const character of characters) {
    if (!character || typeof character !== "object" || Array.isArray(character)) continue;
    const id = (character as Record<string, unknown>).id;
    if (typeof id === "string" && id.trim()) idCounts.set(id, (idCounts.get(id) || 0) + 1);
  }
  const receipts: CharacterMigrationReceipt[] = [];
  const review: CharacterMigrationReview[] = [];
  const next = characters.map((character, index) => {
    if (!character || typeof character !== "object" || Array.isArray(character)) { review.push({index, reason:"invalid-character"}); return character; }
    const record = character as Record<string, unknown>;
    const id = record.id;
    if (typeof id !== "string" || !id.trim()) { review.push({index, reason:"missing-id"}); return character; }
    if ((idCounts.get(id) || 0) !== 1) { review.push({index, reason:"duplicate-id"}); return character; }
    const oldServer = record.servidor;
    if (typeof oldServer !== "string" || !oldServer.trim()) { review.push({index, reason:"missing-server"}); return character; }
    // Encontrar o nome de destino não prova uma migração prévia: a string
    // poderia existir antes do job. Só um recibo durável pode comprová-la.
    if (registryNameKey(oldServer) === registryNameKey(target.name)) { review.push({index, reason:"target-server-unverified"}); return character; }
    const resolution = resolveRegistryName(registryBefore, oldServer);
    if (!resolution) { review.push({index, reason:"unknown-server"}); return character; }
    if (!sources.has(resolution.current.id)) return character;
    receipts.push({characterId:id, oldServer, originalServerId:resolution.original.id, previousCurrentServerId:resolution.current.id, targetServerId:target.id});
    return {...record, servidor:target.name} as T;
  });
  return {characters:next, receipts, review};
}

export interface PreviewItem { id: string; name: string; valueKk: number; updatedAtMs?: number }
/** Copia explicitamente uma lista fornecida; não lê, mescla ou grava storage. */
export function previewItemListImport(sourceId: string, selectedSourceId: string, raw: unknown): PreviewItem[] {
  if (!sourceId || sourceId !== selectedSourceId) throw new Error("Selecione a origem da Lista de Itens.");
  if (!Array.isArray(raw)) throw new Error("Lista de Itens não disponível para revisão.");
  const seenNames = new Set<string>(), seenIds = new Set<string>();
  return raw.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Item inválido; revise a lista de origem.");
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== "string" || !entry.id.trim() || typeof entry.name !== "string" || !entry.name.trim() || typeof entry.valueKk !== "number" || !Number.isFinite(entry.valueKk) || entry.valueKk <= 0) throw new Error("Item inválido; revise a lista de origem.");
    const key = registryNameKey(entry.name);
    if (seenIds.has(entry.id) || seenNames.has(key)) throw new Error("Item duplicado; revise a lista de origem.");
    if (entry.updatedAtMs !== undefined && (typeof entry.updatedAtMs !== "number" || !Number.isFinite(entry.updatedAtMs) || entry.updatedAtMs <= 0)) throw new Error("Data de item inválida.");
    seenIds.add(entry.id); seenNames.add(key);
    return {id:entry.id, name:entry.name, valueKk:entry.valueKk, ...(entry.updatedAtMs === undefined ? {} : {updatedAtMs:entry.updatedAtMs as number})};
  });
}
