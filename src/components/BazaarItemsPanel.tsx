// ============================================================================
// PERSONAGENS COM ITENS — corpo do modo "itens" do Painel Bazaar
// ----------------------------------------------------------------------------
// Painel EXCLUSIVO do Boss (o gate real está no BazarPanel e é reconferido
// aqui). Tudo é LOCAL: Lista de Itens, cotação do coin e resultados vivem no
// localStorage — NADA é gravado no Firestore.
//
// Fluxo da consulta (espelha a estratégia do método novo das quests):
//   1. listagem via `rubinot-bazaar-fetch` com early-stop pelo "Encerra até";
//   2. filtro de DATA aplicado AQUI, antes da fase individual — personagens
//      fora do prazo nunca chegam ao navegador;
//   3. `rubinot-bazaar-items-v2`: 1 fetch JSON por personagem elegível
//      (exclusivamente API — sem método antigo página-a-página);
//   4. casamento com a Lista de Itens + Tier (+30%/nível) + kk→RC locais.
// ============================================================================

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowDown, ArrowDownUp, ArrowUp, Calculator, Check, Coins, Copy, Crown, Download, ExternalLink, Eye, FlagTriangleRight, Globe, ListChecks, Package, Pencil, Plus, RefreshCw, RotateCcw, Save, Search, Sparkles, Square, Star, Trash2, Upload, X } from "lucide-react";
import BazaarBrowserModal, { BAZAAR_BROWSER_KEY, BAZAAR_BROWSER_ORDER_KEY, BAZAAR_QUEST_SOURCE_KEY, BAZAAR_RETRY_BROWSERS_KEY, BAZAAR_RETRY_COUNTS_KEY, BAZAAR_SPEED_MODE_KEY, DEFAULT_BAZAAR_QUEST_SOURCE, DEFAULT_BROWSER_ORDER, normalizeBazaarQuestSource, normalizeRetryCounts } from "./BazaarBrowserModal";
// Mesmos componentes de filtro da tabela de QUESTS (FilterTypes é a fonte
// única — nenhuma implementação paralela) e as MESMAS classes de célula
// sticky do cabeçalho exportadas pelo BazarPanel (fonte única de estilo).
import { FilterDateMax, FilterInline, FilterMulti, FilterNumber } from "./FilterTypes";
// `formatQuestStatus`/`isQuestSuspicious`/`QuestBossCounter` são OS MESMOS
// helpers/componente das colunas SW/SG da guia Quests (fonte única — nenhuma
// segunda implementação): as colunas SW/SG desta guia apenas os alimentam com
// as quests já derivadas pela consulta de itens (mesmo payload, mesma função
// do Electron — zero consultas extras).
import { AuctionEndBadge, BazaarNotifySettingsControl, STICKY_FILTER_CELL_CLASS, STICKY_HEAD_CELL_CLASS, closeRubinotBrowserFromRenderer, isAuctionVisibleWithEndedGrace, isQuestSuspicious, QuestBossCounter, QuestStatusIndicator, type BazaarQuestStatusDetail } from "./BazarPanel";
import { copyTextToClipboard } from "../utils/clipboard";
import { appendDescriptionSelection, buildBazaarCharacterDescription, joinDescriptionSelection, type BazaarDescriptionSelectionEntry } from "../utils/bazaarCharacterDescription";
import type { BazaarQuestSource, BazaarRetryCounts, BazaarSpeedMode } from "./BazaarBrowserModal";
import { loadUIState, saveUIState, loadNotifications } from "../storage";
import { computeItemRC, formatItemRcText, formatKkValue as formatKkValueBase } from "../utils/itemSale";

/**
 * Formatação de kk da guia Itens: valores têm até 1 casa decimal,
 * exibidos SEM zeros à direita ("1,5kk", nunca "1,50kk"; inteiros "210kk").
 * Mesma função base do restante do app (trimZeros opt-in — nada muda fora
 * do modo itens).
 */
function formatKkValue(value: number, suffix: "k" | "kk" = "kk"): string {
  return formatKkValueBase(value, suffix, true);
}
// "Atualizar Valores" — MESMO mecanismo das quests: os helpers puros do
// overlay (cruzamento lista antiga × listagem nova) são reutilizados como
// estão; aqui a aplicação é sobre os resultados LOCAIS da última consulta.
import { applyValueOverlay, buildValueOverlay } from "../utils/bazaarValueRefresh";
import {
  formatDateTimeWithOffset,
  formatDuration,
  formatTimeZoneOffset,
  getDefaultBazarEndUntil,
  normalizeAuctionEndTimestamp,
  parseDateTimeLocalWithOffset,
} from "../utils/bazaarTime";
import { openExternalUrl } from "../utils/openExternal";
import { recordLastBidSnapshot, removeLastBidSnapshot } from "../utils/bazaarLastBids";
import { syncBazaarItemsWatchMirror, type BazaarItemsWatchRow } from "../services/bazaarTelegramWatchService";
import { bazaarCharacterKey } from "../utils/bazaarCharacterKey";

/**
 * 132ª — CHAVE dos ajustes de Total do modal Detalhes: IDENTIDADE
 * `nome|servidor` (bazaarCharacterKey), com fallback para a chave antiga
 * (id de leilão). O id morre a cada repostagem — chaveado por ele, o ajuste
 * "sumia" quando o personagem voltava em uma NOVA consulta; a identidade o
 * acompanha em novas consultas, reordenações e saídas/retornos.
 */
function itemsAdjustCharKey(ref: { id?: string; url?: string; name?: string; server?: string }): string {
  return bazaarCharacterKey(ref?.name, ref?.server) || String(ref?.id || ref?.url || ref?.name || "");
}
// PERSISTÊNCIA do "Valor Itens (KK)" na lista oficial (`bazaar/current`):
// ao FINAL de cada consulta de itens, os totais/itens de cada personagem são
// embutidos no próprio personagem da lista oficial — é assim que os demais
// usuários (guia Quests) recebem o valor junto dos dados que já carregam,
// sem leitura adicional por personagem. Os RESULTADOS COMPLETOS da consulta
// continuam locais (`rubinot_bazaar_items_last_query`) — o publicado é a
// forma mínima de exibição (foundName/tier/amount/totalKk).
import { publishBazaarItemsValues, type OfficialBazaarItemMatch } from "../services/bazaarOfficialService";
import {
  BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT,
  addWatchedItemToAllServers,
  applyOfficialWatchedItemUpdate,
  buildCharacterMatches,
  buildWatchlistIndex,
  canonicalServerKey,
  collectAllWatchKeys,
  effectiveTotalKk,
  hasManualTotalKk,
  exportWatchlistByServerJson,
  exportWatchlistJson,
  getServerWatchedItems,
  interestedAuctionIdsFrom,
  isItemsInterestMarked,
  loadItemsInterestRecords,
  saveItemsInterestRecords,
  toggleItemsInterestRecord,
  upgradeItemsInterestRecords,
  carryManualTotalsForward,
  loadItemsLastQuery,
  rememberManualTotalForAuction,
  loadWatchedItemsByServer,
  BAZAAR_WATCHED_ITEMS_UPDATED_EVENT,
  mergeWatchedLists,
  normalizeWatchedItemName,
  parseWatchlistImportAny,
  propagateWatchedItemValueToAllServers,
  repriceAllQueryResults,
  repriceQueryResultsForServerItem,
  saveItemsLastQuery,
  saveWatchedItemsByServer,
  formatWatchedUpdatedAt,
  type BazaarItemsCharacterResult,
  type ItemsInterestRecord,
  type BazaarItemsLastQuery,
  type CharacterItemMatch,
  type ItemsCharacterSkills,
  type RawItemMatch,
  type WatchedItem,
  type WatchedItemsByServer,
} from "../utils/bazaarWatchedItems";
// Fonte ÚNICA de servidores (mesma lista/normalização do restante do app):
// as Listas de Itens agora são POR SERVIDOR, chaveadas pelo nome oficial.
import { SERVER_OPTIONS } from "../constants/servers";
import { ServerSelectOptions } from "./ServerIdentity";
// COTAÇÃO DO RC POR SERVIDOR — fonte única GLOBAL da conversão kk → RC
// (persistida em appSettings/global.serverCoinRates + espelho local; a
// MESMA configuração do modal "RC Servidores" do cabeçalho; sem fallback
// e sem a taxa fixa legada). Ver utils/bazaarCoinRates.ts.
import {
  SERVER_COIN_RATES_EVENT,
  fetchCoinRates,
  getServerCoinRate,
  persistCoinRates,
  readLocalCoinRates,
  withServerCoinRate,
  type BazaarCoinRates,
} from "../utils/bazaarCoinRates";
import { syncBazaarItemsEndingAlerts } from "../services/bazaarInterestNotificationService";
import { useAuth } from "../context/AuthContext";
import type { CharacterBazaarItemsSnapshot } from "../types";
// Confirmação INLINE do "Comprado" (71ª) — o MESMO formulário compartilhado
// da guia de quests (conta/valor/validações/última conta usada/checkbox
// "Descontar valor dos itens"), exibido numa linha logo abaixo do personagem.
import BazaarInlinePurchaseForm from "./BazaarInlinePurchaseForm";
import { ServerNameBadge, renderServerOption } from "./ServerIdentity";

// ── Tipos mínimos do IPC (mesmo contrato dos handlers existentes) ───────────
interface ItemsAuction {
  id: string;
  name: string;
  vocation: string;
  level: number;
  server: string;
  bid: number;
  auctionEndTs: number | null;
  url: string;
}

interface ItemsFetchResult {
  ok: boolean;
  auctions: ItemsAuction[];
  total: number;
  error?: string;
  cancelled?: boolean;
  serverNotReady?: boolean;
  browserUnavailable?: boolean;
}

interface ItemsDetailsResult {
  ok: boolean;
  error?: string;
  details: Record<string, {
    id: string;
    matches?: RawItemMatch[];
    /** Ouro da página do leilão, em gold (inteiro). */
    gold?: number;
    /** Skills inteiras da página (chaves canônicas do Electron). */
    skills?: ItemsCharacterSkills;
    /** Quests REAIS do payload (deriveQuestsFromApiPayload): true = feita. */
    soulwarCompleted?: boolean | null;
    sanguineCompleted?: boolean | null;
    cryptCompleted?: boolean | null;
    /**
     * Origem da identificação: "quests" = lista de quests do payload (modo
     * novo; sem contador de bosses). Ausente = Bosstiary (comportamento
     * original).
     */
    questSource?: "bosstiary" | "quests";
    /** Contadores de bosses ("X/Y") — mesma função, mesmo payload. */
    soulWarBossCount?: number;
    sanguineBossCount?: number;
    cryptBossCount?: number;
    error?: string;
  }>;
  analyzedCount?: number;
  failedCount?: number;
  stoppedManually?: boolean;
  totalDurationMs?: number;
}

interface ItemsProgressEvent {
  active?: boolean;
  stage?: string;
  message?: string;
  processed?: number;
  total?: number;
  percent?: number;
  /**
   * GUIA DONA da consulta ('quests' | 'itens') — carimbo do processo
   * principal. Esta guia SÓ exibe eventos scope 'itens'; o progresso das
   * quests nunca aparece aqui (e vice-versa).
   */
  scope?: string;
}

interface Props {
  isBossUser: boolean;
  isElectron: boolean;
  timezoneOffsetMinutes: number;
  /**
   * Reuso do botão "Link" do painel de quests: estado de abertura por leilão
   * ("open" | "opened" | "last") vindo do MESMO openedLinksState do BazarPanel.
   */
  getLinkState?: (auctionKey: string) => "open" | "opened" | "last";
  /** Marca o leilão como aberto e abre no navegador padrão (mesmo fluxo das quests). */
  openLink?: (auctionKey: string, url: string) => void;
  /**
   * Histórico do botão "Ver" (modal Detalhes) — MESMA máquina de estados do
   * Link ("open" | "opened" | "last"), em registro próprio do BazarPanel:
   * "opened" = já visto ("Visto"), "last" = último aberto ("Último Aberto").
   */
  getViewState?: (auctionKey: string) => "open" | "opened" | "last";
  /** Registra a visualização do modal Detalhes (local por usuário, como o Link). */
  markViewed?: (auctionKey: string) => void;
  /**
   * Avisa o BazarPanel quando a consulta de ITENS começa/termina — usado
   * para bloquear o "Consultar Bazaar" das quests enquanto ela roda.
   */
  onRunningChange?: (running: boolean) => void;
  /**
   * Consulta de QUESTS em andamento — bloqueia o "Consultar Bazaar" desta
   * guia (o navegador é compartilhado; nunca duas consultas ao mesmo tempo).
   */
  isQuestsQueryRunning?: boolean;
  /**
   * Nomes NORMALIZADOS dos personagens já cadastrados em Meus Personagens
   * (mesma fonte/normalização da coluna "Comprado" das quests) — desabilita
   * o botão quando o personagem já está na lista.
   */
  personalCharacterNames?: ReadonlySet<string>;
  /**
   * "Comprado" (71ª): confirmação INLINE — adiciona o personagem DIRETO a
   * Meus Personagens (mesmo fluxo/persistência da guia de quests), com as
   * quests REAIS desta consulta e o snapshot dos itens. Erro (ex.:
   * duplicado) volta ao formulário inline.
   */
  onAddPurchasedCharacter?: (character: {
    name: string; level: number; server: string; vocation: string;
    account: string; valorPago: number;
    items?: CharacterBazaarItemsSnapshot; itemsValueRc?: number;
    soulwarCompleted?: boolean | null; sanguineCompleted?: boolean | null; cryptCompleted?: boolean | null;
  }) => { ok: boolean; error?: string };
  /** Contas existentes — MESMA lista do formulário inline das quests. */
  purchaseAccounts?: string[];
  /** Última conta usada em compras (persistida por usuário no BazarPanel). */
  getPurchaseInitialAccount?: () => string;
  /** Persiste a conta escolhida — mesma memória da guia de quests. */
  onRememberPurchaseAccount?: (account: string) => void;
  /**
   * Seção "Notificar" do quadro "Última Consulta" — MESMO controle e MESMA
   * configuração da guia de quests (antecedência + "Repetir Alerta"; 0 =
   * notificações de encerramento desativadas). O valor em vigor e a
   * persistência pertencem ao BazarPanel (dono dos filtros do Bazaar).
   */
  notifyBeforeMinutes?: number;
  onApplyNotifyMinutes?: (minutes: number) => void;
}

/** Entrada em edição no modal da Lista de Itens. */
interface ItemDraft {
  id: string | null;
  name: string;
  valueKk: string;
}

const EMPTY_DRAFT: ItemDraft = { id: null, name: "", valueKk: "" };

// ── Filtros/ordenação da TABELA de resultados — mesmo padrão das QUESTS ─────
// Cópia fiel do desenho de BazaarTableFilters/SortKey do BazarPanel, com os
// campos ADAPTADOS às colunas desta tabela (Personagem, Servidor, Encerra,
// Valor, Valor Itens em KK e em RC). Mesmo comportamento: filtros persistidos
// no localStorage (chave própria do modo itens), ordenação volátil por sessão.
type ItemsSortKey = "name" | "server" | "auctionEndTs" | "bid" | "totalKk" | "rc" | "potential";
type ItemsSortDir = "asc" | "desc";

/**
 * ORDENAÇÃO COM ATÉ 2 CRITÉRIOS — mesma estratégia do sortStack do CharTable
 * (limite de 2; ao ativar um 3º, o MAIS ANTIGO sai). A ordem do array é a
 * ordem de ATIVAÇÃO: o índice 0 é o critério PRINCIPAL e o índice 1 é o
 * desempate (ex.: Potencial ↓ e depois Encerra ↑ ⇒ Potencial decide;
 * Encerra desempata). Ciclo de clique: asc → desc → remove (padrão do
 * sortStack existente no sistema).
 */
interface ItemsSortEntry {
  key: ItemsSortKey;
  dir: ItemsSortDir;
}

const MAX_ITEMS_SORT_ENTRIES = 2;

interface ItemsTableFilters {
  name: string;
  servers: string[];
  endUntil: string;
  bidValue: number | null;
  bidOperator: "gte" | "lte";
  kkValue: number | null;
  kkOperator: "gte" | "lte";
  rcValue: number | null;
  rcOperator: "gte" | "lte";
  /**
   * Filtro da coluna POTENCIAL — compara o PERCENTUAL numérico real
   * (potentialPercent, o mesmo número exibido/ordenado), nunca o texto ou a
   * cor. Aceita negativos (ex.: ≥ -20 ou ≤ 50).
   */
  potentialValue: number | null;
  potentialOperator: "gte" | "lte";
  /** Exibe apenas leilões marcados como "Tenho Interesse" (estado LOCAL). */
  onlyMyInterests: boolean;
}

const ITEMS_TABLE_FILTERS_KEY = "rubinot_bazaar_items_table_filters";

function defaultItemsTableFilters(): ItemsTableFilters {
  return {
    name: "",
    servers: [],
    endUntil: "",
    bidValue: null,
    bidOperator: "lte",
    kkValue: null,
    kkOperator: "gte",
    rcValue: null,
    rcOperator: "gte",
    potentialValue: null,
    potentialOperator: "gte",
    onlyMyInterests: false,
  };
}

function readItemsTableFilters(): ItemsTableFilters {
  try {
    const raw = localStorage.getItem(ITEMS_TABLE_FILTERS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const saved = parsed && typeof parsed === "object" ? parsed : {};
    return {
      ...defaultItemsTableFilters(),
      ...saved,
      // Mesma migração segura das quests: só `true` ativa o filtro.
      onlyMyInterests: saved.onlyMyInterests === true,
    };
  } catch {
    return defaultItemsTableFilters();
  }
}

function saveItemsTableFilters(filters: ItemsTableFilters) {
  try {
    localStorage.setItem(ITEMS_TABLE_FILTERS_KEY, JSON.stringify(filters));
  } catch {}
}

// ── "Ocultar encerrados / Exibir todos" — mesma preferência das QUESTS ──────
// Mesmo comportamento/persistência de readHideEndedAuctionsPreference do
// BazarPanel (default = ocultar), em chave própria do modo itens. A regra de
// visibilidade é a MESMA função exportada pelo BazarPanel (carência de 5
// minutos após o encerramento).
const ITEMS_HIDE_ENDED_KEY = "rubinot_bazaar_items_hide_ended";

function readItemsHideEndedPreference(): boolean {
  try {
    const raw = localStorage.getItem(ITEMS_HIDE_ENDED_KEY);
    return raw === null ? true : JSON.parse(raw) !== false;
  } catch {
    return true;
  }
}

function saveItemsHideEndedPreference(value: boolean) {
  try { localStorage.setItem(ITEMS_HIDE_ENDED_KEY, JSON.stringify(value)); } catch {}
}

// ── ORDENAÇÃO da tabela — PERSISTIDA (ajuste atual) ─────────────────────────
// Antes volátil por sessão; agora a pilha (até 2 critérios, coluna+direção)
// é persistida por dispositivo (mesma convenção dos filtros/preferências da
// guia). Sem preferência salva (1ª abertura), vale o padrão de sempre:
// "Encerra" crescente. Depois que o usuário mexe na ordenação, a ESCOLHA
// DELE prevalece indefinidamente (inclusive uma pilha VAZIA — remover todos
// os critérios também é uma escolha), em recarregamentos e novas sessões.
const ITEMS_SORT_STACK_KEY = "rubinot_bazaar_items_sort_stack";

const DEFAULT_ITEMS_SORT_STACK: ItemsSortEntry[] = [{ key: "auctionEndTs", dir: "asc" }];

const VALID_ITEMS_SORT_KEYS: ItemsSortKey[] = ["name", "server", "auctionEndTs", "bid", "totalKk", "rc", "potential"];

function readItemsSortStack(): ItemsSortEntry[] {
  try {
    const raw = localStorage.getItem(ITEMS_SORT_STACK_KEY);
    if (raw === null) return [...DEFAULT_ITEMS_SORT_STACK]; // nunca personalizou
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_ITEMS_SORT_STACK];
    const clean: ItemsSortEntry[] = [];
    for (const entry of parsed) {
      const key = (entry as ItemsSortEntry)?.key;
      const dir = (entry as ItemsSortEntry)?.dir;
      if (!VALID_ITEMS_SORT_KEYS.includes(key) || (dir !== "asc" && dir !== "desc")) continue;
      if (clean.some(existing => existing.key === key)) continue;
      clean.push({ key, dir });
      if (clean.length >= MAX_ITEMS_SORT_ENTRIES) break;
    }
    return clean; // pode ser [] — escolha explícita de "sem ordenação"
  } catch {
    return [...DEFAULT_ITEMS_SORT_STACK];
  }
}

function saveItemsSortStack(stack: ItemsSortEntry[]) {
  try { localStorage.setItem(ITEMS_SORT_STACK_KEY, JSON.stringify(stack)); } catch {}
}

// ── Servidor selecionado no modal "Lista de Itens" ──────────────────────────
// Cada servidor tem a SUA lista de preços; o seletor do modal define qual
// lista está sendo exibida/editada (e o alvo do escopo "Apenas Este
// Servidor" no exportar/importar). Preferência persistida por dispositivo.
const ITEMS_SELECTED_SERVER_KEY = "rubinot_bazaar_items_selected_server";

function readItemsSelectedServer(): string {
  try {
    const raw = localStorage.getItem(ITEMS_SELECTED_SERVER_KEY);
    const value = raw ? String(JSON.parse(raw) || "") : "";
    if (value && SERVER_OPTIONS.includes(value)) return value;
  } catch {}
  return SERVER_OPTIONS[0] || "";
}

function saveItemsSelectedServer(value: string) {
  try { localStorage.setItem(ITEMS_SELECTED_SERVER_KEY, JSON.stringify(value)); } catch {}
}

// ── Ajustes LOCAIS de Total (kk) do modal "Detalhes" — PERSISTIDOS ──────────
// Itens com Tier nem sempre seguem o acréscimo padrão de +30%/nível: o Boss
// pode AJUSTAR o Total (kk) de cada linha do modal "Ver". Os ajustes são
// locais ao USUÁRIO e ao DISPOSITIVO (localStorage por uid — NUNCA Firestore,
// nunca visíveis a outros usuários) e ficam associados ao personagem (chave
// do leilão) e ao ITEM (nome normalizado — ver detailTotalKeyAt).
// VALIDADE (ajuste atual, a pedido — substitui a decisão da 45ª): os ajustes
// valem INDEFINIDAMENTE — novas consultas, "Atualizar Valores",
// reprecificações, sincronizações e recarregamentos NÃO os descartam; eles
// seguem vinculados ao personagem (chave do leilão, estável enquanto o
// leilão existir) e ao item, prevalecendo sobre os valores recalculados.
// Remoção SOMENTE pelo próprio usuário (limpar o campo no modal "Ver").
const ITEMS_DETAIL_TOTALS_KEY_PREFIX = "rubinot_bazaar_items_detail_totals_";

/** Mapa personagem (chave do leilão) → { chave do item → Total (kk) ajustado }. */
type ItemsDetailTotalsMap = Record<string, Record<string, number>>;

function itemsDetailTotalsKey(uid?: string): string {
  return `${ITEMS_DETAIL_TOTALS_KEY_PREFIX}${uid || "anon"}`;
}

/**
 * CHAVE do ajuste local de UMA linha: nome do item normalizado (minúsculas),
 * com sufixo `#n` apenas para ocorrências repetidas do MESMO nome no mesmo
 * personagem. Antes a chave era `índice:nome` — presa à posição, ela deixava
 * de casar quando uma NOVA consulta reordenava os matches; pelo NOME, o
 * ajuste continua vinculado ao personagem e ao respectivo item em qualquer
 * consulta (requisito da preservação indefinida).
 */
function detailTotalKeyAt(matches: ReadonlyArray<{ foundName: string }>, index: number): string {
  const nameOf = (i: number) => String(matches[i]?.foundName || "").trim().toLowerCase();
  const name = nameOf(index);
  let occurrence = 0;
  for (let i = 0; i < index; i++) { if (nameOf(i) === name) occurrence++; }
  return occurrence > 0 ? `${name}#${occurrence}` : name;
}

/** Converte uma chave LEGADA `índice:nome` para a chave atual (nome). */
function migrateDetailTotalKey(itemKey: string): string {
  const legacy = /^\d+:(.+)$/.exec(itemKey);
  return (legacy ? legacy[1] : itemKey).trim().toLowerCase();
}

/**
 * Lê os ajustes persistidos — SEM validade por consulta (preservação
 * indefinida). Estados gravados pela versão anterior (chaves `índice:nome` e
 * marca `queryCompletedAtMs`) são migrados na leitura: os ajustes existentes
 * continuam valendo, agora pela chave por nome.
 */
function readItemsDetailTotals(uid: string | undefined): ItemsDetailTotalsMap {
  try {
    const raw = loadUIState<{ characters?: unknown } | null>(itemsDetailTotalsKey(uid), null);
    if (!raw || typeof raw !== "object") return {};
    const characters = raw.characters;
    if (!characters || typeof characters !== "object" || Array.isArray(characters)) return {};
    const clean: ItemsDetailTotalsMap = {};
    for (const [charKey, items] of Object.entries(characters as Record<string, unknown>)) {
      if (!charKey || !items || typeof items !== "object" || Array.isArray(items)) continue;
      const cleanItems: Record<string, number> = {};
      for (const [itemKey, value] of Object.entries(items as Record<string, unknown>)) {
        const kk = Number(value);
        const migratedKey = migrateDetailTotalKey(itemKey);
        if (migratedKey && Number.isFinite(kk) && kk > 0 && cleanItems[migratedKey] === undefined) cleanItems[migratedKey] = kk;
      }
      if (Object.keys(cleanItems).length > 0) clean[charKey] = cleanItems;
    }
    return clean;
  } catch {
    return {};
  }
}

/** Grava os ajustes — sem marca de consulta (validade indefinida). */
function saveItemsDetailTotals(uid: string | undefined, characters: ItemsDetailTotalsMap): void {
  saveUIState(itemsDetailTotalsKey(uid), { characters });
}

// `effectiveTotalKk`/`hasManualTotalKk` moraram aqui até a integração
// Quests↔Itens; foram PROMOVIDAS para `src/utils/bazaarWatchedItems.ts`
// (fonte única) porque a guia Quests também precisa do MESMO valor efetivo
// na coluna "Valor Itens (kk)" — nenhuma lógica paralela. A importação no
// topo mantém todos os usos deste arquivo inalterados.

// ── Colunas "SW"/"SG" ────────────────────────────────────────────────────────
// Shape esperado pelos helpers de quest da guia Quests (formatQuestStatus /
// isQuestSuspicious / QuestBossCounter), montado a partir do resultado da
// consulta de ITENS — que já traz as quests derivadas do MESMO payload pela
// MESMA função do Electron (deriveQuestsFromApiPayload). Consulta antiga
// persistida SEM os campos de quest => undefined (a célula mostra "—",
// nunca um resultado inventado).
function questDetailFromItemsResult(result: BazaarItemsCharacterResult): BazaarQuestStatusDetail | undefined {
  if (result.soulwarCompleted === undefined && result.sanguineCompleted === undefined && result.cryptCompleted === undefined) return undefined;
  return {
    soulwarCompleted: result.soulwarCompleted ?? null,
    sanguineCompleted: result.sanguineCompleted ?? null,
    cryptCompleted: result.cryptCompleted ?? null,
    // Contadores ausentes (consulta anterior ao campo ou payload inconclusivo)
    // ficam undefined — o QuestBossCounter exibe "0/Y" apagado, como a guia
    // Quests faz com detail sem contadores. Totais padrão (6/5) vêm do
    // próprio helper getQuestBossCount — fonte única.
    ...(typeof result.soulWarBossCount === "number" ? { soulWarBossCount: result.soulWarBossCount } : {}),
    ...(typeof result.sanguineBossCount === "number" ? { sanguineBossCount: result.sanguineBossCount } : {}),
    ...(typeof result.cryptBossCount === "number" ? { cryptBossCount: result.cryptBossCount } : {}),
    // Origem "quests": o QuestBossCounter exibe "—" (contador de bosses não
    // se aplica à identificação pela guia Quests) — mesmo padrão da guia Quests.
    ...(result.questSource === "quests" ? { questSource: "quests" as const } : {}),
  };
}

// ── Coluna "SKILLS" ──────────────────────────────────────────────────────────
// Skills RELEVANTES por vocação (requisito): EK = Axe/Club/Sword/Shielding;
// RP = Distance/Magic Level; ED e MS = Magic Level; MK = Fist/Magic Level.
// Abreviações compactas de uma linha; valor ausente na página = "—" (nunca
// um zero inventado). O casamento da vocação é por SUBSTRING da string do
// scraper ("Elite Knight", "Royal Paladin", ...), cobrindo promovidas e não
// promovidas ("Knight" casa com "Elite Knight" e "Knight").

// EXPORTADOS para a tela "Estatísticas do Bazaar": as regras de skills por
// vocação são ÚNICAS no app — a tela de estatísticas importa daqui em vez de
// criar uma segunda interpretação (requisito da funcionalidade).
export interface SkillDisplayDef {
  key: keyof ItemsCharacterSkills;
  /** Abreviação exibida (compacta, 1 linha). */
  abbr: string;
  /** Nome completo (tooltip). */
  full: string;
}

export const SKILL_DISPLAY: Record<string, SkillDisplayDef[]> = {
  knight: [
    { key: "axe", abbr: "Axe", full: "Axe Fighting" },
    { key: "club", abbr: "Club", full: "Club Fighting" },
    { key: "sword", abbr: "Sword", full: "Sword Fighting" },
    { key: "shielding", abbr: "Shield", full: "Shielding" },
  ],
  paladin: [
    { key: "distance", abbr: "Dist", full: "Distance Fighting" },
    { key: "magic", abbr: "ML", full: "Magic Level" },
  ],
  druid: [
    { key: "magic", abbr: "ML", full: "Magic Level" },
  ],
  sorcerer: [
    { key: "magic", abbr: "ML", full: "Magic Level" },
  ],
  monk: [
    { key: "fist", abbr: "Fist", full: "Fist Fighting" },
    { key: "magic", abbr: "ML", full: "Magic Level" },
  ],
};

/**
 * CORTE DE EXIBIÇÃO das skills: valor abaixo deste mínimo NÃO aparece na
 * coluna "Skills" (vale para todas as vocações e todas as skills). O dado
 * continua sendo lido/persistido normalmente — a regra é só de exibição.
 */
export const MIN_DISPLAY_SKILL = 20;

/** Skills a exibir para a vocação do personagem (null = vocação desconhecida). */
export function skillDefsForVocation(vocation: string): SkillDisplayDef[] | null {
  const text = String(vocation || "").toLowerCase();
  for (const [hint, defs] of Object.entries(SKILL_DISPLAY)) {
    if (text.includes(hint)) return defs;
  }
  return null;
}

// ── Coluna "POTENCIAL" ───────────────────────────────────────────────────────
// Compara o VALOR DOS ITENS com o PREÇO DO PERSONAGEM na mesma unidade (kk).
// O bid do leilão é em coins; a conversão coins→kk usa a MESMA cotação do
// coin já usada pelo kk→RC do painel (computeItemRC é kk→coins; aqui é o
// caminho inverso: coins × cotação ÷ 1000). Nenhuma regra nova de conversão.

