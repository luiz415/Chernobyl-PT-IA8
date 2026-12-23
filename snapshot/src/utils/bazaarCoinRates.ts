// ============================================================================
// COTAÇÃO DO RUBINI COIN POR SERVIDOR — fonte única GLOBAL do aplicativo
// ----------------------------------------------------------------------------
// A RC tem valor DIFERENTE em cada servidor, então a conversão kk → RC deixa
// de depender de uma taxa fixa única: cada servidor tem a SUA cotação,
// configurada pelo Boss no modal "RC Servidores" do cabeçalho OU no modal
// "Lista de Itens" do Bazaar (ou no modal "Ver" de um personagem) — TODOS
// gravam o MESMO armazenamento; não existem taxas independentes por tela.
//
// SEMÂNTICA (inalterada): a cotação segue a convenção histórica do app —
// "Coin (k)" = quantos k equivalem a 1000 RC — e a conversão continua sendo
// feita EXCLUSIVAMENTE pela função canônica `computeItemRC` de
// `utils/itemSale.ts` (floor(kk ÷ cotação × 1000)). Nenhuma fórmula nova.
//
// PERSISTÊNCIA (53ª tarefa — GLOBAL): campo `serverCoinRates` no documento
// `appSettings/global` (mapa chave-do-servidor → cotação). As Security Rules
// JÁ DEPLOYADAS desse caminho garantem no BACKEND que somente o Boss grava
// (`allow create, update, delete: if isBoss()`); todos os usuários aprovados
// leem. O listener onSnapshot de `appSettings/global` que o App já mantém
// para TODOS os usuários entrega as cotações em tempo real (dispositivos
// sincronizados) SEM nenhuma leitura adicional ao Firestore. Um ESPELHO
// local (localStorage, único/global) garante leitura síncrona nos cálculos
// e funcionamento no modo simulação — o Firestore é a fonte durável.
//
// LEGADO (45ª tarefa): as cotações viviam em `users/{uid}.bazaarCoinRates`.
// MIGRAÇÃO SEGURA: quando o doc global ainda NÃO tem cotações e o usuário
// possui o mapa legado, ele é reutilizado e (se o usuário for Boss — as
// rules decidem) promovido ao doc global UMA vez. Um mapa global já
// preenchido NUNCA é sobrescrito pelo legado.
//
// SEM FALLBACK DE VALOR: servidor sem cotação configurada retorna 0 — os
// cálculos exibem "—" (dado indisponível). NUNCA herdamos a taxa de outro
// servidor nem a taxa fixa legada (`rubinot_bazaar_items_coin_rate`).
// ============================================================================

import { loadUIState, saveUIState } from "../storage";
import { serverKey } from "../constants/servers";
import { readTradingSettings, sanitizeTradingSettings, writeTradingSettings } from "../services/coinRateTradingSettings";
import { readBuyRateHistory, updateBuyRateHistory, writeBuyRateHistory } from "./coinBuyRateHistory";
import { db, isSimulationMode, getDoc, updateDoc } from "../firebase/config";
import { collection, doc, getDocs, getDocsFromServer, query, limit, runTransaction, serverTimestamp, Timestamp, deleteField, FieldPath } from "firebase/firestore";
import type { CoinRateChange } from "./coinRateTimeline";
import { appendCoinRateChange, removeCoinRateChange, type CoinRateHistoryPage, MAX_HISTORY_PAGE_ENTRIES, MAX_HISTORY_PAGE_JSON_BYTES } from "./coinRateHistoryRecords";

/** Mapa chave-do-servidor (serverKey) → cotação em k por 1000 RC. */
export type BazaarCoinRates = Record<string, number>;

/**
 * HISTÓRICO DE ALTERAÇÕES por servidor (54ª tarefa) — campo PARALELO
 * `serverCoinRateHistory` no MESMO doc appSettings/global. O mapa de taxas
 * (`serverCoinRates`) permanece intocado como fonte dos CÁLCULOS; o
 * histórico só registra "quando mudou e de onde veio":
 *   • rate/updatedAt — valor atual e quando foi definido (0 = removida);
 *   • prevRate/prevUpdatedAt — valor anterior e quando ELE foi definido.
 * Campos ausentes = informação inexistente (taxas migradas da 45ª/53ª não
 * têm data — exibimos "—", NUNCA inventamos data ou valor).
 */
