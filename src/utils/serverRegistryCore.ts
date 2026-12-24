// Núcleo experimental, SEM conexão com Firestore ou interface. Não usar como
// autorização: toda operação administrativa precisa ser validada no backend.
export type RegistryPvp = "Open PVP" | "Retro PVP" | "Non PVP";
export interface RegistryServer {
  id: string;
  name: string;
  aliases: string[];
  pvpType: RegistryPvp;
  transferOpen: boolean;
  successorId: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}
export interface RegistryEvent {
  id: string;
  actorUid: string;
  atMs: number;
  kind: "created" | "edited" | "renamed" | "merged";
  serverId: string;
  sourceIds?: string[];
  oldName?: string;
}
export interface ServerRegistry {
  revision: number;
  servers: RegistryServer[];
  events: RegistryEvent[];
}
export interface RegistryCommandMeta { eventId: string; actorUid: string; atMs: number }
export interface NewRegistryServer { id: string; name: string; pvpType: RegistryPvp; transferOpen: boolean }

export function registryNameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}
function cleanName(name: string): string {
  if (typeof name !== "string") throw new Error("Nome inválido.");
  const clean = name.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!clean || clean.length > 80 || /[\u0000-\u001f\u007f]/.test(clean)) throw new Error("Nome inválido.");
  return clean;
}
function validateId(id: string): void {
  if (typeof id !== "string" || !/^[a-z0-9_-]{1,100}$/.test(id)) throw new Error("ID inválido.");
}
function validateMeta(meta: RegistryCommandMeta, state: ServerRegistry): void {
  validateId(meta.eventId);
  if (typeof meta.actorUid !== "string" || !meta.actorUid.trim() || meta.actorUid.length > 128) throw new Error("Autor inválido.");
  if (!Number.isSafeInteger(meta.atMs) || meta.atMs <= 0) throw new Error("Data inválida.");
  if (state.events.some(event => event.id === meta.eventId)) throw new Error("Operação já registrada.");
}
function validateServerInput(input: NewRegistryServer): string {
  validateId(input.id);
  if (!["Open PVP", "Retro PVP", "Non PVP"].includes(input.pvpType) || typeof input.transferOpen !== "boolean") throw new Error("Metadados inválidos.");
  return cleanName(input.name);
}
function assertNameAvailable(state: ServerRegistry, name: string, exceptId?: string): void {
  const key = registryNameKey(name);
  if (state.servers.some(server => server.id !== exceptId && [server.name, ...server.aliases].some(label => registryNameKey(label) === key))) throw new Error("Nome ou alias já pertence a outro servidor.");
}
function append(state: ServerRegistry, servers: RegistryServer[], event: RegistryEvent): ServerRegistry {
  return {revision: state.revision + 1, servers, events: [...state.events, event]};
}

/** Verifica o catálogo inteiro antes de usá-lo para planejar migrações. */
export function assertRegistryIdentityIntegrity(state: ServerRegistry): void {
  if (!state || !Array.isArray(state.servers)) throw new Error("Catálogo inválido.");
  const ids = new Map<string, RegistryServer>(), names = new Map<string, string>();
  for (const server of state.servers) {
    if (!server || typeof server !== "object") throw new Error("Servidor inválido.");
    validateId(server.id);
    if (ids.has(server.id)) throw new Error("ID duplicado.");
    ids.set(server.id, server);
    if (!Array.isArray(server.aliases) || !(server.successorId === null || typeof server.successorId === "string")) throw new Error("Servidor inválido.");
    for (const label of [server.name, ...server.aliases]) {
      const key = registryNameKey(cleanName(label));
      const owner = names.get(key);
      if (owner !== undefined && owner !== server.id) throw new Error("Nome ou alias ambíguo.");
      names.set(key, server.id);
    }
  }
  for (const server of state.servers) {
    const seen = new Set<string>();
    let current = server;
    while (current.successorId !== null) {
      if (seen.has(current.id)) throw new Error("Ciclo de servidores.");
      seen.add(current.id);
      const next = ids.get(current.successorId);
      if (!next) throw new Error("Sucessor não encontrado.");
      current = next;
    }
  }
}

