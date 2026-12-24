import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { nextServerListRevision, parseServerListEdit, parseServerListBatch } from "./serverItemListCore.js";

if (!getApps().length) initializeApp();
const db = getFirestore();

/** Infraestrutura preparatória, sem cliente ligado ou catálogo publicado. */
export const saveServerItemList = onCall(async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Autenticação necessária.");
  let edit;
  try { edit = parseServerListEdit(request.data); }
  catch { throw new HttpsError("invalid-argument", "Lista ou revisão inválida."); }
  return db.runTransaction(async tx => {
    const userRef = db.doc(`users/${uid}`);
    const serverRef = db.doc(`serverCatalog/${edit.serverId}`);
    const listRef = db.doc(`serverItemLists/${edit.serverId}`);
    const metaRef = db.doc("serverCatalogMetadata/current");
    const [user, server, list, meta] = await Promise.all([tx.get(userRef), tx.get(serverRef), tx.get(listRef), tx.get(metaRef)]);
    if (!user.exists || user.get("role") !== "Boss" || user.get("status") !== "aprovado") throw new HttpsError("permission-denied", "Apenas Boss aprovado pode editar.");
    // A leitura na mesma transação impede que uma trava concorrente seja ignorada.
    if (!meta.exists || meta.get("characterWriteFreeze") !== false) throw new HttpsError("failed-precondition", "Listas indisponíveis durante a manutenção de servidores.");
    // Falha fechada até existir um catálogo administrado e validado.
    if (!server.exists || server.get("id") !== edit.serverId || server.get("successorId") !== null || server.get("active") !== true) throw new HttpsError("failed-precondition", "Servidor ativo não encontrado.");
    if (list.exists && list.get("serverId") !== edit.serverId) throw new HttpsError("failed-precondition", "Lista remota inconsistente.");
    let revision;
    try { revision = nextServerListRevision(list.exists ? list.data() : undefined, edit.expectedRevision); }
    catch { throw new HttpsError("aborted", "A lista foi alterada. Atualize antes de salvar."); }
    tx.set(listRef, {serverId:edit.serverId, revision, items:edit.items, updatedBy:uid, updatedAt:FieldValue.serverTimestamp()}, {merge:true});
    return {revision};
  });
});

/** Lote atômico: falha de uma revisão não grava nenhuma das listas. */
export const saveServerItemLists = onCall(async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Autenticação necessária.");
  let edits;
  try { edits = parseServerListBatch(request.data); }
  catch { throw new HttpsError("invalid-argument", "Lote de listas inválido."); }
  return db.runTransaction(async tx => {
    const userRef = db.doc(`users/${uid}`);
    const serverRefs = edits.map(edit => db.doc(`serverCatalog/${edit.serverId}`));
    const listRefs = edits.map(edit => db.doc(`serverItemLists/${edit.serverId}`));
    const metaRef = db.doc("serverCatalogMetadata/current");
    const [user, servers, lists, meta] = await Promise.all([
      tx.get(userRef), Promise.all(serverRefs.map(ref => tx.get(ref))), Promise.all(listRefs.map(ref => tx.get(ref))), tx.get(metaRef),
    ]);
    if (!user.exists || user.get("role") !== "Boss" || user.get("status") !== "aprovado") throw new HttpsError("permission-denied", "Apenas Boss aprovado pode editar.");
    if (!meta.exists || meta.get("characterWriteFreeze") !== false) throw new HttpsError("failed-precondition", "Listas indisponíveis durante a manutenção de servidores.");
    const revisions = edits.map((edit, index) => {
      const server = servers[index], list = lists[index];
      if (!server.exists || server.get("id") !== edit.serverId || server.get("successorId") !== null || server.get("active") !== true) throw new HttpsError("failed-precondition", "Servidor ativo não encontrado.");
      if (list.exists && list.get("serverId") !== edit.serverId) throw new HttpsError("failed-precondition", "Lista remota inconsistente.");
      try { return nextServerListRevision(list.exists ? list.data() : undefined, edit.expectedRevision); }
      catch { throw new HttpsError("aborted", "Uma lista foi alterada. Atualize antes de salvar."); }
    });
    const now = FieldValue.serverTimestamp();
    for (let index = 0; index < edits.length; index++) {
      const edit = edits[index];
      tx.set(listRefs[index], {serverId:edit.serverId, revision:revisions[index], items:edit.items, updatedBy:uid, updatedAt:now}, {merge:true});
    }
    return {revisions:Object.fromEntries(edits.map((edit,index) => [edit.serverId,revisions[index]]))};
  });
});
