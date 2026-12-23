// Resolução exclusivamente de rótulo para mensagens. Nunca aplicar a
// cotações RC, IDs de leilão, snapshots ou dados armazenados.
export type DisplayServerResolver = (value: string) => string;
function key(value:string):string { return value.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("pt-BR"); }
function validName(value:unknown): value is string {
  return typeof value === "string" && !!key(value) && value.length <= 80 && !/[\u0000-\u001f\u007f/]/.test(value.normalize("NFKC"));
}
export function buildDisplayServerResolver(raw: unknown): DisplayServerResolver {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 10000) throw new Error("Catálogo inválido.");
  const entries = new Map<string,{id:string; name:string; successorId:string|null}>();
  const names = new Map<string,string>();
  for (const value of raw) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Servidor inválido.");
    const row = value as Record<string,unknown>;
    if (typeof row.id !== "string" || !/^[a-z0-9_-]{1,100}$/.test(row.id) || !validName(row.name) || !Array.isArray(row.aliases) || row.aliases.length > 100 || row.aliases.some(alias=>!validName(alias)) || typeof row.active !== "boolean" || !(row.successorId === null || typeof row.successorId === "string" && /^[a-z0-9_-]{1,100}$/.test(row.successorId)) || row.active !== (row.successorId === null)) throw new Error("Servidor inválido.");
    if (entries.has(row.id)) throw new Error("ID duplicado.");
    entries.set(row.id,{id:row.id,name:row.name,successorId:row.successorId as string|null});
    for (const name of [row.name,...row.aliases as string[]]) {
      const normalized=key(name), old=names.get(normalized);
      if (old && old !== row.id) throw new Error("Nome duplicado.");
      names.set(normalized,row.id);
    }
  }
  const currentNames = new Map<string,string>();
  for (const origin of entries.values()) {
    let current=origin;const seen=new Set<string>();
    while(current.successorId) {
      if(seen.has(current.id)) throw new Error("Ciclo de servidores.");
      seen.add(current.id);
      const next=entries.get(current.successorId);
      if(!next) throw new Error("Sucessor ausente.");
      current=next;
    }
    currentNames.set(origin.id,current.name);
  }
  return value => {const original=names.get(key(value));return original ? currentNames.get(original)! : value;};
}
