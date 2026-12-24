import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { catalogNameId, catalogNameKey, parseCatalogCommand } from "./serverCatalogCore.js";
import { parseServerListEdit } from "./serverItemListCore.js";

if (!getApps().length) initializeApp();
const db = getFirestore();

function assertMergeMigrationReady(kind: string): void {
  if (kind === "merge") throw new HttpsError("failed-precondition", "Merge indisponível: migração segura de personagens e corte de clientes ainda não estão prontos.");
}

/**
 * Infraestrutura não ativada: catálogo precisa ser semeado/validado antes de
 * writeEnabled; mergeEnabled é uma trava independente para o corte de clientes.
 */
export const manageServerCatalog = onCall(async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Autenticação necessária.");
  let command;
  try { command = parseCatalogCommand(request.data); }
  catch { throw new HttpsError("invalid-argument", "Operação inválida."); }
  return db.runTransaction(async tx => {
    const metaRef = db.doc("serverCatalogMetadata/current");
    const actorRef = db.doc(`users/${uid}`);
    const targetRef = db.doc(`serverCatalog/${command.target.id}`);
    const nameRef = db.doc(`serverCatalogNames/${catalogNameId(command.target.name)}`);
    const eventRef = db.doc(`serverCatalogEvents/${command.operationId}`);
    const [actor, meta, target, name, event] = await Promise.all([tx.get(actorRef),tx.get(metaRef),tx.get(targetRef),tx.get(nameRef),tx.get(eventRef)]);
    if (!actor.exists || actor.get("role") !== "Boss" || actor.get("status") !== "aprovado") throw new HttpsError("permission-denied", "Apenas Boss aprovado pode administrar servidores.");
    if (!meta.exists || meta.get("writeEnabled") !== true || (command.kind === "merge" && meta.get("mergeEnabled") !== true)) throw new HttpsError("failed-precondition", "Administração de servidores ainda não está ativada.");
    // Mesmo com flags abertas, a publicação direta não migra personagens nem
    // protege contra clientes antigos. Bloquear até existir protocolo completo.
    assertMergeMigrationReady(command.kind);
    // Uma operação em manutenção não pode competir com outro cadastro/edição.
    if (meta.get("characterWriteFreeze") === true) throw new HttpsError("failed-precondition", "Outra operação de servidores está em andamento.");
    const currentRevision: unknown = meta.get("revision");
    if (typeof currentRevision !== "number" || !Number.isSafeInteger(currentRevision) || currentRevision < 0 || currentRevision >= Number.MAX_SAFE_INTEGER || currentRevision !== command.expectedRevision) throw new HttpsError("aborted", "Catálogo alterado. Atualize e tente novamente.");
    if (event.exists) throw new HttpsError("already-exists", "Operação já registrada. Atualize o catálogo.");
    if (name.exists && (name.get("serverId") !== command.target.id || name.get("nameKey") !== catalogNameKey(command.target.name))) throw new HttpsError("already-exists", "Nome ou alias reservado por outro servidor.");

    const now = FieldValue.serverTimestamp();
    if (command.kind === "edit") {
      if (!target.exists || target.get("id") !== command.target.id || target.get("active") !== true || target.get("successorId") !== null) throw new HttpsError("failed-precondition", "Servidor ativo não encontrado.");
      const oldName: unknown = target.get("name"), oldAliases: unknown = target.get("aliases");
      if (typeof oldName !== "string" || !oldName.trim() || !Array.isArray(oldAliases) || oldAliases.some(x => typeof x !== "string")) throw new HttpsError("failed-precondition", "Catálogo inválido.");
      const oldIndex = await tx.get(db.doc(`serverCatalogNames/${catalogNameId(oldName)}`));
      if (!oldIndex.exists || oldIndex.get("serverId") !== command.target.id || oldIndex.get("nameKey") !== catalogNameKey(oldName)) throw new HttpsError("failed-precondition", "Índice do nome anterior inválido.");
      const aliases = [...oldAliases] as string[];
      if (catalogNameKey(oldName) !== catalogNameKey(command.target.name) && !aliases.some(alias => catalogNameKey(alias) === catalogNameKey(oldName))) aliases.push(oldName);
      if (aliases.length > 100) throw new HttpsError("failed-precondition", "Limite de aliases atingido.");
      tx.update(targetRef, {...command.target, aliases, updatedAt:now});
    } else {
      if (target.exists || name.exists) throw new HttpsError("already-exists", "ID ou nome já utilizado.");
      // Um ID órfão não pode herdar acidentalmente a lista de outra entidade.
      const targetListRef = db.doc(`serverItemLists/${command.target.id}`);
      const targetList = await tx.get(targetListRef);
      if (targetList.exists) throw new HttpsError("already-exists", "ID já possui uma lista de itens.");
      if (command.kind === "merge") {
        const sourceRefs = command.sourceIds.map(id => db.doc(`serverCatalog/${id}`));
        const itemServerRef = db.doc(`serverCatalog/${command.itemSourceId}`);
        const itemSourceRef = db.doc(`serverItemLists/${command.itemSourceId}`);
        const [sources, itemServer, itemList] = await Promise.all([Promise.all(sourceRefs.map(ref => tx.get(ref))), tx.get(itemServerRef), tx.get(itemSourceRef)]);
        if (sources.some((source, index) => !source.exists || source.get("id") !== command.sourceIds[index] || source.get("active") !== true || source.get("successorId") !== null)) throw new HttpsError("failed-precondition", "Origem de merge inválida.");
        if (!itemServer.exists || itemServer.get("id") !== command.itemSourceId || itemServer.get("active") !== true || itemServer.get("successorId") !== null) throw new HttpsError("failed-precondition", "Servidor de origem da lista inválido.");
        if (!itemList.exists || itemList.get("serverId") !== command.itemSourceId || itemList.get("revision") !== command.itemSourceRevision) throw new HttpsError("aborted", "A lista de origem mudou ou o destino já possui lista.");
        let items;
        try { items = parseServerListEdit({serverId:command.itemSourceId, expectedRevision:command.itemSourceRevision, items:itemList.get("items")}).items; }
        catch { throw new HttpsError("failed-precondition", "Lista de origem inválida."); }
        for (const ref of sourceRefs) tx.update(ref, {active:false, successorId:command.target.id, updatedAt:now});
        tx.set(targetListRef, {serverId:command.target.id, revision:1, items, updatedAt:now, updatedBy:uid, importedFromServerId:command.itemSourceId, importedFromRevision:command.itemSourceRevision});
      }
      tx.create(targetRef, {...command.target, aliases:[], active:true, successorId:null, createdAt:now, updatedAt:now});
    }
    if (!name.exists) tx.create(nameRef, {serverId:command.target.id, nameKey:catalogNameKey(command.target.name)});
    tx.update(metaRef, {revision:currentRevision + 1, updatedAt:now});
    tx.create(eventRef, {kind:command.kind, serverId:command.target.id, target:command.target, ...(command.kind === "edit" ? {oldName:target.get("name")} : {}), ...(command.kind === "merge" ? {sourceIds:command.sourceIds, itemSourceId:command.itemSourceId, itemSourceRevision:command.itemSourceRevision} : {}), actorUid:uid, revision:currentRevision+1, at:now});
    return {revision:currentRevision+1, serverId:command.target.id};
  });
});
