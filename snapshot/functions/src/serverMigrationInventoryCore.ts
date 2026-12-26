// Validação e planejamento de arrays privados/compartilhados. Sem I/O.
// Nunca identifica personagens pelo nome e nunca altera dados financeiros.
export interface InventoryServer {id:string;name:string;aliases:string[];active:boolean;successorId:string|null}
export interface InventoryChange {characterId:string;oldServer:string;originalServerId:string;previousCurrentServerId:string}
export interface InventoryReview {index:number;reason:"invalid-character"|"missing-id"|"duplicate-id"|"missing-server"|"unknown-server"|"target-server-unverified"|"invalid-characters"|"document-too-large"}
export interface CharacterInventory {changes:InventoryChange[];review:InventoryReview[]}
const validId=(value:unknown):value is string=>typeof value==="string" && /^[a-z0-9_-]{1,100}$/.test(value);
function key(value:string):string {return value.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("pt-BR");}
function validName(value:unknown):value is string {return typeof value==="string" && !!key(value) && value.length<=80 && !/[\u0000-\u001f\u007f/]/.test(value.normalize("NFKC"));}
export function buildInventoryResolver(raw:unknown, sourceIds:string[], target:{id:string;name:string}): (characters:unknown)=>CharacterInventory {
  if (!Array.isArray(raw) || raw.length>10000 || !Array.isArray(sourceIds) || sourceIds.length<2 || new Set(sourceIds).size!==sourceIds.length || sourceIds.some(id=>!validId(id)) || !validId(target.id) || !validName(target.name)) throw new Error("Catálogo ou comando inválido.");
  const byId=new Map<string,InventoryServer>(),byName=new Map<string,InventoryServer>();
  for (const value of raw) {
    if (!value || typeof value!=="object" || Array.isArray(value)) throw new Error("Servidor inválido.");
    const r=value as Record<string,unknown>;
    if (!validId(r.id) || !validName(r.name) || !Array.isArray(r.aliases) || r.aliases.length>100 || !r.aliases.every(validName) || typeof r.active!=="boolean" || !(r.successorId===null || validId(r.successorId)) || r.active!==(r.successorId===null) || byId.has(r.id)) throw new Error("Servidor inválido.");
    const server:InventoryServer={id:r.id,name:r.name,aliases:[...r.aliases],active:r.active,successorId:r.successorId};byId.set(server.id,server);
    for (const label of [server.name,...server.aliases]) {const normalized=key(label), previous=byName.get(normalized);if(previous && previous.id!==server.id)throw new Error("Nome ou alias ambíguo.");byName.set(normalized,server);}
  }
  if (byId.has(target.id) || byName.has(key(target.name)) || sourceIds.some(id=>!byId.get(id)?.active)) throw new Error("Origens ou destino inválidos.");
  const current=new Map<string,InventoryServer>();
  for(const server of byId.values()) {let row=server;const seen=new Set<string>();while(row.successorId!==null){if(seen.has(row.id))throw new Error("Ciclo de servidores.");seen.add(row.id);const next=byId.get(row.successorId);if(!next)throw new Error("Sucessor ausente.");row=next;}current.set(server.id,row);}
  const sources=new Set(sourceIds),targetKey=key(target.name);
  return (characters:unknown):CharacterInventory=>{
    if (!Array.isArray(characters)) throw new Error("Array de personagens inválido.");
    const counts=new Map<string,number>();
    for(const row of characters)if(row && typeof row==="object" && !Array.isArray(row)){const id=(row as Record<string,unknown>).id;if(typeof id==="string" && id.trim())counts.set(id,(counts.get(id)||0)+1);}
    const changes:InventoryChange[]=[],review:InventoryReview[]=[];
    characters.forEach((value:unknown,index:number)=>{
      if(!value || typeof value!=="object" || Array.isArray(value)){review.push({index,reason:"invalid-character"});return;}
      const row=value as Record<string,unknown>,id=row.id,old=row.servidor;
      if(typeof id!=="string" || !id.trim() || id.length>200 || /[\u0000-\u001f\u007f]/.test(id)){review.push({index,reason:"missing-id"});return;}
      if(counts.get(id)!==1){review.push({index,reason:"duplicate-id"});return;}
      if(typeof old!=="string" || !old.trim() || old.length>200 || /[\u0000-\u001f\u007f]/.test(old)){review.push({index,reason:"missing-server"});return;}
      if(key(old)===targetKey){review.push({index,reason:"target-server-unverified"});return;}
      const original=byName.get(key(old));if(!original){review.push({index,reason:"unknown-server"});return;}
      const resolved=current.get(original.id)!;if(sources.has(resolved.id)) changes.push({characterId:id,oldServer:old,originalServerId:original.id,previousCurrentServerId:resolved.id});
    });
    return {changes,review};
  };
}
