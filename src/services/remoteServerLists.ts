import { collection, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { db } from "../firebase/config";
import { catalogOperationsAvailableInThisBuild, saveRemoteItemListBatch } from "./serverCatalogAdminService";
import { parseRemoteServerList, prepareServerListBatch, type RemoteListItem, type ServerLists } from "../utils/remoteServerListsCore";

export interface RemoteListsState { status:"loading"|"fresh"|"cache"|"error"; lists:ServerLists; error?:string }
type Listener = (state:RemoteListsState) => void;
let state:RemoteListsState = {status:"loading",lists:{}};
let unsubscribe:Unsubscribe | null = null;
let generation = 0;
const listeners = new Set<Listener>();
const cloneLists = (lists:ServerLists):ServerLists => Object.fromEntries(Object.entries(lists).map(([id,list])=>[id,{...list,items:list.items.map(item=>({...item}))}]));
function deliver():void { for (const listener of listeners) { try { listener({...state,lists:cloneLists(state.lists)}); } catch { /* uma tela não deve afetar outra */ } } }
function start():void {
  const currentGeneration = ++generation;
  if (!catalogOperationsAvailableInThisBuild() || !db) {state={status:"error",lists:{},error:"Sincronização disponível somente no ambiente isolado."};deliver();return;}
  state={status:"loading",lists:{}};deliver();
  try {
    unsubscribe=onSnapshot(collection(db,"serverItemLists"),{includeMetadataChanges:true},snapshot=>{
      if (currentGeneration !== generation) return;
      try {
        const lists:ServerLists=Object.create(null);
        for (const doc of snapshot.docs) lists[doc.id]=parseRemoteServerList(doc.id,doc.data());
        state={status:snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites ? "cache" : "fresh",lists};
      } catch {state={status:"error",lists:state.lists,error:"Dados de listas remotas inválidos; nenhuma escrita foi feita."};}
      deliver();
    },()=>{if (currentGeneration !== generation) return; state={status:"error",lists:state.lists,error:"Não foi possível acompanhar as listas remotas."};deliver();});
  } catch {state={status:"error",lists:{},error:"Não foi possível iniciar a sincronização."};deliver();}
}
/** Um único listener por processo; é removido quando não houver observadores. */
export function subscribeRemoteServerLists(listener:Listener):()=>void {
  listeners.add(listener);
  if (listeners.size===1) start(); else {try { listener({...state,lists:cloneLists(state.lists)}); } catch { /* isola observador */ }}
  return ()=>{listeners.delete(listener);if (!listeners.size) {generation++;unsubscribe?.();unsubscribe=null;state={status:"loading",lists:{}};}};
}
/** Não envia nada quando há conflito ou falta confirmação de importação. */
export async function commitRemoteServerLists(base:ServerLists,drafts:Record<string,RemoteListItem[]>,approvedImports:readonly string[] = []):Promise<void> {
  const batch=prepareServerListBatch(base,state.lists,drafts,state.status==="fresh",approvedImports);
  if (batch.conflicts.length) throw new Error(`Listas alteradas em outro dispositivo: ${batch.conflicts.join(", ")}. Atualize e revise.`);
  if (batch.requiresImportConfirmation.length) throw new Error(`Confirme a importação local: ${batch.requiresImportConfirmation.join(", ")}.`);
  await saveRemoteItemListBatch(batch.edits);
}
