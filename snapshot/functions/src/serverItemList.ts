import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { nextServerListRevision, parseServerListEdit } from "./serverItemListCore.js";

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
    const [user, server, list] = await Promise.all([tx.get(userRef), tx.get(serverRef), tx.get(listRef)]);
    if (!user.exists || user.get("role") !== "Boss" || user.get("status") !== "aprovado") throw new HttpsError("permission-denied", "Apenas Boss aprovado pode editar.");
    // Falha fechada até existir um catálogo administrado e validado.
    if (!server.exists || server.get("id") !== edit.serverId || server.get("successorId") !== null || server.get("active") !== true) throw new HttpsError("failed-precondition", "Servidor ativo não encontrado.");
    let revision;
    try { revision = nextServerListRevision(list.exists ? list.data() : undefined, edit.expectedRevision); }
    catch { throw new HttpsError("aborted", "A lista foi alterada. Atualize antes de salvar."); }
    tx.set(listRef, {serverId:edit.serverId, revision, items:edit.items, updatedBy:uid, updatedAt:FieldValue.serverTimestamp()});
    return {revision};
  });
});
