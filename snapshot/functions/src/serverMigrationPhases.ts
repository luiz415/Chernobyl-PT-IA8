// Coordenação limitada aos testes isolados; não publica catálogo nem abre a trava.
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { parseCatalogCommand } from "./serverCatalogCore.js";
function demoOnly(jobId:string):void {
  if(process.env.FUNCTIONS_EMULATOR!=="true" || !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST??"") || !/^demo-[a-z0-9-]+$/.test(process.env.GCLOUD_PROJECT??"") || !/^[a-z0-9_-]{1,100}$/.test(jobId)) throw new Error("Operação disponível somente em emulador local com projeto demo.");
}
function count(value:unknown):value is number {return typeof value==="number" && Number.isSafeInteger(value) && value>=0;}
/** Começa somente depois do inventário e sem registros a revisar. */
export async function startInventoriedMigration(db:Firestore,jobId:string):Promise<"started"|"already-started"> {
  demoOnly(jobId);
  const jobRef=db.doc(`serverMergeJobs/${jobId}`),metaRef=db.doc("serverCatalogMetadata/current");
  return db.runTransaction(async tx=>{
    const [job,meta,review]=await Promise.all([tx.get(jobRef),tx.get(metaRef),tx.get(db.collection(`serverMergeJobs/${jobId}/reviews`).limit(1))]);
    if(!job.exists || !meta.exists || meta.get("characterWriteFreeze")!==true || meta.get("characterWriteFreezeJobId")!==jobId)throw new Error("Job ou trava inválida.");
    const command=parseCatalogCommand(job.get("command"));
    if(command.kind!=="merge" || command.operationId!==jobId || meta.get("revision")!==command.expectedRevision)throw new Error("Catálogo alterado.");
    if(job.get("state")==="running")return "already-started";
    if(job.get("state")!=="planning" || job.get("inventoryPhase")!=="complete" || job.get("inventoryCursor")!==null || job.get("inventoryReviews")!==0 || !review.empty || !count(job.get("inventoryTasks")??0) || !count(job.get("inventoryProcessed")))throw new Error("Inventário incompleto ou com revisões.");
    const list=await tx.get(db.doc(`serverItemLists/${command.itemSourceId}`));
    if(!list.exists || list.get("serverId")!==command.itemSourceId || list.get("revision")!==command.itemSourceRevision)throw new Error("Lista de origem alterada.");
    tx.update(jobRef,{state:"running",inventoryTasks:job.get("inventoryTasks")??0,completedTasks:0,startedAt:FieldValue.serverTimestamp()});
    return "started";
  });
}
/** Nunca publica ou desbloqueia: apenas sinaliza que falta validar integridade. */
export async function markMigrationForVerification(db:Firestore,jobId:string):Promise<"verification"|"already-verifying"> {
  demoOnly(jobId);
  const jobRef=db.doc(`serverMergeJobs/${jobId}`),metaRef=db.doc("serverCatalogMetadata/current");
  return db.runTransaction(async tx=>{
    const [job,meta,pending]=await Promise.all([tx.get(jobRef),tx.get(metaRef),tx.get(db.collection(`serverMergeJobs/${jobId}/tasks`).where("state","==","pending").limit(1))]);
    if(!job.exists || !meta.exists || meta.get("characterWriteFreeze")!==true || meta.get("characterWriteFreezeJobId")!==jobId)throw new Error("Job ou trava inválida.");
    const command=parseCatalogCommand(job.get("command"));
    if(command.kind!=="merge" || command.operationId!==jobId || meta.get("revision")!==command.expectedRevision)throw new Error("Catálogo alterado.");
    if(job.get("state")==="verifying")return "already-verifying";
    const total=job.get("inventoryTasks"),done=job.get("completedTasks");
    if(job.get("state")!=="running" || !count(total) || !count(done) || done!==total || !pending.empty)throw new Error("Tarefas pendentes ou contadores inconsistentes.");
    tx.update(jobRef,{state:"verifying",verificationStartedAt:FieldValue.serverTimestamp()});
    return "verification";
  });
}
