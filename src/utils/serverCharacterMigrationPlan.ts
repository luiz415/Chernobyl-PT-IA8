// Planejamento puro: não lê/grava Firestore e não autoriza execução.
// Abrange SOMENTE arrays characters nas duas coleções aqui enumeradas.
import { previewCharacterMerge, type CharacterMigrationReceipt, type CharacterMigrationReview } from "./serverMergePreview";
import type { ServerRegistry } from "./serverRegistryCore";

export interface CharacterDocumentInput {
  collection: "userCharacters" | "sharedCharacters";
  documentId: string;
  // Token obtido de snapshot confirmado pelo servidor, não do campo updatedAt do cliente.
  versionToken: string;
  data: unknown;
}
export interface CharacterDocumentPlan {
  collection: CharacterDocumentInput["collection"];
  documentId: string;
  versionToken: string;
  characters: unknown[];
  receipts: CharacterMigrationReceipt[];
  review: CharacterMigrationReview[];
}
export interface CharacterMigrationPlan {
  documents: CharacterDocumentPlan[];
  invalidDocuments: {collection: CharacterDocumentInput["collection"]; documentId: string; reason: "invalid-characters"}[];
}

/** Não gera patches para documentos inválidos e nunca procura personagens por nome. */
export function planCharacterDocuments(registry:ServerRegistry, sourceIds:string[], target:{id:string;name:string}, input:CharacterDocumentInput[]):CharacterMigrationPlan {
  if (!Array.isArray(input)) throw new Error("Inventário inválido.");
  // Valida o catálogo e os argumentos mesmo quando não há documentos.
  previewCharacterMerge(registry, sourceIds, target, []);
  const seen = new Set<string>(), documents:CharacterDocumentPlan[] = [], invalidDocuments:CharacterMigrationPlan["invalidDocuments"] = [];
  for (const doc of input) {
    if (!doc || (doc.collection !== "userCharacters" && doc.collection !== "sharedCharacters") || typeof doc.documentId !== "string" || !doc.documentId || doc.documentId.includes("/") || typeof doc.versionToken !== "string" || !doc.versionToken) throw new Error("Referência ou versão de documento inválida.");
    const key = `${doc.collection}/${doc.documentId}`;
    if (seen.has(key)) throw new Error("Documento duplicado no inventário.");
    seen.add(key);
    if (!doc.data || typeof doc.data !== "object" || Array.isArray(doc.data) || !Array.isArray((doc.data as Record<string,unknown>).characters)) {
      invalidDocuments.push({collection:doc.collection,documentId:doc.documentId,reason:"invalid-characters"});
      continue;
    }
    const result = previewCharacterMerge(registry, sourceIds, target, (doc.data as {characters:unknown[]}).characters);
    if (result.receipts.length || result.review.length) documents.push({collection:doc.collection,documentId:doc.documentId,versionToken:doc.versionToken,...result});
  }
  return {documents,invalidDocuments};
}