export interface ServerCoinRateHistoryEntry {
  /** Cotação atual (0 = cotação removida nesta alteração). */
  rate: number;
  /** Quando o valor atual foi definido (epoch ms). */
  updatedAt: number;
  /** Última cotação usada antes da atual (ausente = nunca houve/conhecida). */
  prevRate?: number;
  /** Quando o valor anterior foi definido (ausente = data não registrada). */
  prevUpdatedAt?: number;
}
export type ServerCoinRateHistory = Record<string, ServerCoinRateHistoryEntry>;

/** Espelho local GLOBAL (as cotações valem para o app inteiro, não por uid). */
const SERVER_COIN_RATES_LOCAL_KEY = "rubinot_server_coin_rates_global";
/** Chave do espelho LEGADO por usuário (45ª) — lida apenas como migração. */
const LEGACY_LOCAL_KEY_PREFIX = "rubinot_bazaar_coin_rates_";
/** Espelho local do HISTÓRICO de alterações (mesma dinâmica do de taxas). */
const SERVER_COIN_RATE_HISTORY_LOCAL_KEY = "rubinot_server_coin_rate_history_global";
/** Durabilidade no modo simulação (sem Firestore). */
const SIM_STORE_KEY = "tibia_sim_server_coin_rates";
const SIM_HISTORY_KEY = "tibia_sim_server_coin_rate_history";
const SIM_TIMELINE_V2_KEY = "tibia_sim_server_coin_rate_timeline_v2";
const HISTORY_ACTIVE = "coinRateHistoryByServer";
const HISTORY_ARCHIVES = "coinRateHistoryArchives";
type SimHistory = Record<string, {active: CoinRateHistoryPage; archives: CoinRateHistoryPage[]}>;

/**
 * Evento DOM disparado sempre que o espelho local muda (gravação local ou
 * snapshot do Firestore via listener do App). Componentes com estado próprio
 * (ex.: BazaarItemsPanel) escutam para refletir em tempo real alterações
 * feitas em OUTRO modal — sem nenhuma consulta nova.
 */
export const SERVER_COIN_RATES_EVENT = "rubinot:server-coin-rates";

/** Arredonda a 1 casa decimal (mesma precisão da cotação histórica). */
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Sanitiza um valor cru (Firestore/localStorage): somente pares
 * chave-string → número finito > 0 sobrevivem; qualquer lixo é descartado.
 */
export function sanitizeCoinRates(raw: unknown): BazaarCoinRates {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: BazaarCoinRates = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const rate = Number(value);
    if (typeof key === "string" && key.trim() && Number.isFinite(rate) && rate > 0) {
      clean[key] = round1(rate);
    }
  }
  return clean;
}

/** Sanitiza o histórico cru (Firestore/localStorage) — lixo é descartado. */
export function sanitizeCoinRateHistory(raw: unknown): ServerCoinRateHistory {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: ServerCoinRateHistory = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key !== "string" || !key.trim() || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const rate = Number(v.rate);
    const updatedAt = Number(v.updatedAt);
    // rate 0 é válido (cotação removida); updatedAt é obrigatório.
    if (!Number.isFinite(rate) || rate < 0 || !Number.isFinite(updatedAt) || updatedAt <= 0) continue;
    const entry: ServerCoinRateHistoryEntry = { rate: round1(rate), updatedAt };
    const prevRate = Number(v.prevRate);
    if (Number.isFinite(prevRate) && prevRate >= 0 && v.prevRate !== undefined && v.prevRate !== null) {
      entry.prevRate = round1(prevRate);
      const prevUpdatedAt = Number(v.prevUpdatedAt);
      if (Number.isFinite(prevUpdatedAt) && prevUpdatedAt > 0) entry.prevUpdatedAt = prevUpdatedAt;
    }
    clean[key] = entry;
  }
  return clean;
}

/** Espelho local (leitura síncrona para os cálculos de QUALQUER usuário). */
export function readLocalCoinRates(): BazaarCoinRates {
  return sanitizeCoinRates(loadUIState<unknown>(SERVER_COIN_RATES_LOCAL_KEY, null));
}

/** Espelho local do histórico de alterações por servidor. */
export function readLocalCoinRateHistory(): ServerCoinRateHistory {
  return sanitizeCoinRateHistory(loadUIState<unknown>(SERVER_COIN_RATE_HISTORY_LOCAL_KEY, null));
}

/** Atualiza o espelho local do histórico (sem evento próprio — o evento das
 *  taxas já cobre; quem escuta relê os DOIS espelhos). */
export function writeLocalCoinRateHistory(history: ServerCoinRateHistory): void {
  saveUIState(SERVER_COIN_RATE_HISTORY_LOCAL_KEY, sanitizeCoinRateHistory(history));
}

