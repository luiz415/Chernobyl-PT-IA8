// Protótipo interno para emulador: NÃO exportado como Cloud Function.
// Não publica catálogo, não inventaria documentos e não bloqueia clientes.
// Tarefas e job devem ser preparados por código de teste confiável.
import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";

interface Change {
  characterId: string;
  oldServer: string;
  originalServerId: string;
  previousCurrentServerId: string;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dados de migração inválidos.");
  return value as Record<string, unknown>;
}
function pathId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !value.includes("/") && value !== "." && value !== "..";
}
function serverId(value: unknown): value is string { return typeof value === "string" && /^[a-z0-9_-]{1,100}$/.test(value); }
function text(value: unknown): value is string { return typeof value === "string" && !!value.trim() && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value); }
function assertEmulator(): void {
  // Além de exigir o host do emulador local, usa project ID reservado para demos.
  if (process.env.FUNCTIONS_EMULATOR !== "true" || !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? "") || !/^demo-[a-z0-9-]+$/.test(process.env.GCLOUD_PROJECT ?? "")) throw new Error("Executor disponível somente em emulador local com projeto demo.");
}
function parseChanges(value: unknown, sources: Set<string>): Change[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 2000) throw new Error("Alterações inválidas.");
  const ids = new Set<string>();
  return value.map(raw => {
    const row = object(raw);
    if (!text(row.characterId) || !text(row.oldServer) || !serverId(row.originalServerId) || !serverId(row.previousCurrentServerId) || !sources.has(row.previousCurrentServerId) || ids.has(row.characterId)) throw new Error("Alteração inválida ou duplicada.");
    ids.add(row.characterId);
    return {characterId:row.characterId, oldServer:row.oldServer, originalServerId:row.originalServerId, previousCurrentServerId:row.previousCurrentServerId};
  });
}
/** Aplica uma tarefa pré-validada e recibo na MESMA transação. */
export async function executeCharacterMigrationTask(db: Firestore, jobId: string, taskId: string): Promise<"applied" | "already-applied"> {
  assertEmulator();
  if (!serverId(jobId) || !serverId(taskId)) throw new Error("Identificador inválido.");
  const jobRef = db.doc(`serverMergeJobs/${jobId}`);
  const taskRef = db.doc(`serverMergeJobs/${jobId}/tasks/${taskId}`);
  const receiptRef = db.doc(`serverMergeJobs/${jobId}/receipts/${taskId}`);
  const lockRef = db.doc("serverCatalogMetadata/current");
  return db.runTransaction(async tx => {
    const [jobSnap, taskSnap, receiptSnap, lockSnap] = await Promise.all([tx.get(jobRef), tx.get(taskRef), tx.get(receiptRef), tx.get(lockRef)]);
    if (!lockSnap.exists || lockSnap.get("characterWriteFreeze") !== true || lockSnap.get("characterWriteFreezeJobId") !== jobId) throw new Error("Trava de personagens não pertence ao job.");
    if (!jobSnap.exists || !taskSnap.exists) throw new Error("Job ou tarefa inexistente.");
    const job = object(jobSnap.data()), task = object(taskSnap.data());
    if (job.state !== "running" || !serverId(job.targetServerId) || !text(job.targetName) || !Array.isArray(job.sourceIds) || job.sourceIds.length < 2 || job.sourceIds.length > 20 || !job.sourceIds.every(serverId) || new Set(job.sourceIds).size !== job.sourceIds.length || job.sourceIds.includes(job.targetServerId)) throw new Error("Job inválido ou inativo.");
    if (typeof job.inventoryTasks !== "number" || !Number.isSafeInteger(job.inventoryTasks) || job.inventoryTasks < 0 || typeof job.completedTasks !== "number" || !Number.isSafeInteger(job.completedTasks) || job.completedTasks < 0 || job.completedTasks > job.inventoryTasks) throw new Error("Contadores do job inválidos.");
    if ((task.state !== "pending" && task.state !== "done") || (task.collection !== "userCharacters" && task.collection !== "sharedCharacters") || !pathId(task.documentId)) throw new Error("Tarefa inconsistente.");
    const changes = parseChanges(task.changes, new Set(job.sourceIds as string[]));
    const ref = db.doc(`${task.collection}/${task.documentId}`);
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new Error("Documento de personagens ausente.");
    const characters = snapshot.get("characters");
    if (!Array.isArray(characters)) throw new Error("Array de personagens inválido.");
    if (task.state === "pending" && receiptSnap.exists) throw new Error("Recibo inconsistente.");
    if (task.state === "done") {
      const saved = receiptSnap.exists ? receiptSnap.data() : undefined;
      if (!saved || saved.taskId !== taskId || saved.jobId !== jobId || saved.collection !== task.collection || saved.documentId !== task.documentId || saved.targetServerId !== job.targetServerId || saved.targetName !== job.targetName) throw new Error("Recibo inconsistente.");
      const received = parseChanges(saved.changes, new Set(job.sourceIds as string[]));
      if (received.length !== changes.length || changes.some((change,index) => {
        const previous = received[index];
        return previous.characterId !== change.characterId || previous.oldServer !== change.oldServer || previous.originalServerId !== change.originalServerId || previous.previousCurrentServerId !== change.previousCurrentServerId;
      })) throw new Error("Recibo inconsistente.");
      for (const change of changes) {
        const matches = characters.filter((value:unknown) => value && typeof value === "object" && !Array.isArray(value) && (value as Record<string,unknown>).id === change.characterId);
        if (matches.length !== 1 || matches[0].servidor !== job.targetName) throw new Error("Personagem alterado após migração; revisão necessária.");
      }
      return "already-applied";
    }
    if (job.completedTasks >= job.inventoryTasks) throw new Error("Quantidade de tarefas inconsistente.");
    const byId = new Map<string,number[]>();
    characters.forEach((value:unknown, index:number) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      const id = (value as Record<string,unknown>).id;
      if (typeof id === "string") byId.set(id,[...(byId.get(id) ?? []),index]);
    });
    const next = [...characters];
    for (const change of changes) {
      const indices = byId.get(change.characterId);
      if (!indices || indices.length !== 1) throw new Error("Personagem ausente ou duplicado; revisão necessária.");
      const current = object(characters[indices[0]]);
      if (current.servidor !== change.oldServer) throw new Error("Servidor do personagem alterado; revisão necessária.");
      next[indices[0]] = {...current, servidor:job.targetName};
    }
    tx.update(ref,{characters:next});
    tx.create(receiptRef,{jobId,taskId,collection:task.collection,documentId:task.documentId,targetServerId:job.targetServerId,targetName:job.targetName,changes,createdAt:FieldValue.serverTimestamp()});
    tx.update(taskRef,{state:"done",completedAt:FieldValue.serverTimestamp()});
    tx.update(jobRef,{completedTasks:job.completedTasks+1,updatedAt:FieldValue.serverTimestamp()});
    return "applied";
  });
}
