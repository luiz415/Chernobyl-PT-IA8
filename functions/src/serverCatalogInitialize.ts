import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { buildInitialServerCatalog } from "./serverCatalogSeed.js";

if (!getApps().length) initializeApp();
const db = getFirestore();

/** Uma única transação; nunca substitui catálogo ou lista já existente. */
export const initializeServerCatalog = onCall(async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Autenticação necessária.");
  if (request.data?.confirm !== true) throw new HttpsError("invalid-argument", "Confirmação necessária.");
  const seed = buildInitialServerCatalog();
  if (seed.servers.length + seed.names.length + 2 > 450) throw new HttpsError("failed-precondition", "Catálogo inicial excede o limite seguro.");
  return db.runTransaction(async tx => {
    const actorRef = db.doc(`users/${uid}`);
    const metaRef = db.doc("serverCatalogMetadata/current");
    const eventRef = db.doc("serverCatalogEvents/bootstrap_v1");
    const [actor, meta, event, servers, names, lists] = await Promise.all([
      tx.get(actorRef), tx.get(metaRef), tx.get(eventRef),
      tx.get(db.collection("serverCatalog").limit(1)),
      tx.get(db.collection("serverCatalogNames").limit(1)),
      tx.get(db.collection("serverItemLists").limit(1)),
    ]);
    if (!actor.exists || actor.get("role") !== "Boss" || actor.get("status") !== "aprovado") throw new HttpsError("permission-denied", "Apenas Boss aprovado pode inicializar.");
    if (meta.exists || event.exists || !servers.empty || !names.empty || !lists.empty) throw new HttpsError("failed-precondition", "Já existem dados de catálogo; nenhuma alteração foi realizada.");
    const now = FieldValue.serverTimestamp();
    for (const server of seed.servers) tx.create(db.doc(`serverCatalog/${server.id}`), {...server, createdAt:now, updatedAt:now});
    for (const name of seed.names) tx.create(db.doc(`serverCatalogNames/${name.id}`), {nameKey:name.nameKey, serverId:name.serverId, ...(name.reserved ? {reserved:true} : {})});
    // A preparação nunca permite gestão ou merges automaticamente.
    tx.create(metaRef, {revision:1, seedVersion:1, writeEnabled:false, mergeEnabled:false, characterWriteFreeze:false, characterEpochRequired:false, characterCatalogEpoch:1, createdAt:now, updatedAt:now});
    tx.create(eventRef, {kind:"bootstrap", actorUid:uid, revision:1, seedVersion:1, at:now});
    return {revision:1, servers:seed.servers.length, names:seed.names.length};
  });
});
