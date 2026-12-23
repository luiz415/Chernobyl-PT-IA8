export type ServerPvp = "Open PVP" | "Retro PVP" | "Non PVP";
export interface ServerSpec { id: string; name: string; pvpType: ServerPvp; transferOpen: boolean }
export type CatalogCommand =
  | {kind:"create"; operationId:string; expectedRevision:number; target:ServerSpec}
  | {kind:"edit"; operationId:string; expectedRevision:number; target:ServerSpec}
  | {kind:"merge"; operationId:string; expectedRevision:number; target:ServerSpec; sourceIds:string[]; itemSourceId:string; itemSourceRevision:number};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dados inválidos.");
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9_-]{1,100}$/.test(value)) throw new Error("ID inválido.");
  return value;
}
function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER) throw new Error("Revisão inválida.");
  return value;
}
export function catalogNameKey(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}
export function catalogNameId(value: string): string {
  return Buffer.from(catalogNameKey(value), "utf8").toString("base64url");
}
function spec(value: unknown): ServerSpec {
  const raw = object(value);
  const serverId = id(raw.id);
  if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 80 || /[\u0000-\u001f\u007f/]/.test(raw.name)) throw new Error("Nome inválido.");
  const name = raw.name.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f/]/.test(name) || Buffer.byteLength(name, "utf8") > 300) throw new Error("Nome inválido.");
  if (raw.pvpType !== "Open PVP" && raw.pvpType !== "Retro PVP" && raw.pvpType !== "Non PVP") throw new Error("Tipo de PVP inválido.");
  if (typeof raw.transferOpen !== "boolean") throw new Error("Transferência inválida.");
  return {id:serverId, name, pvpType:raw.pvpType, transferOpen:raw.transferOpen};
}
export function parseCatalogCommand(value: unknown): CatalogCommand {
  const raw = object(value);
  const operationId = id(raw.operationId);
  const expectedRevision = revision(raw.expectedRevision);
  const target = spec(raw.target);
  if (raw.kind === "create" || raw.kind === "edit") return {kind:raw.kind, operationId, expectedRevision, target};
  if (raw.kind !== "merge" || !Array.isArray(raw.sourceIds) || raw.sourceIds.length < 2 || raw.sourceIds.length > 20) throw new Error("Merge inválido.");
  const sourceIds = raw.sourceIds.map(id);
  if (new Set(sourceIds).size !== sourceIds.length || sourceIds.includes(target.id)) throw new Error("Origens repetidas ou inválidas.");
  const itemSourceId = id(raw.itemSourceId);
  const itemSourceRevision = revision(raw.itemSourceRevision);
  if (itemSourceId === target.id || itemSourceRevision === 0) throw new Error("Origem da lista inválida.");
  return {kind:"merge", operationId, expectedRevision, target, sourceIds, itemSourceId, itemSourceRevision};
}
