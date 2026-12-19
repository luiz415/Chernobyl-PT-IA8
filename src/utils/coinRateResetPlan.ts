/**
 * Planejamento puro do reset do histórico. Não bloqueia o Firestore por si
 * só: cada transição deve ocorrer em transação e as Security Rules precisam
 * impedir alterações de cotação enquanto o bloqueio estiver ativo.
 */
export interface CoinRateResetLock {
  operationId: string;
  initiatedAt: number;
}

function assertId(value: string): void {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new Error("Identificador do reset inválido.");
}

/** Cria o bloqueio ou retoma o bloqueio existente sem substituí-lo. */
export function beginOrResumeCoinRateReset(existing: CoinRateResetLock | null, operationId: string, now: number): CoinRateResetLock {
  assertId(operationId);
  if (existing) {
    assertId(existing.operationId);
    if (!Number.isFinite(existing.initiatedAt) || existing.initiatedAt <= 0) throw new Error("Bloqueio de reset inválido.");
    return existing;
  }
  if (!Number.isFinite(now) || now <= 0) throw new Error("Data do reset inválida.");
  return {operationId, initiatedAt: now};
}

/**
 * Nunca desbloquear se restarem documentos ou se o bloqueio não for o mesmo.
 * A consulta de todos os documentos e a confirmação da ausência precisam ser
 * protegidas contra escritas concorrentes por regras e operações atômicas.
 */
export function assertCoinRateResetCanFinish(lock: CoinRateResetLock | null, operationId: string, remainingDocuments: number): void {
  assertId(operationId);
  if (!lock || lock.operationId !== operationId) throw new Error("O bloqueio do reset mudou; atualize e tente novamente.");
  if (!Number.isSafeInteger(remainingDocuments) || remainingDocuments < 0) throw new Error("Contagem de documentos inválida.");
  if (remainingDocuments !== 0) throw new Error("Ainda existem documentos de histórico para remover.");
}
