// Projeção pura preparatória: não instala listeners nem modifica o catálogo fixo.
// Identidade histórica (originId) e identidade operacional (currentId) são
// deliberadamente distintas; não usar currentId para consultar preços antigos.
export interface CatalogEntry {
  id: string;
  name: string;
  aliases: string[];
  active: boolean;
  successorId: string | null;
  pvpType: "Open PVP" | "Retro PVP" | "Non PVP" | null;
  transferOpen: boolean | null;
}
export interface CatalogProjection {
  entries: readonly CatalogEntry[];
  activeEntries: readonly CatalogEntry[];
  resolveName: (name: string) => {original: CatalogEntry; current: CatalogEntry} | null;
}
function nameKey(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("pt-BR");
}
function validId(value: unknown): value is string { return typeof value === "string" && /^[a-z0-9_-]{1,100}$/.test(value); }
function validName(value: unknown): value is string { return typeof value === "string" && !!nameKey(value) && value.length <= 80 && !/[\u0000-\u001f\u007f/]/.test(value.normalize("NFKC")); }
export function projectServerCatalog(raw: unknown): CatalogProjection {
  if (!Array.isArray(raw) || raw.length > 10000) throw new Error("Catálogo inválido.");
  const ids = new Map<string, CatalogEntry>(), names = new Map<string, CatalogEntry>();
  const entries = raw.map((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Servidor inválido.");
    const row = value as Record<string, unknown>;
    if (!validId(row.id) || !validName(row.name) || !Array.isArray(row.aliases) || row.aliases.length > 100 || !row.aliases.every(validName) || typeof row.active !== "boolean" || !(row.successorId === null || validId(row.successorId)) || row.active !== (row.successorId === null) || !((row.pvpType === "Open PVP" || row.pvpType === "Retro PVP" || row.pvpType === "Non PVP") && typeof row.transferOpen === "boolean" || (!row.active && row.pvpType === null && row.transferOpen === null))) throw new Error("Servidor inválido.");
    if (ids.has(row.id)) throw new Error("ID duplicado.");
    const entry: CatalogEntry = {id:row.id, name:row.name, aliases:[...row.aliases], active:row.active, successorId:row.successorId, pvpType:row.pvpType, transferOpen:row.transferOpen};
    ids.set(entry.id,entry);
    for (const label of [entry.name,...entry.aliases]) {
      const key = nameKey(label), old = names.get(key);
      if (old && old.id !== entry.id) throw new Error("Nome ou alias duplicado.");
      names.set(key,entry);
    }
    return entry;
  });
  const currentById = new Map<string,CatalogEntry>();
  for (const origin of entries) {
    let entry = origin;
    const seen = new Set<string>();
    while (entry.successorId) {
      if (seen.has(entry.id)) throw new Error("Ciclo de sucessores.");
      seen.add(entry.id);
      const successor = ids.get(entry.successorId);
      if (!successor) throw new Error("Sucessor desconhecido.");
      entry = successor;
    }
    currentById.set(origin.id,entry);
  }
  return {entries, activeEntries:entries.filter(entry => entry.active), resolveName(value) {
    if (typeof value !== "string") return null;
    const original = names.get(nameKey(value));
    return original ? {original, current:currentById.get(original.id)!} : null;
  }};
}