/** Valor do personagem (bid em coins) convertido para kk pela cotação. */
function bidValueKk(result: BazaarItemsCharacterResult, coinRate: number): number {
  const bid = Number(result.bid || 0);
  if (!Number.isFinite(bid) || bid <= 0 || coinRate <= 0) return 0;
  return Math.round(bid * coinRate) / 1000;
}

/**
 * Diferença do potencial em kk (Valor Itens EFETIVO − personagem em kk) —
 * usada como informação complementar no tooltip da coluna.
 * `effectiveKk` (ajuste atual) é o MESMO valor exibido nas colunas KK/RC
 * (rowDisplayTotalsInfo — ajustes locais do modal "Ver" > correção manual >
 * calculado): o Potencial nunca diverge do Valor Itens mostrado na linha.
 * Sem o argumento (compatibilidade), usa o efetivo padrão.
 */
function potentialScoreKk(result: BazaarItemsCharacterResult, coinRate: number, effectiveKk: number = effectiveTotalKk(result)): number | null {
  if (coinRate <= 0) return null;
  return Math.round((effectiveKk - bidValueKk(result, coinRate)) * 100) / 100;
}

/**
 * PERCENTUAL do potencial: (Valor Itens EFETIVO − personagem) ÷ personagem.
 * É o retorno sobre o preço pago — a fórmula dos exemplos do requisito:
 * personagem 100kk / itens 150kk → +50%; personagem 150kk / itens 100kk →
 * −33,3%. Positivo = itens valem mais que o preço (verde); negativo =
 * personagem custa mais que os itens (vermelho). Usa o MESMO valor efetivo
 * da coluna KK — `effectiveKk` (ajuste atual) recebe o total exibido
 * (rowDisplayTotalsInfo: ajustes locais do modal "Ver" > correção manual >
 * calculado), então qualquer edição local recalcula o Potencial na hora,
 * sem nova consulta. É este número real que a ordenação da coluna usa.
 *
 * Sem cotação do coin (não dá para pôr bid e kk na mesma unidade) ou sem
 * valor de personagem > 0 (divisão inválida) → null: a coluna exibe "—"
 * (dado indisponível), nunca um número enganoso. 1 casa decimal.
 */
function potentialPercent(result: BazaarItemsCharacterResult, coinRate: number, effectiveKk: number = effectiveTotalKk(result)): number | null {
  if (coinRate <= 0) return null;
  const bidKk = bidValueKk(result, coinRate);
  if (bidKk <= 0) return null;
  return Math.round(((effectiveKk - bidKk) / bidKk) * 1000) / 10;
}

/** "+50%" / "-33,3%" / "0%" — vírgula pt-BR, sem casa decimal desnecessária. */
function formatPotentialPercent(percent: number): string {
  const sign = percent > 0 ? "+" : percent < 0 ? "-" : "";
  const abs = Math.abs(percent);
  const text = Number.isInteger(abs) ? String(abs) : abs.toFixed(1).replace(".", ",");
  return `${sign}${text}%`;
}

/**
 * Prefixo dos ids de alerta do canal de ITENS (definido no serviço de
 * alertas). Distingue os chips deste painel dos chips do painel de quests —
 * cada painel exibe SOMENTE os seus.
 */
const ITEMS_ALERT_ID_PREFIX = "bazaar_items_ending_";

/** Chip local de "leilão encerrando" — mesmo formato do painel de quests. */
interface ItemsLocalNotification {
  id: string;
  title: string;
  body: string;
  url?: string;
  expiresAtMs?: number;
  auctionId?: string;
}

