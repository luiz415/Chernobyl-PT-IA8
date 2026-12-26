// Verificação incremental de recibos e estado dos personagens. Nunca publica
// catálogo nem remove a manutenção. Somente emulador/projeto demo.
import { FieldPath, FieldValue, type Firestore } from "firebase-admin/firestore";
import { parseCatalogCommand } from "./serverCatalogCore.js";
function demoOnly(jobId:string):void {
  if(process.env.FUNCTIONS_EMULATOR!=="true" || !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST??"") || !/^demo-[a-z0-9-]+$/.test(process.env.GCLOUD_PROJECT??"") || !/^[a-z0-9_-]{1,100}$/.test(jobId)) throw new Error("Verificação disponível somente em emulador local com projeto demo.");
}
const isCount=(v:unknown):v is number=>typeof v==="number" && Number.isSafeInteger(v) && v>=0;
const isId=(v:unknown):v is string=>typeof v==="string" && /^[a-z0-9_-]{1,100}$/.test(v);
function record(value:unknown):Record<string,unknown> {if(!value || typeof value!=="object" || Array.isArray(value))throw new Error("Registro inválido.");return value as Record<string,unknown>;}
function validateChanges(raw:unknown, sources:readonly string[]):Array<{characterId:string;oldServer:string;originalServerId:string;previousCurrentServerId:string}> {
  if(!Array.isArray(raw)||raw.length<1||raw.length>2000)throw new Error("Alterações inválidas.");
  const ids=new Set<string>();
  return raw.map(value=>{const row=record(value),id=row.characterId,old=row.oldServer,origin=row.originalServerId,current=row.previousCurrentServerId;
    if(typeof id!=="string" || !id.trim() || id.length>200 || /[\u0000-\u001f\u007f]/.test(id) || ids.has(id) || typeof old!=="string" || !old.trim() || old.length>200 || /[\u0000-\u001f\u007f]/.test(old) || !isId(origin) || !isId(current) || !sources.includes(current))throw new Error("Alteração inválida.");
    ids.add(id);return {characterId:id,oldServer:old,originalServerId:origin,previousCurrentServerId:current};});
}
/** Confere até 20 tarefas por transação, sem considerar a migração publicada. */
export async function verifyCharacterMigrationPage(db:Firestore,jobId:string):Promise<{verified:number;finished:boolean}> {
  demoOnly(jobId);
  const jobRef=db.doc(`serverMergeJobs/${jobId}`),metaRef=db.doc("serverCatalogMetadata/current");
  return db.runTransaction(async tx=>{
    const [job,meta]=await Promise.all([tx.get(jobRef),tx.get(metaRef)]);
    if(!job.exists || job.get("state")!=="verifying" || !meta.exists || meta.get("characterWriteFreeze")!==true || meta.get("characterWriteFreezeJobId")!==jobId)throw new Error("Job ou trava inválida.");
    const cmd=parseCatalogCommand(job.get("command"));
    if(cmd.kind!=="merge" || cmd.operationId!==jobId || meta.get("revision")!==cmd.expectedRevision || job.get("targetServerId")!==cmd.target.id || job.get("targetName")!==cmd.target.name)throw new Error("Catálogo ou destino alterado.");
    const total=job.get("inventoryTasks"),completed=job.get("completedTasks"),verified=job.get("verifiedTasks")??0,cursor=job.get("verificationCursor")??null,phase=job.get("verificationPhase")??"scanning";
    if(!isCount(total)||!isCount(completed)||completed!==total||!isCount(verified)||verified>total || !(cursor===null || isId(cursor)) || !(phase==="scanning" || phase==="verified"))throw new Error("Checkpoint inválido.");
    if(phase==="verified") {if(verified!==total)throw new Error("Contador inválido.");return {verified,finished:true};}
    let query=db.collection(`serverMergeJobs/${jobId}/tasks`).orderBy(FieldPath.documentId()).limit(20);
    if(cursor!==null)query=query.startAfter(cursor);
    const page=await tx.get(query);
    const rows=page.docs.map(task=>{const data=record(task.data());
      if(task.id.length>100 || !isId(task.id) || data.state!=="done" || (data.collection!=="userCharacters" && data.collection!=="sharedCharacters") || typeof data.documentId!=="string" || !data.documentId || data.documentId.length>128 || data.documentId.includes("/"))throw new Error("Tarefa inválida.");
      return {id:task.id,data,changes:validateChanges(data.changes,cmd.sourceIds)};
    });
    const related=await Promise.all(rows.map(row=>Promise.all([tx.get(db.doc(`serverMergeJobs/${jobId}/receipts/${row.id}`)),tx.get(db.doc(`${row.data.collection}/${row.data.documentId}`))])));
    rows.forEach((row,index)=>{
      const [receipt,characterDoc]=related[index];if(!receipt.exists || !characterDoc.exists)throw new Error("Recibo ou documento ausente.");
      const saved=record(receipt.data());
      if(saved.jobId!==jobId || saved.taskId!==row.id || saved.collection!==row.data.collection || saved.documentId!==row.data.documentId || saved.targetServerId!==cmd.target.id || saved.targetName!==cmd.target.name)throw new Error("Recibo inconsistente.");
      const savedChanges=validateChanges(saved.changes,cmd.sourceIds);
      if(savedChanges.length!==row.changes.length || row.changes.some((change,i)=>{const prior=savedChanges[i];return prior.characterId!==change.characterId || prior.oldServer!==change.oldServer || prior.originalServerId!==change.originalServerId || prior.previousCurrentServerId!==change.previousCurrentServerId;}))throw new Error("Recibo inconsistente.");
      const chars=characterDoc.get("characters");if(!Array.isArray(chars))throw new Error("Personagens inválidos.");
      const matches=new Map<string,unknown[]>();for(const value of chars)if(value && typeof value==="object" && !Array.isArray(value)){const id=(value as Record<string,unknown>).id;if(typeof id==="string")matches.set(id,[...(matches.get(id)??[]),value]);}
      for(const change of row.changes){const found=matches.get(change.characterId);if(!found || found.length!==1 || record(found[0]).servidor!==cmd.target.name)throw new Error("Personagem divergente.");}
    });
    const next=verified+page.size,finished=page.size<20;
    if(next>total || finished && next!==total)throw new Error("Quantidade de tarefas divergente.");
    tx.update(jobRef,{verifiedTasks:next,verificationCursor:finished?null:page.docs[page.docs.length-1].id,verificationPhase:finished?"verified":"scanning",verificationUpdatedAt:FieldValue.serverTimestamp()});
    return {verified:next,finished};
  });
}
