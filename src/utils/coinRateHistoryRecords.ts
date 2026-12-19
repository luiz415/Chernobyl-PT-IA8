/**
 * Modelo puro para o histórico por servidor. Não acessa Firestore nem altera
 * cotações: chamadores devem aplicar as operações numa transação e garantir
 * que o identificador seja único também entre os documentos arquivados.
 */
export interface StoredCoinRateChange {
  id: string;
  at: number;
  rate: number; // zero representa remoção da cotação
}
export interface CoinRateHistoryPage {
  entries: StoredCoinRateChange[];
}

// Limites conservadores, deliberadamente abaixo do máximo de 1 MiB do
// Firestore. A medição é uma estimativa, não substitui validação do backend.
export const MAX_HISTORY_PAGE_ENTRIES = 1000;
export const MAX_HISTORY_PAGE_JSON_BYTES = 128_000;

function assertEntry(entry: StoredCoinRateChange): void {
  if (!entry || typeof entry.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(entry.id)) throw new Error("Identificador histórico inválido.");
  if (!Number.isFinite(entry.at) || entry.at <= 0 || !Number.isFinite(new Date(entry.at).getTime())) throw new Error("Data histórica inválida.");
  if (!Number.isFinite(entry.rate) || entry.rate < 0) throw new Error("Cotação histórica inválida.");
}

export function validateCoinRateHistoryPage(page: CoinRateHistoryPage): void {
  if (!page || !Array.isArray(page.entries)) throw new Error("Página histórica inválida.");
  if (page.entries.length > MAX_HISTORY_PAGE_ENTRIES) throw new Error("Página histórica excede o limite de entradas.");
  const ids = new Set<string>();
  for (const entry of page.entries) {
    assertEntry(entry);
    if (ids.has(entry.id)) throw new Error("Identificador histórico duplicado.");
    ids.add(entry.id);
  }
  if (new TextEncoder().encode(JSON.stringify(page)).length > MAX_HISTORY_PAGE_JSON_BYTES) throw new Error("Página histórica excede o limite de tamanho.");
}

/**
 * Acrescenta um evento sem modificar o original. Se a página ativa não tiver
 * espaço, devolve a página anterior para arquivamento e uma nova página
 * ativa. O arquivamento e o append devem ser gravados atomicamente.
 */
export function appendCoinRateChange(page: CoinRateHistoryPage, entry: StoredCoinRateChange): {
  active: CoinRateHistoryPage;
  archive: CoinRateHistoryPage | null;
  changed: boolean;
} {
  validateCoinRateHistoryPage(page);
  assertEntry(entry);
  const existing = page.entries.find(item => item.id === entry.id);
  if (existing) {
    if (existing.at !== entry.at || existing.rate !== entry.rate) throw new Error("Identificador histórico já utilizado para outro registro.");
    return { active: page, archive: null, changed: false };
  }
  const next: CoinRateHistoryPage = { entries: [...page.entries, {...entry}] };
  try {
    validateCoinRateHistoryPage(next);
    return {active: next, archive: null, changed: true};
  } catch {
    const active = {entries: [{...entry}]};
    validateCoinRateHistoryPage(active);
    return {active, archive: page, changed: true};
  }
}

/** Exclusão compare-e-delete: dados alterados não são removidos por engano. */
export function removeCoinRateChange(page: CoinRateHistoryPage, expected: StoredCoinRateChange): CoinRateHistoryPage {
  validateCoinRateHistoryPage(page);
  assertEntry(expected);
  const index = page.entries.findIndex(item => item.id === expected.id);
  if (index < 0) throw new Error("Registro histórico não encontrado; atualize a visualização.");
  const found = page.entries[index];
  if (found.at !== expected.at || found.rate !== expected.rate) throw new Error("Registro histórico foi alterado; atualize a visualização.");
  return {entries: page.entries.filter((_, i) => i !== index)};
}
