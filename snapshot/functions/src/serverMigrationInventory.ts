// Inventário retomável limitado aos arrays de personagens. Não publica merge.
// Não exportado como callable; somente para projeto demo no emulador local.
import { createHash } from "node:crypto";
import { FieldPath, FieldValue, type Firestore } from "firebase-admin/firestore";
import { parseCatalogCommand } from "./serverCatalogCore.js";
import { buildInventoryResolver, type CharacterInventory } from "./serverMigrationInventoryCore.js";

function demoOnly():void {
  if(process.env.FUNCTIONS_EMULATOR!=="true" || !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST??"") || !/^demo-[a-z0-9-]+$/.test(process.env.GCLOUD_PROJECT??"")) throw new Error("Inventário disponível somente em emulador local com projeto demo.");
}
/** Uma página e seu checkpoint são gravados na mesma transação. */
export async function inventoryCharacterPage(db:Firestore, jobId:string):Promise<{phase:string;processed:number;reviews:number}> {
  demoOnly();
  if(!/^[a-z0-9_-]{1,100}$/.test(jobId)) throw new Error("Job inválido.");
  const jobRef=db.doc(`serverMergeJobs/${jobId}`),metaRef=db.doc("serverCatalogMetadata/current");
  return db.runTransaction(async tx=>{
    const [job,meta,catalog]=await Promise.all([tx.get(jobRef),tx.get(metaRef),tx.get(db.collection("serverCatalog"))]);
    if(!job.exists || job.get("state")!=="planning" || !meta.exists || meta.get("characterWriteFreeze")!==true || meta.get("characterWriteFreezeJobId")!==jobId)throw new Error("Job ou trava inválida.");
    const command=parseCatalogCommand(job.get("command"));
    if(command.kind!=="merge" || command.operationId!==jobId || meta.get("revision")!==command.expectedRevision)throw new Error("Catálogo ou comando alterado.");
    const resolver=buildInventoryResolver(catalog.docs.map(snapshot=>{const data=snapshot.data();if(data.id!==snapshot.id)throw new Error("ID de catálogo inconsistente.");return data;}),command.sourceIds,command.target);
    const phase:unknown=job.get("inventoryPhase")??"userCharacters",cursor:unknown=job.get("inventoryCursor")??null;
    if(phase!=="userCharacters" && phase!=="sharedCharacters" && phase!=="complete")throw new Error("Checkpoint inválido.");
    if(!(cursor===null || typeof cursor==="string" && cursor.length>0 && !cursor.includes("/")))throw new Error("Cursor inválido.");
    const processed:unknown=job.get("inventoryProcessed")??0,reviews:unknown=job.get("inventoryReviews")??0,taskCount:unknown=job.get("inventoryTasks")??0;
    if(typeof processed!=="number" || !Number.isSafeInteger(processed) || processed<0 || typeof reviews!=="number" || !Number.isSafeInteger(reviews) || reviews<0 || typeof taskCount!=="number" || !Number.isSafeInteger(taskCount) || taskCount<0)throw new Error("Contadores inválidos.");
    if(phase==="complete")return {phase,processed,reviews};
    let query=db.collection(phase).orderBy(FieldPath.documentId()).limit(25);
    if(cursor!==null)query=query.startAfter(cursor);
    const page=await tx.get(query);
    let addedReviews=0, addedTasks=0;
    for(const snapshot of page.docs) {
      const id=createHash("sha256").update(`${phase}/${snapshot.id}`).digest("hex");
      const data=snapshot.data();
      let planned:CharacterInventory;
      try {planned=resolver(data.characters);} catch {planned={changes:[],review:[{index:-1,reason:"invalid-characters"}]};}
      const size = Buffer.byteLength(JSON.stringify(planned.changes), "utf8");
      if (snapshot.id.length>128 || planned.changes.length>2000 || size>500000) planned.review.push({index:-1,reason:"document-too-large"});
      if(planned.review.length) {
        addedReviews++;
        tx.create(db.doc(`serverMergeJobs/${jobId}/reviews/${id}`),{collection:phase,documentId:snapshot.id,issues:planned.review.slice(0,100),issueCount:planned.review.length});
      } else if(planned.changes.length) {
        addedTasks++;
        tx.create(db.doc(`serverMergeJobs/${jobId}/tasks/${id}`),{state:"pending",collection:phase,documentId:snapshot.id,changes:planned.changes});
      }
    }
    // Uma página curta encerra a coleção; páginas cheias exigem nova leitura.
    const nextPhase=page.size<25 ? phase==="userCharacters"?"sharedCharacters":"complete" : phase;
    const nextCursor=nextPhase===phase ? page.docs[page.docs.length-1].id : null;
    const result={phase:nextPhase,processed:processed+page.size,reviews:reviews+addedReviews};
    tx.update(jobRef,{inventoryPhase:nextPhase,inventoryCursor:nextCursor,inventoryProcessed:result.processed,inventoryReviews:result.reviews,inventoryTasks:taskCount+addedTasks,inventoryUpdatedAt:FieldValue.serverTimestamp()});
    return result;
  });
}