/** Preserva a identidade original; resolve separadamente o servidor atual. */
export function resolveRegistryName(state: ServerRegistry, value: string): {original: RegistryServer; current: RegistryServer} | null {
  const key = registryNameKey(value);
  if (!key) return null;
  const original = state.servers.find(server => [server.name, ...server.aliases].some(label => registryNameKey(label) === key));
  if (!original) return null;
  let current = original;
  const visited = new Set<string>();
  while (current.successorId) {
    if (visited.has(current.id)) throw new Error("Ciclo de servidores.");
    visited.add(current.id);
    const next = state.servers.find(server => server.id === current.successorId);
    if (!next) throw new Error("Sucessor não encontrado.");
    current = next;
  }
  return {original, current};
}
export function createRegistryServer(state: ServerRegistry, input: NewRegistryServer, meta: RegistryCommandMeta): ServerRegistry {
  validateMeta(meta, state);
  const name = validateServerInput(input);
  if (state.servers.some(server => server.id === input.id)) throw new Error("ID já existe.");
  assertNameAvailable(state, name);
  const server: RegistryServer = {...input, name, aliases: [], successorId: null, createdAtMs: meta.atMs, updatedAtMs: meta.atMs};
  return append(state, [...state.servers, server], {id:meta.eventId, actorUid:meta.actorUid, atMs:meta.atMs, kind:"created", serverId:server.id});
}
export function editRegistryServer(state: ServerRegistry, id: string, changes: {name: string; pvpType: RegistryPvp; transferOpen: boolean}, meta: RegistryCommandMeta): ServerRegistry {
  validateMeta(meta, state);
  const current = state.servers.find(server => server.id === id);
  if (!current || current.successorId) throw new Error("Servidor ativo não encontrado.");
  const name = validateServerInput({id, ...changes});
  assertNameAvailable(state, name, id);
  const renamed = name !== current.name;
  const aliases = [...current.aliases];
  if (renamed && !aliases.some(alias => registryNameKey(alias) === registryNameKey(current.name))) aliases.push(current.name);
  const updated = {...current, ...changes, name, aliases, updatedAtMs:meta.atMs};
  return append(state, state.servers.map(server => server.id === id ? updated : server), {id:meta.eventId, actorUid:meta.actorUid, atMs:meta.atMs, kind:renamed ? "renamed" : "edited", serverId:id, ...(renamed ? {oldName:current.name} : {})});
}
/** O resultado é uma nova identidade. Nenhum dado financeiro é migrado. */
export function mergeRegistryServers(state: ServerRegistry, sourceIds: string[], target: NewRegistryServer, meta: RegistryCommandMeta): ServerRegistry {
  validateMeta(meta, state);
  const name = validateServerInput(target);
  if (sourceIds.length < 2 || new Set(sourceIds).size !== sourceIds.length) throw new Error("Selecione ao menos dois servidores diferentes.");
  if (state.servers.some(server => server.id === target.id)) throw new Error("ID já existe.");
  assertNameAvailable(state, name);
  for (const id of sourceIds) if (!state.servers.some(server => server.id === id && !server.successorId)) throw new Error("Servidor de origem inexistente ou inativo.");
  const next: RegistryServer = {...target, name, aliases:[], successorId:null, createdAtMs:meta.atMs, updatedAtMs:meta.atMs};
  const servers = state.servers.map(server => sourceIds.includes(server.id) ? {...server, successorId:target.id, updatedAtMs:meta.atMs} : server);
  return append(state, [...servers, next], {id:meta.eventId, actorUid:meta.actorUid, atMs:meta.atMs, kind:"merged", serverId:target.id, sourceIds:[...sourceIds]});
}