/**
 * ROTAÇÃO DO HISTÓRICO: compara as taxas ANTES/DEPOIS de uma gravação e,
 * para cada servidor cuja cotação MUDOU (inclusão, alteração ou remoção):
 *   1. o valor atual vira "valor anterior" (com a SUA data de definição —
 *      taxa migrada sem histórico entra como anterior SEM data: nunca se
 *      inventa data);
 *   2. o novo valor e `now` viram o registro atual.
 * Servidores sem mudança mantêm a entrada EXATAMENTE como estava (datas
 * preservadas — histórico independente por servidor).
 */
export function buildNextCoinRateHistory(
  history: ServerCoinRateHistory,
  prevRates: BazaarCoinRates,
  nextRates: BazaarCoinRates,
  now: number,
): ServerCoinRateHistory {
  const prev = sanitizeCoinRates(prevRates);
  const next = sanitizeCoinRates(nextRates);
  const result: ServerCoinRateHistory = { ...sanitizeCoinRateHistory(history) };
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    const before = prev[key] ?? 0;
    const after = next[key] ?? 0;
    if (before === after) continue; // sem mudança — datas intactas
    const entry: ServerCoinRateHistoryEntry = { rate: after, updatedAt: now };
    const existing = result[key];
    if (existing) {
      // O registro atual vira o anterior, com a data em que FOI definido.
      entry.prevRate = existing.rate;
      if (existing.updatedAt > 0) entry.prevUpdatedAt = existing.updatedAt;
    } else if (before > 0) {
      // Taxa pré-histórico (migrada): vira "anterior" SEM data registrada.
      entry.prevRate = before;
    }
    result[key] = entry;
  }
  return result;
}

/** Espelho LEGADO por usuário (45ª) — usado somente na migração de leitura. */
export function readLegacyLocalCoinRates(uid?: string): BazaarCoinRates {
  return sanitizeCoinRates(loadUIState<unknown>(`${LEGACY_LOCAL_KEY_PREFIX}${uid || "anon"}`, null));
}

/**
 * Atualiza o espelho local e NOTIFICA os componentes abertos (evento DOM).
 * Chamado pelo listener de `appSettings/global` do App e pelas gravações.
 */
export function writeLocalCoinRates(rates: BazaarCoinRates): void {
  saveUIState(SERVER_COIN_RATES_LOCAL_KEY, sanitizeCoinRates(rates));
  try {
    window.dispatchEvent(new CustomEvent(SERVER_COIN_RATES_EVENT));
  } catch { /* ambientes sem window/CustomEvent (testes) — espelho já gravado */ }
}

/**
 * VALIDAÇÃO ÚNICA do texto de cotação digitado na UI (modal "RC Servidores"
 * e Conversor RC/KK/R$ — mesma regra da Lista de Itens): número > 0 com até
 * 1 casa decimal (vírgula ou ponto). Retorna null quando inválido.
 */
