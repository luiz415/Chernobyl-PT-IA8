// Núcleo de reconciliação por ID de servidor, sem I/O nem gravação automática.
export interface RemoteListItem { id:string; name:string; valueKk:number; updatedAtMs?:number }
export interface VersionedServerList { serverId:string; revision:number; items:RemoteListItem[] }
export type ServerLists = Record<string,VersionedServerList>;
export interface ServerListEdit {serverId:string; expectedRevision:number; items:RemoteListItem[]}
export interface PreparedServerListBatch {edits:ServerListEdit[]; conflicts:string[]; requiresImportConfirmation:string[]}

function itemsEqual(a:readonly RemoteListItem[], b:readonly RemoteListItem[]):boolean {
  return a.length === b.length && a.every((item,index) => {
    const other=b[index];
    return item.id===other.id && item.name===other.name && item.valueKk===other.valueKk && item.updatedAtMs===other.updatedAtMs;
  });
}
/**
 * Compara rascunho com a base observada no início e com o snapshot atual.
 * Não junta automaticamente listas concorrentes e não autoriza importar
 * uma lista local se não houver base remota sem confirmação explícita.
 */
export function prepareServerListBatch(base:ServerLists, current:ServerLists, drafts:Record<string,RemoteListItem[]>, confirmedFresh:boolean, approvedImports:readonly string[] = []):PreparedServerListBatch {
  if (!confirmedFresh) throw new Error("Aguarde uma leitura confirmada pelo servidor antes de salvar.");
  const imports=new Set(approvedImports), edits:ServerListEdit[]=[], conflicts:string[]=[], requiresImportConfirmation:string[]=[];
  for (const [id,items] of Object.entries(drafts)) {
    if (!/^[a-z0-9_-]{1,100}$/.test(id) || !Array.isArray(items)) throw new Error("Rascunho de lista inválido.");
    const previous=Object.prototype.hasOwnProperty.call(base,id) ? base[id] : undefined;
    const latest=Object.prototype.hasOwnProperty.call(current,id) ? current[id] : undefined;
    if ((previous && previous.serverId!==id) || (latest && latest.serverId!==id)) throw new Error("Identidade inconsistente.");
    if (previous && itemsEqual(previous.items,items)) continue;
    if (latest && itemsEqual(latest.items,items)) continue;
    if (!previous && !latest && !imports.has(id)) {requiresImportConfirmation.push(id);continue;}
    if ((previous?.revision ?? 0)!==(latest?.revision ?? 0) || (previous && latest && !itemsEqual(previous.items,latest.items))) {conflicts.push(id);continue;}
    edits.push({serverId:id,expectedRevision:latest?.revision ?? 0,items:items.map(item=>({...item}))});
  }
  // Nunca enviar um lote parcial quando qualquer servidor exige revisão.
  return {edits:conflicts.length || requiresImportConfirmation.length ? [] : edits,conflicts,requiresImportConfirmation};
}

/** Valida integralmente um documento remoto; não remove itens problemáticos. */
export function parseRemoteServerList(id:string, raw:unknown):VersionedServerList {
  if (!/^[a-z0-9_-]{1,100}$/.test(id) || !raw || typeof raw!=="object" || Array.isArray(raw)) throw new Error("Lista remota inválida.");
  const data=raw as Record<string,unknown>;
  if (data.serverId!==id || typeof data.revision!=="number" || !Number.isSafeInteger(data.revision) || data.revision<1 || !Array.isArray(data.items) || data.items.length>2000) throw new Error("Lista remota inválida.");
  const ids=new Set<string>(), names=new Set<string>();
  const items=data.items.map((value:unknown):RemoteListItem=>{
    if (!value || typeof value!=="object" || Array.isArray(value)) throw new Error("Item remoto inválido.");
    const item=value as Record<string,unknown>;
    if (typeof item.id!=="string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || typeof item.name!=="string" || !item.name.trim() || item.name.length>200 || /[\u0000-\u001f\u007f]/.test(item.name) || typeof item.valueKk!=="number" || !Number.isFinite(item.valueKk) || item.valueKk<=0 || item.valueKk>1e12 || Math.abs(item.valueKk*10-Math.round(item.valueKk*10))>1e-6 || (item.updatedAtMs!==undefined && (typeof item.updatedAtMs!=="number" || !Number.isSafeInteger(item.updatedAtMs) || item.updatedAtMs<=0))) throw new Error("Item remoto inválido.");
    const key=item.name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[’`´]/g,"'").replace(/\s+/g," ").trim().toLowerCase();
    if (ids.has(item.id) || names.has(key)) throw new Error("Itens remotos duplicados.");
    ids.add(item.id); names.add(key);
    return {id:item.id,name:item.name.trim(),valueKk:item.valueKk,...(item.updatedAtMs===undefined?{}:{updatedAtMs:item.updatedAtMs as number})};
  });
  return {serverId:id,revision:data.revision,items};
}
