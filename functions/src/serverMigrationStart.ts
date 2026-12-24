// Protótipo apenas para emulador, não exposto em index.ts.
// Inicia planejamento e trava de personagens, NÃO publica nem conclui merge.
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { catalogNameId, parseCatalogCommand } from "./serverCatalogCore.js";
import { parseServerListEdit } from "./serverItemListCore.js";

function demoOnly(): void {
  if (process.env.FUNCTIONS_EMULATOR !== "true" || !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? "") || !/^demo-[a-z0-9-]+$/.test(process.env.GCLOUD_PROJECT ?? "")) throw new Error("Operação disponível somente em emulador local com projeto demo.");
}
// Mapas do Firestore não preservam necessariamente a ordem de propriedades.
// Parseia novamente o comando armazenado e compara apenas campos tipados.
function sameMergeCommand(value: unknown, command: ReturnType<typeof parseCatalogCommand>): boolean {
  try {
    const stored = parseCatalogCommand(value);
    if (stored.kind !== "merge" || command.kind !== "merge") return false;
    return stored.operationId === command.operationId && stored.expectedRevision === command.expectedRevision
      && stored.target.id === command.target.id && stored.target.name === command.target.name
      && stored.target.pvpType === command.target.pvpType && stored.target.transferOpen === command.target.transferOpen
      && stored.itemSourceId === command.itemSourceId && stored.itemSourceRevision === command.itemSourceRevision
      && stored.sourceIds.length === command.sourceIds.length && stored.sourceIds.every((id,index) => id === command.sourceIds[index]);
  } catch { return false; }
}
/** O ator é argumento interno; um futuro endpoint deverá validar request.auth. */
export async function beginCharacterMergeTest(db:Firestore, actorUid:string, raw:unknown):Promise<"started"|"already-started"> {
  demoOnly();
  if (typeof actorUid !== "string" || !actorUid || actorUid.length > 128 || actorUid.includes("/")) throw new Error("Autor inválido.");
  const command=parseCatalogCommand(raw);
  if (command.kind !== "merge") throw new Error("Comando de merge necessário.");
  const jobRef=db.doc(`serverMergeJobs/${command.operationId}`), metaRef=db.doc("serverCatalogMetadata/current");
  return db.runTransaction(async tx=>{
    const [actor,meta,job,event,target,name,targetList,...sources] = await Promise.all([
      tx.get(db.doc(`users/${actorUid}`)),tx.get(metaRef),tx.get(jobRef),tx.get(db.doc(`serverCatalogEvents/${command.operationId}`)),
      tx.get(db.doc(`serverCatalog/${command.target.id}`)),tx.get(db.doc(`serverCatalogNames/${catalogNameId(command.target.name)}`)),tx.get(db.doc(`serverItemLists/${command.target.id}`)),
      ...command.sourceIds.map(id=>tx.get(db.doc(`serverCatalog/${id}`))),
    ]);
    if (!actor.exists || actor.get("role")!=="Boss" || actor.get("status")!=="aprovado") throw new Error("Apenas Boss aprovado.");
    if (job.exists) {
      if (job.get("actorUid")!==actorUid || !sameMergeCommand(job.get("command"),command) || !meta.exists || meta.get("characterWriteFreeze")!==true || meta.get("characterWriteFreezeJobId")!==command.operationId) throw new Error("Operação ou trava inconsistente.");
      return "already-started";
    }
    if (!meta.exists || meta.get("writeEnabled")!==true || meta.get("mergeEnabled")!==true || meta.get("characterWriteFreeze")!==false || meta.get("revision")!==command.expectedRevision) throw new Error("Catálogo indisponível ou em manutenção.");
    if (event.exists) throw new Error("ID de operação já utilizado.");
    if (target.exists || name.exists || targetList.exists) throw new Error("Destino ou nome já utilizado.");
    if (sources.some((snapshot,index)=>!snapshot.exists || snapshot.get("id")!==command.sourceIds[index] || snapshot.get("active")!==true || snapshot.get("successorId")!==null)) throw new Error("Origem inválida.");
    const [itemServer,itemList] = await Promise.all([tx.get(db.doc(`serverCatalog/${command.itemSourceId}`)),tx.get(db.doc(`serverItemLists/${command.itemSourceId}`))]);
    if (!itemServer.exists || itemServer.get("id")!==command.itemSourceId || itemServer.get("active")!==true || itemServer.get("successorId")!==null || !itemList.exists || itemList.get("serverId")!==command.itemSourceId || itemList.get("revision")!==command.itemSourceRevision) throw new Error("Lista de origem inválida ou alterada.");
    parseServerListEdit({serverId:command.itemSourceId,expectedRevision:command.itemSourceRevision,items:itemList.get("items")});
    const epoch = meta.get("characterCatalogEpoch");
    if (meta.get("characterEpochRequired") === true && (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 1 || epoch >= Number.MAX_SAFE_INTEGER)) throw new Error("Geração de personagens inválida.");
    const now=FieldValue.serverTimestamp();
    tx.create(jobRef,{state:"planning",actorUid,command,targetServerId:command.target.id,targetName:command.target.name,sourceIds:command.sourceIds,createdAt:now});
    tx.update(metaRef,{characterWriteFreeze:true,characterWriteFreezeJobId:command.operationId,updatedAt:now,...(meta.get("characterEpochRequired") === true ? {characterCatalogEpoch:epoch + 1} : {})});
    return "started";
  });
}
