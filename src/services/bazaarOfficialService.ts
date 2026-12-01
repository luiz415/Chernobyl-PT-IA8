import {
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { db } from "../firebase/config";
import { normalizeServerName } from "../constants/servers";

/**
 * Item encontrado para um personagem, na forma MÍNIMA embutida na lista
 * oficial (`bazaar/current`) — apenas o que a coluna "Valor Itens (KK)" e o
 * modal "Ver" (Item encontrado | Tier | QTD | Total) precisam exibir. Os
 * campos completos do match (valor base, item da lista etc.) permanecem
 * SOMENTE no dispositivo do Boss (`rubinot_bazaar_items_last_query`).
 */
export interface OfficialBazaarItemMatch {
  foundName: string;
  tier: number;
  amount: number;
  totalKk: number;
}

export interface OfficialBazaarCharacter {
  id: string;
  name: string;
  vocation: string;
  level: number;
  server: string;
  bid: number;
  currentValue: number;
  startingValue: number;
  hasBid: boolean;
  auctionEndTs: number | null;
  url: string;
  soulwarCompleted?: boolean | null;
  sanguineCompleted?: boolean | null;
  soulWarBossCount?: number;
  sanguineBossCount?: number;
  soulWarBossTotal?: number;
  sanguineBossTotal?: number;
  /**
   * Identificação usada na apuração das quests desta publicação:
   * ausente/"bosstiary" = derivada da Bosstiary (contador "X/Y" aplicável);
   * "quests" = lida da guia Quests da página oficial (sem contador de
   * bosses). Um único campo curto — o resumo continua mínimo.
   */
  questSource?: "bosstiary" | "quests";
  // ── VALOR ITENS (KK) EMBUTIDO — mesmo padrão das quests acima ────────────
  // Gravado por publishBazaarItemsValues quando a consulta da guia Itens do
  // Boss termina: o valor viaja DENTRO do personagem da lista oficial, então
  // qualquer usuário que já carregou a lista tem o dado — sem leitura extra
  // por personagem, sem listener novo. Ausente = personagem sem itens
  // monitorados na última consulta de itens (ou consulta ainda não feita).
  // É SEMPRE o valor CALCULADO pela consulta (a correção manual do Boss é
  // local ao dispositivo dele e não é publicada).
  itemsTotalKk?: number;
  /** Parcela de ouro (kk) já somada em itemsTotalKk — só exibição. */
  itemsGoldKk?: number;
  /** Itens encontrados (forma mínima para o modal "Ver"). */
  itemsMatches?: OfficialBazaarItemMatch[];
  /** Quando a consulta de itens que gerou estes valores terminou. */
  itemsCheckedAtMs?: number;
}

export interface OfficialBazaarMetadata {
  schemaVersion: number;
  version: string;
  generatedAtMs: number;
  durationMs: number;
  totalCharacters: number;
  generatedByUid: string;
  generatedByName: string;
  status: "ready" | "failed";
  filters: Record<string, any>;
  /**
   * Completude da listagem que gerou esta lista oficial.
   *
   * `partial: true` significa que algumas paginas da API do Rubinot nao
   * responderam. Os personagens presentes sao validos, mas a lista NAO
   * cobre todo o Bazaar. Campos opcionais para nao quebrar documentos
   * antigos, que simplesmente nao os possuem.
   */
  partial?: boolean;
  loadedPageCount?: number;
  totalPages?: number;
  failedPageNumbers?: number[];
  /**
   * Personagens que falharam na analise individual e NAO entraram na lista.
   * Persistido junto com a lista oficial para que TODOS os usuarios vejam a
   * mesma informacao no quadro "Ultima Consulta", nao so quem rodou a consulta.
   */
  failedCharacters?: number;
  /**
   * Personagens que falharam, com nome e link, para que qualquer usuario possa
   * abrir o leilao manualmente. Vem junto dos metadados - sem consulta extra.
   * Limitado a 50 entradas para nao inflar o documento.
   */
  failedCharacterList?: { id: string; name: string; url: string }[];
  /**
   * Carimbo da ÚLTIMA gravação dos valores de itens embutidos na lista
   * oficial (publishBazaarItemsValues). O sync compara este campo para saber
   * que precisa reler `bazaar/current` MESMO quando a `version` não mudou —
   * é o que faz o "Valor Itens (KK)" chegar aos demais usuários pelo polling
   * que já existe, sem listener novo e sem invalidar os interesses (a
   * `version` permanece a mesma). Ausente/0 = nenhum valor de itens gravado
   * nesta versão da lista.
   */
  itemsValuesUpdatedAtMs?: number;
}

export interface OfficialBazaarCache {
  schemaVersion: number;
  version: string;
  metadata: OfficialBazaarMetadata;
  characters: OfficialBazaarCharacter[];
  loadedAtMs: number;
}

export interface BazaarInterestUser {
  uid: string;
  name: string;
  auctionId: string;
  bazaarVersion: string;
  createdAtMs: number;
}

export type BazaarInterestMap = Record<string, BazaarInterestUser[]>;

/**
 * Entrada como é gravada no documento agregado (sem repetir auctionId/version).
 *
 * ESTRUTURA: `byAuction[auctionId]` é um MAP keyed por uid — NÃO um array.
 * Motivo: o Firestore não aceita o sentinel `serverTimestamp()` dentro de
 * arrays ("serverTimestamp() is not currently supported inside arrays"), mas
 * aceita em maps aninhados. Com o map:
 *   • `createdAt` é o Timestamp UNIVERSAL do servidor (imune a fuso/relógio
 *     do dispositivo) — é ele que define a ordem dos interessados;
 *   • duplicidade é estruturalmente impossível (uid é a chave);
 *   • remover/re-adicionar funciona por simples delete/insert da chave.
 * `createdAtMs` (relógio local) permanece apenas como fallback de exibição
 * otimista enquanto o valor do servidor ainda não foi resolvido.
 */
interface StoredInterestEntry {
  name: string;
  /** Timestamp do servidor (fonte da verdade da ordem). */
  createdAt?: unknown;
  /** Relógio local no momento do clique — fallback/UI otimista. */
  createdAtMs: number;
}

type StoredAuctionInterests = Record<string, StoredInterestEntry>;

/** Documento único `bazaarInterests/current`. */
interface AggregatedInterestsDoc {
  bazaarVersion: string;
  updatedAtMs: number;
  byAuction: Record<string, StoredAuctionInterests>;
}

/**
 * Resolve o instante REAL do interesse em milissegundos.
 * Prioridade: Timestamp do servidor (`createdAt`) → relógio local
 * (`createdAtMs`). O sentinel pendente de `serverTimestamp()` (ainda não
 * commitado) não tem `seconds`/`toDate` e cai no fallback local.
 */
function resolveInterestMs(entry: { createdAt?: any; createdAtMs?: number } | null | undefined): number {
  const createdAt: any = entry?.createdAt;
  if (createdAt) {
    if (typeof createdAt.toMillis === "function") {
      const ms = Number(createdAt.toMillis());
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
    if (Number.isFinite(createdAt.seconds)) {
      return Number(createdAt.seconds) * 1000 + Math.floor(Number(createdAt.nanoseconds || 0) / 1e6);
    }
    if (typeof createdAt.toDate === "function") {
      const date = createdAt.toDate();
      if (date instanceof Date && Number.isFinite(date.getTime())) return date.getTime();
    }
  }
  const local = Number(entry?.createdAtMs || 0);
  return Number.isFinite(local) ? local : 0;
}

/**
 * Normaliza as entradas de um leilão para o formato novo (map por uid).
 * Aceita também o formato LEGADO (array de {uid,...}) para que documentos
 * gravados antes desta correção continuem legíveis sem migração manual.
 */
function normalizeAuctionEntries(raw: unknown): StoredAuctionInterests {
  const normalized: StoredAuctionInterests = {};
  if (Array.isArray(raw)) {
    // Formato legado: array de entradas com uid embutido.
    raw.forEach((entry: any) => {
      const uid = String(entry?.uid || "").trim();
      if (!uid || normalized[uid]) return;
      normalized[uid] = {
        name: String(entry?.name || "Usuário"),
        ...(entry?.createdAt !== undefined ? { createdAt: entry.createdAt } : {}),
        createdAtMs: Number(entry?.createdAtMs || 0),
      };
    });
    return normalized;
  }
  if (raw && typeof raw === "object") {
    Object.entries(raw as Record<string, any>).forEach(([uid, entry]) => {
      const key = String(uid || "").trim();
      if (!key || !entry || typeof entry !== "object") return;
      normalized[key] = {
        name: String(entry?.name || "Usuário"),
        ...(entry?.createdAt !== undefined ? { createdAt: entry.createdAt } : {}),
        createdAtMs: Number(entry?.createdAtMs || 0),
      };
    });
  }
  return normalized;
}

export interface PublishOfficialBazaarResult {
  metadata: OfficialBazaarMetadata;
  /**
   * true quando NENHUM interesse sobreviveu à rotação (agregado recomeçou
   * vazio no mesmo commit da lista); false quando houve preservação.
   */
  interestsCleared: boolean;
  /**
   * Interesses PRESERVADOS pela publicação (leilões que seguem na lista
   * nova), já expandidos no formato da UI (`BazaarInterestMap`) — o chamador
   * atualiza a tela com este mapa em vez de zerar.
   */
  interests: BazaarInterestMap;
}

const OFFICIAL_CACHE_KEY = "rubinot_bazaar_official_cache";
const METADATA_CHECK_KEY = "rubinot_bazaar_last_metadata_check_at";
const MANUAL_SYNC_KEY = "rubinot_bazaar_last_manual_sync_at";
const INTERESTS_CACHE_KEY = "rubinot_bazaar_interests_cache";
const INTERESTS_CHECK_KEY = "rubinot_bazaar_last_interest_check_at";
const INTERESTS_COLLECTION = "bazaarInterests";
const INTERESTS_DOC_ID = "current";
/** Coleção legada (bazaarInterests/{auctionId}/interestedUsers) — só migração. */
const LEGACY_INTERESTS_SUBCOLLECTION = "interestedUsers";
const LEGACY_MIGRATION_KEY = "rubinot_bazaar_interests_legacy_migrated";
const CACHE_SCHEMA_VERSION = 1;
const AUTO_CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const BAZAAR_MANUAL_SYNC_COOLDOWN_MS = 60 * 1000;

// ── EVENTOS LOCAIS DE CACHE (105ª) ──────────────────────────────────────────
// Disparados NA MESMA JANELA sempre que os espelhos locais (lista oficial /
// interesses) são gravados ou descartados — o painel "Próximo Bid" do rodapé
// (App) relê os caches e se mantém reativo SEM listener novo no Firestore e
// sem estado paralelo (outras janelas/abas já são cobertas pelo evento
// nativo "storage" do navegador, que só dispara entre janelas distintas).
// try/catch: os services também rodam em contextos sem `window` (testes).
export const BAZAAR_OFFICIAL_CACHE_UPDATED_EVENT = "rubinot:bazaar-official-cache-updated";
export const BAZAAR_INTERESTS_CACHE_UPDATED_EVENT = "rubinot:bazaar-interests-cache-updated";
function dispatchLocalCacheEvent(name: string) {
  try { window.dispatchEvent(new Event(name)); } catch {}
}

function now() {
  return Date.now();
}

function readNumber(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    const value = raw ? Number(raw) : 0;
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeNumber(key: string, value: number) {
  try { localStorage.setItem(key, String(value)); } catch {}
}


function normalizeFirestoreId(value: unknown, fieldName: string): string {
  const normalized = String(value ?? "").trim();
  if (!normalized) throw new Error(`${fieldName} inválido para caminho do Firestore.`);
  if (normalized.includes("/")) throw new Error(`${fieldName} não pode conter '/'.`);
  return normalized;
}

function normalizeBazaarVersion(value: unknown): string {
  const normalized = String(value ?? "").trim();
  if (!normalized) throw new Error("Versão oficial do Bazaar ausente.");
  return normalized;
}

function normalizeOfficialCharacter(character: OfficialBazaarCharacter): OfficialBazaarCharacter {
  return {
    ...character,
    id: normalizeFirestoreId(character.id, "auctionId"),
    // Nome do servidor SEMPRE no padrão interno (ex.: "Spectrum" → "Bellum").
    // Publicar já canonizado evita que cada leitor precise se preocupar com isso.
    server: normalizeServerName(character.server),
  };
}
export function getManualSyncCooldownRemainingMs(): number {
  const last = readNumber(MANUAL_SYNC_KEY);
  return Math.max(0, BAZAAR_MANUAL_SYNC_COOLDOWN_MS - (now() - last));
}

export function markManualSyncAttempt() {
  writeNumber(MANUAL_SYNC_KEY, now());
}

export function readOfficialBazaarCache(): OfficialBazaarCache | null {
  try {
    const raw = localStorage.getItem(OFFICIAL_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || parsed.schemaVersion !== CACHE_SCHEMA_VERSION || !parsed.version || !Array.isArray(parsed.characters)) return null;
    // Cache local gravado por versão antiga pode conter servidores na
    // nomenclatura externa (alias antigo, ex.: "Spectrum") — canoniza na leitura.
    return {
      ...parsed,
      characters: parsed.characters.map((character: OfficialBazaarCharacter) => {
        const server = normalizeServerName(character?.server);
        return server === character?.server ? character : { ...character, server };
      }),
    };
  } catch {
    return null;
  }
}

function saveOfficialBazaarCache(cache: OfficialBazaarCache) {
  try { localStorage.setItem(OFFICIAL_CACHE_KEY, JSON.stringify(cache)); } catch {}
  dispatchLocalCacheEvent(BAZAAR_OFFICIAL_CACHE_UPDATED_EVENT);
}

export function readBazaarInterestsCache(version?: string): { version: number; bazaarVersion: string; interests: BazaarInterestMap } | null {
  try {
    const raw = localStorage.getItem(INTERESTS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed.version !== "number" || !parsed.interests) return null;
    // `bazaarVersion` divergente = interesses de uma consulta antiga: descarta.
    if (version && parsed.bazaarVersion !== version) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveBazaarInterestsCache(payload: { version: number; bazaarVersion: string; interests: BazaarInterestMap }) {
  try { localStorage.setItem(INTERESTS_CACHE_KEY, JSON.stringify(payload)); } catch {}
  dispatchLocalCacheEvent(BAZAAR_INTERESTS_CACHE_UPDATED_EVENT);
}

/** Descarta o cache local de interesses e força a próxima sincronização a reler. */
export function clearBazaarInterestsCache() {
  try { localStorage.removeItem(INTERESTS_CACHE_KEY); } catch {}
  writeNumber(INTERESTS_CHECK_KEY, 0);
  dispatchLocalCacheEvent(BAZAAR_INTERESTS_CACHE_UPDATED_EVENT);
}

/** Converte o documento agregado no mapa consumido pela UI. */
function expandAggregatedInterests(data: AggregatedInterestsDoc | null, bazaarVersion: string): BazaarInterestMap {
  if (!data || !data.byAuction) return {};
  // Invalida automaticamente interesses de uma consulta anterior.
  if (bazaarVersion && String(data.bazaarVersion || "") !== bazaarVersion) return {};
  const grouped: BazaarInterestMap = {};
  Object.entries(data.byAuction).forEach(([auctionId, rawEntries]) => {
    const entries = normalizeAuctionEntries(rawEntries);
    const users = Object.entries(entries).map(([uid, entry]) => ({
      uid,
      name: String(entry.name || "Usuário"),
      auctionId,
      bazaarVersion: String(data.bazaarVersion || ""),
      // Instante REAL (Timestamp do servidor quando disponível) — é este
      // valor que a UI usa para exibir horário e definir o 1º, 2º, 3º...
      createdAtMs: resolveInterestMs(entry),
    }));
    if (users.length === 0) return;
    // Ordem SEMPRE derivada do instante real registrado (universal),
    // nunca da posição de inserção nem do fuso do dispositivo.
    users.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0) || a.uid.localeCompare(b.uid));
    grouped[auctionId] = users;
  });
  return grouped;
}

/**
 * Remove leilões sem interessados para o documento não crescer indefinidamente.
 * Retorna um novo objeto — nunca muta a entrada.
 */
function compactByAuction(byAuction: Record<string, StoredAuctionInterests>): Record<string, StoredAuctionInterests> {
  const compacted: Record<string, StoredAuctionInterests> = {};
  Object.entries(byAuction || {}).forEach(([auctionId, entries]) => {
    if (entries && Object.keys(entries).length > 0) compacted[auctionId] = entries;
  });
  return compacted;
}

// 141ª: readAggregateForVersion foi REMOVIDA — descartava o conteúdo do
// agregado quando a versão divergia, e a transação que a usava sobrescrevia
// o doc inteiro: era a causa da perda de interesses recém-marcados (e da
// regressão de `bazaarVersion` que cegava o /bids e o watcher até a
// publicação seguinte). A leitura SEM descarte vive dentro de
// mutateAggregatedInterests.

export function shouldAutoCheckOfficialBazaar(): boolean {
  const last = readNumber(METADATA_CHECK_KEY);
  return now() - last >= AUTO_CHECK_INTERVAL_MS;
}

export function shouldAutoCheckBazaarInterests(): boolean {
  const last = readNumber(INTERESTS_CHECK_KEY);
  return now() - last >= AUTO_CHECK_INTERVAL_MS;
}

/**
 * Publica a nova lista oficial e ROTACIONA os interesses: entradas de
 * leilões que CONTINUAM presentes na nova lista (mesmo `auctionId`) são
 * preservadas; entradas de leilões ausentes são descartadas junto com a
 * versão anterior. A associação é SEMPRE usuário (uid) + id estável do
 * leilão — nunca nome nem posição na lista.
 *
 * A chamada só deve acontecer quando 100% da consulta terminou sem erros —
 * o chamador é responsável por essa validação.
 *
 * Como os interesses vivem em UM único documento, o batch tem sempre
 * exatamente 3 escritas (lista + metadados + interesses), muito abaixo do
 * limite de 500. A atomicidade é incondicional: ou os três documentos são
 * aplicados, ou nenhum é — se o commit falhar, a lista anterior E os
 * interesses anteriores permanecem intactos. A preservação custa UMA única
 * leitura extra do agregado por publicação (~1×/dia) — sem leituras por
 * personagem.
 */
export async function publishOfficialBazaarList(params: {
  characters: OfficialBazaarCharacter[];
  durationMs: number;
  generatedByUid: string;
  generatedByName: string;
  filters: Record<string, any>;
  partial?: boolean;
  loadedPageCount?: number;
  totalPages?: number;
  failedPageNumbers?: number[];
  failedCharacters?: number;
  failedCharacterList?: { id: string; name: string; url: string }[];
  /**
   * Carimbo dos valores de itens EMBUTIDOS nos personagens desta publicação
   * (integração Quests+Itens: a etapa de itens roda DENTRO da consulta de
   * Quests e os campos items* já vêm nos characters). Gravado nos metadados
   * pela MESMA semântica do publishBazaarItemsValues — os leitores continuam
   * com uma única referência de "quando os itens foram checados". Ausente =
   * publicação sem etapa de itens (ex.: sem itens cadastrados).
   */
  itemsValuesUpdatedAtMs?: number;
}): Promise<PublishOfficialBazaarResult | null> {
  if (!db) return null;
  const version = new Date().toISOString();
  const generatedAtMs = now();
  const characters = params.characters.map(normalizeOfficialCharacter);
  const metadata: OfficialBazaarMetadata = {
    schemaVersion: CACHE_SCHEMA_VERSION,
    version,
    generatedAtMs,
    durationMs: params.durationMs,
    totalCharacters: characters.length,
    generatedByUid: params.generatedByUid,
    generatedByName: params.generatedByName,
    status: "ready",
    filters: params.filters,
    // Sinalizacao de lista parcial. Sempre gravada (mesmo `false`) para que
    // uma publicacao completa LIMPE a marca de uma parcial anterior.
    partial: params.partial === true,
    loadedPageCount: Number(params.loadedPageCount || 0),
    totalPages: Number(params.totalPages || 0),
    failedPageNumbers: Array.isArray(params.failedPageNumbers) ? params.failedPageNumbers : [],
    // Sempre gravado (mesmo 0) para que uma consulta limpa apague a contagem
    // de falhas da publicacao anterior.
    failedCharacters: Math.max(0, Number(params.failedCharacters || 0)),
    // Sempre gravado (mesmo vazio) para limpar a lista da publicacao anterior.
    failedCharacterList: (Array.isArray(params.failedCharacterList) ? params.failedCharacterList : [])
      .slice(0, 50)
      .map((entry) => ({
        id: String(entry?.id || ""),
        name: String(entry?.name || ""),
        url: String(entry?.url || ""),
      }))
      .filter((entry) => entry.url),
    // Integração Quests+Itens: quando os characters já trazem os campos
    // items* (etapa de itens da própria consulta), o carimbo entra no MESMO
    // commit da publicação — semântica idêntica ao publishBazaarItemsValues.
    // Só é gravado quando informado (> 0): publicação sem etapa de itens não
    // inventa carimbo.
    ...(Number(params.itemsValuesUpdatedAtMs || 0) > 0 ? { itemsValuesUpdatedAtMs: Number(params.itemsValuesUpdatedAtMs) } : {}),
  };

  // ── INTERESSES: PRESERVAÇÃO POR ID ESTÁVEL DO LEILÃO ────────────────────
  // UMA leitura do agregado ANTES do batch (custo fixo por publicação,
  // ~1×/dia — nunca por personagem). Entradas cujo `auctionId` continua na
  // nova lista são mantidas exatamente como estão (uid, nome e o Timestamp
  // `createdAt` original — a ordem dos interessados não muda); as demais
  // morrem com a versão anterior. A chave é SEMPRE o id do leilão: um
  // personagem "na mesma posição" ou com o mesmo nome em outro leilão NUNCA
  // herda interesse. Se a leitura falhar, o fallback é o comportamento
  // antigo (recomeçar vazio) — a publicação da lista nunca é bloqueada.
  let preservedByAuction: Record<string, StoredAuctionInterests> = {};
  try {
    const interestsSnap = await getDoc(doc(db, INTERESTS_COLLECTION, INTERESTS_DOC_ID));
    if (interestsSnap.exists()) {
      const liveAuctionIds = new Set(characters.map((character) => character.id));
      const previous = (interestsSnap.data() as AggregatedInterestsDoc)?.byAuction || {};
      Object.entries(previous).forEach(([auctionId, rawEntries]) => {
        if (!liveAuctionIds.has(auctionId)) return; // leilão saiu da lista → interesse morre
        const entries = normalizeAuctionEntries(rawEntries);
        if (Object.keys(entries).length > 0) preservedByAuction[auctionId] = entries;
      });
      preservedByAuction = compactByAuction(preservedByAuction);
    }
  } catch {
    preservedByAuction = {};
  }

  const batch = writeBatch(db);
  batch.set(doc(db, "bazaar", "current"), {
    schemaVersion: CACHE_SCHEMA_VERSION,
    version,
    generatedAtMs,
    characters,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, "bazaar", "metadata"), {
    ...metadata,
    generatedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  // ── INTERESSES: NOVA CONSULTA, ENTRADAS SOBREVIVENTES PRESERVADAS ───────
  // O Bazaar rotaciona a lista diariamente (~10:05): leilões que saíram da
  // lista perdem seus interesses junto com a versão anterior, mas leilões
  // que CONTINUAM presentes (mesmo auctionId) mantêm os interessados — com o
  // `createdAt` original, para a ordem (1º, 2º, 3º...) não mudar. O `set`
  // sem merge regrava o documento inteiro já na nova `bazaarVersion`, sem
  // varredura e sem órfãos (só sobrevive o que foi explicitamente
  // preservado). O documento é global: todos os usuários veem o mesmo
  // resultado, online ou não. O resíduo do backend (marcadores/notificações
  // da consulta anterior) é limpo pela Cloud Function `bazaarListCleanup`,
  // disparada por esta publicação — ela não toca o agregado de interesses.
  batch.set(doc(db, INTERESTS_COLLECTION, INTERESTS_DOC_ID), {
    bazaarVersion: version,
    updatedAtMs: generatedAtMs,
    byAuction: preservedByAuction,
    updatedAt: serverTimestamp(),
  });
  // Commit único: lista oficial + metadados + interesses rotacionados.
  await batch.commit();

  const cache = { schemaVersion: CACHE_SCHEMA_VERSION, version, metadata, characters, loadedAtMs: now() };
  saveOfficialBazaarCache(cache);
  writeNumber(METADATA_CHECK_KEY, now());
  // Cache local reflete exatamente o que foi gravado — dispensa releitura.
  const preservedInterests = expandAggregatedInterests(
    { bazaarVersion: version, updatedAtMs: generatedAtMs, byAuction: preservedByAuction },
    version,
  );
  saveBazaarInterestsCache({ version: generatedAtMs, bazaarVersion: version, interests: preservedInterests });
  writeNumber(INTERESTS_CHECK_KEY, now());

  return {
    metadata,
    interestsCleared: Object.keys(preservedByAuction).length === 0,
    interests: preservedInterests,
  };
}

/**
 * PERSISTE os valores de itens da última consulta da guia ITENS DENTRO da
 * lista oficial (`bazaar/current`), personagem a personagem, cruzando pelo
 * id do leilão — a MESMA chave usada pelas duas consultas.
 *
 * Por que embutir (e não coleção/documento separado): a lista oficial é a
 * estrutura que TODOS os usuários já carregam (1 leitura de `bazaar/current`
 * pelo polling existente). Com o valor DENTRO do personagem, o "Valor Itens
 * (KK)" chega junto dos dados que a tabela já exibe — zero leituras
 * adicionais por personagem, zero listeners novos. É o mesmo padrão já usado
 * para as quests (soulwarCompleted/sanguineCompleted embutidos).
 *
 * SEMÂNTICA: os valores gravados espelham EXATAMENTE a última consulta de
 * itens — personagem presente nos resultados recebe os campos; personagem
 * AUSENTE tem os campos removidos (não tem itens monitorados na consulta
 * vigente; nunca fica valor obsoleto de uma consulta anterior).
 *
 * A `version` da lista NÃO muda (não é uma lista nova — os interesses e o
 * overlay de valores continuam válidos). O que muda é o carimbo
 * `itemsValuesUpdatedAtMs` nos metadados: é ele que faz o
 * syncOfficialBazaarList dos demais dispositivos reler `bazaar/current`
 * dentro do polling que já existe.
 *
 * Transação (2 escritas): lista + metadados — atômico; se falhar, nada muda.
 * Somente Boss (regras do Firestore já restringem a escrita em `bazaar/*`).
 */
export async function publishBazaarItemsValues(valuesByAuctionId: Record<string, {
  totalKk: number;
  goldKk?: number;
  matches: OfficialBazaarItemMatch[];
  checkedAtMs: number;
}>): Promise<{ updatedCharacters: number; itemsValuesUpdatedAtMs: number } | null> {
  if (!db) return null;
  const stampMs = now();
  let updatedCharacters = 0;
  let mergedCharacters: OfficialBazaarCharacter[] = [];
  let mergedVersion = "";

  const currentRef = doc(db, "bazaar", "current");
  const metadataRef = doc(db, "bazaar", "metadata");
  await runTransaction(db, async tx => {
    const currentSnap = await tx.get(currentRef);
    if (!currentSnap.exists()) throw new Error("Lista oficial do Bazaar não encontrada — publique a consulta de Quests antes.");
    const current = currentSnap.data() as any;
    mergedVersion = String(current.version || "");
    updatedCharacters = 0;
    const characters = Array.isArray(current.characters) ? current.characters : [];
    mergedCharacters = characters.map((raw: OfficialBazaarCharacter) => {
      // Remove SEMPRE os campos de itens antigos: personagem fora da consulta
      // vigente volta a "sem itens" (nunca um valor obsoleto).
      const { itemsTotalKk: _t, itemsGoldKk: _g, itemsMatches: _i, itemsCheckedAtMs: _c, ...character } = raw as any;
      const values = valuesByAuctionId[String(character.id || "")];
      if (!values) return character as OfficialBazaarCharacter;
      updatedCharacters += 1;
      return {
        ...character,
        itemsTotalKk: values.totalKk,
        // Firestore não aceita `undefined`: campos opcionais só entram quando
        // existem de fato.
        ...(typeof values.goldKk === "number" && values.goldKk > 0 ? { itemsGoldKk: values.goldKk } : {}),
        itemsMatches: values.matches.map(match => ({
          foundName: String(match.foundName || ""),
          tier: Number(match.tier || 0),
          amount: Number(match.amount || 0),
          totalKk: Number(match.totalKk || 0),
        })),
        itemsCheckedAtMs: values.checkedAtMs,
      } as OfficialBazaarCharacter;
    });
    tx.set(currentRef, { ...current, characters: mergedCharacters, updatedAt: serverTimestamp() });
    tx.set(metadataRef, { itemsValuesUpdatedAtMs: stampMs, updatedAt: serverTimestamp() }, { merge: true });
  });

  // Cache local do publicador reflete a gravação na hora (sem releitura).
  const local = readOfficialBazaarCache();
  if (local && local.version === mergedVersion) {
    saveOfficialBazaarCache({
      ...local,
      metadata: { ...local.metadata, itemsValuesUpdatedAtMs: stampMs },
      characters: mergedCharacters.map(character => ({ ...character, server: normalizeServerName(character.server) })),
      loadedAtMs: now(),
    });
  }
  return { updatedCharacters, itemsValuesUpdatedAtMs: stampMs };
}

export async function syncOfficialBazaarList(options: { force?: boolean } = {}): Promise<{ cache: OfficialBazaarCache | null; changed: boolean; skipped: boolean; error?: string }> {
  const local = readOfficialBazaarCache();
  if (!db) return { cache: local, changed: false, skipped: true, error: "Firestore indisponível." };
  if (!options.force && local && !shouldAutoCheckOfficialBazaar()) return { cache: local, changed: false, skipped: true };

  try {
    const metadataSnap = await getDoc(doc(db, "bazaar", "metadata"));
    writeNumber(METADATA_CHECK_KEY, now());
    if (!metadataSnap.exists()) return { cache: local, changed: false, skipped: false };
    const metadata = metadataSnap.data() as OfficialBazaarMetadata;
    // MESMA versão da lista: normalmente não há o que reler. EXCEÇÃO: os
    // valores de itens embutidos mudaram (itemsValuesUpdatedAtMs diferente do
    // cache local) — a lista é a mesma, mas `bazaar/current` foi atualizado
    // pela publicação da consulta de ITENS; relê para o "Valor Itens (KK)"
    // chegar a este dispositivo. Sem essa exceção, o dado só chegaria na
    // próxima rotação diária.
    if (local && local.version === metadata.version
      && Number(local.metadata?.itemsValuesUpdatedAtMs || 0) === Number(metadata.itemsValuesUpdatedAtMs || 0)) {
      return { cache: { ...local, metadata }, changed: false, skipped: false };
    }

    const currentSnap = await getDoc(doc(db, "bazaar", "current"));
    if (!currentSnap.exists()) return { cache: local, changed: false, skipped: false, error: "Lista oficial não encontrada." };
    const current = currentSnap.data() as any;
    // Além do id, o servidor também é canonizado NA LEITURA: uma lista já
    // publicada por uma versão antiga do app pode conter a nomenclatura
    // externa (alias antigo, ex.: "Spectrum"); normalizar aqui garante que TODOS os
    // consumidores (tabela, filtros, resumos, notificações) vejam o padrão
    // interno ("Bellum") sem depender de republicação.
    const characters = Array.isArray(current.characters) ? current.characters.map((character: OfficialBazaarCharacter) => ({ ...character, id: String(character.id ?? ""), server: normalizeServerName(character.server) })) : [];
    const cache: OfficialBazaarCache = {
      schemaVersion: CACHE_SCHEMA_VERSION,
      version: metadata.version,
      metadata,
      characters,
      loadedAtMs: now(),
    };
    saveOfficialBazaarCache(cache);
    return { cache, changed: true, skipped: false };
  } catch (error: any) {
    return { cache: local, changed: false, skipped: false, error: error?.message || String(error) };
  }
}

/**
 * MIGRAÇÃO (uma vez por dispositivo): importa a estrutura legada
 * `bazaarInterests/{auctionId}/interestedUsers/{uid}` para o documento
 * agregado, sem perder nenhum interesse já registrado.
 *
 * Roda apenas quando o agregado ainda não existe. A escrita é feita por
 * transação, então uma migração concorrente de outro cliente não duplica nem
 * sobrescreve dados.
 */
async function migrateLegacyInterests(bazaarVersion: string): Promise<Record<string, StoredAuctionInterests> | null> {
  if (!db) return null;
  if (readNumber(LEGACY_MIGRATION_KEY) > 0) return null;
  try {
    const legacySnap = await getDocs(collectionGroup(db, LEGACY_INTERESTS_SUBCOLLECTION));
    writeNumber(LEGACY_MIGRATION_KEY, now());
    if (legacySnap.empty) return null;

    const byAuction: Record<string, StoredAuctionInterests> = {};
    legacySnap.docs.forEach(item => {
      // Segurança: só documentos que realmente pertencem a bazaarInterests.
      if (item.ref.parent.parent?.parent.id !== INTERESTS_COLLECTION) return;
      const data = item.data() as BazaarInterestUser;
      // Preserva apenas o que pertence à consulta vigente.
      if (String(data?.bazaarVersion || "") !== bazaarVersion) return;
      const auctionId = String(data?.auctionId || item.ref.parent.parent?.id || "").trim();
      const uid = String(data?.uid || item.id || "").trim();
      if (!auctionId || !uid) return;
      if (!byAuction[auctionId]) byAuction[auctionId] = {};
      if (byAuction[auctionId][uid]) return;
      byAuction[auctionId][uid] = { name: String(data?.name || "Usuário"), createdAtMs: Number(data?.createdAtMs || 0) };
    });

    const compacted = compactByAuction(byAuction);
    if (Object.keys(compacted).length === 0) return null;

    const ref = doc(db, INTERESTS_COLLECTION, INTERESTS_DOC_ID);
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      // Se o agregado já foi criado nesse meio-tempo, não sobrescreve.
      if (snap.exists() && String((snap.data() as AggregatedInterestsDoc)?.bazaarVersion || "") === bazaarVersion) return;
      tx.set(ref, { bazaarVersion, updatedAtMs: now(), byAuction: compacted, updatedAt: serverTimestamp() });
    });
    return compacted;
  } catch {
    // Falha de migração (ex.: regra do collection group) nunca quebra a leitura.
    writeNumber(LEGACY_MIGRATION_KEY, now());
    return null;
  }
}

/**
 * Carrega todos os interesses com UMA única leitura do documento agregado.
 *
 * `options.auctionIds` é aceito por compatibilidade de assinatura, mas não é
 * mais usado: o documento agregado traz tudo de uma vez.
 */
export async function syncBazaarInterests(bazaarVersion: string, options: { force?: boolean; auctionIds?: string[] } = {}): Promise<{ interests: BazaarInterestMap; version: number; changed: boolean; skipped: boolean; error?: string }> {
  const normalizedBazaarVersion = normalizeBazaarVersion(bazaarVersion);
  const local = readBazaarInterestsCache(normalizedBazaarVersion);
  if (!db) return { interests: local?.interests || {}, version: local?.version || 0, changed: false, skipped: true, error: "Firestore indisponível." };
  if (!options.force && local && !shouldAutoCheckBazaarInterests()) return { interests: local.interests, version: local.version, changed: false, skipped: true };

  try {
    // LEITURA ÚNICA. Antes: 1 (metadata) + N (collection group) + até N diretas.
    const snap = await getDoc(doc(db, INTERESTS_COLLECTION, INTERESTS_DOC_ID));
    writeNumber(INTERESTS_CHECK_KEY, now());

    if (!snap.exists()) {
      const migrated = await migrateLegacyInterests(normalizedBazaarVersion);
      const interests = expandAggregatedInterests(
        migrated ? { bazaarVersion: normalizedBazaarVersion, updatedAtMs: now(), byAuction: migrated } : null,
        normalizedBazaarVersion,
      );
      const version = now();
      saveBazaarInterestsCache({ version, bazaarVersion: normalizedBazaarVersion, interests });
      return { interests, version, changed: true, skipped: false };
    }

    const data = snap.data() as AggregatedInterestsDoc;
    // `updatedAtMs` funciona como versão: muda a cada escrita no agregado.
    const version = Number(data?.updatedAtMs || 0);
    const interests = expandAggregatedInterests(data, normalizedBazaarVersion);
    saveBazaarInterestsCache({ version, bazaarVersion: normalizedBazaarVersion, interests });
    return { interests, version, changed: version !== (local?.version || 0), skipped: false };
  } catch (error: any) {
    return { interests: local?.interests || {}, version: local?.version || 0, changed: false, skipped: false, error: error?.message || String(error) };
  }
}


/**
 * Aplica uma mutação no documento agregado dentro de uma transação.
 *
 * A transação garante que cliques simultâneos de usuários diferentes não se
 * percam: se o documento mudar entre a leitura e a escrita, o Firestore
 * repete a função automaticamente sobre o estado mais recente.
 *
 * Retorna o mapa já expandido, permitindo que a UI atualize sem nova leitura.
 */
async function mutateAggregatedInterests(
  bazaarVersion: string,
  mutate: (byAuction: Record<string, StoredAuctionInterests>) => Record<string, StoredAuctionInterests> | null,
): Promise<BazaarInterestMap> {
  if (!db) throw new Error("Firestore indisponível.");
  const ref = doc(db, INTERESTS_COLLECTION, INTERESTS_DOC_ID);
  let finalByAuction: Record<string, StoredAuctionInterests> = {};

  await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    // 141ª — NUNCA descartar o conteúdo vigente do agregado. O comportamento
    // anterior (readAggregateForVersion: versão divergente ⇒ `{}`) fazia um
    // clique vindo de um app com lista local DEFASADA sobrescrever o doc
    // inteiro com apenas a própria entrada: interesses recém-marcados de
    // TODOS os usuários sumiam e o `bazaarVersion` REGREDIA — e o /bids e o
    // watcher, que casavam versões, passavam a ignorar os interesses até a
    // publicação seguinte da lista. Agora a mutação opera sobre o estado
    // REAL do doc (só a entrada byAuction[auctionId][uid] do executor muda)
    // e a versão gravada é a MAIS NOVA entre a do doc e a do cliente (ISO
    // 8601: comparação lexicográfica = cronológica) — o doc nunca regride.
    // Entrada órfã de versão antiga é inofensiva: o /bids/watcher cruzam por
    // ID EXATO com a lista vigente e a publicação seguinte a descarta.
    const data = snap.exists() ? (snap.data() as AggregatedInterestsDoc) : null;
    const docVersion = String(data?.bazaarVersion || "");
    const current: Record<string, StoredAuctionInterests> = {};
    Object.entries(data?.byAuction || {}).forEach(([auctionId, rawEntries]) => {
      current[auctionId] = normalizeAuctionEntries(rawEntries);
    });
    const base = compactByAuction(current);
    const mutated = mutate(base);
    if (mutated === null) {
      // Nada mudou (duplicata ou remoção inexistente): não gasta escrita.
      finalByAuction = base;
      return;
    }
    // Compacta: leilões sem interessados somem do documento.
    finalByAuction = compactByAuction(mutated);
    // `serverTimestamp()` aqui é VÁLIDO: as entradas vivem em maps aninhados
    // (byAuction.{auctionId}.{uid}.createdAt), nunca dentro de arrays.
    tx.set(ref, {
      bazaarVersion: docVersion > bazaarVersion ? docVersion : bazaarVersion,
      updatedAtMs: now(),
      byAuction: finalByAuction,
      updatedAt: serverTimestamp(),
    });
  });

  const interests = expandAggregatedInterests(
    { bazaarVersion, updatedAtMs: now(), byAuction: finalByAuction },
    bazaarVersion,
  );
  saveBazaarInterestsCache({ version: now(), bazaarVersion, interests });
  return interests;
}

/**
 * Marca interesse. Um usuário possui NO MÁXIMO um interesse por leilão (uid é
 * a chave do map). O instante real do clique é o `serverTimestamp()` gravado
 * pelo próprio Firestore — universal, independente do fuso do dispositivo — e
 * é ele que determina a ordem dos interessados na leitura.
 */
export async function setBazaarInterest(params: { auctionId: string | number; bazaarVersion: string; uid: string; name: string }): Promise<BazaarInterestMap> {
  const auctionId = normalizeFirestoreId(params.auctionId, "auctionId");
  const uid = normalizeFirestoreId(params.uid, "uid");
  const bazaarVersion = normalizeBazaarVersion(params.bazaarVersion);
  const name = String(params.name || "Usuário").trim().slice(0, 80) || "Usuário";

  return mutateAggregatedInterests(bazaarVersion, byAuction => {
    const entries = byAuction[auctionId] || {};
    // Já registrado: sem duplicação e sem escrita.
    if (entries[uid]) return null;
    return {
      ...byAuction,
      [auctionId]: {
        ...entries,
        [uid]: {
          name,
          // Momento REAL da ação, resolvido pelo relógio do SERVIDOR no
          // commit (Timestamp UTC). Válido aqui porque a entrada é um map
          // aninhado — o sentinel não funciona dentro de arrays.
          createdAt: serverTimestamp(),
          // Fallback local para a UI otimista até o valor do servidor chegar.
          createdAtMs: now(),
        },
      },
    };
  });
}

/** Remove o interesse do usuário. `bazaarVersion` mantém o alvo correto. */
export async function removeBazaarInterest(params: { auctionId: string | number; uid: string; bazaarVersion: string }): Promise<BazaarInterestMap> {
  const auctionId = normalizeFirestoreId(params.auctionId, "auctionId");
  const uid = normalizeFirestoreId(params.uid, "uid");
  const bazaarVersion = normalizeBazaarVersion(params.bazaarVersion);

  return mutateAggregatedInterests(bazaarVersion, byAuction => {
    const entries = byAuction[auctionId] || {};
    // Nada a remover: sem escrita.
    if (!entries[uid]) return null;
    const { [uid]: _removed, ...next } = entries;
    const updated = { ...byAuction, [auctionId]: next };
    // Leilão sem interessados é removido pelo compactByAuction.
    return updated;
  });
}

/**
 * AUTO REMOVER INTERESSE — remove a marcação "Tenho Interesse" DE UM ÚNICO
 * USUÁRIO (o executor da função) em vários leilões de uma vez, em UMA ÚNICA
 * transação sobre o doc agregado (`bazaarInterests/current`): 1 leitura +
 * 1 escrita no total, independente da quantidade de leilões afetados.
 *
 * IMPORTANTE (regra do produto): interesses de OUTROS usuários nos mesmos
 * leilões são preservados intactos — só a entrada `byAuction[auctionId][uid]`
 * do executor é removida. O leilão/personagem em si nunca sai da lista
 * oficial (esta função não toca na lista, apenas no doc de interesses; um
 * leilão que fique sem nenhum interessado é apenas compactado no doc, o que
 * não afeta sua exibição no painel). Se nada mudar, NENHUMA escrita
 * acontece (mutate devolve null → transação sem set).
 *
 * Permissão: é exatamente o que o botão "Remover" de cada linha já permite
 * (o usuário removendo o próprio interesse), apenas em lote.
 */
export async function removeBazaarInterestsForAuctions(params: { auctionIds: Array<string | number>; uid: string; bazaarVersion: string }): Promise<BazaarInterestMap> {
  const bazaarVersion = normalizeBazaarVersion(params.bazaarVersion);
  const uid = normalizeFirestoreId(params.uid, "uid");
  const targets = new Set(
    (params.auctionIds || [])
      .map(id => String(id ?? "").trim())
      .filter(id => id && !id.includes("/")),
  );
  return mutateAggregatedInterests(bazaarVersion, byAuction => {
    let changed = false;
    const updated: Record<string, StoredAuctionInterests> = { ...byAuction };
    targets.forEach(auctionId => {
      const entries = updated[auctionId];
      // Remove APENAS a entrada do executor; os demais uids ficam como estão.
      if (entries && entries[uid]) {
        const { [uid]: _removed, ...rest } = entries;
        updated[auctionId] = rest;
        changed = true;
      }
    });
    // Nada afetado: sem escrita (a transação não faz set).
    return changed ? updated : null;
  });
}