export function parseCoinRateInput(raw: string): number | null {
  const text = String(raw || "").trim().replace(",", ".");
  if (!/^\d+(\.\d)?$/.test(text)) return null;
  const value = Math.round(Number(text) * 10) / 10;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Texto pt-BR da cotação ("2,5"); vazio quando não configurada (<= 0). */
export function coinRateText(rate: number): string {
  return Number.isFinite(rate) && rate > 0 ? String(rate).replace(".", ",") : "";
}

/**
 * Cotação do servidor (k por 1000 RC). 0 = NÃO CONFIGURADA — o chamador
 * exibe "—"/mensagem, nunca inventa conversão (sem fallback entre
 * servidores, sem taxa fixa legada).
 */
export function getServerCoinRate(rates: BazaarCoinRates, server: string | undefined | null): number {
  if (!server) return 0;
  const rate = rates[serverKey(String(server))];
  return Number.isFinite(rate) && (rate as number) > 0 ? (rate as number) : 0;
}

/** Aplica (rate > 0) ou REMOVE (rate inválida/<= 0) a cotação de um servidor. */
export function withServerCoinRate(rates: BazaarCoinRates, server: string, rate: number | null): BazaarCoinRates {
  const key = serverKey(String(server || ""));
  const next: BazaarCoinRates = { ...sanitizeCoinRates(rates) };
  if (!key) return next;
  if (rate !== null && Number.isFinite(rate) && rate > 0) next[key] = round1(rate);
  else delete next[key];
  return next;
}

/**
 * Carrega as cotações GLOBAIS persistidas (appSettings/global.serverCoinRates
 * ou, no modo simulação, o armazenamento local) e atualiza o espelho.
 * `uid` é usado APENAS para a migração do mapa legado por usuário (45ª):
 * se o global ainda estiver vazio e o legado tiver cotações, o legado é
 * reutilizado e promovido ao global (a promoção só é aceita pelo backend
 * quando o usuário é Boss — as rules decidem; nunca sobrescreve um global
 * já preenchido). Falha de rede → devolve o espelho local (nunca lança).
 */
export async function fetchCoinRates(uid?: string): Promise<BazaarCoinRates> {
  try {
    if (isSimulationMode || !db) {
      writeLocalCoinRateHistory(sanitizeCoinRateHistory(loadUIState<unknown>(SIM_HISTORY_KEY, null)));
      let rates = sanitizeCoinRates(loadUIState<unknown>(SIM_STORE_KEY, null));
      if (Object.keys(rates).length === 0) {
        // Migração sim: legado por usuário (tibia_sim_users.bazaarCoinRates).
        try {
          const raw = localStorage.getItem("tibia_sim_users");
          const parsed: Array<{ uid?: string; bazaarCoinRates?: unknown }> = raw ? JSON.parse(raw) : [];
          const me = parsed.find(u => u.uid === uid);
          rates = sanitizeCoinRates(me?.bazaarCoinRates);
          if (Object.keys(rates).length > 0) saveUIState(SIM_STORE_KEY, rates);
        } catch { /* sem legado sim */ }
      }
      writeLocalCoinRates(rates);
      return rates;
    }
    const globalSnap = await getDoc(doc(db, "appSettings", "global"));
    const globalData = globalSnap.exists() ? (globalSnap.data() as { serverCoinRates?: unknown; serverCoinRateHistory?: unknown }) : {};
    // Histórico viaja no MESMO doc — espelhado aqui sem leitura adicional.
    writeLocalCoinRateHistory(sanitizeCoinRateHistory(globalData.serverCoinRateHistory));
    let rates = sanitizeCoinRates(globalData.serverCoinRates);
    if (Object.keys(rates).length === 0 && uid) {
      // Global vazio → reutiliza o mapa LEGADO do usuário (45ª) e tenta
      // promovê-lo ao doc global (gravação única; aceita apenas para Boss).
      let legacy = readLegacyLocalCoinRates(uid);
      if (Object.keys(legacy).length === 0) {
        try {
          const userSnap = await getDoc(doc(db, "users", uid));
          legacy = sanitizeCoinRates(userSnap.exists() ? (userSnap.data() as { bazaarCoinRates?: unknown }).bazaarCoinRates : undefined);
        } catch { /* sem legado remoto */ }
      }
      if (Object.keys(legacy).length > 0) {
        rates = legacy;
        try {
          await updateDoc(doc(db, "appSettings", "global"), { serverCoinRates: legacy });
        } catch { /* não-Boss (rules) ou offline — segue com a leitura local */ }
      }
    }
    writeLocalCoinRates(rates);
    return rates;
  } catch {
    return readLocalCoinRates();
  }
}

// A transação atualiza as cotações e registra eventos por servidor;
// falhas não alteram o espelho local. O histórico é lido ao abrir o modal.
/** O novo histórico começa vazio; os eventos antigos não são migrados. */
export async function fetchCoinRateTimeline(): Promise<CoinRateChange[]> {
  if (isSimulationMode || !db) {
    const history = loadUIState<SimHistory>(SIM_TIMELINE_V2_KEY, {});
    return Object.entries(history).flatMap(([server, pages]) =>
      [...pages.archives.map((page, index) => ({page, collection: "archive" as const, documentId: String(index)})),
        {page: pages.active, collection: "active" as const, documentId: server}]
        .flatMap(({page, collection, documentId}) => page.entries.map(entry => ({
          at: entry.at, rates: {[server]: entry.rate}, reference: {server, collection, documentId, entryId: entry.id},
        }))));
  }
  const [active, archives] = await Promise.all([
    getDocs(collection(db, "appSettings", "global", HISTORY_ACTIVE)),
    getDocs(collection(db, "appSettings", "global", HISTORY_ARCHIVES)),
  ]);
  const result: CoinRateChange[] = [];
  for (const snapshot of [active, archives]) for (const item of snapshot.docs) {
    const data = item.data();
    if (typeof data.server !== "string" || !data.entries || typeof data.entries !== "object" || Array.isArray(data.entries)) continue;
    for (const [entryId, entry] of Object.entries(data.entries) as Array<[string, {at?: unknown; rate?: unknown}]>) {
      if (!entry || typeof entry !== "object") continue;
      const at = entry.at instanceof Timestamp ? entry.at.toMillis() : Number(entry.at);
      if (Number.isFinite(at) && at > 0 && typeof entry.rate === "number" && Number.isFinite(entry.rate) && entry.rate >= 0) result.push({
        at, rates: {[data.server]: entry.rate},
        reference: {server: data.server, collection: snapshot === active ? "active" : "archive", documentId: item.id, entryId},
      });
    }
  }
  return result;
}

/** Notifica modais desta sessão após a alteração confirmada do histórico. */
export const SERVER_COIN_RATE_HISTORY_EVENT = "rubinot:coin-rate-history-updated";
function notifyCoinRateHistoryChanged(): void {
  try { window.dispatchEvent(new Event(SERVER_COIN_RATE_HISTORY_EVENT)); } catch { /* sem DOM */ }
}

/** Remove exatamente o evento selecionado, sem tocar a cotação atual. */
export async function deleteCoinRateHistoryRecord(point: import("./coinRateTimeline").CoinRatePoint): Promise<void> {
  const ref = point.reference;
  if (!ref || !Number.isFinite(point.at) || point.at <= 0 || !Number.isFinite(point.rate) || point.rate < 0 || ref.server !== point.server || !ref.documentId || !ref.entryId || ref.documentId.includes("/") || ref.entryId.includes("/") || (ref.collection !== "active" && ref.collection !== "archive") || (ref.collection === "active" && ref.documentId !== ref.server)) throw new Error("Referência histórica inválida.");
  if (isSimulationMode || !db) {
    const history = loadUIState<SimHistory>(SIM_TIMELINE_V2_KEY, {});
    const pages = history[ref.server];
    if (!pages) throw new Error("Registro não encontrado; atualize o histórico.");
    const archiveIndex = Number(ref.documentId);
    const page = ref.collection === "active" ? pages.active : (Number.isSafeInteger(archiveIndex) && archiveIndex >= 0 ? pages.archives[archiveIndex] : undefined);
    if (!page) throw new Error("Página não encontrada; atualize o histórico.");
    const updated = removeCoinRateChange(page, {id:ref.entryId, at:point.at, rate:point.rate});
    const archives = [...pages.archives];
    if (ref.collection === "archive") archives[archiveIndex] = updated;
    saveUIState(SIM_TIMELINE_V2_KEY, {...history, [ref.server]: {active:ref.collection === "active" ? updated : pages.active, archives}});
    const check = loadUIState<SimHistory>(SIM_TIMELINE_V2_KEY, {});
    const stored = check[ref.server];
    const storedPage = ref.collection === "active" ? stored?.active : stored?.archives[archiveIndex];
    if (!storedPage || storedPage.entries.some(entry => entry.id === ref.entryId)) throw new Error("Não foi possível salvar a exclusão neste dispositivo.");
    notifyCoinRateHistoryChanged();
    return;
  }
  const collectionName = ref.collection === "active" ? HISTORY_ACTIVE : HISTORY_ARCHIVES;
  const documentRef = doc(db, "appSettings", "global", collectionName, ref.documentId);
  await runTransaction(db, async transaction => {
    const snap = await transaction.get(documentRef);
    if (!snap.exists()) throw new Error("Página não encontrada; atualize o histórico.");
    const data = snap.data();
    const entry = data.entries && typeof data.entries === "object" && Object.prototype.hasOwnProperty.call(data.entries, ref.entryId) ? data.entries[ref.entryId] : undefined;
    const at = entry?.at instanceof Timestamp ? entry.at.toMillis() : Number(entry?.at);
    if (data.server !== ref.server || !entry || at !== point.at || entry.rate !== point.rate) throw new Error("Registro alterado ou removido; atualize o histórico.");
    transaction.update(documentRef, new FieldPath("entries", ref.entryId), deleteField());
    transaction.set(doc(db, "appSettings", "global"), {coinRateHistoryRevision: serverTimestamp()}, {merge:true});
  });
  notifyCoinRateHistoryChanged();
}

/**
 * Reset sem bloqueio de edições: remove apenas documentos das coleções de
 * histórico, em lotes. Um erro deixa a operação retomável; só confirma após
 * consultar o servidor novamente e encontrar todas as coleções vazias.
 */
export async function resetCoinRateHistory(): Promise<void> {
  try {
    if (isSimulationMode || !db) {
      saveUIState(SIM_TIMELINE_V2_KEY, {});
      saveUIState("tibia_sim_server_coin_rate_timeline", []);
      saveUIState(SIM_HISTORY_KEY, {});
      if (Object.keys(loadUIState<SimHistory>(SIM_TIMELINE_V2_KEY, {})).length || loadUIState<unknown[]>("tibia_sim_server_coin_rate_timeline", []).length || Object.keys(loadUIState<Record<string, unknown>>(SIM_HISTORY_KEY, {})).length) throw new Error("Não foi possível limpar o armazenamento local.");
      writeLocalCoinRateHistory({});
      if (Object.keys(readLocalCoinRateHistory()).length) throw new Error("Não foi possível limpar o espelho local do histórico.");
      return;
    }
    const collections = [HISTORY_ACTIVE, HISTORY_ARCHIVES, "coinRateChanges"].map(name => collection(db, "appSettings", "global", name));
    const snapshots = await Promise.all(collections.map(ref => getDocsFromServer(ref)));
    const documents = snapshots.flatMap(snapshot => snapshot.docs.map(item => ({ref:item.ref, before:JSON.stringify(item.data())})));
    const globalRef = doc(db, "appSettings", "global");
    // Transações pequenas evitam apagar uma página que recebeu uma nova
    // alteração depois da leitura inicial. Páginas concorrentes são deixadas
    // para uma nova tentativa; os commits anteriores permanecem válidos.
    for (let offset = 0; offset < documents.length; offset += 20) {
      const group = documents.slice(offset, offset + 20);
      await runTransaction(db, async transaction => {
        const current = await Promise.all(group.map(item => transaction.get(item.ref)));
        let changed = false;
        current.forEach((snapshot, index) => {
          if (snapshot.exists() && JSON.stringify(snapshot.data()) === group[index].before) {
            transaction.delete(group[index].ref);
            changed = true;
          }
        });
        if (changed) transaction.set(globalRef, {coinRateHistoryRevision: serverTimestamp()}, {merge:true});
      });
    }
    const remaining = await Promise.all(collections.map(ref => getDocsFromServer(query(ref, limit(1)))));
    if (remaining.some(snapshot => !snapshot.empty)) throw new Error("Novas alterações foram registradas durante o reset. Execute o Reset novamente.");
    // Remove apenas o resumo histórico legado, nunca serverCoinRates nem outros campos.
    await runTransaction(db, async transaction => {
      const snap = await transaction.get(globalRef);
      if (snap.exists()) transaction.update(globalRef, {serverCoinRateHistory: deleteField(), coinRateHistoryRevision: serverTimestamp()});
    });
    // A verificação final reduz falsas confirmações quando houve nova edição
    // enquanto o resumo era limpo. Uma gravação posterior ao retorno é nova.
    const final = await Promise.all(collections.map(ref => getDocsFromServer(query(ref, limit(1)))));
    if (final.some(snapshot => !snapshot.empty)) throw new Error("Novas alterações foram registradas durante o reset. Execute o Reset novamente.");
    writeLocalCoinRateHistory({});
    if (Object.keys(readLocalCoinRateHistory()).length) throw new Error("O histórico remoto foi limpo, mas não foi possível atualizar o espelho local.");
  } finally {
    // Também atualiza a interface após uma falha parcial retomável.
    notifyCoinRateHistoryChanged();
  }
}

class CoinRateEditConflict extends Error {}

export interface CoinRateEditGuard {
  saleEdits: BazaarCoinRates;
  expectedSales: BazaarCoinRates;
  expectedBuys: BazaarCoinRates;
  expectedFee?: number | null;
}
export async function persistCoinRates(rates: BazaarCoinRates, trading?: { buyEdits: Record<string, number | null>; feeEdit: number | null }, guard?: CoinRateEditGuard): Promise<{ remoteOk: boolean; conflict?: boolean }> {
  const clean = sanitizeCoinRates(rates);
  const before = readLocalCoinRates();
  const edits: BazaarCoinRates = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(clean)])) {
    if ((before[key] || 0) !== (clean[key] || 0)) edits[key] = clean[key] || 0;
  }
  if (guard) {
    for (const key of Object.keys(edits)) delete edits[key];
    for (const [key, value] of Object.entries(guard.saleEdits)) {
      if (!key || !Number.isFinite(value) || value < 0) return {remoteOk:false};
      edits[key] = value;
    }
  }
  const buyEdits: Record<string, number | null> = {};
  for (const [server, value] of Object.entries(trading?.buyEdits || {})) {
    const key = serverKey(server);
    if (!key || (value !== null && (!Number.isFinite(value) || value <= 0))) return { remoteOk: false };
    buyEdits[key] = value;
  }
  const feeEdit = trading?.feeEdit ?? null;
  if (feeEdit !== null && (!Number.isFinite(feeEdit) || feeEdit < 0 || feeEdit > 100)) return { remoteOk: false };
  if (!Object.keys(edits).length && !Object.keys(buyEdits).length && feeEdit === null) return { remoteOk: true };
  const hasConflict = (sales: BazaarCoinRates, buys: BazaarCoinRates, fee: number | null) => !!guard && (
    Object.keys(edits).some(key => (sales[key] || 0) !== (guard.expectedSales[key] || 0) && (sales[key] || 0) !== edits[key]) ||
    Object.keys(buyEdits).some(key => (buys[key] || 0) !== (guard.expectedBuys[key] || 0) && (buys[key] || 0) !== (buyEdits[key] || 0)) ||
    (feeEdit !== null && fee !== guard.expectedFee && fee !== feeEdit)
  );
  const at = Date.now();
  // O autosave não pode informar sucesso remoto quando Firebase não existe.
  if (guard && !isSimulationMode && !db) return {remoteOk:false};
  if (isSimulationMode || !db) {
    const currentTrading = readTradingSettings();
    if (hasConflict(before, currentTrading.buyRates, currentTrading.feePercent)) return {remoteOk:false, conflict:true};
    const history = loadUIState<SimHistory>(SIM_TIMELINE_V2_KEY, {});
    const updated: SimHistory = {...history};
    for (const [server, rate] of Object.entries(edits)) {
      const pages = updated[server] || {active:{entries:[]}, archives:[]};
      const id = globalThis.crypto?.randomUUID?.() ?? `sim_${at}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
      const append = appendCoinRateChange(pages.active, {id, at, rate});
      updated[server] = {active:append.active, archives:append.archive ? [...pages.archives, append.archive] : pages.archives};
    }
    if (Object.keys(edits).length) {
      const summary = buildNextCoinRateHistory(readLocalCoinRateHistory(), before, clean, at);
      saveUIState(SIM_TIMELINE_V2_KEY, updated);
      saveUIState(SIM_STORE_KEY, clean);
      saveUIState(SIM_HISTORY_KEY, summary);
      writeLocalCoinRateHistory(summary);
      writeLocalCoinRates(clean);
    }
    if (Object.keys(buyEdits).length || feeEdit !== null) {
      const current = readTradingSettings();
      const buyRates = {...current.buyRates};
      for (const [key, value] of Object.entries(buyEdits)) { if (value === null) delete buyRates[key]; else buyRates[key] = value; }
      const history = updateBuyRateHistory(readBuyRateHistory(), current.buyRates, buyEdits, () => at);
      if (history.changed) writeBuyRateHistory(history.history);
      writeTradingSettings({buyRates, feePercent: feeEdit ?? current.feePercent});
    }
    if (Object.keys(edits).length) notifyCoinRateHistoryChanged();
    return { remoteOk: true };
  }
  try {
    const ref = doc(db, "appSettings", "global");
    const activeCollection = collection(ref, HISTORY_ACTIVE);
    const archiveCollection = collection(ref, HISTORY_ARCHIVES);
    const refs = Object.fromEntries(Object.keys(edits).map(server => [server, {
      active: doc(activeCollection, server),
      archive: doc(archiveCollection),
      eventId: doc(archiveCollection).id,
    }]));
    const result = await runTransaction(db, async transaction => {
      const snap = await transaction.get(ref);
      const data = snap.exists() ? snap.data() : {};
      const remote = sanitizeCoinRates(data.serverCoinRates);
      const currentTrading = sanitizeTradingSettings(data.serverCoinBuyRates, data.coinMarketFeePercent);
      if (hasConflict(remote, currentTrading.buyRates, currentTrading.feePercent)) throw new CoinRateEditConflict();
      const next = {...remote};
      const actual: BazaarCoinRates = {};
      for (const [key, value] of Object.entries(edits)) {
        if ((remote[key] || 0) === value) continue;
        actual[key] = value;
        if (value > 0) next[key] = value; else delete next[key];
      }
      // Firestore exige que todas as leituras antecedam todas as gravações.
      const pages = await Promise.all(Object.keys(actual).map(async server => ({server, snap: await transaction.get(refs[server].active)})));
      const summary = buildNextCoinRateHistory(sanitizeCoinRateHistory(data.serverCoinRateHistory), remote, next, at);
      for (const {server, snap: pageSnap} of pages) {
        const page = pageSnap.exists() ? pageSnap.data() : {server, entries:{}};
        if (page.server !== server || !page.entries || typeof page.entries !== "object" || Array.isArray(page.entries)) throw new Error("Histórico de servidor inválido.");
        const entries = page.entries as Record<string, unknown>;
        const needsArchive = Object.keys(entries).length >= MAX_HISTORY_PAGE_ENTRIES || new TextEncoder().encode(JSON.stringify(entries)).length >= MAX_HISTORY_PAGE_JSON_BYTES - 1024;
        if (needsArchive) transaction.set(refs[server].archive, {server, entries});
        const nextEntries = needsArchive ? {} : {...entries};
        nextEntries[refs[server].eventId] = {at: serverTimestamp(), rate: actual[server]};
        transaction.set(refs[server].active, {server, entries:nextEntries});
      }
      const buyRates = {...currentTrading.buyRates};
      for (const [key, value] of Object.entries(buyEdits)) { if (value === null) delete buyRates[key]; else buyRates[key] = value; }
      const patch: Record<string, unknown> = {};
      if (pages.length) Object.assign(patch, {serverCoinRates: next, serverCoinRateHistory: summary, coinRateHistoryRevision: serverTimestamp()});
      const buyHistory = updateBuyRateHistory(data.serverCoinBuyRateHistory, currentTrading.buyRates, buyEdits, serverTimestamp);
      if (buyHistory.changed) {
        patch.serverCoinBuyRates = buyRates;
        patch.serverCoinBuyRateHistory = buyHistory.history;
      }
      if (feeEdit !== null && currentTrading.feePercent !== feeEdit) patch.coinMarketFeePercent = feeEdit;
      if (Object.keys(patch).length) {
        if (snap.exists()) transaction.update(ref, patch); else transaction.set(ref, patch);
      }
      return {next, summary, salesChanged: pages.length > 0};
    });
    if (result.salesChanged) {
      // No autosave, o listener global é a fonte do espelho: uma resposta de
      // transação atrasada não deve substituir um snapshot remoto mais recente.
      if (!guard) {
        writeLocalCoinRateHistory(result.summary);
        writeLocalCoinRates(result.next);
      }
      notifyCoinRateHistoryChanged();
    }
    return { remoteOk: true };
  } catch (error) {
    return { remoteOk: false, conflict: error instanceof CoinRateEditConflict };
  }
}

/**
 * EDIÇÃO GLOBAL DO RC PELO MODAL "VER" (69ª/70ª tarefas — EXCLUSIVA DO BOSS
 * na UI; as Security Rules revalidam o cargo no backend): fluxo ÚNICO de
 * validação → idempotência → persistência usado pelos modais "Ver" do
 * Painel Bazaar (BazarPanel) e de Meus Personagens (CharacterBazaarItemsModal)
 * — nenhuma lógica duplicada entre eles.
 *
 * Regras (as mesmas da 69ª tarefa):
 * - valida `rawInput` com a validação única oficial (parseCoinRateInput:
 *   número > 0, até 1 casa decimal) — inválido NÃO grava nada;
 * - valor já vigente → "Já atualizado" SEM gravação (evita duplicadas);
 * - altera SOMENTE a chave do servidor informado (withServerCoinRate
 *   preserva os demais) na fonte oficial appSettings/global.serverCoinRates;
 * - nunca lança: falha remota vira `ok=false` e não altera o espelho local.
 *
 * Retorno: `ok` orienta a cor do feedback (sucesso/erro), `saved` indica se
 * o espelho local mudou (o chamador usa para limpar personalizações locais
 * que passaram a coincidir com o novo padrão) e `message` é o texto pronto
 * do feedback.
 */
export async function saveOfficialServerCoinRate(server: string, rawInput: string): Promise<{ ok: boolean; saved: boolean; message: string }> {
  const name = String(server || "").trim();
  if (!name) return { ok: false, saved: false, message: "Servidor do personagem não identificado." };
  const parsed = parseCoinRateInput(rawInput);
  if (parsed === null) return { ok: false, saved: false, message: "Cotação inválida — número maior que zero com até 1 casa decimal (ex.: 2,5)." };
  const current = getServerCoinRate(readLocalCoinRates(), name);
  if (Math.abs(current - parsed) < 0.0001) return { ok: true, saved: false, message: "Já atualizado" };
  const { remoteOk } = await persistCoinRates(withServerCoinRate(readLocalCoinRates(), name, parsed));
  return remoteOk
    ? { ok: true, saved: true, message: `RC de ${name} atualizado` }
    : { ok: false, saved: false, message: "Falha ao sincronizar com o servidor — cotação não foi salva." };
}