export default function BazaarItemsPanel({ isBossUser, isElectron, timezoneOffsetMinutes, getLinkState, openLink, getViewState, markViewed, onRunningChange, isQuestsQueryRunning, personalCharacterNames, onAddPurchasedCharacter, purchaseAccounts, getPurchaseInitialAccount, onRememberPurchaseAccount, notifyBeforeMinutes, onApplyNotifyMinutes }: Props) {
  const { currentUser } = useAuth();
  const currentUid = currentUser?.uid || "";

  // ── Configurações locais ───────────────────────────────────────────────────
  // LISTAS DE PREÇOS POR SERVIDOR: `watchedByServer` é a fonte oficial
  // (Servidor → itens/valores/datas próprios). `selectedServer` define qual
  // lista o modal "Lista de Itens" exibe/edita. `watchedItems` é DERIVADO —
  // a lista do servidor selecionado — para que todo o CRUD/pesquisa/modal
  // existente continue operando sem lógica paralela.
  const [watchedByServer, setWatchedByServer] = useState<WatchedItemsByServer>(() => loadWatchedItemsByServer());
  const [selectedServer, setSelectedServer] = useState<string>(() => readItemsSelectedServer());
  const watchedItems = getServerWatchedItems(watchedByServer, selectedServer);

  // Lista oficial gravada FORA desta guia (coluna "Atualizar" dos modais
  // "Ver" do Painel Bazaar e de Meus Personagens — 66ª tarefa): recarrega o
  // estado do storage para o painel refletir na hora. As gravações feitas
  // AQUI dentro não disparam o evento (o estado já é atualizado junto) —
  // sem loop e sem releitura contínua.
  useEffect(() => {
    const refresh = () => setWatchedByServer(loadWatchedItemsByServer());
    window.addEventListener(BAZAAR_WATCHED_ITEMS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(BAZAAR_WATCHED_ITEMS_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    saveItemsSelectedServer(selectedServer);
  }, [selectedServer]);
  // ── COTAÇÃO DO RC POR SERVIDOR ─────────────────────────────────────────
  // Cada servidor tem a PRÓPRIA cotação ("Coin (k)" = k por 1000 RC),
  // persistida GLOBALMENTE em `appSettings/global.serverCoinRates` — a
  // MESMA configuração do modal "RC Servidores" do cabeçalho — e editada
  // aqui no modal "Lista de Itens" (campo por servidor) ou no modal "Ver"
  // (servidor do personagem). Semeada do espelho local (síncrono),
  // sincronizada do Firestore uma vez no mount (com migração do mapa
  // legado por usuário da 45ª) e atualizada em TEMPO REAL pelo evento do
  // espelho (alterações feitas no modal "RC Servidores" ou vindas de outro
  // dispositivo refletem aqui sem nenhuma consulta nova). Servidor sem
  // cotação → 0 → "—" (nunca herdamos taxa de outro servidor nem a taxa
  // fixa legada).
  const [coinRates, setCoinRates] = useState<BazaarCoinRates>(() => readLocalCoinRates());
  useEffect(() => {
    let cancelled = false;
    setCoinRates(readLocalCoinRates());
    void fetchCoinRates(currentUid).then(rates => { if (!cancelled) setCoinRates(rates); });
    const onRatesChanged = () => { if (!cancelled) setCoinRates(readLocalCoinRates()); };
    window.addEventListener(SERVER_COIN_RATES_EVENT, onRatesChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(SERVER_COIN_RATES_EVENT, onRatesChanged);
    };
  }, [currentUid]);
  /** Cotação do servidor (k por 1000 RC); 0 = não configurada. */
  const rateFor = (server: string | undefined | null): number => getServerCoinRate(coinRates, server);
  /** Grava a cotação de UM servidor (null/<=0 remove) — reflete na hora. */
  const saveServerCoinRate = (server: string, rate: number | null) => {
    const next = withServerCoinRate(coinRates, server, rate);
    setCoinRates(next);
    void persistCoinRates(next);
  };
  const [endUntil, setEndUntil] = useState<string>(() => getDefaultBazarEndUntil(timezoneOffsetMinutes));
  const [lastQuery, setLastQuery] = useState<BazaarItemsLastQuery | null>(() => loadItemsLastQuery());
  // "Pesquisar Item" do quadro "Última Consulta": filtro LOCAL e derivado
  // sobre os resultados já obtidos — nunca dispara nova consulta nem altera
  // os dados persistidos (lastQuery/localStorage permanecem intactos).
  const [resultsSearch, setResultsSearch] = useState("");

  // ── Filtros/ordenação da tabela — mesmo funcionamento das QUESTS ──────────
  // Filtros persistidos (localStorage) e ordenação por sessão, exatamente
  // como tableFilters/sortKey/sortDir do BazarPanel. Tudo derivado/local:
  // nenhum efeito sobre a consulta, os cálculos ou os dados persistidos.
  const [tableFilters, setTableFilters] = useState<ItemsTableFilters>(() => readItemsTableFilters());
  // ORDENAÇÃO — PILHA com ATÉ 2 critérios simultâneos (mesma estratégia do
  // sortStack do CharTable). Padrão na abertura: "Encerra" crescente
  // (cronológica) como único critério. PERSISTIDA (ajuste atual): qualquer
  // mudança de coluna/direção é salva na hora e prevalece sobre o padrão
  // nas próximas aberturas, recarregamentos e novas sessões.
  const [sortStack, setSortStack] = useState<ItemsSortEntry[]>(() => readItemsSortStack());
  useEffect(() => { saveItemsSortStack(sortStack); }, [sortStack]);

  // ── "Ocultar encerrados / Exibir todos" — mesmo comportamento das QUESTS ──
  // Preferência persistida por dispositivo (default oculta) + relógio de 15s
  // (mesmo intervalo do BazarPanel) para a lista reagir a encerramentos sem
  // interação do usuário. Regra de visibilidade = MESMA função das quests.
  const [hideEndedResults, setHideEndedResults] = useState(() => readItemsHideEndedPreference());
  const [currentUnixTs, setCurrentUnixTs] = useState(() => Math.floor(Date.now() / 1000));

  // ── "Atualizar Valores" — mesmo fluxo das QUESTS, sobre a lista local ─────
  const [isValueRefreshing, setIsValueRefreshing] = useState(false);
  const [valueRefreshStatus, setValueRefreshStatus] = useState("");

  // ── Botão "Atualizar" — reprecificação 100% LOCAL da última consulta ──────
  // Feedback (3s) de quantos personagens tiveram valores recalculados com os
  // preços atuais das Listas de Itens. SEM atualização automática contínua:
  // o recálculo roda SOMENTE no clique (requisito explícito).
  const [repriceFeedback, setRepriceFeedback] = useState<string | null>(null);
  const repriceFeedbackTimerRef = useRef<number | null>(null);

  // ── Edição MANUAL do "Valor Itens (KK)" — modal por personagem ────────────
  const [kkEdit, setKkEdit] = useState<{ auctionKey: string; value: string } | null>(null);

  useEffect(() => {
    saveItemsTableFilters(tableFilters);
  }, [tableFilters]);

  useEffect(() => {
    saveItemsHideEndedPreference(hideEndedResults);
  }, [hideEndedResults]);

  useEffect(() => {
    const updateCurrentTime = () => setCurrentUnixTs(Math.floor(Date.now() / 1000));
    updateCurrentTime();
    const interval = window.setInterval(updateCurrentTime, 15 * 1000);
    return () => window.clearInterval(interval);
  }, []);

  // Timers do feedback "Atualizar" (modais Detalhes e Lista) — limpos no unmount.
  useEffect(() => () => {
    if (detailApplyTimerRef.current !== null) window.clearTimeout(detailApplyTimerRef.current);
    if (listApplyTimerRef.current !== null) window.clearTimeout(listApplyTimerRef.current);
    if (repriceFeedbackTimerRef.current !== null) window.clearTimeout(repriceFeedbackTimerRef.current);
    if (listRateTimerRef.current !== null) window.clearTimeout(listRateTimerRef.current);
    if (detailRateTimerRef.current !== null) window.clearTimeout(detailRateTimerRef.current);
  }, []);

  function updateTableFilters(patch: Partial<ItemsTableFilters>) {
    setTableFilters(prev => ({ ...prev, ...patch }));
  }

  function resetTableFilters() {
    setTableFilters(defaultItemsTableFilters());
  }

  /** Mesma alternância das quests: 1º clique ordena asc, 2º inverte. */
  /**
   * CICLO DE CLIQUE por coluna — MESMA estratégia do sortStack do CharTable:
   *  • coluna inativa → entra como asc; com 2 ativas, o MAIS ANTIGO sai
   *    (nunca mais de 2 critérios simultâneos);
   *  • coluna ativa em asc → vira desc;
   *  • coluna ativa em desc → sai da pilha (desativa a ordenação dela).
   * A posição no array preserva a prioridade: quem entrou primeiro continua
   * sendo o critério PRINCIPAL até ser removido.
   */
  function toggleSort(key: ItemsSortKey) {
    setSortStack(prev => {
      const existing = prev.find(entry => entry.key === key);
      if (!existing) {
        const baseStack = prev.length >= MAX_ITEMS_SORT_ENTRIES ? prev.slice(1) : prev;
        return [...baseStack, { key, dir: "asc" as const }];
      }
      if (existing.dir === "asc") {
        return prev.map(entry => entry.key === key ? { ...entry, dir: "desc" as const } : entry);
      }
      return prev.filter(entry => entry.key !== key);
    });
  }

  // ── Estado da consulta ─────────────────────────────────────────────────────
  const [isBrowserModalOpen, setIsBrowserModalOpen] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  // Reporta início/fim da consulta ao BazarPanel (bloqueio cruzado do
  // "Consultar Bazaar" das quests). Efeito, para cobrir também o unmount.
  useEffect(() => {
    onRunningChange?.(isRunning);
    return () => { if (isRunning) onRunningChange?.(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning]);
  const [statusText, setStatusText] = useState("");
  const [progress, setProgress] = useState<ItemsProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  // ── Modais ─────────────────────────────────────────────────────────────────
  const [isItemsModalOpen, setIsItemsModalOpen] = useState(false);
  const [itemsSearch, setItemsSearch] = useState("");
  const [draft, setDraft] = useState<ItemDraft>(EMPTY_DRAFT);
  const [draftError, setDraftError] = useState<string | null>(null);
  // ── Edição INLINE do valor (modal Lista de Itens) ──────────────────────────
  // O botão "Editar" transforma o VALOR do item em um campo editável na
  // própria linha — o formulário "Adicionar item" é exclusivo para NOVOS
  // itens. Apenas uma linha em edição por vez; o nome não é alterado aqui.
  const [inlineEdit, setInlineEdit] = useState<{ id: string; valueKk: string } | null>(null);
  const [inlineEditError, setInlineEditError] = useState<string | null>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  // ── Escopo do Exportar/Importar ────────────────────────────────────────────
  // Clicar em Exportar/Importar abre uma ETAPA compacta de escolha do escopo
  // ("Todos Servidores" | "Apenas Este Servidor") no lugar dos botões — o
  // fluxo original continua o mesmo, apenas com esta etapa antes de executar.
  const [scopePicker, setScopePicker] = useState<"export" | "import" | null>(null);
  // Escopo escolhido para a importação — consumido quando o arquivo chega.
  const importScopeRef = useRef<"all" | "current">("current");
  const [detailResult, setDetailResult] = useState<BazaarItemsCharacterResult | null>(null);
  // ── Edição de valor no modal "Detalhes" ────────────────────────────────────
  // Lápis na coluna "Base (kk)": edita o valor BASE do item NA LISTA DO
  // SERVIDOR do personagem visualizado (fonte única de preço) e reprecifica
  // os personagens DESSE servidor na última consulta. A coluna Total é
  // somente leitura — o total (Tier × quantidade) NUNCA alimenta a lista.
  const [detailEdit, setDetailEdit] = useState<{ matchIndex: number; value: string } | null>(null);
  const [detailEditError, setDetailEditError] = useState<string | null>(null);
  // ── Coluna "Atualizar" (modal Detalhes) — PADRÃO ÚNICO dos modais "Ver" ──
  // Dois botões por item ("Todos" = todos os servidores; "Servidor" = só o
  // do personagem), confirmação inline por linha/escopo (1º clique NUNCA
  // aplica), bloqueio durante a operação e feedback de 2,5s — a MESMA
  // apresentação e comportamento dos modais "Ver" do Painel Bazaar (quests)
  // e de Meus Personagens. A gravação usa o núcleo único
  // applyOfficialWatchedItemUpdate (Lista de Itens oficial + reprecificação
  // da última consulta — zero regras duplicadas).
  const [detailApply, setDetailApply] = useState<{ matchIndex: number; scope: "all" | "server" } | null>(null);
  const [detailApplyBusy, setDetailApplyBusy] = useState(false);
  const [detailApplyDone, setDetailApplyDone] = useState<{ matchIndex: number; ok: boolean; message: string } | null>(null);
  const detailApplyTimerRef = useRef<number | null>(null);
  // ── ATUALIZAÇÃO EM LOTE DO MODAL "DETALHES" (86ª — EXCLUSIVA DO BOSS) ────
  // Mesmo recurso do modal "Ver" do Painel Bazaar (quests): grava o valor
  // base de TODOS os itens encontrados NESTE personagem na Lista de Itens,
  // no escopo escolhido, reutilizando o MESMO núcleo por item dos botões
  // individuais (runDetailOfficialUpdate). Itens sem valor base válido são
  // ignorados; itens de OUTROS personagens/listas nunca são tocados.
  // 1º clique NUNCA executa — sempre abre a confirmação; feedback por 5s.
  const [detailBulkConfirm, setDetailBulkConfirm] = useState<"all" | "server" | null>(null);
  const [detailBulkDone, setDetailBulkDone] = useState<{ ok: boolean; message: string } | null>(null);
  const detailBulkTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (detailBulkTimerRef.current !== null) window.clearTimeout(detailBulkTimerRef.current); }, []);
  // ── TOTAL (KK) LOCAL no modal "Detalhes" — PERSISTIDO por consulta ───────
  // Itens com Tier nem sempre seguem o acréscimo padrão de +30%/nível: o
  // Boss pode AJUSTAR o Total (kk) de cada linha do modal "Ver". Os ajustes
  // são PERSISTIDOS localmente (localStorage por usuário/dispositivo —
  // NUNCA Firestore) por personagem+item e sobrevivem a fechar/reabrir o
  // modal, trocar de guia, reiniciar o aplicativo E a NOVAS CONSULTAS/
  // sincronizações (ajuste atual — preservação indefinida, chave por nome
  // do item; ver readItemsDetailTotals/detailTotalKeyAt). O valor editado
  // vale nos cálculos LOCAIS do modal (soma dos itens + conversão RC) e no
  // exibido da tabela (KK/RC/Potencial); a Lista de Itens e os dados
  // publicados da consulta NÃO mudam.
  const [detailTotalEdit, setDetailTotalEdit] = useState<{ matchIndex: number; value: string } | null>(null);
  const [detailTotalsByChar, setDetailTotalsByChar] = useState<ItemsDetailTotalsMap>(
    () => readItemsDetailTotals(currentUid)
  );
  // Troca de usuário recarrega os ajustes DELE (cada uid tem a própria
  // chave). Novas consultas NÃO descartam mais os ajustes.
  useEffect(() => {
    setDetailTotalsByChar(readItemsDetailTotals(currentUid));
  }, [currentUid]);
  // 132ª — MIGRAÇÃO única das chaves LEGADAS (id de leilão) para a
  // IDENTIDADE `nome|servidor`: quando a consulta carregada ainda contém o
  // leilão da chave antiga, o sub-mapa é movido para a identidade (que
  // sobrevive às próximas consultas/repostagens). Regrava SOMENTE quando
  // algo migrou — sem loops e sem escrita ociosa; nada é apagado além da
  // chave antiga movida.
  useEffect(() => {
    if (!lastQuery) return;
    setDetailTotalsByChar(current => {
      let changed = false;
      const next = { ...current };
      (lastQuery.results || []).forEach(result => {
        const legacyKey = String(result.id || result.url || result.name || "");
        const identity = bazaarCharacterKey(result.name, result.server);
        if (!identity || !legacyKey || legacyKey === identity) return;
        const legacyEntry = next[legacyKey];
        if (!legacyEntry) return;
        if (!next[identity]) next[identity] = legacyEntry;
        delete next[legacyKey];
        changed = true;
      });
      if (!changed) return current;
      saveItemsDetailTotals(currentUid, next);
      return next;
    });
  }, [currentUid, lastQuery]);
  // ── Cotação do RC do servidor — edição no modal "Detalhes" ───────────────
  // Edita a MESMA configuração persistente usada pela Lista de Itens
  // (appSettings/global.serverCoinRates), para o servidor do personagem exibido.
  const [detailRateEdit, setDetailRateEdit] = useState<string | null>(null);
  const [detailRateError, setDetailRateError] = useState<string | null>(null);
  const [detailRateSaved, setDetailRateSaved] = useState(false);
  const detailRateTimerRef = useRef<number | null>(null);
  /** Chave do override de Total de uma linha do PERSONAGEM ABERTO no modal —
   *  por NOME do item (detailTotalKeyAt): sobrevive a reprecificações E a
   *  novas consultas, mesmo que a ordem dos matches mude. */
  const detailTotalKey = (index: number) => detailTotalKeyAt(detailResult?.matches || [], index);
  /** Chave do PERSONAGEM aberto no modal (mesma identidade usada na tabela). */
  const detailCharKey = detailResult ? itemsAdjustCharKey(detailResult) : "";
  /**
   * Ajustes do personagem ABERTO no modal — derivado do mapa persistido.
   * Cada personagem tem o próprio sub-mapa: editar um nunca afeta os outros.
   */
  const detailTotalOverrides: Record<string, number> = detailCharKey ? (detailTotalsByChar[detailCharKey] || {}) : {};
  /**
   * Limpa os estados de EDIÇÃO EM CURSO do modal Detalhes (abertura e
   * fechamento). Os ajustes de Total persistidos NÃO são tocados aqui —
   * eles valem até uma nova consulta substituir a lista atual.
   */
  const resetDetailLocalState = () => {
    setDetailTotalEdit(null);
    setDetailRateEdit(null);
    setDetailRateError(null);
    setDetailRateSaved(false);
  };
  /** Grava (estado + localStorage) o sub-mapa de ajustes de UM personagem. */
  const writeDetailTotalsForChar = (charKey: string, items: Record<string, number>) => {
    if (!charKey) return;
    const next = { ...detailTotalsByChar };
    if (Object.keys(items).length === 0) delete next[charKey];
    else next[charKey] = items;
    setDetailTotalsByChar(next);
    saveItemsDetailTotals(currentUid, next);
  };
  /** Aplica o ajuste LOCAL de Total (kk) da linha (vazio = volta ao calculado). */
  const saveDetailTotalEdit = (index: number) => {
    if (!detailTotalEdit || detailTotalEdit.matchIndex !== index) return;
    const text = detailTotalEdit.value.trim();
    const key = detailTotalKey(index);
    const parsed = text ? parseDecimalKk(text) : null;
    const items = { ...detailTotalOverrides };
    if (parsed !== null) items[key] = parsed;
    else delete items[key];
    writeDetailTotalsForChar(detailCharKey, items);
    setDetailTotalEdit(null);
  };
  /** Descarta o ajuste local de Total de uma linha (volta ao calculado). */
  const removeDetailTotalOverride = (index: number) => {
    const key = detailTotalKey(index);
    const items = { ...detailTotalOverrides };
    delete items[key];
    writeDetailTotalsForChar(detailCharKey, items);
  };
  /** Total (kk) EFETIVO de uma linha do modal Detalhes (ajuste local > calculado). */
  const detailEffectiveMatchKk = (index: number, match: CharacterItemMatch): number => {
    const override = detailTotalOverrides[detailTotalKey(index)];
    return override !== undefined ? override : Number(match.totalKk || 0);
  };
  /**
   * Total (kk) EXIBIDO na TABELA para um personagem — sincronizado com o
   * modal "Ver" (Detalhes): quando o personagem tem AJUSTES LOCAIS de Total
   * (detailTotalsByChar), recalcula EXATAMENTE como o rodapé do modal
   * (soma dos Totais efetivos — ajustado > calculado — + Ouro, arredondado a
   * 1 casa); sem ajustes, mantém o valor efetivo de sempre (correção manual
   * > calculado). Usado pela exibição das colunas KK/RC e pelos respectivos
   * filtros/ordenação, para a tabela nunca divergir do modal. Nada disso
   * altera os dados persistidos/publicados da consulta.
   */
  const rowDisplayTotalsInfo = (result: BazaarItemsCharacterResult): { kk: number; adjusted: boolean } => {
    const charKey = itemsAdjustCharKey(result);
    const overrides = charKey ? detailTotalsByChar[charKey] : undefined;
    if (!overrides || Object.keys(overrides).length === 0) {
      return { kk: effectiveTotalKk(result), adjusted: false };
    }
    const matches = Array.isArray(result.matches) ? result.matches : [];
    const sum = matches.reduce((acc, match, index) => {
      const override = overrides[detailTotalKeyAt(matches, index)];
      return acc + (override !== undefined ? override : Number(match.totalKk || 0));
    }, 0);
    return { kk: Math.round((sum + (result.goldKk || 0)) * 10) / 10, adjusted: true };
  };
  /**
   * Salva a cotação do SERVIDOR do personagem exibido no modal Detalhes —
   * grava a MESMA configuração persistente da Lista de Itens
   * (appSettings/global.serverCoinRates): vira a taxa de TODO o app para esse
   * servidor, refletida na hora (sem nova consulta). Vazio = remover.
   */
  const saveDetailRate = (server: string) => {
    if (detailRateEdit === null) return;
    const text = detailRateEdit.trim();
    if (!text) {
      saveServerCoinRate(server, null);
    } else {
      const parsed = parseDecimalKk(text);
      if (parsed === null) {
        setDetailRateError("Cotação inválida — número maior que zero com até 1 casa decimal (ex.: 2,5).");
        return;
      }
      saveServerCoinRate(server, parsed);
    }
    setDetailRateEdit(null);
    setDetailRateError(null);
    setDetailRateSaved(true);
    if (detailRateTimerRef.current !== null) window.clearTimeout(detailRateTimerRef.current);
    detailRateTimerRef.current = window.setTimeout(() => setDetailRateSaved(false), 1500);
  };
  // "Comprado" INLINE (71ª): qual linha está com a confirmação aberta e a
  // conta inicial pré-preenchida na abertura (mesmo contrato das quests).
  const [inlinePurchase, setInlinePurchase] = useState<{ auctionKey: string; initialAccount: string } | null>(null);
  // Atualização global a partir do modal LISTA DE ITENS — mesma mecânica de
  // confirmação inline do Detalhes, com chave por id do item da lista.
  const [listApply, setListApply] = useState<string | null>(null);
  const [listApplyDone, setListApplyDone] = useState<{ itemId: string; count: number } | null>(null);
  const listApplyTimerRef = useRef<number | null>(null);
  // ── Cotação do RC no modal "Lista de Itens" — campo POR SERVIDOR ─────────
  // Texto em edição (sincronizado com o servidor selecionado), erro de
  // validação e feedback "Salvo" (1,5s). Salvar grava SOMENTE a cotação do
  // servidor selecionado (appSettings/global.serverCoinRates) — os demais
  // servidores permanecem intactos.
  const [listRateDraft, setListRateDraft] = useState<string>("");
  const [listRateError, setListRateError] = useState<string | null>(null);
  const [listRateSaved, setListRateSaved] = useState(false);
  const listRateTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const rate = getServerCoinRate(coinRates, selectedServer);
    setListRateDraft(rate > 0 ? String(rate).replace(".", ",") : "");
    setListRateError(null);
  }, [selectedServer, coinRates, isItemsModalOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Salva a cotação do SERVIDOR SELECIONADO no modal Lista de Itens.
   * Campo vazio = REMOVER a cotação (o servidor volta a exibir "—" — nunca
   * inventamos conversão). Valor inválido não grava nada.
   */
  const saveListRate = () => {
    const text = listRateDraft.trim();
    if (!text) {
      saveServerCoinRate(selectedServer, null);
    } else {
      const parsed = parseDecimalKk(text);
      if (parsed === null) {
        setListRateError("Cotação inválida — use um número maior que zero com até 1 casa decimal (ex.: 2,5).");
        return;
      }
      saveServerCoinRate(selectedServer, parsed);
    }
    setListRateError(null);
    setListRateSaved(true);
    if (listRateTimerRef.current !== null) window.clearTimeout(listRateTimerRef.current);
    listRateTimerRef.current = window.setTimeout(() => setListRateSaved(false), 1500);
  };
  // Feedback "Copiado!" (1,5s) — mesmo padrão dos demais botões de copiar do
  // aplicativo (AvailableCharacter/CharTable). Uma chave por origem da cópia.
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // ── CLIQUE DIREITO no botão "Abrir" → COPIA a URL do personagem ──────────
  // Nunca abre o link nem exibe o menu de contexto; feedback discreto no
  // próprio botão ("Copiado!"/"Falhou" por 1,5s). O estado de
  // "Aberto/Último Aberto" não muda. MESMO comportamento da guia de quests.
  const [linkCopyFeedback, setLinkCopyFeedback] = useState<{ key: string; ok: boolean } | null>(null);
  const linkCopyTimerRef = useRef<number | null>(null);
  function handleAuctionLinkContextMenu(event: { preventDefault: () => void; stopPropagation: () => void }, feedbackKey: string, url: string) {
    event.preventDefault();
    event.stopPropagation();
    void copyTextToClipboard(url).then(ok => {
      setLinkCopyFeedback({ key: feedbackKey, ok });
      if (linkCopyTimerRef.current) window.clearTimeout(linkCopyTimerRef.current);
      linkCopyTimerRef.current = window.setTimeout(() => setLinkCopyFeedback(null), 1500);
    });
  }

  // ── MINI DESCRIÇÃO DO PERSONAGEM (81ª — clique DIREITO no nome) ──────────
  // Botão direito sobre o nome copia "Nome, VOC Level, Servidor, encerra às
  // HH:MM DD/MM." + link direto do anúncio (ID REAL — nunca derivado do
  // nome). Núcleo único buildBazaarCharacterDescription (o MESMO da guia de
  // quests) + helper único copyTextToClipboard. O menu de contexto padrão é
  // suprimido SÓ sobre o nome; o clique ESQUERDO continua copiando somente o
  // nome (71ª), intacto. Feedback discreto no lugar do nome: verde 1,5s no
  // sucesso, vermelho 2,5s com o motivo na falha — layout preservado.
  const [descCopyFeedback, setDescCopyFeedback] = useState<{ key: string; ok: boolean; message: string } | null>(null);
  const descCopyTimerRef = useRef<number | null>(null);
  // ── SELEÇÃO MÚLTIPLA (ajuste atual — Ctrl + botão direito) ──────────────
  // MESMO comportamento da guia de quests, com o MESMO núcleo único
  // (appendDescriptionSelection/joinDescriptionSelection): Ctrl (ou Cmd) +
  // clique direito acumula as descrições na ordem de seleção, separadas por
  // linha em branco, sem duplicar anúncios; a cada adição o texto COMPLETO
  // já vai para a área de transferência; barra flutuante com contagem,
  // "Copiar" e "Limpar". Clique direito SEM Ctrl: cópia individual intacta.
  const [descSelection, setDescSelection] = useState<BazaarDescriptionSelectionEntry[]>([]);
  const descSelectedKeys = useMemo(() => new Set(descSelection.map(entry => entry.rowKey)), [descSelection]);
  const [descBarCopied, setDescBarCopied] = useState(false);
  const descBarTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (descBarTimerRef.current) window.clearTimeout(descBarTimerRef.current); }, []);
  function copyDescSelectionAll() {
    if (descSelection.length === 0) return;
    void copyTextToClipboard(joinDescriptionSelection(descSelection)).then(copied => {
      setDescBarCopied(copied);
      if (descBarTimerRef.current) window.clearTimeout(descBarTimerRef.current);
      descBarTimerRef.current = window.setTimeout(() => setDescBarCopied(false), 1500);
    });
  }
  function handleCharacterDescriptionContextMenu(
    event: { preventDefault: () => void; stopPropagation: () => void; ctrlKey?: boolean; metaKey?: boolean },
    feedbackKey: string,
    result: BazaarItemsCharacterResult,
  ) {
    event.preventDefault();
    event.stopPropagation();
    const accumulate = Boolean(event.ctrlKey || event.metaKey);
    const built = buildBazaarCharacterDescription(
      { name: result.name, vocation: result.vocation, level: result.level, server: result.server, auctionEndTs: result.auctionEndTs ?? null, url: result.url, id: result.id },
      timezoneOffsetMinutes,
    );
    if (built.ok && accumulate) {
      // Ctrl + botão direito: acrescenta à seleção (sem duplicar) e copia o
      // ACUMULADO COMPLETO — o clipboard sempre contém todos os selecionados.
      const { selection, added } = appendDescriptionSelection(
        descSelection,
        { auctionId: built.auctionId, rowKey: feedbackKey, text: built.text },
      );
      setDescSelection(selection);
      void copyTextToClipboard(joinDescriptionSelection(selection)).then(copied => {
        const message = !copied ? "Falha ao copiar." : added ? `Seleção copiada (${selection.length})!` : `Já na seleção (${selection.length}).`;
        setDescCopyFeedback({ key: feedbackKey, ok: copied, message });
        if (descCopyTimerRef.current) window.clearTimeout(descCopyTimerRef.current);
        descCopyTimerRef.current = window.setTimeout(() => setDescCopyFeedback(null), copied ? 1500 : 2500);
      });
      return;
    }
    // Botão direito puro: comportamento atual, intacto (cópia individual).
    void (built.ok ? copyTextToClipboard(built.text) : Promise.resolve(false)).then(copied => {
      const message = !built.ok ? built.error : copied ? "Descrição copiada!" : "Falha ao copiar.";
      setDescCopyFeedback({ key: feedbackKey, ok: built.ok && copied, message });
      if (descCopyTimerRef.current) window.clearTimeout(descCopyTimerRef.current);
      descCopyTimerRef.current = window.setTimeout(() => setDescCopyFeedback(null), built.ok && copied ? 1500 : 2500);
    });
  }

  // ── "Tenho Interesse" — 100% LOCAL (localStorage por uid, ZERO Firestore) ─
  // 133ª (regra de produto): a marcação pertence ao ID DO LEILÃO, nunca ao
  // personagem. Leilão repostado ganha id novo e SEMPRE começa sem marcação —
  // quem quiser acompanhá-lo marca de novo. Nome+servidor ficam no registro
  // apenas como metadados de exibição. Mesma chave local por uid de sempre;
  // marcações antigas (só id) continuam valendo pelo próprio id.
  const [itemInterests, setItemInterests] = useState<ItemsInterestRecord[]>(() => loadItemsInterestRecords(currentUid));
  // Chips locais de "leilão encerrando" — mesmo formato/comportamento do
  // painel de quests, alimentados pelo canal de ITENS do agendador local.
  const [itemsNotifications, setItemsNotifications] = useState<ItemsLocalNotification[]>([]);


  // Recarrega o interesse local quando o usuário muda (mesma chave por uid).
  useEffect(() => {
    setItemInterests(loadItemsInterestRecords(currentUid));
  }, [currentUid]);

  // ENRIQUECIMENTO dos registros a cada consulta carregada (133ª): marcações
  // legadas (só id) reencontradas PELO MESMO id ganham nome+servidor como
  // metadados de exibição. O id NUNCA muda — leilão novo do mesmo personagem
  // jamais herda a marcação (regra: novo id de Bazaar começa sem interesses).
  // Regrava SOMENTE quando algo mudou — sem loops e sem escrita ociosa.
  useEffect(() => {
    if (!lastQuery) return;
    setItemInterests(current => {
      const { records, changed } = upgradeItemsInterestRecords(current, (lastQuery.results || []).map(result => ({
        id: result.id || result.url || result.name,
        name: result.name,
        server: result.server,
      })));
      if (!changed) return current;
      saveItemsInterestRecords(currentUid, records);
      return records;
    });
  }, [currentUid, lastQuery]);

  // ── Agendador de alertas do canal de ITENS ────────────────────────────────
  // Alimenta a fila local SEPARADA das quests com os resultados da última
  // consulta LOCAL + interesses LOCAIS. Notificações saem pelo MESMO caminho
  // das quests (centro/som/desktop + chip) — nada disso passa pelo Firestore.
  useEffect(() => {
    if (!currentUid || !lastQuery) return;
    const characters = (lastQuery.results || []).map(result => ({
      id: result.id || result.url || result.name,
      name: result.name,
      server: result.server,
      auctionEndTs: result.auctionEndTs ?? null,
      url: result.url,
    }));
    syncBazaarItemsEndingAlerts({
      characters,
      // Registros → ids de leilão VIVOS (bate por id OU nome+servidor).
      interestedAuctionIds: interestedAuctionIdsFrom(itemInterests, characters),
      currentUserUid: currentUid,
      bazaarVersion: `items_${lastQuery.completedAtMs}`,
    });
  }, [currentUid, lastQuery, itemInterests]);

  // ── 131ª: ESPELHO `bazaarItemsWatch/{uid}` p/ o Telegram (EXCLUSIVO Boss) ─
  // O "Tenho Interesse" desta guia continua 100% LOCAL para TODOS os efeitos
  // originais (zero listeners, zero consultas). A 131ª acrescentou o alerta
  // de encerramento PELO TELEGRAM com o app fechado — o que exige UM doc por
  // usuário no backend com as linhas de interesse ainda abertas, já com
  // fim/quests/RC resolvidos (o RC usa os ajustes DESTE usuário — modal
  // "Ver"/correção manual — e a cotação do servidor; o watcher não faz
  // nenhuma leitura individual por personagem). Economia garantida em
  // camadas: só Boss (Rules rejeitam o restante), debounce de 2s sobre
  // qualquer rajada de alterações e hash local — conteúdo igual ao último
  // gravado NÃO gera escrita (abrir o painel/reiniciar o app custa zero).
  const itemsWatchFlushRef = useRef<{ timer: number | null; run: (() => void) | null }>({ timer: null, run: null });
  useEffect(() => {
    if (!currentUid || !isBossUser || !lastQuery) return;
    const results = lastQuery.results || [];
    const liveIds = new Set(interestedAuctionIdsFrom(itemInterests, results.map(result => ({
      id: result.id || result.url || result.name,
      name: result.name,
      server: result.server,
    }))));
    const nowMs = Date.now();
    const rows: BazaarItemsWatchRow[] = results
      .filter(result => liveIds.has(String(result.id || result.url || result.name || "").trim()))
      .map(result => {
        const { kk } = rowDisplayTotalsInfo(result);
        const rate = rateFor(result.server);
        return {
          id: String(result.id || result.url || result.name || "").trim(),
          name: String(result.name || ""),
          level: Number(result.level || 0),
          vocation: String(result.vocation || ""),
          server: String(result.server || ""),
          url: String(result.url || ""),
          auctionEndTs: normalizeAuctionEndTimestamp(result.auctionEndTs ?? null) || 0,
          soulwarCompleted: result.soulwarCompleted ?? null,
          sanguineCompleted: result.sanguineCompleted ?? null,
          cryptCompleted: result.cryptCompleted ?? null,
          itemsValueRc: rate > 0 ? computeItemRC(rate, kk) : null,
        };
      })
      // 141ª — CORREÇÃO DE UNIDADES: `auctionEndTs` está em SEGUNDOS
      // (normalizeAuctionEndTimestamp) e `nowMs` em MILISSEGUNDOS. A
      // comparação antiga (`row.auctionEndTs > nowMs`) era SEMPRE falsa —
      // o espelho `bazaarItemsWatch/{uid}` era regravado vazio (ou ficava
      // defasado no servidor), e marcações novas da guia de itens nunca
      // chegavam ao /bids nem ao watcher do Telegram.
      .filter(row => row.auctionEndTs * 1000 > nowMs); // encerrado não entra no espelho
    const state = itemsWatchFlushRef.current;
    state.run = () => {
      state.run = null;
      void syncBazaarItemsWatchMirror(currentUid, rows);
    };
    if (state.timer !== null) window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => {
      state.timer = null;
      state.run?.();
    }, 2000);
  }, [currentUid, isBossUser, lastQuery, itemInterests, detailTotalsByChar, coinRates]); // eslint-disable-line react-hooks/exhaustive-deps
  // Desmontagem (troca de guia) com debounce pendente: grava na hora — o
  // interesse recém-marcado nunca fica fora do espelho.
  useEffect(() => () => {
    const state = itemsWatchFlushRef.current;
    if (state.timer !== null) window.clearTimeout(state.timer);
    state.run?.();
  }, []);

  // Chips do painel — mesmo evento/formato do painel de quests, filtrado
  // pelo prefixo do canal de itens (cada painel exibe somente os seus).
  useEffect(() => {
    const handleLocalNotification = (event: Event) => {
      const detail = (event as CustomEvent).detail || {};
      const id = String(detail.id || "");
      if (!id.startsWith(ITEMS_ALERT_ID_PREFIX)) return;
      const notification: ItemsLocalNotification = {
        id,
        title: detail.title || "Leilão encerrando",
        body: detail.body || "Um leilão de interesse está perto de encerrar.",
        url: detail.url,
        expiresAtMs: detail.expiresAtMs,
        auctionId: String(detail.auctionId || "") || undefined,
      };
      setItemsNotifications(prev => {
        const withoutSame = prev.filter(item => item.id !== notification.id);
        return [...withoutSame, notification].sort((a, b) => (a.expiresAtMs || 0) - (b.expiresAtMs || 0));
      });
    };
    window.addEventListener("bazaar-interest-local-notification", handleLocalNotification);

    // ── SEMEADURA NA MONTAGEM — mesma recuperação do painel de quests, no
    // canal de ITENS. O agendador dispara o evento no MINUTO do alerta, mas
    // este painel só é montado na primeira visita à guia Itens: alertas
    // disparados antes disso perderiam o chip (a notificação do centro/
    // desktop sai normalmente — o caminho do centro vive no App). A
    // recuperação lê as notificações pendentes já persistidas pelo centro
    // (localStorage "tibia_notifications") e materializa os chips DESTE
    // canal — somente ids com o prefixo de itens; os das quests ficam com o
    // painel de quests (filtro espelhado ao de lá).
    try {
      const nowMs = Date.now();
      const seeded: ItemsLocalNotification[] = loadNotifications()
        .filter(n => n?.type === "bazaar_interest_ending" && Number(n?.scheduledTime || 0) > nowMs && String(n?.id || "").startsWith(ITEMS_ALERT_ID_PREFIX))
        .map(n => ({
          id: String(n.id),
          title: n.title || "Leilão encerrando",
          body: n.body || "Um leilão de interesse está perto de encerrar.",
          url: n.url,
          expiresAtMs: Number(n.scheduledTime || 0) || undefined,
          auctionId: String(n.auctionId || "") || undefined,
        }));
      if (seeded.length > 0) {
        setItemsNotifications(prev => {
          const byId = new Map<string, ItemsLocalNotification>();
          [...seeded, ...prev].forEach(item => byId.set(item.id, item));
          return Array.from(byId.values()).sort((a, b) => (a.expiresAtMs || 0) - (b.expiresAtMs || 0));
        });
      }
    } catch { /* semeadura é acessória — o listener segue funcionando */ }

    return () => window.removeEventListener("bazaar-interest-local-notification", handleLocalNotification);
  }, []);

  // Expiração dos chips — mesmo mecanismo do painel de quests: remove o chip
  // no momento em que o leilão encerra.
  useEffect(() => {
    if (itemsNotifications.length === 0) return;
    const nowMs = Date.now();
    const nextExpirationMs = itemsNotifications.reduce((min, item) => {
      if (!item.expiresAtMs) return min;
      return Math.min(min, item.expiresAtMs);
    }, Number.POSITIVE_INFINITY);
    if (!Number.isFinite(nextExpirationMs)) return;
    const delay = Math.max(0, nextExpirationMs - nowMs);
    const timer = window.setTimeout(() => {
      const currentMs = Date.now();
      setItemsNotifications(prev => prev.filter(item => !item.expiresAtMs || item.expiresAtMs > currentMs));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [itemsNotifications]);

  // ── Encaixe dos botões nas AÇÕES DO CABEÇALHO (portal) ────────────────────
  // O BazarPanel reserva o contêiner `#bazaar-items-title-actions` no canto
  // superior DIREITO da linha do cabeçalho, FORA do quadro do título (mesma
  // posição das ações do modo de quests). O contêiner só existe DEPOIS da
  // montagem — por isso a referência é resolvida em efeito, não no render.
  const [titleActionsHost, setTitleActionsHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTitleActionsHost(document.getElementById("bazaar-items-title-actions"));
    return () => setTitleActionsHost(null);
  }, []);

  /**
   * Marca/desmarca "Tenho Interesse" — grava SOMENTE no localStorage.
   * 133ª: a marcação vale para ESTE leilão (match por id); nome/servidor
   * entram no registro só como metadados de exibição. Desmarcar remove
   * todos os registros com o mesmo id (inclusive legados) — sem duplicação.
   */
  function toggleItemInterest(result: BazaarItemsCharacterResult) {
    const target = { id: result.id || result.url || result.name, name: result.name, server: result.server };
    if (!target.id && !(target.name && target.server)) return;
    // 121ª — "Últimos Bids": o destino do toggle decide o histórico ANTES da
    // gravação (marcado → vai desmarcar; desmarcado → vai marcar). Snapshot
    // SÓ nesta ação explícita (sincronizações/consultas nunca gravam aqui):
    // congela o que a linha exibe agora — total efetivo com os ajustes
    // locais do modal Detalhes (rowDisplayTotalsInfo) e RC pela cotação
    // atual do servidor (sem cotação válida, RC = null — nunca inventado).
    const willMark = !isItemsInterestMarked(itemInterests, target);
    setItemInterests(prev => {
      const next = toggleItemsInterestRecord(prev, target);
      saveItemsInterestRecords(currentUid, next);
      return next;
    });
    if (willMark) {
      const { kk } = rowDisplayTotalsInfo(result);
      const rate = rateFor(result.server);
      recordLastBidSnapshot(currentUid, {
        auctionKey: String(result.id || result.url || result.name || ""),
        origin: "item",
        name: String(result.name || ""),
        vocation: String(result.vocation || ""),
        level: Number(result.level || 0),
        server: String(result.server || ""),
        url: String(result.url || ""),
        endTs: normalizeAuctionEndTimestamp(result.auctionEndTs ?? null),
        valueKk: kk,
        valueRc: rate > 0 ? computeItemRC(rate, kk) : null,
      });
    } else {
      removeLastBidSnapshot(currentUid, { origin: "item", auctionKey: String(target.id || ""), name: result.name, server: result.server });
    }
  }

  // ── Chips visíveis = notificações locais ∩ "Tenho Interesse" ──────────────
  // Mesma regra do painel de quests: remover o interesse remove o chip na
  // hora. Sem auctionId não há como cruzar — o chip permanece (expira só).
  const visibleItemsNotifications = itemsNotifications.filter(item => {
    if (!item.auctionId) return true;
    return isItemsInterestMarked(itemInterests, { id: item.auctionId });
  });

  /** Copia texto e marca o feedback — mesmo mecanismo dos copiar existentes. */
  async function copyText(key: string, text: string) {
    const value = String(text || "").trim();
    if (!value) return;
    try { await navigator.clipboard.writeText(value); } catch { /* fallback silencioso */ }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(current => (current === key ? null : current)), 1500);
  }

  // Progresso do processo principal — o mesmo canal usado pelas quests,
  // FILTRADO pelo carimbo de origem: esta guia só consome eventos
  // scope 'itens' (o progresso das quests nunca aparece aqui). Na montagem,
  // o estado atual é reconstruído via current-progress — mesmo mecanismo
  // usado pelas quests ao trocar de painel.
  useEffect(() => {
    if (!isElectron) return;
    try {
      const { ipcRenderer } = (window as any).require("electron");
      const applyProgress = (event: ItemsProgressEvent) => {
        // Eventos de OUTRA guia (quests/sem carimbo 'itens'): ignorados por
        // completo — inclusive o de finalização, que não pode apagar o
        // progresso de uma consulta de itens em curso.
        if (event?.scope !== "itens") return;
        if (!event || event.active === false) {
          setProgress(null);
          return;
        }
        setProgress(event);
      };
      const handleProgress = (_event: unknown, event: ItemsProgressEvent) => applyProgress(event);
      ipcRenderer.on("rubinot-bazaar-progress", handleProgress);
      ipcRenderer.invoke("rubinot-bazaar-current-progress")
        .then((event: ItemsProgressEvent) => applyProgress(event))
        .catch(() => {});
      return () => {
        ipcRenderer.removeListener("rubinot-bazaar-progress", handleProgress);
      };
    } catch {
      return;
    }
  }, [isElectron]);

  // ── Lista de Itens: CRUD local (sempre na lista do servidor SELECIONADO) ──
  function persistItems(next: WatchedItem[]) {
    persistServerItems(selectedServer, next);
  }

  /** Grava a lista de UM servidor no mapa oficial (fonte única de preços). */
  function persistServerItems(server: string, next: WatchedItem[]) {
    const key = canonicalServerKey(server);
    if (!key) return;
    const map: WatchedItemsByServer = { ...watchedByServer };
    if (next.length > 0) map[key] = next;
    else delete map[key];
    saveWatchedItemsByServer(map);
    setWatchedByServer(map);
  }

  /** Grava o mapa COMPLETO (importação "Todos Servidores"). */
  function persistAllServerItems(map: WatchedItemsByServer) {
    saveWatchedItemsByServer(map);
    setWatchedByServer(map);
  }

  /**
   * Formulário superior — EXCLUSIVO para ADICIONAR novos itens.
   *
   * O item é criado de uma vez na lista de TODOS os servidores (oficiais +
   * quaisquer servidores extras já presentes no mapa) com o valor informado
   * como valor inicial — o usuário não cadastra servidor por servidor.
   * Servidores onde o item JÁ existe permanecem intactos (cada servidor
   * mantém o próprio preço; nada é sobrescrito) e o casamento por nome
   * normalizado evita duplicação.
   */
  function submitDraft() {
    const name = draft.name.trim();
    // Valores em kk aceitam UMA casa decimal (ex.: 1,5). O input já limita o
    // formato, mas a validação re-confere (colar texto etc.).
    if (!name) { setDraftError("Informe o nome do item."); return; }
    const valueKk = parseDecimalKk(draft.valueKk);
    if (valueKk === null) { setDraftError("Informe o valor em kk (maior que zero, com no máximo 1 casa decimal — ex.: 1,5)."); return; }
    const key = normalizeWatchedItemName(name);
    const duplicated = watchedItems.some(item => normalizeWatchedItemName(item.name) === key);
    if (duplicated) { setDraftError("Este item já está na lista."); return; }
    const now = Date.now();
    const { map, addedServers } = addWatchedItemToAllServers(watchedByServer, SERVER_OPTIONS, name, valueKk, now);
    if (addedServers.length === 0) { setDraftError("Este item já está na lista de todos os servidores."); return; }
    // Uma única gravação do mapa completo (mesma chave/formato de sempre).
    persistAllServerItems(map);
    setDraft(EMPTY_DRAFT);
    setDraftError(null);
  }

  /** Abre a edição INLINE do valor na linha do item (uma linha por vez). */
  function startInlineEdit(item: WatchedItem) {
    // Vírgula pt-BR no campo (o parser aceita vírgula e ponto).
    setInlineEdit({ id: item.id, valueKk: String(item.valueKk).replace(".", ",") });
    setInlineEditError(null);
  }

  function cancelInlineEdit() {
    setInlineEdit(null);
    setInlineEditError(null);
  }

  /**
   * Salva o valor editado inline. Mesmas regras do fluxo anterior de edição:
   * kk inteiro > 0; "Atualizado dia..." só muda quando o VALOR muda de fato
   * (salvar sem alterar preserva a data anterior). O nome NUNCA muda aqui.
   */
  function saveInlineEdit() {
    if (!inlineEdit) return;
    const valueKk = parseDecimalKk(inlineEdit.valueKk);
    if (valueKk === null) { setInlineEditError("Informe o valor em kk (maior que zero, com no máximo 1 casa decimal — ex.: 1,5)."); return; }
    const now = Date.now();
    persistItems(watchedItems.map(item => {
      if (item.id !== inlineEdit.id) return item;
      const valueChanged = item.valueKk !== valueKk;
      return { ...item, valueKk, updatedAtMs: valueChanged ? now : item.updatedAtMs };
    }));
    setInlineEdit(null);
    setInlineEditError(null);
  }

  function removeItem(id: string) {
    persistItems(watchedItems.filter(item => item.id !== id));
    if (inlineEdit?.id === id) cancelInlineEdit();
  }

  /** Baixa um JSON — mesmo mecanismo de download usado desde a v1. */
  function downloadJsonFile(content: string, filename: string) {
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  /**
   * EXPORTAR com escopo:
   *  • "all" — UM único arquivo (v2) com a lista de CADA servidor, estrutura
   *    Servidor → Item → Valor preservada;
   *  • "current" — apenas a lista do servidor selecionado (formato v1
   *    compatível, com o campo informativo `server`).
   */
  function handleExport(scope: "all" | "current") {
    setScopePicker(null);
    try {
      const dateLabel = new Date().toISOString().slice(0, 10);
      if (scope === "all") {
        downloadJsonFile(
          exportWatchlistByServerJson(watchedByServer),
          `bazaar-lista-de-itens-todos-servidores-${dateLabel}.json`,
        );
      } else {
        const serverSlug = selectedServer.toLowerCase().replace(/\s+/g, "-");
        downloadJsonFile(
          exportWatchlistJson(watchedItems, selectedServer),
          `bazaar-lista-de-itens-${serverSlug}-${dateLabel}.json`,
        );
      }
    } catch {
      setImportFeedback("Não foi possível exportar a lista.");
    }
  }

  /**
   * IMPORTAR com escopo (escolhido ANTES de abrir o seletor de arquivo):
   *  • "all" — arquivo v2 restaura cada lista no servidor CORRESPONDENTE
   *    (mesma mescla de sempre, servidor a servidor); arquivo antigo (v1)
   *    não tem servidores embutidos → orienta a usar "Apenas Este Servidor";
   *  • "current" — o conteúdo entra SOMENTE na lista do servidor selecionado
   *    (de um v2, usa a lista desse mesmo servidor no arquivo), sem tocar
   *    nos demais.
   */
  function handleImportFile(file: File | null) {
    if (!file) return;
    const scope = importScopeRef.current;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseWatchlistImportAny(String(reader.result || ""));
      if (parsed.kind === "error") { setImportFeedback(parsed.error); return; }
      const now = Date.now();
      if (scope === "all") {
        if (parsed.kind !== "multi") {
          setImportFeedback("Este arquivo contém uma única lista (sem servidores). Use \u201CApenas Este Servidor\u201D para importá-lo no servidor selecionado.");
          return;
        }
        const map: WatchedItemsByServer = { ...watchedByServer };
        let added = 0;
        let updated = 0;
        let serversTouched = 0;
        for (const [server, incoming] of Object.entries(parsed.servers)) {
          const result = mergeWatchedLists(map[server] || [], incoming, now);
          map[server] = result.merged;
          added += result.added;
          updated += result.updated;
          serversTouched += 1;
        }
        persistAllServerItems(map);
        setImportFeedback(`Importação concluída (${serversTouched} servidor(es)): ${added} novo(s), ${updated} atualizado(s).`);
        return;
      }
      // Escopo "current": somente a lista do servidor selecionado muda.
      const incoming = parsed.kind === "multi"
        ? getServerWatchedItems(parsed.servers, selectedServer)
        : parsed.items;
      if (incoming.length === 0) {
        setImportFeedback(`O arquivo não contém itens para ${selectedServer}.`);
        return;
      }
      const { merged, added, updated } = mergeWatchedLists(watchedItems, incoming, now);
      persistItems(merged);
      setImportFeedback(`Importação concluída em ${selectedServer}: ${added} novo(s), ${updated} atualizado(s).`);
    };
    reader.onerror = () => setImportFeedback("Não foi possível ler o arquivo.");
    reader.readAsText(file);
  }

  // Total de itens cadastrados somando TODAS as listas por servidor —
  // usado no gate da consulta e no contador do botão "Lista de Itens".
  const totalWatchedCount = useMemo(
    () => Object.values(watchedByServer).reduce((sum, list) => sum + list.length, 0),
    [watchedByServer],
  );

  // ── Consulta ───────────────────────────────────────────────────────────────
  function requestItemsQuery() {
    if (!isBossUser) { setError("Apenas usuários Boss podem consultar itens no Bazaar."); return; }
    if (!isElectron) { setError("A consulta de itens precisa ser executada no aplicativo Desktop (Electron)."); return; }
    // Bloqueio CRUZADO: consulta de QUESTS em andamento usa o mesmo
    // navegador — o "Consultar Bazaar" fica bloqueado nas duas guias.
    if (isQuestsQueryRunning) { setError("Há uma consulta de Quests em andamento. Aguarde a finalização para iniciar uma nova consulta."); return; }
    if (isRunning) return;
    if (totalWatchedCount === 0) { setError("Cadastre pelo menos um item na Lista de Itens antes de consultar."); return; }
    if (!endUntil || !parseDateTimeLocalWithOffset(endUntil, timezoneOffsetMinutes)) {
      setError("Informe o filtro de data (Encerra até) antes de consultar.");
      return;
    }
    setError(null);
    setIsBrowserModalOpen(true);
  }

  async function requestStop() {
    if (!isElectron) return;
    try {
      const { ipcRenderer } = (window as any).require("electron");
      await ipcRenderer.invoke("rubinot-bazaar-request-stop");
      setStatusText("Encerramento solicitado — aguardando o personagem atual...");
    } catch {}
  }

  /**
   * PUBLICA os valores de itens da consulta recém-terminada DENTRO da lista
   * oficial (`bazaar/current`), cruzando por auction.id. Fire-and-forget
   * deliberado: a publicação é um ESPELHO para os demais usuários — uma
   * falha (ex.: sem rede com o Firestore) NÃO invalida a consulta local,
   * que já foi salva; o erro vira apenas um aviso no status. Sem itens
   * encontrados a gravação TAMBÉM roda: ela LIMPA os valores da consulta
   * anterior (personagem fora da consulta vigente nunca mantém valor velho).
   */
  async function publishItemsValuesToOfficialList(summary: BazaarItemsLastQuery): Promise<void> {
    // Consulta interrompida manualmente: cobertura parcial — NÃO publica,
    // para não apagar valores de personagens que nem chegaram a ser
    // analisados. A próxima consulta completa republica tudo.
    if (summary.stoppedManually) return;
    try {
      const valuesByAuctionId: Record<string, { totalKk: number; goldKk?: number; matches: OfficialBazaarItemMatch[]; checkedAtMs: number }> = {};
      for (const result of summary.results) {
        const id = String(result.id || "").trim();
        if (!id) continue; // sem id confiável não há cruzamento seguro
        valuesByAuctionId[id] = {
          // SEMPRE o calculado da consulta — a correção manual é local ao
          // dispositivo do Boss e não é publicada.
          totalKk: Number(result.totalKk || 0),
          ...(Number(result.goldKk || 0) > 0 ? { goldKk: Number(result.goldKk || 0) } : {}),
          matches: (result.matches || []).map(match => ({
            foundName: String(match.foundName || ""),
            tier: Number(match.tier || 0),
            amount: Number(match.amount || 0),
            totalKk: Number(match.totalKk || 0),
          })),
          checkedAtMs: summary.completedAtMs,
        };
      }
      await publishBazaarItemsValues(valuesByAuctionId);
    } catch (err) {
      // Aviso não bloqueante: a consulta local está íntegra; apenas o espelho
      // para os demais usuários não foi atualizado desta vez.
      setError(`Consulta concluída, mas não foi possível publicar os valores de itens para os demais usuários: ${String((err as Error)?.message || err)}`);
    }
  }

  async function executeItemsQuery(options: {
    browserKey: string;
    browserOrder: string[];
    cleanProfile: boolean;
    retryBrowsers: string[];
    speedMode: BazaarSpeedMode;
    retryCounts: BazaarRetryCounts;
    /**
     * Identificação das quests (Bosstiary × Quests) escolhida no modal.
     * Encadeamentos sem modal (Auto-Bazaar) não informam — cai na preferência
     * persistida (a MESMA chave compartilhada com a consulta de Quests).
     */
    questSource?: BazaarQuestSource;
    /**
     * Filtro "Encerra até" calculado NO INSTANTE do disparo — usado pelo
     * encadeamento do Auto-Bazaar (Quests → Itens), que roda sem interação
     * e não pode depender do valor possivelmente antigo do input.
     */
    endUntilOverride?: string;
    /**
     * "Forçar Consulta" (checkbox do modal): SOMENTE esta consulta pula a
     * verificação de jogadores online. Encadeamentos sem modal (Auto-Bazaar)
     * não informam — fluxo padrão, com todas as verificações.
     */
    forceQuery?: boolean;
  }) {
    // Reconferência do gate: o painel nunca deveria estar montado sem Boss,
    // mas a restrição é REAL, não apenas visual. A guarda contra consulta de
    // QUESTS em andamento também é real — nunca duas consultas no navegador.
    if (!isBossUser || !isElectron || isRunning || isQuestsQueryRunning) return;

    const effectiveEndUntil = options.endUntilOverride || endUntil;
    const endLimit = parseDateTimeLocalWithOffset(effectiveEndUntil, timezoneOffsetMinutes);
    if (!endLimit) { setError("Filtro de data inválido."); return; }

    const startedAt = Date.now();
    setIsRunning(true);
    setError(null);
    setStatusText("Consultando a listagem do Bazaar...");
    setProgress(null);

    try {
      const { ipcRenderer } = (window as any).require("electron");

      // Etapa 1 — listagem (mesma infraestrutura das quests, com early-stop
      // pela data: a API ordena por encerramento crescente).
      const response = await ipcRenderer.invoke("rubinot-bazaar-fetch", {
        browser: options.browserKey || loadUIState(BAZAAR_BROWSER_KEY, "webkit"),
        endUntilTs: endLimit,
        cleanProfile: options.cleanProfile === true,
        speedMode: options.speedMode || loadUIState<BazaarSpeedMode>(BAZAAR_SPEED_MODE_KEY, "moderado"),
        browserOrder: options.browserOrder || loadUIState<string[]>(BAZAAR_BROWSER_ORDER_KEY, DEFAULT_BROWSER_ORDER),
        retryBrowsers: options.retryBrowsers || loadUIState<string[]>(BAZAAR_RETRY_BROWSERS_KEY, []),
        retryCounts: options.retryCounts || normalizeRetryCounts(loadUIState<BazaarRetryCounts | null>(BAZAAR_RETRY_COUNTS_KEY, null)),
        // Carimba a listagem como consulta da GUIA ITENS: o progresso dela
        // aparece SÓ aqui (a guia de quests ignora eventos scope 'itens').
        progressScope: "itens",
        // "Forçar Consulta": vale só para esta execução; ausente/false = fluxo
        // padrão com a verificação de jogadores online ativa.
        forceQuery: options.forceQuery === true,
      }) as ItemsFetchResult;

      if (!response?.ok || response?.cancelled) {
        setError(response?.error || "Não foi possível consultar o Bazaar do Rubinot.");
        return;
      }

      const listed = Array.isArray(response.auctions) ? response.auctions : [];

      // Etapa 2 — FILTRO DE DATA antes da fase individual: só personagens que
      // encerram até o limite seguem para a análise de itens.
      const nowUnixTs = Math.floor(Date.now() / 1000);
      const eligible = listed.filter(auction => {
        const endTs = normalizeAuctionEndTimestamp(auction.auctionEndTs);
        if (!endTs) return false;
        if (endTs <= nowUnixTs) return false;
        return endTs <= endLimit;
      });

      if (eligible.length === 0) {
        const summary: BazaarItemsLastQuery = {
          completedAtMs: Date.now(),
          durationMs: Date.now() - startedAt,
          listedCount: listed.length,
          eligibleCount: 0,
          analyzedCount: 0,
          failedCount: 0,
          stoppedManually: false,
          endUntilLabel: effectiveEndUntil,
          results: [],
        };
        saveItemsLastQuery(summary);
        setLastQuery(summary);
        // Nenhum personagem elegível TAMBÉM publica: limpa da lista oficial
        // os valores da consulta anterior (ninguém tem itens nesta).
        await publishItemsValuesToOfficialList(summary);
        setStatusText("");
        return;
      }

      // Etapa 3 — itens por API JSON (canal exclusivo, sem método antigo).
      // Os watchKeys são a UNIÃO dos itens de TODOS os servidores: a consulta
      // ENCONTRA os itens normalmente (script inalterado); o preço aplicado
      // na etapa 4 é sempre o da lista do servidor do personagem.
      setStatusText(`Analisando itens de ${eligible.length} personagem(ns) elegível(is)...`);
      const watchKeys = collectAllWatchKeys(watchedByServer);
      // Identificação das quests respeitada na consulta INTEIRA: a escolha do
      // modal (ou, sem modal — Auto-Bazaar —, a preferência persistida
      // compartilhada com a consulta de Quests). Só muda COMO SW/SG são
      // derivadas do payload; a coleta de itens é idêntica.
      const questSource = normalizeBazaarQuestSource(
        options.questSource ?? loadUIState<BazaarQuestSource>(BAZAAR_QUEST_SOURCE_KEY, DEFAULT_BAZAAR_QUEST_SOURCE),
      );
      const detailsResponse = await ipcRenderer.invoke("rubinot-bazaar-items-v2", eligible, { watchKeys, questSource }) as ItemsDetailsResult;

      if (!detailsResponse?.ok) {
        setError(detailsResponse?.error || "Não foi possível analisar os itens dos personagens.");
        return;
      }

      // Etapa 4 — casamento com a Lista de Itens DO SERVIDOR do personagem.
      // Um índice por servidor (cache local): item sem preço na lista do
      // servidor do personagem NÃO é contabilizado — sem fallback de preço
      // de outro servidor.
      const indexByServer = new Map<string, Map<string, WatchedItem>>();
      const getServerIndex = (server: string) => {
        const serverKey = canonicalServerKey(server);
        let index = indexByServer.get(serverKey);
        if (!index) {
          index = buildWatchlistIndex(getServerWatchedItems(watchedByServer, serverKey));
          indexByServer.set(serverKey, index);
        }
        return index;
      };
      const results: BazaarItemsCharacterResult[] = [];
      for (const auction of eligible) {
        const key = auction.id || auction.name || auction.url;
        const detail = key ? detailsResponse.details?.[key] : null;
        if (!detail || detail.error || !Array.isArray(detail.matches) || detail.matches.length === 0) continue;
        const { matches, totalKk } = buildCharacterMatches(detail.matches, getServerIndex(String(auction.server || "")));
        if (matches.length === 0) continue;
        // OURO: lido pelo Electron da MESMA página (nenhuma etapa extra) e
        // somado UMA única vez ao total — 1.000.000 gold = 1kk. RC e
        // Potencial derivam de totalKk, então herdam a soma sem mudança.
        const goldRaw = Number(detail.gold || 0);
        const goldKk = Number.isFinite(goldRaw) && goldRaw > 0 ? Math.round((goldRaw / 1_000_000) * 100) / 100 : 0;
        results.push({
          id: String(auction.id || ""),
          name: String(auction.name || ""),
          url: String(auction.url || ""),
          level: Number(auction.level || 0),
          vocation: String(auction.vocation || ""),
          server: String(auction.server || ""),
          matches,
          totalKk: Math.round((totalKk + goldKk) * 100) / 100,
          ...(goldKk > 0 ? { goldKk } : {}),
          ...(detail.skills && Object.keys(detail.skills).length > 0 ? { skills: detail.skills } : {}),
          // QUESTS REAIS do MESMO payload (para o fluxo "Comprado"): nunca
          // assumidas — quando inconclusivas ficam null e o CharacterModal
          // abre com o padrão (usuário confere).
          ...(detail.soulwarCompleted !== undefined ? { soulwarCompleted: detail.soulwarCompleted } : {}),
          ...(detail.sanguineCompleted !== undefined ? { sanguineCompleted: detail.sanguineCompleted } : {}),
          ...(detail.cryptCompleted !== undefined ? { cryptCompleted: detail.cryptCompleted } : {}),
          // Origem da identificação (modo "quests" oculta o contador "X/Y").
          ...(detail.questSource === "quests" ? { questSource: "quests" as const } : {}),
          // CONTADORES de bosses das quests — mesmos dados da MESMA função
          // (deriveQuestsFromApiPayload) sobre o MESMO payload; alimentam o
          // "X/Y" das colunas SW/SG desta guia (padrão da guia Quests).
          ...(typeof detail.soulWarBossCount === "number" ? { soulWarBossCount: detail.soulWarBossCount } : {}),
          ...(typeof detail.sanguineBossCount === "number" ? { sanguineBossCount: detail.sanguineBossCount } : {}),
          ...(typeof detail.cryptBossCount === "number" ? { cryptBossCount: detail.cryptBossCount } : {}),
          // Dados de EXIBIÇÃO da listagem no momento da consulta (valor do
          // personagem e encerramento) — nenhum efeito no cálculo dos itens.
          bid: Number(auction.bid || 0),
          auctionEndTs: auction.auctionEndTs ?? null,
        });
      }
      results.sort((a, b) => b.totalKk - a.totalKk);

      const summary: BazaarItemsLastQuery = {
        completedAtMs: Date.now(),
        durationMs: Date.now() - startedAt,
        listedCount: listed.length,
        eligibleCount: eligible.length,
        analyzedCount: Number(detailsResponse.analyzedCount || 0),
        failedCount: Number(detailsResponse.failedCount || 0),
        stoppedManually: detailsResponse.stoppedManually === true,
        endUntilLabel: effectiveEndUntil,
        // Correções manuais do "Valor Itens (KK)" da consulta anterior são
        // TRANSPORTADAS (núcleo único carryManualTotalsForward): a nova
        // consulta recalcula os totais, mas nunca descarta ajuste local.
        results: carryManualTotalsForward(results),
      };
      saveItemsLastQuery(summary);
      setLastQuery(summary);
      // ESPELHO GLOBAL: embute os valores calculados na lista oficial
      // (`bazaar/current`) para os demais usuários verem o "Valor Itens
      // (KK)" na guia Quests — 1 transação, zero leituras por personagem.
      // Falha aqui NÃO invalida a consulta local (aviso não bloqueante).
      await publishItemsValuesToOfficialList(summary);
      setStatusText("");
    } catch (err) {
      setError(String((err as Error)?.message || err));
    } finally {
      // Fecha o navegador ao FINAL da consulta — MESMO mecanismo das quests
      // (closeRubinotBrowserFromRenderer no finally do handleFetchBazaar).
      // Roda em qualquer desfecho: sucesso, erro ou parada manual.
      await closeRubinotBrowserFromRenderer("consulta-itens-finalizada");
      setIsRunning(false);
      setProgress(null);
      setStatusText("");
    }
  }

  // ── INTEGRAÇÃO QUESTS+ITENS: "Última Consulta" sempre em dia ──────────────
  // A análise de itens agora TAMBÉM roda como etapa da consulta de QUESTS
  // (manual e Auto-Bazaar), que persiste na MESMA chave local
  // (`rubinot_bazaar_items_last_query`, via saveItemsLastQuery — que dispara
  // este evento). Se este painel estiver montado quando isso acontecer, o
  // quadro "Última Consulta" recarrega daqui, sem releitura contínua.
  //
  // (O antigo encadeamento do Auto-Bazaar — evento
  // "auto-bazaar-items-run-request" disparando uma SEGUNDA consulta dos
  // mesmos personagens — foi ELIMINADO junto com o disparo no BazarPanel:
  // a etapa integrada já cobre o caso sem duplicar navegador/fetches.)
  useEffect(() => {
    // Recarrega SEMPRE do storage: quando a gravação partiu deste próprio
    // painel, o conteúdo lido é idêntico ao já em estado (inócuo); quando
    // partiu da etapa integrada das Quests, é a atualização que interessa.
    const refreshFromStorage = () => setLastQuery(loadItemsLastQuery());
    window.addEventListener(BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT, refreshFromStorage);
    return () => window.removeEventListener(BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT, refreshFromStorage);
  }, []);

  /**
   * ATUALIZAR VALORES — MESMA função/comportamento/lógica das QUESTS
   * (handleRefreshValues do BazarPanel), aplicada à lista LOCAL de itens:
   *
   *   • relê SOMENTE a listagem do Bazaar (`rubinot-bazaar-fetch`, mesma
   *     infraestrutura/fila/navegador; SEM nova análise de itens);
   *   • cruza com os personagens da última consulta usando os MESMOS
   *     helpers puros das quests (buildValueOverlay/applyValueOverlay);
   *   • atualiza os valores (bid) apenas dos leilões reencontrados;
   *     não reencontrados (encerrados) mantêm os valores originais;
   *   • persiste no próprio lastQuery local (este modo é 100% local — o
   *     análogo do overlay por versão das quests; NADA no Firestore).
   *
   * Itens/Tier/KK/RC NÃO são retocados: só o valor do personagem.
   */
  async function handleRefreshItemValues() {
    if (!isBossUser) { setError("Apenas usuários Boss podem atualizar os valores do Bazaar."); return; }
    if (!isElectron) { setError("A atualização de valores precisa ser executada no aplicativo Desktop (Electron)."); return; }
    if (isRunning || isValueRefreshing || isQuestsQueryRunning) return;
    const current = lastQuery;
    if (!current || current.results.length === 0) {
      setError("Não há consulta de itens carregada para atualizar valores.");
      return;
    }
    setError(null);
    setIsValueRefreshing(true);
    setValueRefreshStatus("Relendo a listagem do Bazaar...");
    try {
      const { ipcRenderer } = (window as any).require("electron");
      // Parada antecipada — mesma otimização das quests: a listagem é
      // ordenada por encerramento; o maior encerramento da lista local
      // (+ folga de 5 min) cobre todos os personagens que interessam.
      let maxEndTs = 0;
      current.results.forEach(result => {
        const ts = normalizeAuctionEndTimestamp(result.auctionEndTs ?? null);
        if (ts && ts > maxEndTs) maxEndTs = ts;
      });
      const response = await ipcRenderer.invoke("rubinot-bazaar-fetch", {
        browser: loadUIState(BAZAAR_BROWSER_KEY, "webkit"),
        endUntilTs: maxEndTs > 0 ? maxEndTs + 5 * 60 : 0,
        cleanProfile: false,
        speedMode: loadUIState<BazaarSpeedMode>(BAZAAR_SPEED_MODE_KEY, "moderado"),
        browserOrder: loadUIState<string[]>(BAZAAR_BROWSER_ORDER_KEY, DEFAULT_BROWSER_ORDER),
        retryBrowsers: loadUIState<string[]>(BAZAAR_RETRY_BROWSERS_KEY, []),
        retryCounts: normalizeRetryCounts(loadUIState<BazaarRetryCounts | null>(BAZAAR_RETRY_COUNTS_KEY, null)),
        autoRun: false,
        // Releitura pertence à GUIA ITENS — progresso não vaza para quests.
        progressScope: "itens",
        // "Atualizar Valores" (MESMA exceção das quests): pula SOMENTE a
        // verificação de jogadores online — bids de personagens já listados
        // são atualizáveis com qualquer quantidade de players, inclusive
        // zero. A consulta de itens normal continua respeitando o mínimo.
        valueRefresh: true,
      }) as ItemsFetchResult;
      if (!response?.ok || response?.cancelled || !Array.isArray(response.auctions)) {
        setError(response?.error || "Não foi possível reler a listagem do Bazaar. Os valores atuais foram mantidos.");
        return;
      }

      // MESMOS helpers das quests: overlay {auctionKey → novo bid} apenas
      // dos personagens reencontrados; aplicação devolve novos objetos só
      // onde houve mudança.
      const { values, matchedCount } = buildValueOverlay(current.results, response.auctions);
      const updatedResults = applyValueOverlay(current.results, values);
      const updated: BazaarItemsLastQuery = { ...current, results: updatedResults };
      saveItemsLastQuery(updated);
      setLastQuery(updated);
      setValueRefreshStatus(`Valores atualizados localmente: ${matchedCount} de ${current.results.length} leilões reencontrados.`);
    } catch (err) {
      setError(String((err as Error)?.message || err) || "Erro ao atualizar os valores do Bazaar.");
    } finally {
      await closeRubinotBrowserFromRenderer("atualizar-valores-itens-finalizado");
      setIsValueRefreshing(false);
    }
  }

  /**
   * CORREÇÃO MANUAL do "Valor Itens (KK)": grava `manualTotalKk` no
   * personagem dentro do lastQuery local (persistido). O total calculado
   * (`totalKk`) NUNCA é tocado — valor vazio/zero REMOVE a correção e o
   * personagem volta ao automático. RC/filtros/ordenação usam o efetivo.
   */
  function applyManualKk(auctionKey: string, rawValue: string) {
    if (!lastQuery) return;
    const clean = rawValue.trim();
    // Correção manual também aceita 1 casa decimal (vazio = volta ao
    // automático) — mesma regra dos demais campos de valor em kk.
    const manual = clean === "" ? null : parseDecimalKk(clean);
    if (clean !== "" && manual === null) return;
    // Mapa lateral persistente (ajuste atual): a correção sobrevive a NOVAS
    // consultas — inclusive quando uma consulta intermediária não traz o
    // personagem. Remover aqui remove também das próximas consultas.
    rememberManualTotalForAuction(auctionKey, manual && manual > 0 ? manual : null);
    const updated: BazaarItemsLastQuery = {
      ...lastQuery,
      results: lastQuery.results.map(result => {
        const key = result.id || result.url || result.name;
        if (key !== auctionKey) return result;
        return { ...result, manualTotalKk: manual && manual > 0 ? manual : null };
      }),
    };
    saveItemsLastQuery(updated);
    setLastQuery(updated);
    setKkEdit(null);
  }

  /**
   * EDIÇÃO PELO MODAL "DETALHES": salva o novo valor BASE do item na Lista
   * de Itens do SERVIDOR do personagem visualizado (MESMA fonte de preço do
   * modal Lista de Itens — nenhuma tabela paralela) e reprecifica na hora os
   * personagens DESSE servidor na última consulta (Tier +30%/nível e RC
   * derivam normalmente do novo valor). Outros servidores não mudam.
   */
  function saveDetailEdit() {
    if (!detailResult || !detailEdit) return;
    const match = detailResult.matches[detailEdit.matchIndex];
    if (!match) { setDetailEdit(null); return; }
    const valueKk = parseDecimalKk(detailEdit.value);
    if (valueKk === null) { setDetailEditError("Informe o valor em kk (maior que zero, com no máximo 1 casa decimal — ex.: 1,5)."); return; }

    const server = String(detailResult.server || "");
    const serverKey = canonicalServerKey(server);
    const nameKey = normalizeWatchedItemName(match.watchedName);
    const now = Date.now();

    // 1) Fonte oficial: a Lista de Itens DO SERVIDOR do personagem. Item já
    //    listado tem o valor atualizado (data só muda se o valor mudou);
    //    item ainda sem preço neste servidor é ADICIONADO à lista dele.
    const serverItems = getServerWatchedItems(watchedByServer, serverKey);
    const existingIndex = serverItems.findIndex(item => normalizeWatchedItemName(item.name) === nameKey);
    let nextServerItems: WatchedItem[];
    if (existingIndex >= 0) {
      nextServerItems = serverItems.map((item, index) => {
        if (index !== existingIndex) return item;
        const valueChanged = item.valueKk !== valueKk;
        return { ...item, valueKk, updatedAtMs: valueChanged ? now : item.updatedAtMs };
      });
    } else {
      nextServerItems = [
        ...serverItems,
        { id: `wi_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`, name: match.watchedName, valueKk, updatedAtMs: now },
      ];
    }
    persistServerItems(serverKey, nextServerItems);

    // 2) Reprecifica a última consulta SOMENTE para personagens deste
    //    servidor (correções manuais de KK permanecem intactas).
    if (lastQuery) {
      const repricedResults = repriceQueryResultsForServerItem(lastQuery.results, serverKey, match.watchedName, valueKk);
      const updated: BazaarItemsLastQuery = { ...lastQuery, results: repricedResults };
      saveItemsLastQuery(updated);
      setLastQuery(updated);
      // Mantém o modal aberto já com os números novos do personagem.
      const detailKey = detailResult.id || detailResult.url || detailResult.name;
      const refreshed = repricedResults.find(result => (result.id || result.url || result.name) === detailKey);
      if (refreshed) setDetailResult(refreshed);
    }
    setDetailEdit(null);
    setDetailEditError(null);
  }

  /**
   * VALOR BASE OFICIAL de um match do modal Detalhes — SEMPRE o valor
   * cadastrado na Lista de Itens do SERVIDOR do personagem (fonte única de
   * preço), nunca o Valor Total (que embute Tier × quantidade) e nunca a
   * correção manual de KK do personagem. O snapshot da consulta
   * (`match.baseValueKk`) fica de fallback apenas para o caso raro de o item
   * ter sido removido da lista depois da consulta.
   */
  function resolveDetailBaseValueKk(match: CharacterItemMatch): number {
    const listed = resolveDetailListedItem(match);
    return listed ? listed.valueKk : match.baseValueKk;
  }

  /**
   * Item da LISTA DE ITENS do servidor do personagem correspondente a um
   * match do modal Detalhes (casamento por nome normalizado). Fonte da
   * coluna "Última Atualização": `updatedAtMs` é o timestamp REAL da última
   * alteração de VALOR na lista daquele servidor (a mesma regra "data só
   * muda se o valor mudou" da edição) — nunca a data da consulta nem a de
   * inclusão do personagem. `null` = item não está mais na lista.
   */
  function resolveDetailListedItem(match: CharacterItemMatch): WatchedItem | null {
    if (!detailResult) return null;
    const serverItems = getServerWatchedItems(watchedByServer, canonicalServerKey(String(detailResult.server || "")));
    const nameKey = normalizeWatchedItemName(match.watchedName);
    return serverItems.find(item => normalizeWatchedItemName(item.name) === nameKey) || null;
  }

  /**
   * CONFIRMAR da coluna "Atualizar" do modal Detalhes — padrão único dos
   * modais "Ver": aplica o valor BASE oficial do item (o da Lista de Itens
   * do servidor; jamais o Valor Total ou a correção manual) no escopo
   * escolhido, pelo núcleo único applyOfficialWatchedItemUpdate. Os estados
   * do painel se realinham pelos eventos que o núcleo dispara (lista →
   * BAZAAR_WATCHED_ITEMS_UPDATED_EVENT; última consulta →
   * BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT); somente o personagem ABERTO no
   * modal é recarregado aqui para refletir sem fechar/reabrir.
   */
  /**
   * NÚCLEO ÚNICO da gravação de UMA linha (86ª): reutilizado pelos botões
   * individuais "Todos"/"Servidor" E pela atualização EM LOTE do modal
   * Detalhes — mesma identificação do item (watchedName), mesmo valor BASE
   * oficial (resolveDetailBaseValueKk: lista do servidor > snapshot) e o
   * mesmo applyOfficialWatchedItemUpdate. O lote é literalmente a execução
   * deste núcleo item a item — zero lógica paralela.
   */
  function runDetailOfficialUpdate(detail: BazaarItemsCharacterResult, matchIndex: number, scope: "all" | "server") {
    const match = detail.matches[matchIndex];
    if (!match) {
      return { ok: false as const, error: "Item inexistente.", changedServers: [] as string[], addedServers: [] as string[] };
    }
    return applyOfficialWatchedItemUpdate({
      scope,
      server: detail.server,
      itemName: match.watchedName,
      valueKk: resolveDetailBaseValueKk(match),
      serverUniverse: SERVER_OPTIONS,
    });
  }
  /**
   * Personagem ABERTO no modal: recarrega os números dele da última consulta
   * reprecificada (os demais estados do painel se realinham pelos eventos do
   * núcleo). Compartilhado pelo individual e pelo lote (86ª).
   */
  function refreshOpenDetailResult(detail: BazaarItemsCharacterResult) {
    const stored = loadItemsLastQuery();
    if (!stored) return;
    const detailKey = detail.id || detail.url || detail.name;
    const refreshed = stored.results.find(r => (r.id || r.url || r.name) === detailKey);
    if (refreshed) setDetailResult(refreshed);
  }
  function confirmDetailOfficialUpdate() {
    const pending = detailApply;
    // Dupla checagem de autorização (além de a guia ser exclusiva do Boss).
    if (!pending || !detailResult || !isBossUser || detailApplyBusy) return;
    const match = detailResult.matches[pending.matchIndex];
    if (!match) { setDetailApply(null); return; }
    setDetailApplyBusy(true);
    let done: { matchIndex: number; ok: boolean; message: string };
    try {
      // MESMO núcleo de antes, agora compartilhado com o lote (86ª) —
      // comportamento e mensagens desta linha permanecem idênticos.
      const result = runDetailOfficialUpdate(detailResult, pending.matchIndex, pending.scope);
      const touched = result.changedServers.length + result.addedServers.length;
      const message = !result.ok
        ? (result.error || "Falha ao atualizar a Lista de Itens.")
        : touched === 0
          ? "Já atualizado"
          : pending.scope === "all"
            ? `${touched} servidor(es)`
            : `${detailResult.server} atualizado`;
      done = { matchIndex: pending.matchIndex, ok: result.ok, message };
      // Personagem aberto no modal: reflete os números novos na hora (os
      // demais estados recarregam pelos eventos do núcleo).
      if (result.ok && touched > 0) refreshOpenDetailResult(detailResult);
    } catch (error) {
      done = { matchIndex: pending.matchIndex, ok: false, message: String((error as Error)?.message || "Falha ao atualizar a Lista de Itens.") };
    }
    setDetailApplyBusy(false);
    setDetailApply(null);
    setDetailApplyDone(done);
    if (detailApplyTimerRef.current !== null) window.clearTimeout(detailApplyTimerRef.current);
    detailApplyTimerRef.current = window.setTimeout(() => {
      setDetailApplyDone(null);
      detailApplyTimerRef.current = null;
    }, 2500);
  }

  /**
   * EXECUÇÃO DO LOTE do modal Detalhes (86ª): roda o MESMO núcleo dos
   * botões individuais (runDetailOfficialUpdate) para CADA item encontrado
   * no personagem aberto, no escopo confirmado. Somente os itens deste
   * personagem entram; itens sem valor base válido são pulados; a
   * idempotência do núcleo vale item a item ("já atualizado" não regrava).
   * Feedback agregado: atualizados / já atualizados / sem base / falhas.
   */
  function confirmDetailBulkUpdate() {
    const scope = detailBulkConfirm;
    const detail = detailResult;
    // Dupla checagem de autorização (além de a guia ser exclusiva do Boss).
    if (!scope || !detail || !isBossUser || detailApplyBusy) return;
    setDetailApplyBusy(true);
    let doneMsg: { ok: boolean; message: string };
    let touchedAny = false;
    try {
      let updated = 0, already = 0, skipped = 0, failed = 0;
      let firstError = "";
      detail.matches.forEach((match, matchIndex) => {
        // Sem valor base válido (>= 0,1kk) não há o que gravar — o item é
        // ignorado, não falha (mesma regra do lote do Painel Bazaar).
        if (resolveDetailBaseValueKk(match) < 0.1) { skipped += 1; return; }
        const result = runDetailOfficialUpdate(detail, matchIndex, scope);
        if (!result.ok) { failed += 1; if (!firstError) firstError = String(result.error || ""); return; }
        if (result.changedServers.length + result.addedServers.length > 0) { updated += 1; touchedAny = true; }
        else already += 1; // idempotência do núcleo: valor vigente não regrava
      });
      const parts: string[] = [];
      if (updated > 0) parts.push(`${updated} atualizado(s)`);
      if (already > 0) parts.push(`${already} já atualizado(s)`);
      if (skipped > 0) parts.push(`${skipped} sem valor base`);
      if (failed > 0) parts.push(`${failed} falha(s)${firstError ? `: ${firstError}` : ""}`);
      const where = scope === "all" ? "todos os servidores" : `somente ${detail.server}`;
      doneMsg = {
        ok: failed === 0,
        message: parts.length > 0 ? `${parts.join(" · ")} (${where}).` : "Nada a atualizar.",
      };
    } catch (error) {
      doneMsg = { ok: false, message: String((error as Error)?.message || "Falha ao atualizar a Lista de Itens.") };
    }
    // Personagem aberto no modal: UMA recarga ao final (mesma rotina do
    // individual) — só quando algo realmente mudou.
    if (touchedAny) refreshOpenDetailResult(detail);
    setDetailApplyBusy(false);
    setDetailBulkConfirm(null);
    setDetailBulkDone(doneMsg);
    if (detailBulkTimerRef.current !== null) window.clearTimeout(detailBulkTimerRef.current);
    detailBulkTimerRef.current = window.setTimeout(() => { setDetailBulkDone(null); detailBulkTimerRef.current = null; }, 5000);
  }

  /**
   * NÚCLEO da propagação global — COMPARTILHADO pelo modal "Detalhes" e pelo
   * modal "Lista de Itens" (uma única implementação): aplica `valueKk` ao
   * item em TODAS as listas de servidores — atualizando onde existe e
   * CRIANDO onde não existe (valor propagado como valor inicial; universo =
   * SERVER_OPTIONS ∪ servidores já no mapa, mesma regra do "Adicionar
   * Item"). O helper puro só grava onde mudou, e reprecifica a última
   * consulta SÓ nos servidores tocados, preservando correções manuais de KK
   * e a parcela de Ouro.
   */
  function propagateItemValueGlobally(watchedName: string, valueKk: number): { changedServers: string[]; addedServers: string[] } {
    const now = Date.now();
    const { map, changedServers, addedServers } = propagateWatchedItemValueToAllServers(watchedByServer, watchedName, valueKk, now, SERVER_OPTIONS);
    if (changedServers.length > 0 || addedServers.length > 0) {
      // Uma única gravação do mapa completo (mesma chave/formato de sempre).
      persistAllServerItems(map);
      if (lastQuery) {
        let repriced = lastQuery.results;
        // Servidores recém-criados também entram: se a última consulta tiver
        // personagens deles com o item, os totais passam a usar o valor novo
        // (sem match na consulta, o reprice é um no-op seguro).
        for (const server of [...changedServers, ...addedServers]) {
          repriced = repriceQueryResultsForServerItem(repriced, server, watchedName, valueKk);
        }
        const updated: BazaarItemsLastQuery = { ...lastQuery, results: repriced };
        saveItemsLastQuery(updated);
        setLastQuery(updated);
        // Se o modal Detalhes estiver aberto, mantém os números atualizados.
        if (detailResult) {
          const detailKey = detailResult.id || detailResult.url || detailResult.name;
          const refreshed = repriced.find(result => (result.id || result.url || result.name) === detailKey);
          if (refreshed) setDetailResult(refreshed);
        }
      }
    }
    return { changedServers, addedServers };
  }

  /**
   * BOTÃO "ATUALIZAR" (quadro Última Consulta) — recalcula TODOS os
   * personagens da última consulta com os preços ATUAIS das Listas de Itens.
   * 100% local e SOMENTE no clique (nenhuma atualização automática contínua):
   *   • NÃO executa o script de consulta do Bazaar — só reprocessa os dados
   *     já obtidos (matches/tier/quantidade/ouro intactos);
   *   • preço aplicado = o do servidor de CADA personagem (nunca fallback);
   *   • KK/RC/Potencial e demais campos derivados atualizam sozinhos: todos
   *     partem de totalKk/effectiveTotalKk, recalculados aqui;
   *   • correções manuais (`manualTotalKk`) preservadas — prioridade de
   *     exibição continua com a regra existente;
   *   • nada mudou ⇒ nenhuma persistência (o helper devolve a MESMA
   *     referência); zero Firestore em qualquer caso.
   */
  function handleRepriceFromLists() {
    if (!lastQuery || lastQuery.results.length === 0) {
      setError("Não há consulta de itens carregada para atualizar.");
      return;
    }
    setError(null);
    const { results: repriced, changedCount } = repriceAllQueryResults(lastQuery.results, watchedByServer);
    if (changedCount > 0) {
      const updated: BazaarItemsLastQuery = { ...lastQuery, results: repriced };
      saveItemsLastQuery(updated);
      setLastQuery(updated);
      // Modal Detalhes aberto: reflete os números novos sem fechar/reabrir.
      if (detailResult) {
        const detailKey = detailResult.id || detailResult.url || detailResult.name;
        const refreshed = repriced.find(result => (result.id || result.url || result.name) === detailKey);
        if (refreshed) setDetailResult(refreshed);
      }
    }
    setRepriceFeedback(changedCount > 0
      ? `${changedCount} personagem(ns) recalculado(s) com os preços atuais.`
      : "Todos os personagens já estavam com os preços atuais.");
    if (repriceFeedbackTimerRef.current !== null) window.clearTimeout(repriceFeedbackTimerRef.current);
    repriceFeedbackTimerRef.current = window.setTimeout(() => {
      setRepriceFeedback(null);
      repriceFeedbackTimerRef.current = null;
    }, 3000);
  }

  /**
   * "COMPRADO" — monta o prefill com os dados JÁ OBTIDOS na consulta (zero
   * fetch/leitura extra) e pede ao App para abrir o CharacterModal COMPLETO:
   *  • quests REAIS do payload da consulta (soulwarCompleted/sanguineCompleted);
   *  • snapshot dos itens (matches/ouro/correção manual) associado ao
   *    personagem ao salvar (`bazaarItems`) — o Boss os revê depois em
   *    Meus Personagens → Disponíveis → Itens → Ver, sem nova consulta.
   *
   * 71ª: a função passou a devolver SOMENTE o snapshot (CharacterBazaarItems-
   * Snapshot); a confirmação é INLINE (BazaarInlinePurchaseForm, o mesmo da
   * guia de quests) e a inclusão vai DIRETO para Meus Personagens — o
   * CharacterModal não abre mais neste fluxo. O snapshot também alimenta o
   * desconto "Descontar valor dos itens" (kk efetivo × cotação do servidor).
   *
   * AJUSTES LOCAIS DO MODAL DETALHES (correção da auditoria): quando o
   * personagem tem ajustes locais de Total (kk) por linha
   * (detailTotalsByChar — a MESMA chave de personagem desta função), o
   * snapshot importa os valores EFETIVOS (ajustado > calculado) e o total
   * recalculado EXATAMENTE como o rodapé do modal (soma dos efetivos +
   * Ouro, 1 casa); a correção manual deixa de valer nesse caso (mesma
   * precedência do modal). `baseValueKk`/`unitValueKk` permanecem oficiais
   * — o ajuste é do TOTAL da linha e nunca contamina o valor base. Sem
   * ajustes, comportamento idêntico ao anterior.
   */
  function buildResultPurchaseItems(result: BazaarItemsCharacterResult): CharacterBazaarItemsSnapshot {
    const auctionKey = result.id || result.url || result.name;
    const charOverrides: Record<string, number> = detailTotalsByChar[auctionKey] || {};
    const hasLocalTotals = Object.keys(charOverrides).length > 0;
    const matches = result.matches.map((match, index) => {
      const override = charOverrides[detailTotalKeyAt(result.matches, index)];
      return { ...match, ...(override !== undefined ? { totalKk: override } : {}) };
    });
    const adjustedTotalKk = Math.round((matches.reduce((acc, m) => acc + Number(m.totalKk || 0), 0) + Number(result.goldKk || 0)) * 10) / 10;
    return {
      server: result.server,
      totalKk: hasLocalTotals ? adjustedTotalKk : result.totalKk,
      ...(typeof result.goldKk === "number" && result.goldKk > 0 ? { goldKk: result.goldKk } : {}),
      manualTotalKk: !hasLocalTotals && typeof result.manualTotalKk === "number" && result.manualTotalKk > 0 ? result.manualTotalKk : null,
      matches,
      capturedAtMs: Date.now(),
    };
  }

  /**
   * "ATUALIZAR P/ TODOS OS SERVIDORES" no modal LISTA DE ITENS — mesma
   * lógica do Detalhes (propagateItemValueGlobally), com confirmação inline
   * na própria linha do item. Usa o valor ATUAL configurado no item.
   */
  function applyListGlobalValue(item: WatchedItem) {
    const { changedServers, addedServers } = propagateItemValueGlobally(item.name, item.valueKk);
    setListApply(null);
    setListApplyDone({ itemId: item.id, count: changedServers.length + addedServers.length });
    if (listApplyTimerRef.current !== null) window.clearTimeout(listApplyTimerRef.current);
    listApplyTimerRef.current = window.setTimeout(() => {
      setListApplyDone(null);
      listApplyTimerRef.current = null;
    }, 2500);
  }

  // ── Derivados de exibição ──────────────────────────────────────────────────
  const filteredItems = itemsSearch.trim()
    ? watchedItems.filter(item => normalizeWatchedItemName(item.name).includes(normalizeWatchedItemName(itemsSearch)))
    : watchedItems;

  const results = lastQuery?.results || [];

  // ── "Pesquisar Item" — filtro LOCAL sobre os resultados já obtidos ────────
  // Derivado puro: filtra a lista em memória a cada digitação, sem nova
  // consulta ao Bazaar, sem Firestore e sem tocar nos dados persistidos
  // (lastQuery permanece intacto). Pesquisa parcial e sem distinção de
  // caixa/acentos — mesma normalização do casamento de itens
  // (normalizeWatchedItemName). Compara com o nome ENCONTRADO no personagem
  // (foundName, ex.: "Falcon Coif [Tier 3]") e com o nome monitorado
  // (watchedName) — qualquer um dos dois casa.
  const resultsSearchTerm = normalizeWatchedItemName(resultsSearch);
  const visibleResults = resultsSearchTerm
    ? results.filter(result => (result.matches || []).some(match =>
        normalizeWatchedItemName(match.foundName).includes(resultsSearchTerm)
        || normalizeWatchedItemName(match.watchedName).includes(resultsSearchTerm)))
    : results;

  // ── Filtros de coluna + ordenação — MESMA lógica de filteredAuctions das
  // QUESTS, adaptada às colunas desta tabela. Composta SOBRE o "Pesquisar
  // Item" (visibleResults): os dois convivem, como múltiplos filtros nas
  // quests. Derivado puro — resultados originais/persistidos intactos.
  const serverOptions = useMemo(() => {
    const set = new Set<string>();
    results.forEach(result => { if (result.server) set.add(result.server); });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [results]);

  const filteredResults = useMemo(() => {
    const tableEndLimit = tableFilters.endUntil ? parseDateTimeLocalWithOffset(tableFilters.endUntil, timezoneOffsetMinutes) : 0;
    const filtered = visibleResults.filter(result => {
      // "Ocultar encerrados" — MESMA regra das quests (carência de 5 min).
      if (hideEndedResults && !isAuctionVisibleWithEndedGrace(result, currentUnixTs)) return false;
      if (tableFilters.name.trim() && !result.name.toLowerCase().includes(tableFilters.name.trim().toLowerCase())) return false;
      if (tableFilters.servers.length > 0 && !tableFilters.servers.includes(result.server)) return false;
      const bid = Number(result.bid || 0);
      if (tableFilters.bidValue !== null) {
        if (tableFilters.bidOperator === "gte" && bid < tableFilters.bidValue) return false;
        if (tableFilters.bidOperator === "lte" && bid > tableFilters.bidValue) return false;
      }
      // Filtros de KK/RC usam o MESMO valor exibido na coluna: ajustes
      // locais do modal "Ver" (quando houver) > correção manual > calculado.
      const kk = rowDisplayTotalsInfo(result).kk;
      if (tableFilters.kkValue !== null) {
        if (tableFilters.kkOperator === "gte" && kk < tableFilters.kkValue) return false;
        if (tableFilters.kkOperator === "lte" && kk > tableFilters.kkValue) return false;
      }
      // Cotação do SERVIDOR deste personagem (0 = não configurada) — cada
      // servidor usa exclusivamente a própria taxa de conversão.
      const rowRate = rateFor(result.server);
      if (tableFilters.rcValue !== null) {
        // RC depende da cotação do SERVIDOR — sem cotação não há valor de
        // RC exibido (coluna mostra "—"), então o filtro não elimina nada.
        if (rowRate > 0) {
          const rc = computeItemRC(rowRate, kk);
          if (tableFilters.rcOperator === "gte" && rc < tableFilters.rcValue) return false;
          if (tableFilters.rcOperator === "lte" && rc > tableFilters.rcValue) return false;
        }
      }
      if (tableFilters.potentialValue !== null) {
        // POTENCIAL: compara o PERCENTUAL numérico REAL (potentialPercent —
        // o MESMO número da célula e da ordenação), nunca o texto/cor.
        // Linha sem percentual ("—": sem cotação ou sem valor do personagem)
        // é eliminada quando o filtro está ativo — não há número honesto
        // para comparar (mesmo racional do RC, que não inventa valor).
        const pct = potentialPercent(result, rowRate, rowDisplayTotalsInfo(result).kk);
        if (pct === null) return false;
        if (tableFilters.potentialOperator === "gte" && pct < tableFilters.potentialValue) return false;
        if (tableFilters.potentialOperator === "lte" && pct > tableFilters.potentialValue) return false;
      }
      if (tableFilters.onlyMyInterests) {
        const auctionKey = result.id || result.url || result.name;
        if (!isItemsInterestMarked(itemInterests, { id: auctionKey, name: result.name, server: result.server })) return false;
      }
      const auctionEndTs = normalizeAuctionEndTimestamp(result.auctionEndTs ?? null);
      if (tableEndLimit > 0 && auctionEndTs && auctionEndTs > tableEndLimit) return false;
      return true;
    });

    // ORDENAÇÃO — até 2 critérios simultâneos (sortStack): o índice 0 é o
    // critério PRINCIPAL; o índice 1 só desempata quando o principal empata.
    // Cada critério compara EXATAMENTE como antes (strings por localeCompare
    // pt-BR, números por subtração, "Encerra" pelo timestamp normalizado,
    // Potencial pelo percentual numérico real com sentinela finita, KK/RC
    // pelo valor efetivo) — apenas a composição em cascata é nova.
    const sorted = [...filtered];
    const endTsOf = (r: BazaarItemsCharacterResult) => normalizeAuctionEndTimestamp(r.auctionEndTs ?? null) || 0;
    const compareBy = (entry: ItemsSortEntry, a: BazaarItemsCharacterResult, b: BazaarItemsCharacterResult): number => {
      // Lógica ESPECIAL de "Encerra" preservada: timestamp normalizado
      // (s/ms) — mesma normalização de sempre, agora como um dos critérios.
      if (entry.key === "auctionEndTs") {
        const endCmp = endTsOf(a) - endTsOf(b);
        return entry.dir === "asc" ? endCmp : -endCmp;
      }
      let av: string | number;
      let bv: string | number;
      if (entry.key === "rc") {
        // Cada linha converte com a cotação do PRÓPRIO servidor (sem
        // cotação = 0 — fica no fundo, como quando não havia taxa).
        const rateA = rateFor(a.server);
        const rateB = rateFor(b.server);
        av = rateA > 0 ? computeItemRC(rateA, rowDisplayTotalsInfo(a).kk) : 0;
        bv = rateB > 0 ? computeItemRC(rateB, rowDisplayTotalsInfo(b).kk) : 0;
      } else if (entry.key === "potential") {
        // Ordena pelo VALOR NUMÉRICO real do percentual, nunca pela cor.
        // Sem percentual (cotação/valor ausente), empata no fundo:
        // sentinela finita — evita o NaN de (-Inf) − (-Inf) no comparador.
        av = potentialPercent(a, rateFor(a.server), rowDisplayTotalsInfo(a).kk) ?? -1e15;
        bv = potentialPercent(b, rateFor(b.server), rowDisplayTotalsInfo(b).kk) ?? -1e15;
      } else if (entry.key === "totalKk") {
        // Ordena pelo MESMO valor exibido (ajustes locais do "Ver" incluídos).
        av = rowDisplayTotalsInfo(a).kk;
        bv = rowDisplayTotalsInfo(b).kk;
      } else {
        av = a[entry.key] ?? 0;
        bv = b[entry.key] ?? 0;
      }
      let cmp = 0;
      if (typeof av === "string" || typeof bv === "string") {
        cmp = String(av).localeCompare(String(bv), "pt-BR");
      } else {
        cmp = Number(av || 0) - Number(bv || 0);
      }
      return entry.dir === "asc" ? cmp : -cmp;
    };
    if (sortStack.length > 0) {
      sorted.sort((a, b) => {
        for (const entry of sortStack) {
          const cmp = compareBy(entry, a, b);
          if (cmp !== 0) return cmp;
        }
        return 0;
      });
    }
    return sorted;
    // detailTotalsByChar: ajustes locais do modal "Ver" entram no valor
    // exibido/filtrado/ordenado das colunas KK/RC — editar no modal reflete
    // na tabela imediatamente.
  }, [visibleResults, tableFilters, sortStack, coinRates, itemInterests, timezoneOffsetMinutes, hideEndedResults, currentUnixTs, detailTotalsByChar]);

  const hasActiveTableFilters = !!(
    tableFilters.name.trim() ||
    tableFilters.servers.length > 0 ||
    tableFilters.bidValue !== null ||
    tableFilters.kkValue !== null ||
    tableFilters.rcValue !== null ||
    tableFilters.potentialValue !== null ||
    !!tableFilters.endUntil ||
    tableFilters.onlyMyInterests
  );

  /** Cabeçalho ordenável — mesmo componente/visual/comportamento do
   *  SortHeader das quests: a seta âmbar indica APENAS a coluna ativa (o
   *  único critério de ordenação). "Encerra" é só o padrão inicial — clicar
   *  em outra coluna transfere a ordenação exclusivamente para ela.
   *  TODOS os títulos são CENTRALIZADOS (inclusive "Personagem" — regra
   *  atualizada: só o CONTEÚDO das linhas dessa coluna fica à esquerda).
   *  `title` permite tooltip explicativo (ex.: Potencial). */
  function SortHeader({ label, column, title }: { label: string; column: ItemsSortKey; title?: string }) {
    const entryIndex = sortStack.findIndex(entry => entry.key === column);
    const entry = entryIndex >= 0 ? sortStack[entryIndex] : null;
    // PRIORIDADE VISÍVEL quando há 2 critérios ativos: "1" = principal,
    // "2" = desempate (mesma convenção do sortStack do CharTable). Seta
    // âmbar direcional (↑ asc / ↓ desc) na coluna ativa; ícone neutro
    // apagado nas demais — padrão visual do painel preservado.
    const priorityBadge = entry && sortStack.length > 1 ? String(entryIndex + 1) : null;
    const sortHint = entry
      ? `Ordenando ${entryIndex === 0 ? "1º critério" : "2º critério (desempate)"} (${entry.dir === "asc" ? "crescente" : "decrescente"}) — clique para ${entry.dir === "asc" ? "inverter" : "remover"}`
      : "Clique para ordenar por esta coluna (até 2 colunas simultâneas)";
    return (
      <th
        className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle cursor-pointer select-none`}
        onClick={() => toggleSort(column)}
        title={title ? `${title}\n\n${sortHint}` : sortHint}
      >
        <span className="inline-flex w-full items-center justify-center gap-1 leading-none">
          {label}
          {entry ? (
            <span className="inline-flex items-center gap-0.5 flex-shrink-0">
              {entry.dir === "asc"
                ? <ArrowUp size={10} className="text-amber-400" />
                : <ArrowDown size={10} className="text-amber-400" />}
              {priorityBadge && (
                <span className="text-[8px] font-bold text-amber-400/80 tabular-nums min-w-[8px] text-center leading-none" aria-label={`Prioridade ${priorityBadge}`}>{priorityBadge}</span>
              )}
            </span>
          ) : (
            <ArrowDownUp size={10} className="text-slate-600" />
          )}
        </span>
      </th>
    );
  }

  // ── Botões de ação do painel — canto superior DIREITO do cabeçalho ────────
  // Injetados via portal no cartão reservado pelo BazarPanel FORA do quadro
  // do título (mesma linha, espelho do seletor de painéis à esquerda).
  // Ordem exigida: "Consultar Bazaar" e depois "Lista de Itens". A lógica é
  // a MESMA de antes — apenas o encaixe mudou. Sem o contêiner (ex.:
  // montagem isolada), os botões caem no quadro "Última Consulta" — nunca
  // somem.
  const titleActions = (
    <>
      {/* ORDEM: Lista de Itens → Consultar Bazaar — o MESMO arranjo do
          cabeçalho das QUESTS ("Filtros Consulta" → "Consultar Bazaar"):
          botão secundário em contorno primeiro e a ação principal em
          gradiente por último. As CORES seguem o padrão dos botões
          equivalentes das Quests (contorno âmbar / gradiente âmbar com
          texto preto); tamanho, função e handlers inalterados. */}
      <button
        type="button"
        onClick={() => { setIsItemsModalOpen(true); setImportFeedback(null); setScopePicker(null); cancelInlineEdit(); }}
        className="inline-flex h-7 items-center gap-1 px-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-300 text-[10px] font-black transition-all cursor-pointer hover:bg-amber-500/20"
        title="Itens monitorados na consulta: nome e valor base em kk, por servidor"
      >
        <ListChecks size={12} /> Lista de Itens ({totalWatchedCount})
      </button>
      {isElectron && (isRunning ? (
        // "Parar" segue o padrão de cor do equivalente das QUESTS
        // ("Concluir agora"): tom ÂMBAR — a ação encerra mais cedo mantendo
        // os resultados já analisados; nada é apagado.
        <button
          type="button"
          onClick={() => void requestStop()}
          className="inline-flex h-7 items-center gap-1 px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 text-[10px] font-black transition-all cursor-pointer hover:bg-amber-500/20 hover:border-amber-400/60"
          title="Encerra a consulta após o personagem atual. Os resultados já analisados são mantidos."
        >
          <Square size={11} /> Parar
        </button>
      ) : (
        <button
          type="button"
          onClick={requestItemsQuery}
          // Bloqueado em tempo real enquanto a consulta de QUESTS roda —
          // o navegador é um só; nenhuma consulta simultânea.
          disabled={!!isQuestsQueryRunning}
          title={isQuestsQueryRunning ? "Consulta de Quests em andamento — aguarde a finalização." : undefined}
          className="inline-flex h-7 items-center gap-1 px-2.5 rounded-lg bg-gradient-to-r from-amber-700/80 to-amber-600/80 hover:from-amber-600 hover:to-amber-500 border border-amber-500/40 text-black text-[10px] font-black transition-all cursor-pointer shadow-md shadow-amber-900/15 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RefreshCw size={12} /> Consultar Bazaar
        </button>
      ))}
    </>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
      {/* Botões nas AÇÕES DO CABEÇALHO (canto superior direito, fora do
          quadro do título) — portal para o contêiner do BazarPanel. */}
      {titleActionsHost && createPortal(titleActions, titleActionsHost)}

      {/* SELEÇÃO MÚLTIPLA (ajuste atual): barra flutuante enquanto há
          personagens acumulados por Ctrl + clique direito — contagem,
          "Copiar" (finaliza/recopia o texto completo) e "Limpar". Como o
          contêiner da guia fica display:none fora do modo itens, a barra
          só aparece com a guia visível. */}
      {descSelection.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-xl border border-sky-500/40 bg-slate-900/95 px-3 py-2 shadow-xl shadow-black/50 backdrop-blur-md">
          <span className="text-[10px] font-black uppercase tracking-wide text-sky-300" title="Personagens acumulados por Ctrl + clique direito, na ordem de seleção — o texto completo já está na área de transferência a cada adição.">
            Seleção: {descSelection.length} {descSelection.length === 1 ? "personagem" : "personagens"}
          </span>
          <button type="button" onClick={copyDescSelectionAll} title="Copiar o texto completo da seleção (todas as descrições, na ordem, separadas por linha em branco)." className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black transition-colors cursor-pointer ${descBarCopied ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300" : "border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"}`}>
            {descBarCopied ? <><Check size={11} /> Copiado!</> : <><Copy size={11} /> Copiar</>}
          </button>
          <button type="button" onClick={() => { setDescSelection([]); setDescBarCopied(false); }} title="Limpar a seleção acumulada (não mexe na área de transferência)." className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[10px] font-black text-slate-300 transition-colors hover:bg-white/10 cursor-pointer">
            <X size={11} /> Limpar
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle size={15} /> {error}
        </div>
      )}

      {/* ── Chips "leilão encerrando" — MESMO visual/comportamento do painel
          de quests (sem "Abrir todos"/"Bidar todos", exclusivos das quests).
          Clique = abre o link com o MESMO registro compartilhado. */}
      {visibleItemsNotifications.length > 0 && (
        <div className="space-y-1">
          {visibleItemsNotifications.map(notification => {
            const notifAuctionKey = notification.auctionId || "";
            const notifLinkState = notifAuctionKey && getLinkState ? getLinkState(notifAuctionKey) : "open";
            return (
              <button
                key={notification.id}
                type="button"
                onClick={() => {
                  if (!notification.url) return;
                  if (openLink && notifAuctionKey) openLink(notifAuctionKey, notification.url);
                  else openExternalUrl(notification.url);
                }}
                onContextMenu={event => handleAuctionLinkContextMenu(event, `notif_${notification.id}`, notification.url || "")}
                className="w-full rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-left text-[11px] leading-tight text-amber-200 flex items-center justify-between gap-2 hover:bg-amber-500/20 transition-colors cursor-pointer"
                title={`${notifLinkState === "open" ? "Abrir personagem no Bazaar" : "Link já aberto neste dispositivo"}. Clique direito: copiar a URL do personagem (não abre).`}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <AlertTriangle size={12} className="flex-shrink-0" />
                  <strong className="truncate">{notification.title}</strong>
                  <span className="truncate text-amber-200/80">{notification.body}</span>
                </span>
                <span className="inline-flex flex-shrink-0 items-center gap-1">
                  {notifLinkState !== "open" && (
                    <span
                      className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 text-[8px] font-black uppercase tracking-wide ${
                        notifLinkState === "last"
                          ? "border-amber-400/45 bg-amber-500/15 text-amber-200"
                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      }`}
                    >
                      <Check size={9} strokeWidth={3} />{notifLinkState === "last" ? "Último aberto" : "Aberto"}
                    </span>
                  )}
                  <span className={`text-[9px] font-black underline ${linkCopyFeedback?.key === `notif_${notification.id}` ? (linkCopyFeedback.ok ? "text-emerald-300" : "text-red-300") : ""}`}>{linkCopyFeedback?.key === `notif_${notification.id}` ? (linkCopyFeedback.ok ? "Copiado!" : "Falhou") : "Abrir"}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* ── Quadro "Última Consulta" do modo itens ───────────────────────────
          MESMA estrutura do quadro equivalente da guia QUESTS: coluna
          ESQUERDA com o título, os parâmetros e o resumo da execução;
          COLUNA DE AÇÕES à direita com os botões em linhas horizontais —
          1ª linha com as ações gerais e, abaixo, a SEÇÃO BOSS destacada com
          as ações exclusivas do cargo. Botões, handlers e condições são
          exatamente os mesmos de antes — apenas posição e cores foram
          alinhadas aos equivalentes das Quests. */}
      <div className="rounded-lg border border-fuchsia-500/25 bg-[var(--th-n-base)]/85 px-3 py-1.5 text-[11px] text-slate-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
        <div className="flex flex-col gap-1.5 lg:flex-row lg:items-start lg:justify-between lg:gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 font-black text-fuchsia-300 uppercase tracking-wide">
                <Sparkles size={12} /> Última consulta
              </div>
            </div>

            {/* Parâmetros da consulta, direto no quadro (sem "Filtros Consulta") */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label className="inline-flex items-center gap-1 text-[10px]">
                <span className="font-bold text-slate-300">Encerra até</span>
                <input
                  type="datetime-local"
                  value={endUntil}
                  onChange={event => setEndUntil(event.target.value)}
                  disabled={isRunning}
                  title={`Somente personagens cujo leilão encerra até este momento serão analisados (${formatTimeZoneOffset(timezoneOffsetMinutes)}). O filtro é aplicado ANTES da análise individual.`}
                  className="h-7 rounded-md border border-[var(--th-line)]/70 bg-black/35 px-1.5 text-[10px] text-white outline-none focus:border-fuchsia-600/60 disabled:opacity-50"
                />
              </label>

              {/* COTAÇÃO DO RC — agora POR SERVIDOR (a RC vale diferente em
                  cada servidor): a taxa fixa única deixou de existir. As
                  cotações são configuradas no modal "Lista de Itens" (campo
                  por servidor) ou no modal "Ver" de um personagem — este
                  chip apenas informa e leva até lá. */}
              <button
                type="button"
                onClick={() => setIsItemsModalOpen(true)}
                title={`Cotação do Rubini Coin POR SERVIDOR (quantos k equivalem a 1000 RC em cada servidor). Configure na Lista de Itens — cada personagem converte com a taxa do próprio servidor. Configuradas: ${Object.keys(coinRates).length} de ${SERVER_OPTIONS.length} servidores.`}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
              >
                <Coins size={11} className="text-amber-300" />
                Coin (k): por servidor
                <span className="font-mono text-[9px] text-amber-200/80">({Object.keys(coinRates).length}/{SERVER_OPTIONS.length})</span>
              </button>

              {/* ── Pesquisar Item — filtro LOCAL da lista de personagens ─────
                  Filtra dinamicamente sobre os resultados JÁ obtidos (pesquisa
                  parcial, sem distinção de caixa/acentos). Nunca dispara nova
                  consulta nem altera os dados persistidos; campo vazio = todos
                  os personagens de volta. */}
              <label className="relative inline-flex items-center gap-1 text-[10px]" title="Filtra os personagens da última consulta: somente quem possui o item pesquisado entre os itens encontrados. Pesquisa local — não refaz a consulta.">
                <Search size={11} className="absolute left-1.5 text-slate-500 pointer-events-none" />
                <input
                  type="text"
                  value={resultsSearch}
                  onChange={event => setResultsSearch(event.target.value)}
                  placeholder="Pesquisar item..."
                  className="h-7 w-40 rounded-md border border-[var(--th-line)]/70 bg-black/35 pl-6 pr-6 text-[10px] text-white outline-none focus:border-fuchsia-600/60 placeholder:text-slate-600"
                />
                {resultsSearch && (
                  <button
                    type="button"
                    onClick={() => setResultsSearch("")}
                    className="absolute right-1 p-0.5 rounded text-slate-500 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    title="Limpar pesquisa"
                  >
                    <X size={11} />
                  </button>
                )}
              </label>
              {resultsSearchTerm && (
                <span className="text-[9px] font-bold text-fuchsia-300">
                  {visibleResults.length} de {results.length} {results.length === 1 ? "personagem" : "personagens"}
                </span>
              )}

              {/* Seção "Notificar" — MESMO controle da guia de quests
                  (antecedência da notificação de encerramento + "Repetir
                  Alerta"); configuração ÚNICA compartilhada entre as guias
                  (0 = desativado). Os alertas desta guia usam os leilões com
                  "Tenho Interesse" da última consulta local. */}
              {typeof notifyBeforeMinutes === "number" && onApplyNotifyMinutes && (
                <BazaarNotifySettingsControl appliedMinutes={notifyBeforeMinutes} onApplyMinutes={onApplyNotifyMinutes} />
              )}
            </div>

            {/* Resumo da última execução (persistido localmente) */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] leading-tight">
              {lastQuery ? (
                <>
                  <span>Concluída: <span className="font-mono text-slate-200">{formatDateTimeWithOffset(lastQuery.completedAtMs, timezoneOffsetMinutes)}</span></span>
                  <span>Duração: <span className="font-mono text-slate-200">{formatDuration(lastQuery.durationMs)}</span></span>
                  <span>Listados: <span className="font-mono text-slate-200">{lastQuery.listedCount}</span></span>
                  <span>Elegíveis (data): <span className="font-mono text-slate-200">{lastQuery.eligibleCount}</span></span>
                  <span>Analisados: <span className="font-mono text-slate-200">{lastQuery.analyzedCount}</span></span>
                  <span>Com itens: <span className="font-mono text-fuchsia-200">{lastQuery.results.length}</span></span>
                  {lastQuery.failedCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border border-rose-500/40 bg-rose-500/10 font-bold text-rose-300">
                      <AlertTriangle size={10} /> Falhas: <span className="font-mono">{lastQuery.failedCount}</span>
                    </span>
                  )}
                  {lastQuery.stoppedManually && (
                    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border border-amber-500/40 bg-amber-500/10 font-bold text-amber-300">
                      <FlagTriangleRight size={10} /> Encerrada manualmente
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-500">Nenhuma consulta de itens realizada neste dispositivo.</span>
              )}
            </div>

            {/* Progresso ao vivo — apenas enquanto ESTA consulta roda */}
            {isRunning && (
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-[10px] text-fuchsia-200">
                  <RefreshCw size={11} className="animate-spin" />
                  <span className="truncate">{progress?.message || statusText || "Consultando..."}</span>
                  {(progress?.total || 0) > 0 && (
                    <span className="font-mono flex-shrink-0">{progress?.processed}/{progress?.total}</span>
                  )}
                </div>
                {(progress?.total || 0) > 0 && (
                  <div className="h-1 rounded bg-black/40 overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-fuchsia-600 to-fuchsia-400 transition-all" style={{ width: `${progress?.percent || 0}%` }} />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* COLUNA DE AÇÕES — mesma organização da guia Quests: 1ª linha com
              os controles/ações de TODOS os usuários; 2ª linha é a SEÇÃO
              BOSS, grupo destacado só com as ações exclusivas do cargo.
              No desktop (lg), um divisor vertical discreto separa as ações
              das informações da consulta — hierarquia mais clara; no mobile
              as ações fluem abaixo, sem divisor. */}
          <div className="flex min-w-0 flex-col items-end gap-1.5 lg:self-stretch lg:border-l lg:border-white/5 lg:pl-3">
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {/* OCULTAR ENCERRADOS / EXIBIR TODOS — mesmo botão das quests
                  (mesmo visual/alternância/carência de 5 min), aplicado à lista
                  local de itens. Preferência persistida por dispositivo. */}
              <button
                type="button"
                onClick={() => setHideEndedResults(prev => !prev)}
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[10px] font-black transition-colors cursor-pointer ${hideEndedResults ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20" : "border-amber-500/25 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"}`}
                title={hideEndedResults ? "Mostrar também leilões encerrados" : "Ocultar leilões encerrados"}
              >
                {hideEndedResults ? "Ocultar encerrados" : "Exibir todos"}
              </button>

              {/* ATUALIZAR — recálculo 100% LOCAL com os preços atuais das
                  Listas de Itens (por servidor). NÃO refaz a consulta ao Bazaar
                  (diferente do "Atualizar Valores", que relê a listagem para
                  atualizar bids): apenas reprocessa os personagens já carregados
                  — KK, RC, Potencial e demais campos derivados. Roda SOMENTE no
                  clique (sem recálculo automático contínuo). Cor CIANO — o mesmo
                  padrão do botão "Atualizar" da guia Quests. */}
              {lastQuery && lastQuery.results.length > 0 && (
                <button
                  type="button"
                  onClick={handleRepriceFromLists}
                  disabled={isRunning}
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-cyan-500/25 bg-cyan-500/10 px-2.5 text-[10px] font-black text-cyan-300 hover:bg-cyan-500/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Recalcula os personagens da última consulta com os preços ATUAIS da Lista de Itens de cada servidor — localmente, sem nova consulta ao Bazaar"
                >
                  <Calculator size={11} /> Atualizar
                </button>
              )}
              {repriceFeedback && (
                <span className="max-w-[300px] text-right text-[8px] font-bold leading-tight text-cyan-300/90" role="status">
                  {repriceFeedback}
                </span>
              )}

              {/* Fallback: sem o contêiner do título (montagem isolada), os
                  botões permanecem aqui — o comportamento nunca se perde. */}
              {!titleActionsHost && titleActions}
            </div>

            {/* ── SEÇÃO BOSS ──────────────────────────────────────────────
                Mesmo grupo destacado da guia Quests, só com as ações
                exclusivas do cargo Boss. Botões/estados idênticos aos de
                antes — só a posição mudou. */}
            {isElectron && isBossUser && (
              <div className="flex flex-wrap items-center justify-end gap-1.5 rounded-md border border-amber-500/20 bg-amber-500/[0.04] px-1.5 py-1">
                <span className="inline-flex items-center gap-1 pl-0.5 text-[8px] font-black uppercase tracking-widest text-amber-400/80" title="Ações exclusivas do cargo Boss">
                  <Crown size={10} /> Boss
                </span>
                {/* ATUALIZAR VALORES — mesma função das quests: relê SÓ a listagem
                    do Bazaar e atualiza os valores dos leilões APENAS localmente
                    (nenhuma nova análise de itens; nada no Firestore). */}
                <button
                  type="button"
                  onClick={() => { void handleRefreshItemValues(); }}
                  disabled={isValueRefreshing || isRunning}
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 text-[10px] font-black text-sky-300 hover:bg-sky-500/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Relê a listagem do Bazaar e atualiza os valores dos leilões da última consulta apenas neste dispositivo"
                >
                  {isValueRefreshing && <RefreshCw size={11} className="animate-spin" />}
                  {isValueRefreshing ? "Atualizando..." : "Atualizar Valores"}
                </button>
                {valueRefreshStatus && (
                  <div className="max-w-[260px] text-right text-[8px] font-bold leading-tight text-sky-300/80" role="status">
                    {valueRefreshStatus}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Resultados compactos ────────────────────────────────────────────── */}
      {/* A tabela exibe `visibleResults` — o derivado do "Pesquisar Item".
          Sem pesquisa, visibleResults === results (todos os personagens). */}
      <div className="flex-1 min-h-0 overflow-auto custom-scrollbar rounded-lg border border-[var(--th-line)]/60 bg-[var(--th-n-base)]/80">
        {isRunning ? (
          /* PROGRESSO EM TEMPO REAL na área da tabela — MESMO padrão do
             painel de quests (ícone girando em card, mensagem, barra com
             percentual e contagem processados/total), na paleta fúcsia da
             guia Itens. Alimentado pelos eventos scope 'itens' do canal
             rubinot-bazaar-progress (listagem + análise individual). */
          <div className="h-full flex flex-col items-center justify-center text-center p-8 text-slate-500 gap-4">
            <div className="w-14 h-14 rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/10 flex items-center justify-center shadow-[0_0_28px_color-mix(in_oklab,var(--color-fuchsia-500)_10%,transparent)]">
              <RefreshCw size={24} className="text-fuchsia-300 animate-spin" />
            </div>
            <div className="w-full max-w-md space-y-3">
              <div className="text-sm font-black text-fuchsia-200">{progress?.message || statusText || "Consultando Bazaar..."}</div>
              <div className="space-y-1.5">
                <div className="h-2 rounded-full bg-black/40 border border-white/10 overflow-hidden">
                  <div className="h-full rounded-full bg-gradient-to-r from-fuchsia-600 to-fuchsia-300 transition-all duration-300" style={{ width: `${(progress?.total || 0) > 0 ? Math.min(100, Math.max(0, progress?.percent || 0)) : 0}%` }} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>{(progress?.total || 0) > 0 ? `${Math.min(100, Math.max(0, progress?.percent || 0))}%` : "—"}</span>
                  <span>{(progress?.total || 0) > 0 ? `${progress?.processed || 0} / ${progress?.total} personagem(ns)` : "Preparando..."}</span>
                </div>
              </div>
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Você pode alternar para a guia Quests durante a consulta — ela continua normalmente e o resultado aparece aqui ao final.
              </p>
            </div>
          </div>
        ) : visibleResults.length === 0 ? (
          <div className="h-full flex items-center justify-center p-6">
            <div className="text-center space-y-2 max-w-md">
              <Package size={28} className="mx-auto text-fuchsia-400/60" />
              <p className="text-xs text-slate-400 leading-relaxed">
                {resultsSearchTerm && results.length > 0
                  ? `Nenhum personagem da última consulta possui um item com \u201C${resultsSearch.trim()}\u201D. Limpe a pesquisa para ver todos.`
                  : lastQuery
                    ? "Nenhum personagem da última consulta possui itens da sua Lista de Itens."
                    : "Cadastre os itens desejados em \u201CLista de Itens\u201D, ajuste a data e a cotação do coin e clique em \u201CConsultar Bazaar\u201D."}
              </p>
            </div>
          </div>
        ) : (
          <table className="w-full text-[11px]">
            {/* Cabeçalho em DUAS linhas fixas — MESMO padrão da tabela de
                quests: linha 1 = títulos ordenáveis (SortHeader, seta âmbar
                na coluna ativa), linha 2 = filtros por coluna (mesmos
                componentes de FilterTypes). Classes sticky compartilhadas
                com o BazarPanel — fonte única de estilo. */}
            <thead className="text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                {/* TÍTULO de "Personagem" CENTRALIZADO (regra atualizada);
                    só o CONTEÚDO das linhas dessa coluna fica à esquerda. */}
                <SortHeader label="Personagem" column="name" />
                {/* COMPRADO — mesmo conceito da coluna das quests: adiciona o
                    personagem à lista pessoal; aqui, abre o CharacterModal
                    COMPLETO pré-preenchido com os dados da consulta. */}
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`} title="Adicionar o personagem comprado à minha lista (abre o cadastro completo já preenchido com os dados desta consulta — inclusive quests e itens)">Comprado</th>
                <SortHeader label="Servidor" column="server" />
                <SortHeader label="Encerra" column="auctionEndTs" />
                <SortHeader label="Valor" column="bid" />
                <SortHeader label="Valor Itens (KK)" column="totalKk" />
                <SortHeader label="Valor Itens (RC)" column="rc" />
                <SortHeader label="Potencial" column="potential" title="Percentual da oportunidade: (Valor Itens efetivo − valor do personagem) ÷ valor do personagem, na mesma unidade (kk, pela cotação do coin). Positivo (verde) = itens valem mais que o preço; negativo (vermelho) = personagem custa mais que os itens." />
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`} title="Skills inteiras da página do leilão, conforme a vocação: EK = Axe/Club/Sword/Shield; RP = Dist/ML; ED e MS = ML; MK = Fist/ML.">Skills</th>
                {/* SW/SG — disponibilidade das quests Soul War e Sanguine,
                    derivada do MESMO payload desta consulta pela MESMA função
                    da guia Quests (deriveQuestsFromApiPayload no Electron) e
                    exibida pelos MESMOS helpers/componente (formatQuestStatus
                    + QuestBossCounter importados do BazarPanel) — nenhuma
                    consulta extra, nenhuma segunda implementação. */}
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`} title="Quest Soul War — mesma verificação da guia Quests, derivada do payload desta própria consulta (sem consulta extra). Concl. = já feita (indisponível para o comprador); Disp. = disponível; ? = sem dado conclusivo (o app nunca presume).">SW</th>
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`} title="Quest Sanguine — mesma verificação da guia Quests, derivada do payload desta própria consulta (sem consulta extra). Concl. = já feita (indisponível para o comprador); Disp. = disponível; ? = sem dado conclusivo (o app nunca presume).">SG</th>
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`} title="Quest Graveborn (The Roost of the Graveborn) — mesma verificação da guia Quests, derivada do payload desta própria consulta (sem consulta extra). INFORMATIVA, nunca critério de resultado válido. Consulta antiga sem o dado mostra —.">GB</th>
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>Detalhes</th>
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>Tenho Interesse</th>
                <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>Link</th>
              </tr>
              <tr className="h-10 normal-case tracking-normal">
                {/* Filtro da coluna Personagem — ALINHADO À ESQUERDA, como
                    todo o conteúdo da coluna (única exceção à centralização). */}
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-2 py-1.5 align-middle text-left`}>
                  <div className="flex w-full items-center justify-start gap-1">
                    <button
                      type="button"
                      onClick={resetTableFilters}
                      disabled={!hasActiveTableFilters}
                      className={`h-6 w-6 flex-shrink-0 rounded flex items-center justify-center transition-all ${
                        hasActiveTableFilters
                          ? "bg-amber-500 text-black font-bold shadow-sm shadow-amber-500/20 animate-pulse cursor-pointer"
                          : "bg-white/5 text-slate-600 cursor-default"
                      }`}
                      title="Limpar todos os filtros"
                    >
                      <RotateCcw size={11} />
                    </button>
                    <div className="flex min-w-0 flex-1 items-center justify-start [&>div]:w-full [&>div]:max-w-[112px]"><FilterInline value={tableFilters.name} onChange={value => updateTableFilters({ name: value })} placeholder="Personagem" maxWidth="100%" /></div>
                  </div>
                </th>
                {/* Comprado: sem filtro próprio. */}
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`}>—</th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[96px]"><FilterMulti label="Servidor" options={serverOptions} selected={tableFilters.servers} onApply={values => updateTableFilters({ servers: values })} placeholder="Servidor" searchable renderOption={renderServerOption} /></div></th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>div]:w-full [&>div]:max-w-[122px]"><FilterDateMax label="Encerra até" value={tableFilters.endUntil} onChange={value => updateTableFilters({ endUntil: value })} placeholder="Encerra" /></div></th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[80px]"><FilterNumber label="Valor" value={tableFilters.bidValue} operator={tableFilters.bidOperator} onChange={(value, operator) => updateTableFilters({ bidValue: value, bidOperator: operator })} placeholder="Valor" /></div></th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[80px]"><FilterNumber label="Valor Itens (KK)" value={tableFilters.kkValue} operator={tableFilters.kkOperator} onChange={(value, operator) => updateTableFilters({ kkValue: value, kkOperator: operator })} placeholder="KK" /></div></th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[80px]"><FilterNumber label="Valor Itens (RC)" value={tableFilters.rcValue} operator={tableFilters.rcOperator} onChange={(value, operator) => updateTableFilters({ rcValue: value, rcOperator: operator })} placeholder="RC" /></div></th>
                {/* POTENCIAL: filtro numérico — MESMO componente (FilterNumber)
                    e comportamento dos demais; compara o PERCENTUAL real da
                    coluna. `allowNegative`: o campo aceita DIGITAR números
                    negativos ("-20") para considerar também personagens com
                    percentual negativo (ex.: ≥ -20 ou ≤ -10). */}
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[80px]"><FilterNumber label="Potencial (%)" value={tableFilters.potentialValue} operator={tableFilters.potentialOperator} onChange={(value, operator) => updateTableFilters({ potentialValue: value, potentialOperator: operator })} placeholder="%" allowNegative /></div></th>
                {/* Skills, SW, SG, GB e Detalhes: sem filtro próprio —
                    SEMPRE uma célula por coluna do cabeçalho (15×15). A
                    célula de "Detalhes" faltava desde a inclusão da coluna
                    GB, deslocando o botão "Meus" (e o "Resetar") uma coluna
                    à esquerda; como <table> alinha por célula, com as 15
                    células o alinhamento é garantido em QUALQUER resolução/
                    redimensionamento. */}
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`} title="Coluna Skills — sem filtro">—</th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`} title="Coluna SW — sem filtro">—</th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`} title="Coluna SG — sem filtro">—</th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`} title="Coluna GB — sem filtro">—</th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`} title="Coluna Detalhes — sem filtro">—</th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle`}>
                  <button
                    type="button"
                    aria-label="Filtrar somente meus interesses"
                    aria-pressed={tableFilters.onlyMyInterests}
                    onClick={() => updateTableFilters({ onlyMyInterests: !tableFilters.onlyMyInterests })}
                    title={tableFilters.onlyMyInterests
                      ? "Exibindo somente os personagens em que você marcou interesse"
                      : "Exibir somente os personagens em que você marcou interesse"}
                    className={`inline-flex h-7 items-center justify-center gap-1 rounded-md border px-2 text-[10px] font-black transition-all cursor-pointer ${
                      tableFilters.onlyMyInterests
                        ? "border-cyan-400/55 bg-cyan-500/20 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.18)]"
                        : "border-white/10 bg-white/5 text-slate-400 hover:border-cyan-400/35 hover:bg-cyan-500/10 hover:text-cyan-200"
                    }`}
                  >
                    <Star size={11} fill={tableFilters.onlyMyInterests ? "currentColor" : "none"} />
                    <span>Meus</span>
                  </button>
                </th>
                <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle`}>{hasActiveTableFilters && <button type="button" onClick={resetTableFilters} className="inline-flex h-7 items-center justify-center rounded border border-white/10 bg-white/5 px-2 text-[10px] text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer">Resetar</button>}</th>
              </tr>
            </thead>
            <tbody>
              {filteredResults.length === 0 && (
                // Estado vazio DENTRO da tabela — mesmo desenho das quests:
                // cabeçalho e linha de filtros seguem visíveis para que o
                // usuário não perca o acesso ao botão de limpar justamente
                // quando os filtros não retornam resultados.
                <tr>
                  <td colSpan={15} className="px-4 py-10 text-center align-middle text-sm text-slate-500">
                    <div className="flex flex-col items-center justify-center gap-3">
                      <span>Nenhum personagem encontrado para os filtros atuais.</span>
                      {hasActiveTableFilters && (
                        <button
                          type="button"
                          onClick={resetTableFilters}
                          className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 text-[10px] font-black text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
                          title="Limpar todos os filtros"
                        >
                          <RotateCcw size={11} /> Limpar filtros
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}
              {filteredResults.map(result => {
                const auctionKey = result.id || result.url || result.name;
                const copyKey = `res_${auctionKey}`;
                // "Tenho Interesse" — estado 100% LOCAL (localStorage por uid).
                // 71ª: bate por id do leilão OU nome+servidor (registro).
                const isInterested = isItemsInterestMarked(itemInterests, { id: auctionKey, name: result.name, server: result.server });
                const isInlinePurchaseOpen = inlinePurchase?.auctionKey === auctionKey;
                // KK EFETIVO: correção manual (quando ativa) > calculado.
                // (Usado pela edição manual inline e pelo Potencial.)
                const effectiveKk = effectiveTotalKk(result);
                const isManualKk = hasManualTotalKk(result);
                // KK EXIBIDO nas colunas KK/RC: sincronizado com o modal
                // "Ver" — ajustes locais de Total (quando houver) recalculam
                // o total exatamente como o rodapé do modal.
                const rowDisplay = rowDisplayTotalsInfo(result);
                // COTAÇÃO do SERVIDOR deste personagem — cada linha converte
                // kk → RC exclusivamente com a taxa do próprio servidor
                // (0 = não configurada → "—", nunca taxa de outro servidor).
                const rowCoinRate = rateFor(result.server);
                // POTENCIAL: percentual real ((itens − personagem) ÷
                // personagem) e diferença em kk para o tooltip, sobre o
                // MESMO total exibido na coluna KK (rowDisplay.kk — ajustes
                // locais do modal "Ver" > correção manual > calculado).
                // Recalculado a cada render — edição local de item, correção
                // manual do KK, edição de preço e "Atualizar Valores"
                // refletem na hora, sem nova consulta.
                const potentialPct = potentialPercent(result, rowCoinRate, rowDisplay.kk);
                const potentialDiffKk = potentialScoreKk(result, rowCoinRate, rowDisplay.kk);
                // Estado do link — MESMO mecanismo do painel de quests
                // (openedLinksState compartilhado via props).
                const linkState = getLinkState ? getLinkState(auctionKey) : "open";
                const linkButtonLabel = linkState === "last" ? "Último Aberto" : linkState === "opened" ? "Aberto" : "Abrir";
                const linkButtonClass = linkState === "last"
                  ? "border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 shadow-[0_0_12px_color-mix(in_oklab,var(--color-amber-500)_16%,transparent)]"
                  : linkState === "opened"
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/18"
                    : "border-amber-600/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20";
                return (
                <Fragment key={auctionKey}>
                <tr className="border-t border-[var(--th-line)]/40 hover:bg-white/[0.03]">
                  {/* CENTRALIZAÇÃO: todas as células da tabela são
                      text-center (cabeçalho, filtros e dados) — EXCETO a
                      coluna "Personagem", a ÚNICA alinhada à esquerda
                      (cabeçalho, filtro, nome, level e demais elementos). */}
                  <td className="px-2 py-1.5 text-left">
                    {/* Nome como botão de copiar — mesmo padrão visual dos
                        copiar de personagem do app (hover revela o ícone,
                        1,5s de "Copiado!"). 71ª: copia SOMENTE o nome exato
                        do personagem — sem level/vocação (pronto para colar
                        na busca do site). */}
                    {/* Clique DIREITO (81ª): copia a mini descrição + link do
                        anúncio (menu de contexto suprimido só aqui); o clique
                        ESQUERDO segue copiando somente o nome, intacto. */}
                    <button
                      type="button"
                      onClick={() => copyText(copyKey, result.name || "")}
                      onContextMenu={event => handleCharacterDescriptionContextMenu(event, copyKey, result)}
                      className={`group inline-flex max-w-[220px] items-center justify-start gap-1 rounded px-1 py-0.5 font-bold transition-colors cursor-copy ${
                        descCopyFeedback?.key === copyKey
                          ? (descCopyFeedback.ok ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300")
                          : copiedKey === copyKey ? "bg-emerald-500/20 text-emerald-300" : descSelectedKeys.has(copyKey) ? "bg-sky-500/15 text-sky-300 hover:bg-sky-500/25" : "text-slate-100 hover:bg-white/10 hover:text-white"
                      }`}
                      title={descCopyFeedback?.key === copyKey ? descCopyFeedback.message : copiedKey === copyKey ? "Copiado" : descSelectedKeys.has(copyKey) ? `"${result.name}" — na seleção (#${descSelection.findIndex(entry => entry.rowKey === copyKey) + 1}). Clique direito copia só este; Ctrl + clique direito acumula vários.` : `Copiar "${result.name}" — clique direito copia a mini descrição + link do anúncio; Ctrl + clique direito acumula vários personagens num texto só`}
                    >
                      {descCopyFeedback?.key === copyKey ? (
                        descCopyFeedback.ok
                          ? <><Check size={11} className="flex-shrink-0 text-emerald-400" /><span className="truncate">Descrição copiada!</span></>
                          : <><AlertTriangle size={11} className="flex-shrink-0 text-rose-400" /><span className="truncate">{descCopyFeedback.message}</span></>
                      ) : copiedKey === copyKey ? (
                        <><Check size={11} className="flex-shrink-0 text-emerald-400" /><span>Copiado!</span></>
                      ) : (
                        <><span className="truncate">{result.name || "—"}</span><Copy size={10} className="flex-shrink-0 opacity-0 group-hover:opacity-70 transition-opacity" /></>
                      )}
                    </button>
                    <div className="text-[9px] text-slate-500 px-1 text-left">
                      {[result.vocation, result.level ? `Lv ${result.level}` : ""].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td className="px-1 py-1.5 text-center align-middle">
                    {/* COMPRADO (71ª) — MESMO botão/estados/fluxo da coluna das
                        quests: verde + abre a CONFIRMAÇÃO INLINE logo abaixo
                        da linha (âmbar X enquanto aberta; check quando já
                        cadastrado). A inclusão vai DIRETO para Meus
                        Personagens — nenhum modal é aberto. */}
                    {(() => {
                      const isAlreadyAdded = !!personalCharacterNames?.has(String(result.name || "").trim().toLowerCase());
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (isAlreadyAdded) return;
                            if (isInlinePurchaseOpen) setInlinePurchase(null);
                            else setInlinePurchase({ auctionKey, initialAccount: getPurchaseInitialAccount?.() || "" });
                          }}
                          disabled={isAlreadyAdded}
                          aria-expanded={isInlinePurchaseOpen}
                          title={isAlreadyAdded
                            ? "Personagem já adicionado à minha lista"
                            : isInlinePurchaseOpen
                              ? "Fechar formulário de inclusão"
                              : "Adicionar personagem comprado à minha lista"}
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors shadow-[0_0_10px_rgba(16,185,129,0.08)] ${
                            isAlreadyAdded
                              ? "border-emerald-400/45 bg-emerald-500/18 text-emerald-200 cursor-default"
                              : isInlinePurchaseOpen
                                ? "border-amber-400/55 bg-amber-500/18 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200 hover:border-emerald-400/55 cursor-pointer"
                          }`}
                        >
                          {isAlreadyAdded ? <Check size={14} strokeWidth={3} /> : isInlinePurchaseOpen ? <X size={14} strokeWidth={3} /> : <Plus size={14} strokeWidth={3} />}
                        </button>
                      );
                    })()}
                  </td>
                  <td className="px-2 py-1.5 text-center"><ServerNameBadge server={result.server} className="justify-center" /></td>
                  <td className="px-2 py-1.5 text-center font-mono">
                    {/* "ENCERRA" (87ª): MESMO badge da tabela "Personagens
                        Para SW/SG/GB" (AuctionEndBadge, fonte única) — ≤5min
                        = destaque âmbar + ícone + tooltip; encerrado = texto
                        apagado com tachado; ativo = texto padrão. */}
                    <AuctionEndBadge auctionEndTs={result.auctionEndTs ?? null} nowUnixTs={currentUnixTs} timezoneOffsetMinutes={timezoneOffsetMinutes} />
                  </td>
                  <td className="px-2 py-1.5 text-center font-mono text-emerald-300" title="Valor do personagem no momento da consulta">
                    {Number.isFinite(result.bid) && (result.bid || 0) > 0 ? `${(result.bid || 0).toLocaleString("de-DE")} coins` : "—"}
                  </td>
                  <td className="px-2 py-1.5 text-center font-mono font-bold text-amber-200">
                    {/* VALOR ITENS (KK) — correção MANUAL tem prioridade sobre
                        o calculado. Em edição: input inline + ✓/✗ (Enter/Esc).
                        Fora dela: valor efetivo + lápis; quando manual, badge
                        "manual" (título mostra o calculado) + botão de reset
                        para voltar ao automático. */}
                    {kkEdit?.auctionKey === auctionKey ? (
                      <span className="inline-flex items-center justify-center gap-1">
                        <input
                          type="text"
                          inputMode="numeric"
                          autoFocus
                          value={kkEdit.value}
                          onChange={event => setKkEdit(prev => (prev ? { ...prev, value: sanitizeDecimalKk(event.target.value) } : prev))}
                          onKeyDown={event => {
                            if (event.key === "Enter") { event.preventDefault(); applyManualKk(auctionKey, kkEdit.value); }
                            if (event.key === "Escape") { event.preventDefault(); setKkEdit(null); }
                          }}
                          placeholder="kk"
                          title="Correção manual em kk (até 1 casa decimal — ex.: 1,5). Vazio = volta ao valor calculado. Enter salva, Esc cancela."
                          className="h-6 w-16 rounded-md border border-fuchsia-500/60 bg-black/35 px-1.5 text-center font-mono text-[11px] text-amber-200 outline-none focus:border-fuchsia-400"
                        />
                        <button type="button" onClick={() => applyManualKk(auctionKey, kkEdit.value)} className="p-0.5 rounded text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer" title="Salvar correção manual">
                          <Check size={12} strokeWidth={3} />
                        </button>
                        <button type="button" onClick={() => setKkEdit(null)} className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" title="Cancelar">
                          <X size={12} />
                        </button>
                      </span>
                    ) : (
                      <span className="inline-flex items-center justify-center gap-1">
                        <span title={rowDisplay.adjusted
                          ? `Total recalculado com os ajustes locais do modal "Ver" (sem ajustes: ${formatKkValue(effectiveKk, "kk")})`
                          : isManualKk ? `Valor corrigido manualmente (calculado pela consulta: ${formatKkValue(result.totalKk, "kk")})` : "Valor calculado pela consulta"}>
                          {formatKkValue(rowDisplay.kk, "kk")}
                        </span>
                        {rowDisplay.adjusted ? (
                          <span className="rounded border border-sky-500/40 bg-sky-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-sky-300" title={`Total com os ajustes locais feitos no modal "Ver" (salvos só neste dispositivo; valem também após novas consultas). Sem ajustes: ${formatKkValue(effectiveKk, "kk")}.`}>
                            ajustes locais
                          </span>
                        ) : isManualKk && (
                          <span className="rounded border border-fuchsia-500/40 bg-fuchsia-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-fuchsia-300" title={`Correção manual ativa (calculado: ${formatKkValue(result.totalKk, "kk")})`}>
                            manual
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setKkEdit({ auctionKey, value: isManualKk ? String(effectiveKk).replace(".", ",") : "" })}
                          className="p-0.5 rounded text-sky-300 hover:bg-sky-500/15 transition-colors cursor-pointer"
                          title="Editar: corrigir manualmente o Valor Itens (KK) deste personagem (prioridade sobre o calculado; o RC passa a usar o valor corrigido)"
                        >
                          <Pencil size={11} />
                        </button>
                        {isManualKk && (
                          <button
                            type="button"
                            onClick={() => applyManualKk(auctionKey, "")}
                            className="p-0.5 rounded text-slate-500 hover:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer"
                            title={`Remover correção manual e voltar ao valor calculado (${formatKkValue(result.totalKk, "kk")})`}
                          >
                            <RotateCcw size={11} />
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-center font-mono font-bold text-emerald-300" title={rowDisplay.adjusted ? "RC calculado sobre o total com os ajustes locais do modal \"Ver\"" : isManualKk ? "RC calculado sobre o valor corrigido manualmente" : undefined}>
                    {rowCoinRate > 0
                      ? computeItemRC(rowCoinRate, rowDisplay.kk).toLocaleString("de-DE")
                      : <span title={`Sem cotação do RC configurada para ${result.server} — defina na Lista de Itens (campo "Coin (k)" do servidor)`}>—</span>}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    {/* POTENCIAL — o PERCENTUAL é o destaque principal:
                        positivo (itens > personagem) em VERDE, negativo
                        (personagem > itens) em VERMELHO, com um ponto de
                        cor compacto como reforço visual. O tooltip traz a
                        conta completa (kk). Sem cotação do coin ou sem
                        valor do personagem não há percentual honesto →
                        "—" (dado indisponível), nunca um número enganoso. */}
                    {potentialPct !== null ? (
                      <span
                        aria-label={`Potencial: ${formatPotentialPercent(potentialPct)}`}
                        title={`Potencial: ${formatPotentialPercent(potentialPct)} — Valor Itens ${formatKkValue(rowDisplay.kk, "kk")}${rowDisplay.adjusted ? " (ajustes locais)" : isManualKk ? " (manual)" : ""} vs personagem ${formatKkValue(bidValueKk(result, rowCoinRate), "kk")}${potentialDiffKk !== null ? ` (diferença ${potentialDiffKk >= 0 ? "+" : "−"}${formatKkValue(Math.abs(potentialDiffKk), "kk")})` : ""}`}
                        className={`inline-flex items-center justify-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-black ${
                          potentialPct > 0
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : potentialPct < 0
                              ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                              : "border-slate-500/30 bg-slate-500/10 text-slate-300"
                        }`}
                      >
                        <span className={`inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full ${potentialPct > 0 ? "bg-emerald-400" : potentialPct < 0 ? "bg-rose-400" : "bg-slate-400"}`} />
                        {formatPotentialPercent(potentialPct)}
                      </span>
                    ) : (
                      <span
                        aria-label="Potencial indisponível"
                        title="Sem dados para calcular o potencial: informe a cotação do coin no quadro e verifique se o personagem tem valor de leilão."
                        className="font-mono text-[10px] font-bold text-slate-600"
                      >
                        —
                      </span>
                    )}
                  </td>
                  <td className="px-1.5 py-1.5 text-center">
                    {/* SKILLS — pares "Abrev valor" em UMA linha compacta,
                        conforme a vocação (EK/RP/ED/MS/MK). Valores INTEIROS
                        lidos da página do leilão. REGRA DE CORTE: skill com
                        valor < 20 NÃO é exibida (vale para todas as vocações
                        e skills); skill ausente também não aparece (nunca um
                        zero inventado). Se NENHUMA skill da vocação atingir
                        20 (ou nada tiver vindo), a célula mostra "—". */}
                    {(() => {
                      const defs = skillDefsForVocation(result.vocation);
                      if (!defs) return <span className="text-slate-600">—</span>;
                      const visible = defs.filter(def => {
                        const value = result.skills?.[def.key];
                        return Number.isFinite(value) && (value as number) >= MIN_DISPLAY_SKILL;
                      });
                      if (visible.length === 0) {
                        return <span className="text-slate-600" title={`Nenhuma skill com valor ≥ ${MIN_DISPLAY_SKILL} para exibir`}>—</span>;
                      }
                      return (
                        <span className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 whitespace-nowrap font-mono text-[9px] leading-none">
                          {visible.map(def => {
                            const value = Math.floor(result.skills?.[def.key] as number);
                            return (
                              <span key={def.key} title={`${def.full}: ${value}`} className="inline-flex items-baseline gap-0.5">
                                <span className="text-slate-500">{def.abbr}</span>
                                <span className="font-bold text-sky-300">{value}</span>
                              </span>
                            );
                          })}
                        </span>
                      );
                    })()}
                  </td>
                  {/* SW/SG — MESMOS helpers e MESMO componente da guia Quests
                      (formatQuestStatus + QuestBossCounter importados do
                      BazarPanel), alimentados pelas quests que ESTA consulta
                      já derivou do próprio payload (mesma função do Electron
                      — zero consultas extras). Consulta antiga sem o dado
                      mostra "—". Cores idênticas às da guia Quests: Concl. =
                      rose (indisponível p/ comprador), Disp. = emerald. */}
                  {(["soulwarCompleted", "sanguineCompleted", "cryptCompleted"] as const).map(questField => {
                    const questDetail = questDetailFromItemsResult(result);
                    const isSuspiciousQuest = isQuestSuspicious(questDetail, questField);
                    const questValue = questDetail?.[questField];
                    const questLabel = questField === "soulwarCompleted" ? "Soul War" : questField === "sanguineCompleted" ? "Sanguine" : "Graveborn";
                    return (
                      <td
                        key={questField}
                        className={`px-1 py-1.5 text-center align-middle text-[10px] ${isSuspiciousQuest ? "bg-rose-500/10 ring-1 ring-inset ring-rose-400/35" : ""} ${questValue === true ? "text-rose-300" : questValue === false ? "text-emerald-300" : "text-slate-500"}`}
                        title={isSuspiciousQuest
                          ? `${questLabel} suspeita: contador de bosses muito próximo do total indica alta chance de quest indisponível.`
                          : questDetail
                            ? "Verificação feita nesta própria consulta de itens — mesma lógica da guia Quests, sem consulta extra."
                            : "Consulta anterior à verificação de quests na guia Itens — refaça a consulta para obter este dado."}
                      >
                        {/* Ícones compactos (Check verde = disponível; X = indisponível;
                            "?" preservado) — MESMO componente da guia Quests. */}
                        <div className="font-bold"><QuestStatusIndicator detail={questDetail} field={questField} needsQuestDetails={false} /></div>
                        <QuestBossCounter detail={questDetail} field={questField} />
                      </td>
                    );
                  })}
                  <td className="px-2 py-1.5 text-center">
                    {/* "Ver" com HISTÓRICO — mesmo mecanismo do botão Link
                        (open|opened|last, estado compartilhado do BazarPanel,
                        local por usuário): nunca visto = "Ver" (fúcsia);
                        já visto = "Visto" (verde, como "Aberto" do Link);
                        último aberto = "Último Aberto" (âmbar destacado,
                        idêntico à regra do Link). */}
                    {(() => {
                      const viewState = getViewState ? getViewState(auctionKey) : "open";
                      const viewLabel = viewState === "last" ? "Último Aberto" : viewState === "opened" ? "Visto" : "Ver";
                      const viewClass = viewState === "last"
                        ? "border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 shadow-[0_0_12px_color-mix(in_oklab,var(--color-amber-500)_16%,transparent)]"
                        : viewState === "opened"
                          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/18"
                          : "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-300 hover:bg-fuchsia-500/20";
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (markViewed) markViewed(auctionKey);
                            setDetailResult(result); setDetailApply(null); setDetailApplyDone(null); setDetailBulkConfirm(null); setDetailBulkDone(null); resetDetailLocalState();
                          }}
                          title={viewState === "last" ? "Último personagem cujos detalhes foram abertos" : viewState === "opened" ? "Detalhes já visualizados neste dispositivo" : "Ver detalhes dos itens do personagem"}
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-black transition-colors cursor-pointer ${viewClass}`}
                        >
                          <Eye size={10} /> <span className="truncate">{viewLabel}</span>
                        </button>
                      );
                    })()}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    {/* "Tenho Interesse" — MESMO padrão visual do botão das
                        quests (borda/fundo ciano, "Tenho interesse"/"Remover"),
                        com marcação visível quando ativo. Gravação SOMENTE
                        local — nada no Firestore. */}
                    <div className="flex flex-col items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => toggleItemInterest(result)}
                        className={`inline-flex items-center justify-center gap-1 rounded border px-2 py-1 text-[9px] font-black transition-colors cursor-pointer ${
                          isInterested
                            ? "border-cyan-400/45 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30"
                            : "border-cyan-500/25 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 hover:text-cyan-200"
                        }`}
                        title={isInterested ? "Remover interesse (somente neste dispositivo)" : "Marcar interesse (somente neste dispositivo)"}
                      >
                        {isInterested ? "Remover" : "Tenho interesse"}
                      </button>
                      {isInterested && (
                        <span className="inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide text-cyan-300">
                          <Check size={9} strokeWidth={3} /> Interessado
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    {/* Botão Link — MESMO método/visual do painel de quests:
                        marca a abertura no openedLinksState compartilhado e
                        abre no navegador padrão via openExternal. */}
                    {result.url ? (
                      <button
                        type="button"
                        onClick={() => (openLink ? openLink(auctionKey, result.url) : openExternalUrl(result.url))}
                        onContextMenu={event => handleAuctionLinkContextMenu(event, `link_${auctionKey}`, result.url)}
                        title={`${linkState === "last" ? "Último personagem aberto" : linkState === "opened" ? "Este link já foi aberto neste dispositivo" : "Abrir personagem no Bazaar"}. Clique direito: copiar a URL do personagem (não abre).`}
                        className={`inline-flex h-7 max-w-full min-w-0 items-center justify-center gap-0.5 rounded-lg px-1.5 py-1 border text-[9px] font-black transition-colors cursor-pointer ${linkButtonClass}`}
                      >
                        <ExternalLink size={11} className="flex-shrink-0" /> <span className={`truncate ${linkCopyFeedback?.key === `link_${auctionKey}` ? (linkCopyFeedback.ok ? "text-emerald-300" : "text-red-300") : ""}`}>{linkCopyFeedback?.key === `link_${auctionKey}` ? (linkCopyFeedback.ok ? "Copiado!" : "Falhou") : linkButtonLabel}</span>
                      </button>
                    ) : <span className="text-slate-600">—</span>}
                  </td>
                </tr>
                {isInlinePurchaseOpen && !personalCharacterNames?.has(String(result.name || "").trim().toLowerCase()) && (
                  <tr className="border-b border-emerald-500/20 bg-emerald-500/[0.035]">
                    <td colSpan={15} className="px-2 py-2 sm:px-3">
                      {(() => {
                        // ── Confirmação INLINE (71ª) — formulário COMPARTILHADO
                        // da guia de quests. VALOR ITENS (82ª): kk EFETIVO do
                        // snapshot da compra (ajustes locais do modal "Ver" >
                        // correção manual > calculado — exatamente o que será
                        // salvo no personagem) × cotação OFICIAL do servidor
                        // (computeItemRC), REGISTRADO SEPARADO do custo como
                        // ganho potencial — o valor pago nunca é reduzido.
                        // Sem valor ou sem cotação ⇒ linha com o motivo.
                        const purchaseItems = buildResultPurchaseItems(result);
                        const itemsKk = typeof purchaseItems.manualTotalKk === "number" && purchaseItems.manualTotalKk > 0
                          ? purchaseItems.manualTotalKk
                          : purchaseItems.totalKk;
                        const itemsRate = rateFor(result.server);
                        const itemsValueInfo = itemsKk <= 0
                          ? { rc: null, reason: "Personagem sem itens com valor nesta consulta." }
                          : itemsRate <= 0
                            ? { rc: null, reason: `Servidor ${result.server || "—"} sem cotação de RC configurada — defina em "RC Servidores" para registrar o valor em RC.` }
                            : { rc: computeItemRC(itemsRate, itemsKk), detail: `${formatKkValue(itemsKk, "kk")} a ${formatKkValue(itemsRate, "k")} por 1000 RC` };
                        return (
                          <BazaarInlinePurchaseForm
                            formId={`items_${auctionKey}`}
                            characterName={result.name || ""}
                            characterSummary={<><ServerNameBadge server={result.server} /> · {result.vocation || "—"} · Lv {result.level || 0}</>}
                            accounts={purchaseAccounts || []}
                            initialAccount={inlinePurchase?.initialAccount || ""}
                            itemsValue={itemsValueInfo}
                            onRememberAccount={onRememberPurchaseAccount}
                            onConfirm={({ account, valorPago }) => {
                              const response = onAddPurchasedCharacter?.({
                                name: result.name,
                                level: result.level,
                                server: result.server,
                                vocation: result.vocation,
                                account,
                                valorPago,
                                // QUESTS REAIS desta consulta (true = já feita ⇒
                                // indisponível; null = inconclusivo, o App mantém
                                // o padrão) — mesmos dados do antigo prefill.
                                soulwarCompleted: result.soulwarCompleted ?? null,
                                sanguineCompleted: result.sanguineCompleted ?? null,
                                cryptCompleted: result.cryptCompleted ?? null,
                                items: purchaseItems,
                                // VALOR ITENS (82ª): registrado SEPARADO do
                                // custo, como ganho potencial (0 = sem cotação
                                // no momento; o dinâmico assume quando ela
                                // existir).
                                itemsValueRc: itemsValueInfo.rc ?? 0,
                              });
                              if (!response?.ok) {
                                return { ok: false, error: response?.error || "Não foi possível adicionar este personagem." };
                              }
                              onRememberPurchaseAccount?.(account);
                              setInlinePurchase(null);
                              return { ok: true };
                            }}
                            onCancel={() => setInlinePurchase(null)}
                          />
                        );
                      })()}
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ── Modal: Lista de Itens (CRUD + exportar/importar) ───────────────── */}
      {/* Fechar ao clicar FORA do conteúdo — MESMO mecanismo dos demais
          modais do app (onMouseDown no overlay + target === currentTarget:
          cliques dentro do quadro nunca fecham; arrastar seleção de texto
          para fora também não, porque o mousedown nasce dentro). */}
      {isItemsModalOpen && (
        <div
          className="app-modal-overlay fixed inset-0 z-[1200] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onMouseDown={event => { if (event.target === event.currentTarget) setIsItemsModalOpen(false); }}
        >
          {/* LARGURA (77ª): sem `.app-modal-size-*` o frame ficava nos 36rem
              padrão e as linhas densas (nome + data de atualização + valor +
              ações) espremiam o nome do item. `lg` (40rem) dá fôlego sem
              transformar a lista em painel largo; em telas estreitas o
              frame continua ocupando 100%. */}
          <div className="app-modal-frame app-modal-size-lg w-full max-h-[88vh] flex flex-col rounded-xl border border-fuchsia-500/30 bg-[var(--th-bg-raised)] shadow-2xl shadow-black/60 overflow-hidden">
            <div className="flex-shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--th-line)]/40">
              <div className="flex items-center gap-2 min-w-0">
                <ListChecks size={16} className="text-fuchsia-400 flex-shrink-0" />
                <span className="text-sm font-bold text-fuchsia-300 uppercase tracking-wider truncate">Lista de Itens</span>
                <span className="text-[10px] text-slate-500 font-mono" title={`${watchedItems.length} item(ns) em ${selectedServer} · ${totalWatchedCount} no total (todos os servidores)`}>({watchedItems.length})</span>
              </div>
              <button type="button" onClick={() => setIsItemsModalOpen(false)} className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer flex-shrink-0" title="Fechar">
                <X size={15} />
              </button>
            </div>

            {/* CABEÇALHO FIXO do corpo do modal: formulário de adicionar +
                pesquisa/exportar/importar ficam SEMPRE visíveis — a rolagem
                vertical pertence exclusivamente à área da lista, abaixo. */}
            <div className="flex-shrink-0 px-4 pt-3 pb-2 space-y-3 border-b border-[var(--th-line)]/30">
              {/* ── SELETOR DE SERVIDOR — cada servidor tem a SUA lista ─────
                  Define qual lista está sendo exibida/editada abaixo (e o
                  alvo do escopo "Apenas Este Servidor" no exportar/importar).
                  O cálculo dos personagens usa SEMPRE a lista do servidor de
                  cada personagem, independente do selecionado aqui. */}
              <label className="flex items-center gap-2 text-[10px]">
                <span className="inline-flex items-center gap-1 font-black uppercase tracking-wider text-slate-400 flex-shrink-0">
                  <Globe size={11} className="text-fuchsia-400" /> Servidor
                </span>
                <select
                  value={selectedServer}
                  onChange={event => { setSelectedServer(event.target.value); cancelInlineEdit(); setImportFeedback(null); setScopePicker(null); }}
                  title="Cada servidor tem a própria Lista de Itens (preços independentes). O cálculo de cada personagem usa sempre a lista do servidor dele."
                  className="h-8 flex-1 min-w-0 rounded-md border border-fuchsia-500/40 bg-black/35 px-2 text-[11px] font-bold text-fuchsia-200 outline-none focus:border-fuchsia-400 cursor-pointer"
                >
                  <ServerSelectOptions labelOf={server => {
                    const count = getServerWatchedItems(watchedByServer, server).length;
                    return `${server}${count > 0 ? ` (${count})` : ""}`;
                  }} />
                </select>
              </label>

              {/* ── COTAÇÃO DO RC DESTE SERVIDOR ──────────────────────────
                  A RC vale diferente em cada servidor: a cotação ("Coin (k)"
                  = quantos k equivalem a 1000 RC) é INDEPENDENTE por
                  servidor e persistida globalmente (appSettings/global.serverCoinRates
                  — a MESMA configuração editável no modal "Ver"). Salvar
                  grava SÓ o servidor selecionado; todos os cálculos dele
                  (coluna RC, Potencial, modais) refletem na hora. Campo
                  vazio = sem cotação → o servidor exibe "—". */}
              <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-2 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="inline-flex items-center gap-1 font-black uppercase tracking-wider text-amber-300 flex-shrink-0" title={`Cotação do Rubini Coin em ${selectedServer}: quantos k equivalem a 1000 RC. Cada servidor tem a própria cotação — alterar aqui NÃO muda os demais.`}>
                    <Coins size={11} /> Coin (k) de {selectedServer}
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={listRateDraft}
                    onChange={event => { setListRateDraft(sanitizeDecimalKk(event.target.value)); setListRateError(null); }}
                    onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); saveListRate(); } }}
                    placeholder="ex: 2,5"
                    title={`Cotação de ${selectedServer} em k por 1000 RC (até 1 casa decimal). Enter ou Salvar grava; vazio remove a cotação (RC do servidor volta a "—").`}
                    className="h-7 w-20 rounded-md border border-[var(--th-line)]/70 bg-black/35 px-1.5 text-[10px] font-mono text-amber-200 outline-none focus:border-amber-500/60"
                  />
                  <button
                    type="button"
                    onClick={saveListRate}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 text-[10px] font-black text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer"
                    title={`Salvar a cotação de ${selectedServer} (persistida na sua conta e usada em todos os cálculos deste servidor — os demais servidores não mudam)`}
                  >
                    {listRateSaved ? (<><Check size={11} strokeWidth={3} /> Salvo</>) : (<><Save size={11} /> Salvar</>)}
                  </button>
                  {getServerCoinRate(coinRates, selectedServer) <= 0 && (
                    <span className="text-[9px] font-bold text-amber-300/80">Sem cotação — RC de {selectedServer} exibe "—"</span>
                  )}
                </div>
                {listRateError && <p role="alert" className="text-[9px] font-medium text-rose-300">{listRateError}</p>}
              </div>

              {/* Formulário: EXCLUSIVO para adicionar novos itens — a edição
                  de itens existentes é INLINE, na própria linha da lista. */}
              <form
                onSubmit={event => { event.preventDefault(); submitDraft(); }}
                className="rounded-lg border border-[var(--th-line)]/50 bg-black/20 p-2.5 space-y-1.5"
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Adicionar item
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={draft.name}
                    onChange={event => setDraft(prev => ({ ...prev, name: event.target.value }))}
                    placeholder="Nome do item (sem [Tier x])"
                    className="h-8 flex-1 min-w-[160px] rounded-md border border-[var(--th-line)]/70 bg-black/35 px-2 text-[11px] text-white outline-none focus:border-fuchsia-600/60"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draft.valueKk}
                    onChange={event => setDraft(prev => ({ ...prev, valueKk: sanitizeDecimalKk(event.target.value) }))}
                    placeholder="Valor (kk)"
                    title="Valor em kk — até 1 casa decimal (ex.: 1,5)"
                    className="h-8 w-24 rounded-md border border-[var(--th-line)]/70 bg-black/35 px-2 text-[11px] text-white outline-none focus:border-fuchsia-600/60"
                  />
                  <button type="submit" className="inline-flex h-8 items-center gap-1 px-2.5 rounded-lg border border-fuchsia-500/40 bg-fuchsia-600/70 hover:bg-fuchsia-500/70 text-white text-[10px] font-black transition-all cursor-pointer">
                    <Plus size={12} /> Adicionar
                  </button>
                </div>
                {draftError && <p role="alert" className="text-[10px] font-medium text-rose-300">{draftError}</p>}
                <p className="text-[9px] text-slate-500 leading-relaxed">
                  O valor cadastrado é a BASE do cálculo, em kk (aceita <strong className="text-slate-400">1 casa decimal</strong> — ex.: 1,5kk). Itens com <span className="font-mono text-slate-400">[Tier x]</span> no Bazaar valem +30% por nível de Tier sobre esta base.
                </p>
              </form>

              {/* Pesquisa + exportar/importar */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative flex-1 min-w-[140px]">
                  <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={itemsSearch}
                    onChange={event => setItemsSearch(event.target.value)}
                    placeholder="Pesquisar item..."
                    className="h-8 w-full rounded-md border border-[var(--th-line)]/70 bg-black/35 pl-7 pr-2 text-[11px] text-white outline-none focus:border-fuchsia-600/60"
                  />
                </div>
                {/* ETAPA DE ESCOPO — clicar em Exportar/Importar troca o par
                    de botões pelo seletor compacto "Todos Servidores" |
                    "Apenas Este Servidor" (mesmo lugar, mesmo fluxo; o ✗
                    cancela e volta aos botões originais). */}
                {scopePicker ? (
                  <span className="inline-flex items-center gap-1">
                    <span className={`inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wide ${scopePicker === "export" ? "text-sky-300" : "text-emerald-300"}`}>
                      {scopePicker === "export" ? <Download size={11} /> : <Upload size={11} />}
                      {scopePicker === "export" ? "Exportar:" : "Importar:"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (scopePicker === "export") { handleExport("all"); }
                        else { importScopeRef.current = "all"; setScopePicker(null); importInputRef.current?.click(); }
                      }}
                      disabled={scopePicker === "export" && totalWatchedCount === 0}
                      className="inline-flex h-8 items-center gap-1 px-2 rounded-lg border border-fuchsia-500/35 bg-fuchsia-500/10 text-fuchsia-300 text-[10px] font-black transition-all cursor-pointer hover:bg-fuchsia-500/20 disabled:opacity-40 disabled:cursor-not-allowed"
                      title={scopePicker === "export"
                        ? "Um único arquivo com as listas de TODOS os servidores (estrutura Servidor → Item → Valor)"
                        : "Restaura cada item na lista do servidor correspondente do arquivo"}
                    >
                      <Globe size={11} /> Todos Servidores
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (scopePicker === "export") { handleExport("current"); }
                        else { importScopeRef.current = "current"; setScopePicker(null); importInputRef.current?.click(); }
                      }}
                      disabled={scopePicker === "export" && watchedItems.length === 0}
                      className="inline-flex h-8 items-center gap-1 px-2 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-300 text-[10px] font-black transition-all cursor-pointer hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed"
                      title={scopePicker === "export"
                        ? `Somente os itens e valores de ${selectedServer}`
                        : `Importa somente para ${selectedServer} — os demais servidores não são alterados`}
                    >
                      Apenas Este Servidor ({selectedServer})
                    </button>
                    <button type="button" onClick={() => setScopePicker(null)} className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" title="Cancelar">
                      <X size={13} />
                    </button>
                  </span>
                ) : (
                  <>
                    <button type="button" onClick={() => setScopePicker("export")} disabled={totalWatchedCount === 0} className="inline-flex h-8 items-center gap-1 px-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-300 text-[10px] font-black transition-all cursor-pointer hover:bg-sky-500/20 disabled:opacity-40 disabled:cursor-not-allowed" title="Baixa a lista em um arquivo JSON (todos os servidores ou apenas o selecionado)">
                      <Download size={12} /> Exportar
                    </button>
                    <button type="button" onClick={() => setScopePicker("import")} className="inline-flex h-8 items-center gap-1 px-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-[10px] font-black transition-all cursor-pointer hover:bg-emerald-500/20" title="Importa itens de um arquivo JSON exportado anteriormente (todos os servidores ou apenas o selecionado)">
                      <Upload size={12} /> Importar
                    </button>
                  </>
                )}
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={event => {
                    handleImportFile(event.target.files?.[0] || null);
                    event.target.value = "";
                  }}
                />
              </div>
              {importFeedback && <p className="text-[10px] font-medium text-amber-300">{importFeedback}</p>}
            </div>

            {/* ÚNICA região com rolagem vertical: a lista de itens ocupa o
                espaço restante do modal (flex-1) e rola sozinha — cabeçalho,
                formulário e pesquisa acima permanecem parados. */}
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-4 py-2.5">
              {/* Lista */}
              {filteredItems.length === 0 ? (
                <p className="text-[11px] text-slate-500 text-center py-4">
                  {watchedItems.length === 0 ? `Nenhum item cadastrado ainda em ${selectedServer}.` : "Nenhum item corresponde à pesquisa."}
                </p>
              ) : (
                <div className="space-y-1">
                  {filteredItems.map(item => {
                    const copyKey = `item_${item.id}`;
                    // Linha em edição INLINE: o valor vira campo editável na
                    // própria linha (borda fúcsia destaca o estado).
                    const isEditing = inlineEdit?.id === item.id;
                    return (
                    <div key={item.id} className={`rounded-lg border bg-black/20 px-2.5 py-1.5 ${isEditing ? "border-fuchsia-500/50" : "border-[var(--th-line)]/40"}`}>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 min-w-0 flex items-center gap-1">
                        {/* Nome = botão de copiar (SOMENTE o nome exato, sem
                            valor/Tier/data). Mesmo padrão visual dos demais
                            copiar do app: hover revela o ícone, 1,5s de
                            "Copiado!". */}
                        <button
                          type="button"
                          onClick={() => copyText(copyKey, item.name)}
                          className={`group inline-flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-[11px] font-bold transition-colors cursor-copy ${
                            copiedKey === copyKey ? "bg-emerald-500/20 text-emerald-300" : "text-slate-100 hover:bg-white/10 hover:text-white"
                          }`}
                          title={copiedKey === copyKey ? "Nome copiado" : `Copiar "${item.name}"`}
                        >
                          {copiedKey === copyKey ? (
                            <><Check size={11} className="flex-shrink-0 text-emerald-400" /><span>Copiado!</span></>
                          ) : (
                            <><span className="truncate">{item.name}</span><Copy size={10} className="flex-shrink-0 opacity-0 group-hover:opacity-70 transition-opacity" /></>
                          )}
                        </button>
                        {/* Data da última alteração de VALOR — NA MESMA LINHA,
                            à frente do nome, em AMARELO (destacada e compacta). */}
                        {item.updatedAtMs ? (
                          <span className="flex-shrink-0 text-[8px] font-bold leading-tight text-amber-300 whitespace-nowrap">
                            {`(Atualizado dia ${formatItemUpdatedAt(item.updatedAtMs, timezoneOffsetMinutes)} horas)`}
                          </span>
                        ) : (
                          <span className="flex-shrink-0 text-[8px] leading-tight text-slate-500 whitespace-nowrap">(Sem registro de atualização)</span>
                        )}
                      </div>
                      {isEditing ? (
                        <>
                          {/* Valor em EDIÇÃO INLINE: input compacto no lugar do
                              valor + ✓ salvar (verde) e ✗ cancelar (cinza) —
                              mesmos ícones/cores dos demais confirmar/fechar
                              do app. Enter salva, Esc cancela. */}
                          <input
                            type="text"
                            inputMode="numeric"
                            autoFocus
                            value={inlineEdit.valueKk}
                            onChange={event => { setInlineEdit(prev => (prev ? { ...prev, valueKk: sanitizeDecimalKk(event.target.value) } : prev)); setInlineEditError(null); }}
                            onKeyDown={event => {
                              if (event.key === "Enter") { event.preventDefault(); saveInlineEdit(); }
                              if (event.key === "Escape") { event.preventDefault(); cancelInlineEdit(); }
                            }}
                            placeholder="Valor (kk)"
                            title="Valor em kk — até 1 casa decimal (ex.: 1,5). Enter salva, Esc cancela."
                            className="h-7 w-20 flex-shrink-0 rounded-md border border-fuchsia-500/60 bg-black/35 px-1.5 text-right font-mono text-[11px] text-amber-200 outline-none focus:border-fuchsia-400"
                          />
                          <button type="button" onClick={saveInlineEdit} className="p-1 rounded text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer flex-shrink-0" title="Salvar novo valor">
                            <Check size={13} strokeWidth={3} />
                          </button>
                          <button type="button" onClick={cancelInlineEdit} className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer flex-shrink-0" title="Cancelar edição">
                            <X size={13} />
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="font-mono text-[11px] text-amber-200 flex-shrink-0">{formatKkValue(item.valueKk, "kk")}</span>
                          <button type="button" onClick={() => startInlineEdit(item)} className="p-1 rounded text-sky-300 hover:bg-sky-500/15 transition-colors cursor-pointer flex-shrink-0" title="Editar valor nesta linha">
                            <Pencil size={12} />
                          </button>
                          {/* "ATUALIZAR P/ TODOS OS SERVIDORES" — mesma lógica
                              GLOBAL do modal Detalhes (núcleo compartilhado).
                              O 1º clique NUNCA aplica: abre confirmação inline
                              abaixo da linha. Usa o valor configurado do item. */}
                          {listApplyDone?.itemId === item.id ? (
                            <span className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[9px] font-black text-emerald-300 bg-emerald-500/15 flex-shrink-0" title={listApplyDone.count > 0 ? `Valor aplicado em ${listApplyDone.count} servidor(es)` : "Todos os servidores já estavam com este valor"}>
                              <Check size={10} strokeWidth={3} /> {listApplyDone.count > 0 ? `${listApplyDone.count} atualizado(s)` : "Já atualizado"}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setListApply(prev => (prev === item.id ? null : item.id))}
                              className={`p-1 rounded transition-colors cursor-pointer flex-shrink-0 ${listApply === item.id ? "text-amber-200 bg-amber-500/20" : "text-amber-300 hover:bg-amber-500/15"}`}
                              title={`Atualizar valor para todos os servidores — aplica ${formatKkValue(item.valueKk, "kk")} de "${item.name}" à Lista de Itens de TODOS os servidores; onde o item ainda não existir, ele é criado com este valor (pede confirmação)`}
                            >
                              <Globe size={12} />
                            </button>
                          )}
                          <button type="button" onClick={() => removeItem(item.id)} className="p-1 rounded text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer flex-shrink-0" title="Remover">
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div>
                    {/* Erro de validação da edição inline — dentro da própria
                        linha, compacto, mesmo tom dos erros do modal. */}
                    {isEditing && inlineEditError && (
                      <p role="alert" className="mt-1 text-[10px] font-medium text-rose-300">{inlineEditError}</p>
                    )}
                    {/* Confirmação INLINE da atualização global (sem segundo
                        modal) — idêntica em comportamento à do Detalhes:
                        Confirmar aplica em todos os servidores; Cancelar
                        descarta sem alterar nada. */}
                    {listApply === item.id && !isEditing && (
                      <div className="mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-1">
                        <AlertTriangle size={10} className="flex-shrink-0 text-amber-300" />
                        <span className="text-[9px] font-bold text-amber-200">
                          Aplicar <span className="font-mono text-amber-100">{formatKkValue(item.valueKk, "kk")}</span> a "{item.name}" em <span className="uppercase">todos os servidores</span>?
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => applyListGlobalValue(item)}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-black text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                            title="Confirmar: atualiza este item nas Listas de Itens de todos os servidores (cria o item onde ainda não existir)"
                          >
                            <Check size={10} strokeWidth={3} /> Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setListApply(null)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 text-[9px] font-black text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                            title="Cancelar: nenhuma alteração é feita"
                          >
                            <X size={10} /> Cancelar
                          </button>
                        </span>
                      </div>
                    )}
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: detalhes do personagem (botão Ver) ──────────────────────── */}
      {/* Clique fora fecha (mesmo mecanismo padrão) e descarta edição de
          valor em andamento — idêntico ao botão Fechar do cabeçalho. */}
      {detailResult && (
        <div
          className="app-modal-overlay fixed inset-0 z-[1200] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onMouseDown={event => { if (event.target === event.currentTarget) { setDetailResult(null); setDetailEdit(null); setDetailEditError(null); setDetailApply(null); setDetailApplyDone(null); setDetailBulkConfirm(null); setDetailBulkDone(null); resetDetailLocalState(); } }}
        >
          {/* LARGURA (77ª): o CSS de `.app-modal-frame` dimensiona pelo
              `.app-modal-size-*` (o max-w-* do Tailwind é ignorado pelo
              !important do frame) — sem a classe, este modal ficava nos
              36rem padrão com 7 colunas, forçando rolagem horizontal
              constante. Com a coluna RC (ajuste atual) são 8 colunas:
              `wide` (58rem) exibe todas sem rolagem; em telas estreitas o
              frame vira 100% e a rolagem continua como último recurso. */}
          <div className="app-modal-frame app-modal-size-wide w-full max-h-[88vh] flex flex-col rounded-xl border border-fuchsia-500/30 bg-[var(--th-bg-raised)] shadow-2xl shadow-black/60 overflow-hidden">
            <div className="flex-shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--th-line)]/40">
              <div className="flex items-center gap-2 min-w-0">
                <Package size={16} className="text-fuchsia-400 flex-shrink-0" />
                <span className="text-sm font-bold text-fuchsia-300 truncate">{detailResult.name || "Personagem"}</span>
                {detailResult.server && (
                  <span className="inline-flex items-center gap-1 rounded border border-fuchsia-500/30 bg-fuchsia-500/10 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide flex-shrink-0" title="Os valores desta tabela vêm da Lista de Itens deste servidor">
                    <Globe size={9} className="text-fuchsia-300" /> <ServerNameBadge server={detailResult.server} />
                  </span>
                )}
                {detailResult.url && (() => {
                  // Abertura do personagem — EXATAMENTE o mesmo mecanismo do
                  // botão da coluna "Link" da tabela principal (openLink
                  // compartilhado: marca o estado de aberto e usa o navegador
                  // PADRÃO via openExternal — nunca <a target="_blank">).
                  const detailAuctionKey = detailResult.id || detailResult.url || detailResult.name;
                  const detailLinkState = getLinkState ? getLinkState(detailAuctionKey) : "open";
                  const detailLinkLabel = detailLinkState === "last" ? "Último Aberto" : detailLinkState === "opened" ? "Aberto" : "Abrir leilão";
                  const detailLinkClass = detailLinkState === "last"
                    ? "border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                    : detailLinkState === "opened"
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/18"
                      : "border-amber-600/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20";
                  return (
                    <button
                      type="button"
                      onClick={() => (openLink ? openLink(detailAuctionKey, detailResult.url) : openExternalUrl(detailResult.url))}
                      onContextMenu={event => handleAuctionLinkContextMenu(event, `view_${detailAuctionKey}`, detailResult.url)}
                      title={`${detailLinkState === "last" ? "Último personagem aberto" : detailLinkState === "opened" ? "Este link já foi aberto neste dispositivo" : "Abrir personagem no Bazaar (navegador padrão)"}. Clique direito: copiar a URL do personagem (não abre).`}
                      className={`inline-flex items-center gap-0.5 rounded-lg border px-1.5 py-0.5 text-[9px] font-black transition-colors cursor-pointer flex-shrink-0 ${detailLinkClass}`}
                    >
                      <ExternalLink size={10} className="flex-shrink-0" /> {linkCopyFeedback?.key === `view_${detailAuctionKey}` ? <span className={linkCopyFeedback.ok ? "text-emerald-300" : "text-red-300"}>{linkCopyFeedback.ok ? "Copiado!" : "Falhou"}</span> : detailLinkLabel}
                    </button>
                  );
                })()}
              </div>
              <button type="button" onClick={() => { setDetailResult(null); setDetailEdit(null); setDetailEditError(null); setDetailApply(null); setDetailApplyDone(null); setDetailBulkConfirm(null); setDetailBulkDone(null); resetDetailLocalState(); }} className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer flex-shrink-0" title="Fechar">
                <X size={15} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-auto custom-scrollbar px-4 py-3 space-y-2">
              <table className="w-full text-[10px]">
                <thead>
                  <tr className="text-[8px] uppercase tracking-wider text-slate-400 border-b border-[var(--th-line)]/40">
                    {/* Colunas "Item da lista" e "Pós-Tier (kk)" foram REMOVIDAS
                        da exibição (os dados/cálculos internos permanecem —
                        watchedName segue nas chaves/títulos e unitValueKk segue
                        alimentando o totalKk). Layout compacto: o valor BASE
                        (o cadastrado na Lista de Itens do servidor) é editável
                        AQUI, na própria coluna Base; o Total é só calculado. */}
                    <th className="px-1.5 py-1.5 text-left">Item encontrado</th>
                    {/* LARGURA RESERVADA (78ª): as colunas EDITÁVEIS (Base e
                        Total) já nascem com a largura do estado de EDIÇÃO
                        (input w-16 + ✓ + ✗ ≈ 104px + paddings). Sem a
                        reserva, clicar no lápis alargava a célula ~50px e,
                        como a tabela usa layout automático, TODAS as outras
                        colunas eram redistribuídas na hora (datas quebravam,
                        botões empilhavam) — o modal inteiro "refluía" como se
                        tivesse sofrido zoom. Com a reserva, entrar/sair da
                        edição NÃO muda a geometria de nenhuma coluna. */}
                    <th className="px-1.5 py-1.5 text-right w-[116px] min-w-[116px]">Base (kk)</th>
                    <th className="px-1.5 py-1.5 text-center">Tier</th>
                    <th className="px-1.5 py-1.5 text-center">Qtd</th>
                    <th className="px-1.5 py-1.5 text-right w-[132px] min-w-[132px]">Total (kk)</th>
                    {/* RC (ajuste atual) — conversão do Total efetivo de CADA
                        item pela cotação DO SERVIDOR deste personagem, no
                        MESMO padrão do modal "Ver" da guia de quests (fonte
                        única formatItemRcText/computeItemRC). Acompanha em
                        tempo real as alterações de cotação (coinRates +
                        SERVER_COIN_RATES_EVENT — o mesmo caminho vivo do
                        rodapé) e respeita os ajustes locais de Total. */}
                    <th className="px-1.5 py-1.5 text-right">RC</th>
                    <th className="px-1.5 py-1.5 text-center">Última Atualização</th>
                    {/* Reserva também aqui (78ª): o feedback de sucesso/erro
                        substitui os botões Todos/Servidor por 2,5s — sem a
                        largura fixa, a troca refluía a tabela da mesma forma. */}
                    {/* EM LOTE (88ª): os MESMOS dois escopos dos botões
                        individuais, na MESMA ordem/estilo (Todos | Servidor),
                        integrados ao CABEÇALHO da própria coluna — aplicam o
                        valor BASE oficial de TODOS os itens deste personagem.
                        1º clique NUNCA executa (confirmação em linha no topo
                        da tabela); feedback agregado substitui por 5s. */}
                    <th className="px-1.5 py-1.5 text-center w-[130px] min-w-[130px]">
                      {(() => {
                        const bulkEligible = detailResult.matches.filter(match => resolveDetailBaseValueKk(match) >= 0.1).length;
                        return (
                          <span className="flex flex-col items-center gap-1">
                            <span>Atualizar</span>
                            {isBossUser && detailResult.matches.length > 0 && (detailBulkDone ? (
                              <span className={`inline-flex items-center gap-1 text-[8px] font-black tracking-wide ${detailBulkDone.ok ? "text-emerald-300" : "text-rose-300"}`} title={detailBulkDone.message}>
                                {detailBulkDone.ok ? <Check size={10} className="flex-shrink-0" /> : <AlertTriangle size={10} className="flex-shrink-0" />}
                                <span className="max-w-[104px] truncate">{detailBulkDone.message}</span>
                              </span>
                            ) : (
                              <span className="flex flex-wrap items-center justify-center gap-1">
                                <button
                                  type="button"
                                  disabled={bulkEligible === 0 || detailApplyBusy}
                                  onClick={() => { setDetailApply(null); setDetailBulkConfirm(prev => (prev === "all" ? null : "all")); }}
                                  className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors cursor-pointer ${detailBulkConfirm === "all" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                                  title={bulkEligible > 0 ? `EM LOTE — atualizar em todos os servidores: gravar o valor base dos ${bulkEligible} item(ns) deste personagem na Lista de Itens de TODOS os servidores (cria o item onde ainda não existir). Itens de outros personagens não são alterados.` : "Nenhum item com valor base válido — nada a atualizar."}
                                >
                                  <Globe size={9} className="flex-shrink-0" /> Todos
                                </button>
                                <button
                                  type="button"
                                  disabled={bulkEligible === 0 || detailApplyBusy}
                                  onClick={() => { setDetailApply(null); setDetailBulkConfirm(prev => (prev === "server" ? null : "server")); }}
                                  className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors cursor-pointer ${detailBulkConfirm === "server" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                                  title={bulkEligible > 0 ? `EM LOTE — atualizar neste servidor: gravar o valor base dos ${bulkEligible} item(ns) deste personagem SOMENTE na Lista de Itens de ${detailResult.server} — demais servidores e itens de outros personagens não são alterados.` : "Nenhum item com valor base válido — nada a atualizar."}
                                >
                                  <RefreshCw size={9} className="flex-shrink-0" /> Servidor
                                </button>
                              </span>
                            ))}
                          </span>
                        );
                      })()}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* Confirmação do LOTE (88ª) — mesmo padrão visual das
                      confirmações individuais (linha âmbar inline): o 1º
                      clique nos botões do cabeçalho NUNCA executa. */}
                  {isBossUser && detailBulkConfirm && !detailBulkDone && (() => {
                    const bulkEligible = detailResult.matches.filter(match => resolveDetailBaseValueKk(match) >= 0.1).length;
                    const bulkSkipped = detailResult.matches.length - bulkEligible;
                    return (
                      <tr className="border-b border-[var(--th-line)]/25 bg-amber-500/5">
                        <td colSpan={8} className="px-1.5 py-1.5">
                          <span className="inline-flex flex-wrap items-center gap-1.5 text-[9px] text-amber-200">
                            <AlertTriangle size={10} className="flex-shrink-0 text-amber-300" />
                            <span>
                              Gravar o valor base de <span className="font-bold">{bulkEligible} item(ns)</span> encontrados em <span className="font-bold">“{detailResult.name}”</span> {detailBulkConfirm === "all" ? "na Lista de Itens de TODOS os servidores" : <>SOMENTE na lista de <ServerNameBadge server={detailResult.server} nameClassName="font-bold" className="align-middle" /> (demais servidores intactos)</>}?
                              {bulkSkipped > 0 && <> <span className="text-slate-400">({bulkSkipped} sem valor base será(ão) ignorado(s).)</span></>}
                              {" "}Somente os itens deste personagem são alterados.
                            </span>
                            <button
                              type="button"
                              disabled={detailApplyBusy}
                              onClick={confirmDetailBulkUpdate}
                              className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {detailApplyBusy ? <RefreshCw size={9} className="animate-spin flex-shrink-0" /> : <Check size={9} className="flex-shrink-0" />} {detailApplyBusy ? "Atualizando…" : "Confirmar"}
                            </button>
                            <button
                              type="button"
                              disabled={detailApplyBusy}
                              onClick={() => setDetailBulkConfirm(null)}
                              className="rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-slate-300 hover:bg-slate-500/20 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <X size={9} className="flex-shrink-0" /> Cancelar
                            </button>
                          </span>
                        </td>
                      </tr>
                    );
                  })()}
                  {detailResult.matches.length === 0 && (
                    <tr>
                      {/* Personagem com Ouro relevante (> 1kk) e nenhum item
                          monitorado — resultado válido vindo da consulta do
                          Painel Bazaar (regra única hasRelevantLoot): o total
                          vem exclusivamente do Ouro, exibido no rodapé. */}
                      <td colSpan={8} className="px-1.5 py-2.5 text-center italic text-slate-500">
                        Nenhum item monitorado encontrado — o valor deste personagem vem apenas do Ouro.
                      </td>
                    </tr>
                  )}
                  {detailResult.matches.map((match, index) => {
                    const isEditingMatch = detailEdit?.matchIndex === index;
                    // Ajuste LOCAL do Total (kk) desta linha (memória apenas).
                    const isEditingTotalMatch = detailTotalEdit?.matchIndex === index;
                    const rowTotalOverride = detailTotalOverrides[detailTotalKey(index)];
                    // Chave do feedback de cópia — uma por linha do modal.
                    const detailCopyKey = `detail_item_${index}`;
                    // Confirmação/feedback do "Atualizar" — por linha.
                    const isConfirmingApply = detailApply?.matchIndex === index ? detailApply : null;
                    const applyDone = detailApplyDone?.matchIndex === index ? detailApplyDone : null;
                    // Valor BASE oficial da linha — o da Lista de Itens do
                    // servidor (o snapshot da consulta é só fallback). É o
                    // ÚNICO valor que o "Atualizar" propaga.
                    // Item na Lista de Itens do servidor: dá o valor BASE
                    // oficial da linha e o timestamp da última alteração de
                    // VALOR (coluna "Última Atualização").
                    const rowListedItem = resolveDetailListedItem(match);
                    const rowBaseValueKk = rowListedItem ? rowListedItem.valueKk : match.baseValueKk;
                    return (
                    <Fragment key={`${match.foundName}-${index}`}>
                    <tr className={`border-b border-[var(--th-line)]/25 ${isEditingMatch ? "bg-fuchsia-500/5" : ""} ${isConfirmingApply ? "!border-b-0 bg-amber-500/5" : ""}`}>
                      <td className="px-1.5 py-1.5 text-left">
                        {/* Nome do item = botão de COPIAR — mesmo padrão dos
                            demais copiar do app (copyText: hover revela o
                            ícone, 1,5s de "Copiado!"). Copia EXATAMENTE o
                            nome exibido (com [Tier x] quando presente) —
                            sem valor, quantidade ou qualquer outro dado. */}
                        <button
                          type="button"
                          onClick={() => copyText(detailCopyKey, match.foundName)}
                          className={`group inline-flex max-w-full min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left font-bold transition-colors cursor-copy ${
                            copiedKey === detailCopyKey ? "bg-emerald-500/20 text-emerald-300" : "text-slate-100 hover:bg-white/10 hover:text-white"
                          }`}
                          title={copiedKey === detailCopyKey ? "Nome copiado" : `Copiar "${match.foundName}"`}
                        >
                          {copiedKey === detailCopyKey ? (
                            <><Check size={10} className="flex-shrink-0 text-emerald-400" /><span>Copiado!</span></>
                          ) : (
                            <><span className="truncate">{match.foundName}</span><Copy size={9} className="flex-shrink-0 opacity-0 group-hover:opacity-70 transition-opacity" /></>
                          )}
                        </button>
                      </td>
                      <td className="px-1.5 py-1.5 text-right font-mono text-slate-200">
                        {/* VALOR BASE — o valor cadastrado na Lista de Itens do
                            SERVIDOR deste personagem (fonte única de preço). A
                            EDIÇÃO mora AQUI (antes ficava na coluna Total, o
                            que induzia a digitar o total como base): o lápis
                            edita o BASE deste item na lista do servidor,
                            reprecificando na hora os personagens dele; outros
                            servidores permanecem intactos. É ESTE valor — e
                            somente ele — que o botão "Atualizar" propaga.
                            Enter salva, Esc cancela. */}
                        {isEditingMatch ? (
                          <span className="inline-flex items-center justify-end gap-1">
                            <input
                              type="text"
                              inputMode="numeric"
                              autoFocus
                              value={detailEdit.value}
                              onChange={event => { setDetailEdit(prev => (prev ? { ...prev, value: sanitizeDecimalKk(event.target.value) } : prev)); setDetailEditError(null); }}
                              onKeyDown={event => {
                                if (event.key === "Enter") { event.preventDefault(); saveDetailEdit(); }
                                if (event.key === "Escape") { event.preventDefault(); setDetailEdit(null); setDetailEditError(null); }
                              }}
                              placeholder="Base (kk)"
                              title={`Novo valor BASE (kk, até 1 casa decimal) de "${match.watchedName}" em ${detailResult.server}. Enter salva, Esc cancela.`}
                              className="h-6 w-16 rounded-md border border-fuchsia-500/60 bg-black/35 px-1.5 text-right font-mono text-[10px] text-amber-200 outline-none focus:border-fuchsia-400"
                            />
                            <button type="button" onClick={saveDetailEdit} className="p-0.5 rounded text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer" title={`Salvar novo valor base na Lista de Itens de ${detailResult.server}`}>
                              <Check size={12} strokeWidth={3} />
                            </button>
                            <button type="button" onClick={() => { setDetailEdit(null); setDetailEditError(null); }} className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" title="Cancelar">
                              <X size={12} />
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-end gap-1">
                            <span title={`Valor BASE de "${match.watchedName}" na Lista de Itens de ${detailResult.server} — é este valor que o "Atualizar" propaga`}>{formatKkValue(rowBaseValueKk, "kk")}</span>
                            <button
                              type="button"
                              onClick={() => { setDetailEdit({ matchIndex: index, value: String(rowBaseValueKk).replace(".", ",") }); setDetailEditError(null); }}
                              className="p-0.5 rounded text-sky-300 hover:bg-sky-500/15 transition-colors cursor-pointer"
                              title={`Editar o valor base de "${match.watchedName}" na Lista de Itens de ${detailResult.server} (atualiza a lista do servidor e os cálculos dos personagens dele)`}
                            >
                              <Pencil size={10} />
                            </button>
                          </span>
                        )}
                      </td>
                      <td className="px-1.5 py-1.5 text-center font-mono">
                        {match.tier > 0
                          ? <span className="text-fuchsia-300 font-bold" title={`+${match.tier * 30}% sobre o valor base`}>{match.tier}</span>
                          : <span className="text-slate-600">—</span>}
                      </td>
                      <td className="px-1.5 py-1.5 text-center font-mono text-slate-200">{match.amount}</td>
                      <td className="px-1.5 py-1.5 text-right font-mono font-bold text-amber-200">
                        {/* TOTAL — calculado (base × Tier × quantidade) com
                            AJUSTE LOCAL opcional: itens com Tier nem sempre
                            seguem o +30% padrão, então o lápis permite
                            corrigir o Total deste personagem. O ajuste é
                            PERSISTIDO localmente (localStorage por usuário/
                            dispositivo, por personagem+item) e sobrevive a
                            fechar/reabrir o modal, trocar de guia e reiniciar
                            o app e PERMANECE em novas consultas/
                            sincronizações (preservação indefinida — remova
                            limpando o campo). NUNCA alimenta a Lista de
                            Itens, o "Atualizar" ou o Firestore — apenas os
                            cálculos locais do modal (soma + conversão RC). */}
                        {isEditingTotalMatch ? (
                          <span className="inline-flex items-center justify-end gap-1">
                            <input
                              type="text"
                              inputMode="numeric"
                              autoFocus
                              value={detailTotalEdit.value}
                              onChange={event => setDetailTotalEdit(prev => (prev ? { ...prev, value: sanitizeDecimalKk(event.target.value) } : prev))}
                              onKeyDown={event => {
                                if (event.key === "Enter") { event.preventDefault(); saveDetailTotalEdit(index); }
                                if (event.key === "Escape") { event.preventDefault(); setDetailTotalEdit(null); }
                              }}
                              placeholder="Total (kk)"
                              title={`Total (kk) ajustado de "${match.foundName}" — SOMENTE nesta visualização (até 1 casa decimal). Enter aplica, Esc cancela; vazio volta ao calculado.`}
                              className="h-6 w-16 rounded-md border border-amber-500/60 bg-black/35 px-1.5 text-right font-mono text-[10px] text-amber-200 outline-none focus:border-amber-400"
                            />
                            <button type="button" onClick={() => saveDetailTotalEdit(index)} className="p-0.5 rounded text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer" title="Aplicar o ajuste local (salvo só neste dispositivo, para este personagem e este item — preservado em novas consultas e recarregamentos; nada vai ao Firestore)">
                              <Check size={12} strokeWidth={3} />
                            </button>
                            <button type="button" onClick={() => setDetailTotalEdit(null)} className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" title="Cancelar">
                              <X size={12} />
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-end gap-1">
                            {rowTotalOverride !== undefined ? (
                              <>
                                <span className="text-sky-300" title={`Total ajustado localmente (calculado: ${formatKkValue(match.totalKk, "kk")}) — salvo só neste dispositivo para este personagem, mantido até uma nova consulta; nada é gravado no Firestore`}>{formatKkValue(rowTotalOverride, "kk")}</span>
                                <span className="rounded border border-sky-500/40 bg-sky-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-sky-300" title="Ajuste local deste personagem (salvo neste dispositivo) — mantido até uma nova consulta substituir a lista">local</span>
                                <button
                                  type="button"
                                  onClick={() => removeDetailTotalOverride(index)}
                                  className="p-0.5 rounded text-slate-500 hover:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer"
                                  title={`Descartar o ajuste local e voltar ao total calculado (${formatKkValue(match.totalKk, "kk")})`}
                                >
                                  <RotateCcw size={11} />
                                </button>
                              </>
                            ) : (
                              <span title={`base ${formatKkValue(match.baseValueKk, "kk")} × (1 + 0,3 × ${match.tier}) × ${match.amount}`}>{formatKkValue(match.totalKk, "kk")}</span>
                            )}
                            <button
                              type="button"
                              onClick={() => { setDetailTotalEdit({ matchIndex: index, value: String(rowTotalOverride !== undefined ? rowTotalOverride : match.totalKk).replace(".", ",") }); }}
                              className="p-0.5 rounded text-sky-300 hover:bg-sky-500/15 transition-colors cursor-pointer"
                              title={`Ajustar o Total (kk) de "${match.foundName}" para este personagem (itens com Tier fora do padrão de +30%). Salvo só neste dispositivo e mantido até uma nova consulta; nada vai ao Firestore nem afeta outros usuários.`}
                            >
                              <Pencil size={10} />
                            </button>
                          </span>
                        )}
                      </td>
                      {/* RC (ajuste atual) — MESMO padrão/célula do modal
                          "Ver" da guia de quests: conversão do Total EFETIVO
                          da linha (ajuste local > calculado —
                          detailEffectiveMatchKk, o mesmo da soma do rodapé)
                          pela cotação DO SERVIDOR deste personagem (rateFor,
                          vivo via SERVER_COIN_RATES_EVENT: mudar a cotação
                          atualiza na hora). Fonte única formatItemRcText —
                          nenhuma fórmula nova. */}
                      <td className="px-1.5 py-1.5 text-right font-mono font-bold text-emerald-300" title={rateFor(detailResult.server) > 0 ? `Conversão do Total (kk) deste item pela cotação de ${detailResult.server} (${String(rateFor(detailResult.server)).replace(".", ",")}k por 1000 RC) — mesma fórmula do restante do aplicativo; acompanha as alterações da cotação em tempo real.` : `Defina a cotação do RC de ${detailResult.server} (no rodapé deste modal ou na Lista de Itens) para converter em RC.`}>
                        {formatItemRcText(rateFor(detailResult.server), detailEffectiveMatchKk(index, match))}
                      </td>
                      <td className="px-1.5 py-1.5 text-center">
                        {/* ÚLTIMA ATUALIZAÇÃO — quando o VALOR deste item foi
                            modificado pela última vez na Lista de Itens
                            DESTE servidor (timestamp real gravado na edição:
                            a data só muda quando o valor muda). NÃO é a data
                            da consulta nem a de inclusão do personagem. Item
                            legado sem registro (ou removido da lista) mostra
                            "—" — nunca uma data inventada. */}
                        {rowListedItem?.updatedAtMs ? (
                          /* Sem nowrap (77ª): sob aperto, data e hora quebram
                             em duas linhas em vez de alargar a tabela e
                             forçar rolagem horizontal. */
                          <span className="font-mono text-[9px] leading-tight text-amber-300" title={`Última alteração do valor de "${match.watchedName}" na Lista de Itens de ${detailResult.server}`}>
                            {formatItemUpdatedAt(rowListedItem.updatedAtMs, timezoneOffsetMinutes)}
                          </span>
                        ) : (
                          <span className="text-slate-600" title={rowListedItem ? "Sem registro de atualização do valor" : "Item não está mais na Lista de Itens deste servidor"}>—</span>
                        )}
                      </td>
                      <td className="px-1.5 py-1.5 text-center">
                        {/* "ATUALIZAR" — PADRÃO ÚNICO dos modais "Ver": dois
                            botões por item (Todos = todos os servidores;
                            Servidor = só o deste personagem), aplicando o
                            valor BASE oficial. O 1º clique NUNCA aplica:
                            abre a confirmação inline abaixo da linha. */}
                        {applyDone ? (
                          <span className={`inline-flex items-center gap-1 text-[8px] font-black uppercase tracking-wide ${applyDone.ok ? "text-emerald-300" : "text-rose-300"}`} title={applyDone.message}>
                            {applyDone.ok ? <Check size={10} className="flex-shrink-0" /> : <AlertTriangle size={10} className="flex-shrink-0" />}
                            <span className="max-w-[90px] truncate">{applyDone.message}</span>
                          </span>
                        ) : (
                          /* flex-wrap (77ª): sem espaço, "Servidor" desce
                             para a linha de baixo em vez de alargar a
                             coluna e cortar o restante da tabela. */
                          <span className="flex flex-wrap items-center justify-center gap-1">
                            <button
                              type="button"
                              disabled={detailApplyBusy}
                              onClick={() => setDetailApply(prev => (prev?.matchIndex === index && prev.scope === "all" ? null : { matchIndex: index, scope: "all" }))}
                              className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors cursor-pointer ${isConfirmingApply?.scope === "all" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                              title={`Atualizar em todos os servidores: gravar ${formatKkValue(rowBaseValueKk, "kk")} como valor base de "${match.watchedName}" na Lista de Itens de TODOS os servidores (cria o item onde ainda não existir).`}
                            >
                              <Globe size={9} className="flex-shrink-0" /> Todos
                            </button>
                            <button
                              type="button"
                              disabled={detailApplyBusy}
                              onClick={() => setDetailApply(prev => (prev?.matchIndex === index && prev.scope === "server" ? null : { matchIndex: index, scope: "server" }))}
                              className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors cursor-pointer ${isConfirmingApply?.scope === "server" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                              title={`Atualizar neste servidor: gravar ${formatKkValue(rowBaseValueKk, "kk")} como valor base de "${match.watchedName}" SOMENTE na lista de ${detailResult.server} — os demais servidores não são alterados (recria o item se ele tiver sido removido desta lista).`}
                            >
                              <RefreshCw size={9} className="flex-shrink-0" /> Servidor
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                    {/* Confirmação INLINE (padrão único dos modais "Ver"):
                        linha compacta logo abaixo do item, explícita sobre o
                        ESCOPO escolhido. Confirmar aplica; Cancelar descarta. */}
                    {isConfirmingApply && !applyDone && (
                      <tr className="border-b border-[var(--th-line)]/25 bg-amber-500/5">
                        <td colSpan={8} className="px-1.5 pb-1.5 pt-0">
                          <span className="inline-flex flex-wrap items-center gap-1.5 text-[9px] text-amber-200">
                            <AlertTriangle size={10} className="flex-shrink-0 text-amber-300" />
                            <span>
                              Gravar <span className="font-mono font-bold">{formatKkValue(rowBaseValueKk, "kk")}</span> como valor base de <span className="font-bold">“{match.watchedName}”</span> {isConfirmingApply.scope === "all" ? "na Lista de Itens de TODOS os servidores" : <>SOMENTE na lista de <ServerNameBadge server={detailResult.server} nameClassName="font-bold" className="align-middle" /> (demais servidores intactos)</>}?
                            </span>
                            <button
                              type="button"
                              disabled={detailApplyBusy}
                              onClick={confirmDetailOfficialUpdate}
                              className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {detailApplyBusy ? <RefreshCw size={9} className="animate-spin flex-shrink-0" /> : <Check size={9} className="flex-shrink-0" />} {detailApplyBusy ? "Atualizando…" : "Confirmar"}
                            </button>
                            <button
                              type="button"
                              disabled={detailApplyBusy}
                              onClick={() => setDetailApply(null)}
                              className="rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-slate-300 hover:bg-slate-500/20 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <X size={9} className="flex-shrink-0" /> Cancelar
                            </button>
                          </span>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                    );
                  })}
                </tbody>
              </table>

              {detailEditError && (
                <p role="alert" className="text-[10px] font-medium text-rose-300">{detailEditError}</p>
              )}

              {(() => {
                // ── TOTAIS DO MODAL (recalculados na hora) ────────────────
                // Com AJUSTE LOCAL em alguma linha, o total do personagem é
                // RECALCULADO: soma dos Totais efetivos (ajustado > calculado)
                // + Ouro (uma única vez). Sem ajuste, mantém exatamente o
                // total original da consulta. Nada disso é persistido.
                const hasLocalTotals = Object.keys(detailTotalOverrides).length > 0;
                const localSumKk = detailResult.matches.reduce((acc, m, i) => acc + detailEffectiveMatchKk(i, m), 0);
                const displayTotalKk = hasLocalTotals
                  ? Math.round((localSumKk + (detailResult.goldKk || 0)) * 10) / 10
                  : detailResult.totalKk;
                // Cotação do SERVIDOR deste personagem (mesma configuração
                // persistente editada na Lista de Itens); 0 = não definida.
                const detailServerRate = rateFor(detailResult.server);
                return (
              <div className="rounded-lg border border-fuchsia-500/25 bg-fuchsia-500/5 px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                <span className="text-slate-300">
                  Total do personagem: <span className="font-mono font-bold text-amber-200">{formatKkValue(displayTotalKk, "kk")}</span>
                  {hasLocalTotals && (
                    <span className="ml-1 rounded border border-sky-500/40 bg-sky-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-sky-300" title={`Recalculado com os ajustes locais de Total (original da consulta: ${formatKkValue(detailResult.totalKk, "kk")}). Ajustes salvos só neste dispositivo, mantidos até uma nova consulta — nada vai ao Firestore.`}>
                      ajustes locais
                    </span>
                  )}
                </span>
                {(detailResult.goldKk || 0) > 0 && (
                  <span className="text-slate-300" title="Ouro lido na página do leilão, convertido para kk (1.000.000 gold = 1kk) e já somado ao total acima — uma única vez.">
                    Inclui Ouro: <span className="font-mono font-bold text-yellow-300">{formatKkValue(detailResult.goldKk || 0, "kk")}</span>
                  </span>
                )}
                {/* ── CONVERSÃO RC — cotação DO SERVIDOR deste personagem ──
                    Mesma configuração persistente da Lista de Itens
                    (appSettings/global.serverCoinRates): o lápis edita AQUI a taxa
                    do servidor e ela vira a cotação de todo o módulo para
                    ele, na hora — sem nova consulta ao Bazaar. */}
                {detailRateEdit !== null ? (
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    Coin (k) de <ServerNameBadge server={detailResult.server} className="align-middle" />:
                    <input
                      type="text"
                      inputMode="decimal"
                      autoFocus
                      value={detailRateEdit}
                      onChange={event => { setDetailRateEdit(sanitizeDecimalKk(event.target.value)); setDetailRateError(null); }}
                      onKeyDown={event => {
                        if (event.key === "Enter") { event.preventDefault(); saveDetailRate(detailResult.server); }
                        if (event.key === "Escape") { event.preventDefault(); setDetailRateEdit(null); setDetailRateError(null); }
                      }}
                      placeholder="ex: 2,5"
                      title={`Cotação de ${detailResult.server} (k por 1000 RC, até 1 casa decimal) — a MESMA configuração da Lista de Itens. Enter salva, Esc cancela; vazio remove.`}
                      className="h-6 w-16 rounded-md border border-amber-500/60 bg-black/35 px-1.5 text-right font-mono text-[10px] text-amber-200 outline-none focus:border-amber-400"
                    />
                    <button type="button" onClick={() => saveDetailRate(detailResult.server)} className="p-0.5 rounded text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer" title={`Salvar a cotação de ${detailResult.server} (persistida na conta — passa a valer em todos os cálculos deste servidor)`}>
                      <Check size={12} strokeWidth={3} />
                    </button>
                    <button type="button" onClick={() => { setDetailRateEdit(null); setDetailRateError(null); }} className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" title="Cancelar">
                      <X size={12} />
                    </button>
                  </span>
                ) : detailServerRate > 0 ? (
                  <span className="inline-flex items-center gap-1 text-slate-300" title={`floor((${displayTotalKk} / ${detailServerRate}) × 1000) — mesma fórmula de conversão do restante do aplicativo, com a cotação de ${detailResult.server}`}>
                    Em RC (coin de <ServerNameBadge server={detailResult.server} className="align-middle" /> a {String(detailServerRate).replace(".", ",")}k): <span className="font-mono font-bold text-emerald-300">{computeItemRC(detailServerRate, displayTotalKk).toLocaleString("de-DE")} RC</span>
                    {detailRateSaved && <span className="inline-flex items-center gap-0.5 text-[9px] font-black text-emerald-300"><Check size={10} strokeWidth={3} /> Salvo</span>}
                    <button
                      type="button"
                      onClick={() => { setDetailRateEdit(String(detailServerRate).replace(".", ",")); setDetailRateError(null); }}
                      className="p-0.5 rounded text-sky-300 hover:bg-sky-500/15 transition-colors cursor-pointer"
                      title={`Editar a cotação do RC de ${detailResult.server} — mesma configuração da Lista de Itens; ao salvar vira a taxa deste servidor em todo o módulo`}
                    >
                      <Pencil size={10} />
                    </button>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    Sem cotação do RC para <ServerNameBadge server={detailResult.server} className="align-middle" /> — sem conversão.
                    <button
                      type="button"
                      onClick={() => { setDetailRateEdit(""); setDetailRateError(null); }}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-black text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
                      title={`Definir agora a cotação de ${detailResult.server} (k por 1000 RC) — mesma configuração da Lista de Itens`}
                    >
                      <Coins size={10} /> Definir cotação
                    </button>
                  </span>
                )}
                {detailRateError && <span role="alert" className="text-[9px] font-medium text-rose-300 basis-full">{detailRateError}</span>}
                <span className="text-[9px] text-slate-500 basis-full">
                  Tier: valor base × (1 + 0,3 × Tier). Conversão RC: floor((total ÷ coin do servidor) × 1000). Ajustes de Total são locais deste dispositivo (por personagem) e valem até uma nova consulta substituir a lista.
                </span>
              </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ── Seleção do navegador — método TRAVADO no novo (API JSON) ───────── */}
      <BazaarBrowserModal
        open={isBrowserModalOpen}
        forcedMethod="novo"
        allowForceQuery
        onCancel={() => setIsBrowserModalOpen(false)}
        onConfirm={(browserKey, browserOrder, cleanProfile, retryBrowsers, speedMode, retryCounts, _method, questSource, forceQuery) => {
          setIsBrowserModalOpen(false);
          // `questSource`: identificação das quests (Bosstiary × Quests)
          // escolhida no modal — respeitada na consulta inteira.
          void executeItemsQuery({ browserKey, browserOrder, cleanProfile, retryBrowsers, speedMode, retryCounts, questSource, forceQuery });
        }}
      />
    </div>
  );
}

/**
 * Campos de valor em kk aceitam ATÉ UMA casa decimal (vírgula ou ponto):
 * "1,5", "12.3", "125". Mantém dígitos e um único separador; máximo de uma
 * casa após o separador.
 */
function sanitizeDecimalKk(raw: string): string {
  let text = String(raw || "").replace(/[^\d.,]+/g, "").slice(0, 11);
  // Um único separador (o primeiro vale); demais são removidos.
  const sepIndex = text.search(/[.,]/);
  if (sepIndex >= 0) {
    const head = text.slice(0, sepIndex + 1);
    const tail = text.slice(sepIndex + 1).replace(/[.,]+/g, "");
    text = head + tail.slice(0, 1); // no máximo 1 casa decimal
  }
  return text;
}

/**
 * Converte o texto do campo em número kk com 1 casa decimal.
 * null = inválido (vazio, zero, formato errado).
 */
function parseDecimalKk(raw: string): number | null {
  const text = String(raw || "").trim().replace(",", ".");
  if (!/^\d+(\.\d)?$/.test(text)) return null;
  const value = Math.round(Number(text) * 10) / 10;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** "dd/MM às HH:mm" da última atualização do item, no fuso configurado —
 * formato ÚNICO compartilhado com o modal Lucro Esperado (116ª). */
const formatItemUpdatedAt = formatWatchedUpdatedAt;
