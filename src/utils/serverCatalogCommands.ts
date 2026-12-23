import type { CatalogProjection } from "./serverCatalogProjection";

export type CatalogCommandKind = "create" | "edit" | "merge";
export interface CatalogCommandDraft {
  kind: CatalogCommandKind;
  name: string;
  pvpType: string;
  transfer: string;
  editId: string;
  sourceIds: string[];
  itemSourceId: string;
  itemSourceRevision: number | null;
}
/** Validação de conveniência. O backend continua sendo a autoridade. */
export function buildCatalogCommand(draft: CatalogCommandDraft, projection: CatalogProjection, revision: number, operationId: string, newServerId: string): Record<string, unknown> {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("Atualize o catálogo antes de continuar.");
  if (!/^[a-z0-9_-]{1,100}$/.test(operationId) || !/^[a-z0-9_-]{1,100}$/.test(newServerId)) throw new Error("Não foi possível gerar identificadores seguros.");
  const name = draft.name.normalize("NFKC").trim().replace(/\s+/g," ");
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f/]/.test(name)) throw new Error("Informe um nome válido para o servidor.");
  if (!["Open PVP","Retro PVP","Non PVP"].includes(draft.pvpType)) throw new Error("Selecione o tipo de PVP.");
  if (!["open","closed"].includes(draft.transfer)) throw new Error("Selecione o status de transferência.");
  const editing = projection.activeEntries.find(server => server.id === draft.editId);
  if (draft.kind === "edit" && !editing) throw new Error("Selecione um servidor ativo.");
  const id = draft.kind === "edit" ? editing!.id : newServerId;
  const collision = projection.resolveName(name);
  if (collision && (draft.kind !== "edit" || collision.original.id !== id)) throw new Error("Nome ou alias já pertence a outro servidor.");
  const target = {id,name,pvpType:draft.pvpType,transferOpen:draft.transfer === "open"};
  if (draft.kind !== "merge") return {kind:draft.kind,operationId,expectedRevision:revision,target};
  if (draft.sourceIds.length < 2 || draft.sourceIds.length > 20 || new Set(draft.sourceIds).size !== draft.sourceIds.length || draft.sourceIds.some(source => !projection.activeEntries.some(server => server.id === source))) throw new Error("Selecione entre dois e vinte servidores ativos distintos.");
  if (!projection.activeEntries.some(server => server.id === draft.itemSourceId) || !Number.isSafeInteger(draft.itemSourceRevision) || (draft.itemSourceRevision ?? 0) < 1) throw new Error("Selecione e confira uma Lista de Itens remota.");
  return {kind:"merge",operationId,expectedRevision:revision,target,sourceIds:[...draft.sourceIds],itemSourceId:draft.itemSourceId,itemSourceRevision:draft.itemSourceRevision};
}
