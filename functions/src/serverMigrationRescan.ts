// Verificação independente das duas coleções inventariadas. Exclusiva de demo;
// não cobre outras referências e não libera a publicação nem a manutenção.
import { createHash } from "node:crypto";
import { FieldPath, FieldValue, type Firestore } from "firebase-admin/firestore";
import { parseCatalogCommand } from "./serverCatalogCore.js";
import { buildInventoryResolver } from "./serverMigrationInventoryCore.js";

export async function rescanCharacterMigrationPage(db:Firestore,jobId:string):Promise<{phase:string;processed:number}> {
  if(process.env.FUNCTIONS_EMULATOR!=="true" || !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST??"") || !/^demo-[a-z0-9-]+$/.test(process.env.GCLOUD_PROJECT??"") || !/^[a-z0-9_-]{1,100}$/.test(jobId)) throw new Error("Verificação disponível somente em emulador local com projeto demo.");
  const jobRef=db.doc(`serverMergeJobs/${jobId}`), metaRef=db.doc("serverCatalogMetadata/current");
  return db.runTransaction(async tx=>{
    const [job,meta,catalog]=await Promise.all([tx.get(jobRef),tx.get(metaRef),tx.get(db.collection("serverCatalog"))]);
    if(!job.exists || job.get("state")!=="verifying" || job.get("verificationPhase")!=="verified" || !meta.exists || meta.get("characterWriteFreeze")!==true || meta.get("characterWriteFreezeJobId")!==jobId)throw new Error("Job, verificação ou trava inválida.");
    const command=parseCatalogCommand(job.get("command"));
    if(command.kind!=="merge" || command.operationId!==jobId || meta.get("revision")!==command.expectedRevision || job.get("targetServerId")!==command.target.id || job.get("targetName")!==command.target.name)throw new Error("Catálogo ou destino alterado.");
    const resolver=buildInventoryResolver(catalog.docs.map(s=>{const data=s.data();if(data.id!==s.id)throw new Error("ID de catálogo inconsistente.");return data;}),command.sourceIds,command.target);
    const phase:unknown=job.get("rescanPhase")??"userCharacters", cursor:unknown=job.get("rescanCursor")??null, processed:unknown=job.get("rescanProcessed")??0, expected:unknown=job.get("inventoryProcessed");
    if((phase!=="userCharacters" && phase!=="sharedCharacters" && phase!=="complete") || !(cursor===null || typeof cursor==="string" && cursor.length>0 && !cursor.includes("/")) || typeof processed!=="number" || !Number.isSafeInteger(processed) || processed<0 || typeof expected!=="number" || !Number.isSafeInteger(expected) || expected<0 || processed>expected)throw new Error("Checkpoint inválido.");
    if(phase==="complete") {if(processed!==expected)throw new Error("Quantidade divergente.");return {phase,processed};}
    let query=db.collection(phase).orderBy(FieldPath.documentId()).limit(20);if(cursor!==null)query=query.startAfter(cursor);
    const page=await tx.get(query);
    const tasks=await Promise.all(page.docs.map(s=>tx.get(db.doc(`serverMergeJobs/${jobId}/tasks/${createHash("sha256").update(`${phase}/${s.id}`).digest("hex")}`))));
    page.docs.forEach((snapshot,i)=>{
      const characters=snapshot.get("characters");const result=resolver(characters), task=tasks[i];
      if(result.changes.length || result.review.some(issue=>issue.reason!=="target-server-unverified"))throw new Error("Documento divergente ou ambíguo; revisão necessária.");
      const targetIndexes=result.review.map(issue=>issue.index);
      if(targetIndexes.length===0) {if(task.exists)throw new Error("Tarefa sem personagens migrados.");return;}
      if(!task.exists || task.get("state")!=="done" || task.get("collection")!==phase || task.get("documentId")!==snapshot.id || !Array.isArray(task.get("changes")))throw new Error("Personagem de destino sem tarefa válida.");
      const changes=task.get("changes") as unknown[];
      const expectedIds=new Set<string>();for(const change of changes){if(!change || typeof change!=="object" || Array.isArray(change) || typeof (change as Record<string,unknown>).characterId!=="string")throw new Error("Tarefa inválida.");expectedIds.add((change as Record<string,string>).characterId);}
      const actualIds=new Set<string>(targetIndexes.map(index=>characters[index].id));
      if(expectedIds.size!==changes.length || actualIds.size!==targetIndexes.length || expectedIds.size!==actualIds.size || [...expectedIds].some(id=>!actualIds.has(id)))throw new Error("Personagens e tarefa divergentes.");
    });
    const next=processed+page.size,nextPhase=page.size<20 ? phase==="userCharacters"?"sharedCharacters":"complete" : phase;
    if(next>expected || nextPhase==="complete" && next!==expected)throw new Error("Quantidade de documentos divergente.");
    tx.update(jobRef,{rescanPhase:nextPhase,rescanCursor:nextPhase===phase?page.docs[page.docs.length-1].id:null,rescanProcessed:next,rescanUpdatedAt:FieldValue.serverTimestamp()});
    return {phase:nextPhase,processed:next};
  });
}
