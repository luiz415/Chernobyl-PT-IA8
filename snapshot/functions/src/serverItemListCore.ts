// Validação do backend para listas de itens por servidor. Não resolve aliases,
// não importa listas legadas e não altera cotações ou históricos financeiros.
export interface ServerListItem { id: string; name: string; valueKk: number; updatedAtMs?: number }
export interface ServerListEdit { serverId: string; expectedRevision: number; items: ServerListItem[] }

export function parseServerListEdit(raw: unknown): ServerListEdit {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Requisição inválida.");
  const input = raw as Record<string, unknown>;
  const serverId = input.serverId;
  const revision = input.expectedRevision;
  if (typeof serverId !== "string" || !/^[a-z0-9_-]{1,100}$/.test(serverId)) throw new Error("ID de servidor inválido.");
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw new Error("Revisão inválida.");
  if (!Array.isArray(input.items) || input.items.length > 2000) throw new Error("Lista inválida ou muito grande.");
  const ids = new Set<string>(), names = new Set<string>();
  const items = input.items.map((value: unknown): ServerListItem => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Item inválido.");
    const item = value as Record<string, unknown>;
    if (typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id)) throw new Error("ID de item inválido.");
    if (typeof item.name !== "string" || !item.name.trim() || item.name.length > 200 || /[\u0000-\u001f\u007f]/.test(item.name)) throw new Error("Nome de item inválido.");
    if (typeof item.valueKk !== "number" || !Number.isFinite(item.valueKk) || item.valueKk <= 0 || item.valueKk > 1e12 || Math.abs(item.valueKk * 10 - Math.round(item.valueKk * 10)) > 1e-6) throw new Error("Valor de item inválido.");
    if (item.updatedAtMs !== undefined && (typeof item.updatedAtMs !== "number" || !Number.isSafeInteger(item.updatedAtMs) || item.updatedAtMs <= 0)) throw new Error("Data de item inválida.");
    const key = item.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
    if (ids.has(item.id) || names.has(key)) throw new Error("Itens duplicados.");
    ids.add(item.id); names.add(key);
    return {id:item.id, name:item.name.trim(), valueKk:item.valueKk, ...(item.updatedAtMs === undefined ? {} : {updatedAtMs:item.updatedAtMs as number})};
  });
  if (Buffer.byteLength(JSON.stringify(items), "utf8") > 600_000) throw new Error("Lista excede o limite de segurança.");
  return {serverId, expectedRevision:revision, items};
}

export function nextServerListRevision(existing: unknown, expectedRevision: number): number {
  if (existing === undefined) {
    if (expectedRevision !== 0) throw new Error("Conflito de revisão.");
    return 1;
  }
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) throw new Error("Lista armazenada inválida.");
  const revision = (existing as Record<string, unknown>).revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision <= 0 || revision !== expectedRevision || revision >= Number.MAX_SAFE_INTEGER) throw new Error("Conflito de revisão.");
  return revision + 1;
}

/** Um lote deve ser validado por completo antes de iniciar a transação. */
export function parseServerListBatch(raw: unknown): ServerListEdit[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Lote inválido.");
  const edits = (raw as Record<string, unknown>).edits;
  if (!Array.isArray(edits) || edits.length < 1 || edits.length > 100) throw new Error("Quantidade de listas inválida.");
  const parsed = edits.map(parseServerListEdit);
  if (new Set(parsed.map(edit => edit.serverId)).size !== parsed.length) throw new Error("Servidor duplicado no lote.");
  if (Buffer.byteLength(JSON.stringify(parsed), "utf8") > 6_000_000) throw new Error("Lote excede o limite de segurança.");
  return parsed;
}
