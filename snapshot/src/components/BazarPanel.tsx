import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ServerNameBadge, renderServerOption } from "./ServerIdentity";
import bazarBgUrl from "../assets/bazar-bg.webp"; // WebP: 1,78 MB → ~157 KB (mesma imagem)
import { AlertTriangle, ArrowDownUp, BarChart3, Check, CheckCircle2, ChevronDown, ChevronUp, Coins, Copy, Crown, ExternalLink, Eye, EyeOff, Filter, FlagTriangleRight, Flame, Globe, Package, Plus, RefreshCw, RotateCcw, ShieldAlert, ShoppingBag, Sparkles, Star, Target, Users, X } from "lucide-react";
import BazaarItemsPanel from "./BazaarItemsPanel";
import BazaarInlinePurchaseForm from "./BazaarInlinePurchaseForm";
import BazaarStatsPanel from "./BazaarStatsPanel";
import BazaarSearchFiltersModal from "./BazaarSearchFiltersModal";
import BazaarUsedFiltersModal from "./BazaarUsedFiltersModal";
import BazaarBrowserModal, { BAZAAR_BROWSER_KEY, BAZAAR_BROWSER_ORDER_KEY, BAZAAR_METHOD_KEY, BAZAAR_QUEST_SOURCE_KEY, BAZAAR_RETRY_BROWSERS_KEY, BAZAAR_RETRY_COUNTS_KEY, BAZAAR_SPEED_MODE_KEY, DEFAULT_BAZAAR_METHOD, DEFAULT_BAZAAR_QUEST_SOURCE, DEFAULT_BROWSER_ORDER, normalizeBazaarMethod, normalizeBazaarQuestSource, normalizeRetryCounts } from "./BazaarBrowserModal";
import type { BazaarRetryCounts } from "./BazaarBrowserModal";
import type { BazaarSpeedMode } from "./BazaarBrowserModal";
import type { BazaarMethod } from "./BazaarBrowserModal";
import type { BazaarQuestSource } from "./BazaarBrowserModal";
import ConfirmModal from "./ConfirmModal";
import FriendsSummaryModal, { buildServerSummaries, buildVocationCountsByServer } from "./FriendsSummaryModal";
import AutoBidModal from "./AutoBidModal";
import OverviewFiltersModal from "./OverviewFiltersModal";
import UserFilterModal from "./UserFilterModal";
import { DEFAULT_OVERVIEW_FILTERS, useOverviewFilters } from "../hooks/useOverviewFilters";
import { FilterDateMax, FilterInline, FilterMulti, FilterNumber } from "./FilterTypes";
import type { Character, CharacterBazaarItemsSnapshot, PartyTab, WaitingService, Vocation } from "../types";
import { useAuth } from "../context/AuthContext";
import { getManualSyncCooldownRemainingMs, markManualSyncAttempt, publishOfficialBazaarList, readOfficialBazaarCache, removeBazaarInterest, removeBazaarInterestsForAuctions, setBazaarInterest, syncBazaarInterests, syncOfficialBazaarList, type BazaarInterestMap, type OfficialBazaarMetadata } from "../services/bazaarOfficialService";
import { applyValueOverlay, buildValueOverlay, clearBazaarValueOverlay, computeAutoRemoveAuctions, parseAutoRemoveLimit, readBazaarValueOverlay, sanitizeAutoRemoveLimit, saveBazaarValueOverlay } from "../utils/bazaarValueRefresh";
import { BAZAR_NOTIFY_MINUTES_MAX, BAZAR_NOTIFY_MINUTES_MIN, BAZAR_NOTIFY_SETTINGS_CHANGED_EVENT, BAZAR_REPEAT_ALERT_CHANGED_EVENT, clampBazarNotifyMinutes, formatDateTimeWithOffset, formatDuration, formatTimeZoneOffset, getBazarEndUntilAtConfiguredTime, getDefaultBazarEndUntil, getDeviceTimezoneOffsetMinutes, normalizeAuctionEndTimestamp, parseDateTimeLocalWithOffset, readBazarNotifyMinutes, readBazarRepeatAlert, saveBazarRepeatAlert } from "../utils/bazaarTime";
import { copyTextToClipboard } from "../utils/clipboard";
// 105ª: badge "Encerra" e núcleo "Valor Itens/modal Ver" movidos para
// módulos próprios (fonte única com o modal "Próximo Bid" do rodapé).
import { AuctionEndBadge, isAuctionStillActive } from "./AuctionEndBadge";
import { hasRelevantLoot, itemsViewFromAuction, itemsViewFromLocalResult, questsViewAdjustedTotalKk, questsViewItemKey, readQuestsViewOverrides, reconcileQuestsViewOverrides, saveQuestsViewOverrides, type AuctionWithEmbeddedItems, type QuestsItemsDetailView, type QuestsViewOverride, type QuestsViewOverridesMap } from "../utils/bazaarItemsDetailView";
import { persistQuestsViewItemValue } from "../services/bazaarTelegramWatchService";
import { bazaarCharacterKey } from "../utils/bazaarCharacterKey";

/**
 * 132ª — CHAVE da personalização do modal "Ver": IDENTIDADE `nome|servidor`
 * (estável entre rotações/repostagens), com fallback para a chave antiga
 * (id de leilão) quando nome/servidor faltarem. É a MESMA identidade usada
 * nas entradas de `bazaarItemValues/{uid}` lidas pelo watcher do Telegram.
 */
function questsOverrideKeyFor(ref: { name?: string; server?: string }, fallbackKey = ""): string {
  return bazaarCharacterKey(ref?.name, ref?.server) || fallbackKey;
}


import { recordLastBidSnapshot, removeLastBidSnapshot, removeLastBidSnapshotsByAuctionKeys } from "../utils/bazaarLastBids";
// Reexportação de compatibilidade: o BazaarItemsPanel importa o badge daqui.
export { AuctionEndBadge };
import { syncNotificationPrefsToCloud } from "../services/notificationPrefsSyncService";
import { syncBazaarEndingAlerts } from "../services/bazaarInterestNotificationService";
import { buildBazaarBidUrl, extractBazaarAuctionId, parseBidAmount, sanitizeBidInput } from "../utils/bazaarBid";
import { appendDescriptionSelection, buildBazaarCharacterDescription, getVocationAbbreviation, getVocationBadgeClass, joinDescriptionSelection, type BazaarDescriptionSelectionEntry } from "../utils/bazaarCharacterDescription";
import { readBazaarDefaultBid, resolveBazaarBid, saveBazaarDefaultBid } from "../utils/bazaarDefaultBid";
import { loadUIState, saveUIState, loadNotifications } from "../storage";
import { SERVER_OPTIONS, normalizeServerName, serverKey } from "../constants/servers";
import { computeUserPriority } from "../utils/bazaarUserPriority";
import { collectBusyIdsForQuest } from "../utils/questEligibility";
// ── Coluna "Valor Itens (kk)" (integração Quests↔Itens) ─────────────────────
// A guia Quests REAPROVEITA a última consulta da guia Itens (persistida
// LOCALMENTE em `rubinot_bazaar_items_last_query` — nunca Firestore): mesma
// fonte, mesmos valores efetivos (effectiveTotalKk: correção manual >
// calculado), mesma formatação kk (trimZeros). Cruzamento por auction.id
// (mesmo id nas duas consultas) — nenhuma consulta nova ao site.
import {
  BAZAAR_WATCHED_ITEMS_UPDATED_EVENT,
  applyOfficialWatchedItemUpdate,
  findServerWatchedItem,
  parseDecimalKkText,
  sanitizeDecimalKkText,
  BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT,
  buildCharacterMatches,
  buildWatchlistIndex,
  canonicalServerKey,
  deriveWatchedBaseKkFromTotal,
  collectAllWatchKeys,
  getServerWatchedItems,
  carryManualTotalsForward,
  loadItemsLastQuery,
  loadWatchedItemsByServer,
  parseTieredItemName,
  saveItemsLastQuery,
  type BazaarItemsCharacterResult,
  type BazaarItemsLastQuery,
  type ItemsCharacterSkills,
  type RawItemMatch,
  type WatchedItem,
} from "../utils/bazaarWatchedItems";
// Cotação do RC POR SERVIDOR (fonte GLOBAL: appSettings/global.serverCoinRates,
// espelhada em localStorage para leitura síncrona) — mesma configuração
// editada na guia Itens (Lista de Itens / modal Ver).
import { SERVER_COIN_RATES_EVENT, getServerCoinRate, readLocalCoinRates, saveOfficialServerCoinRate } from "../utils/bazaarCoinRates";
import { computeItemRC, formatItemRcText, formatKkValue as formatKkValueBase } from "../utils/itemSale";

/**
 * Formatação de kk da coluna "Valor Itens (kk)" — MESMA regra da guia Itens:
 * até 1 casa decimal, sem zeros à direita ("1,5kk", nunca "1,50kk").
 */
function formatItemsKk(value: number): string {
  return formatKkValueBase(value, "kk", true);
}

// hasRelevantLoot / QuestsItemsDetailView / personalização LOCAL do modal
// "Ver" (QuestsViewOverride, readQuestsViewOverrides, questsViewItemKey,
// questsViewAdjustedTotalKk) e os construtores itemsViewFromLocalResult /
// itemsViewFromAuction foram MOVIDOS para utils/bazaarItemsDetailView.ts na
// 105ª tarefa (corpos idênticos — fonte única): o painel "Próximo Bid" do
// rodapé calcula o "Valor dos Itens" exatamente como esta guia, sem
// importar o BazarPanel (lazy) no rodapé.

/** "2,5" | "12.3" | "125" → número ≥ 0; vazio/inválido = null (campo volta ao automático). */
function parseQuestsViewNumber(text: string): number | null {
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  const value = Number(trimmed.replace(",", "."));
  return Number.isFinite(value) && value >= 0 ? value : null;
}
/** kk com até 1 casa decimal no formato de digitação ("1,5"). */
function questsViewInputText(value: number): string {
  return String(Math.round((Number(value) || 0) * 10) / 10).replace(".", ",");
}
/** RC inteiro formatado ("4.533 RC") ou "—" sem cotação — delega para a
 *  FONTE ÚNICA formatItemRcText (ajuste atual: compartilhada com o modal
 *  "Ver"/Detalhes da guia Itens, zero divergência entre os modais). */
function questsViewRcText(coinRate: number, kk: number): string {
  return formatItemRcText(coinRate, kk);
}
/**
 * SNAPSHOT DE ITENS PARA A COMPRA (botão "Comprado" da guia Quests).
 *
 * Monta o `CharacterBazaarItemsSnapshot` persistido no personagem a partir
 * dos dados JÁ OBTIDOS pelo painel — nenhuma nova consulta ao Bazaar. Mesmas
 * DUAS fontes (e mesma prioridade) da coluna "Valor Itens (kk)":
 *
 *   1. LOCAL (dispositivo do Boss): última consulta da guia Itens, com os
 *      matches COMPLETOS (item da lista, base, pós-Tier) e a correção manual
 *      — cópia idêntica à do fluxo "Bazaar → Itens → Comprado";
 *   2. EMBUTIDA (campos `items*` da lista oficial): matches resumidos
 *      (foundName/tier/amount/totalKk). Os campos que o resumo não carrega
 *      são reconstruídos pela MESMA fórmula oficial do Tier
 *      (unit = base × (1 + 0,3 × tier) ⇒ base = unit ÷ (1 + 0,3 × tier)),
 *      sem inventar regra nova; o "item da lista" recebe o próprio nome
 *      encontrado (o resumo publicado não guarda o nome da lista).
 *
 * PERSONALIZAÇÕES DO MODAL "VER" (correção da auditoria): quando o usuário
 * personalizou valores no modal "Ver" (valor de item e/ou Ouro — override
 * LOCAL indexado pela auctionKey), o snapshot importa esses valores
 * EFETIVOS: `totalKk` da linha personalizada recebe o valor editado e o
 * total do personagem é recalculado EXATAMENTE como no modal (soma dos
 * itens efetivos + Ouro efetivo, 1 casa — questsViewAdjustedTotalKk);
 * `manualTotalKk` é zerado nesse caso porque o modal "Ver" dá precedência
 * ao override sobre a correção manual (mesma regra `hasValueOverride`).
 * IMPORTANTE: `baseValueKk`/`unitValueKk` permanecem os OFICIAIS (da lista/
 * reconstrução da consulta) — a personalização é do TOTAL da linha e NUNCA
 * contamina o valor base que a coluna "Atualizar" (Boss) pode promover à
 * Lista de Itens global. Sem personalização, comportamento idêntico ao
 * anterior.
 *
 * Sem itens em nenhuma das fontes ⇒ `undefined` (o personagem é salvo sem
 * `bazaarItems`, e a coluna Itens exibe "—", como hoje).
 */
function buildPurchaseItemsSnapshot(
  localResult: BazaarItemsCharacterResult | undefined,
  auction: BazaarAuction,
  viewOverride?: QuestsViewOverride,
): CharacterBazaarItemsSnapshot | undefined {
  const overrideItems = viewOverride?.items || {};
  const hasItemOverride = Object.keys(overrideItems).length > 0;
  const hasGoldOverride = typeof viewOverride?.goldKk === "number";
  const hasAnyOverride = hasItemOverride || hasGoldOverride;
  /** Total (kk) efetivo da linha `index`: personalizado > original. */
  const effectiveRowKk = (index: number, foundName: string, originalKk: number): number => {
    const override = overrideItems[questsViewItemKey(index, foundName)];
    return typeof override === "number" ? override : originalKk;
  };
  // Mesma regra única (hasRelevantLoot) da coluna "Valor Itens (kk)":
  // snapshot também existe para personagem só com Ouro relevante (> 1kk).
  if (localResult && hasRelevantLoot(Array.isArray(localResult.matches) ? localResult.matches.length : 0, Number(localResult.goldKk || 0))) {
    const matches = (localResult.matches || []).map((match, index) => ({
      ...match,
      totalKk: effectiveRowKk(index, String(match.foundName || ""), Number(match.totalKk || 0)),
    }));
    const effGoldKk = hasGoldOverride ? Number(viewOverride?.goldKk || 0) : Number(localResult.goldKk || 0);
    // Com personalização: total recalculado como no modal "Ver" (soma dos
    // efetivos + Ouro efetivo, 1 casa). Sem: exatamente o fluxo anterior.
    const adjustedTotalKk = Math.round((matches.reduce((acc, m) => acc + Number(m.totalKk || 0), 0) + effGoldKk) * 10) / 10;
    return {
      server: localResult.server,
      totalKk: hasAnyOverride ? adjustedTotalKk : Number(localResult.totalKk || 0),
      ...(effGoldKk > 0 ? { goldKk: effGoldKk } : {}),
      // Override presente ⇒ precedência do modal "Ver" (hasValueOverride):
      // o manual da consulta deixa de valer para o personagem importado.
      manualTotalKk: !hasAnyOverride && typeof localResult.manualTotalKk === "number" && localResult.manualTotalKk > 0 ? localResult.manualTotalKk : null,
      matches,
      capturedAtMs: Date.now(),
    };
  }
  if (typeof auction.itemsTotalKk === "number" && hasRelevantLoot(Array.isArray(auction.itemsMatches) ? auction.itemsMatches.length : 0, Number(auction.itemsGoldKk || 0))) {
    const matches = (auction.itemsMatches || []).map((match, index) => {
      const amount = Number(match.amount || 0);
      const totalKk = Number(match.totalKk || 0);
      const tier = Math.max(0, Number(match.tier || 0));
      // Base/unit SEMPRE reconstruídos do total ORIGINAL da consulta (a
      // personalização não contamina o valor base oficial).
      const unitValueKk = Math.round((amount > 0 ? totalKk / amount : totalKk) * 100) / 100;
      const baseValueKk = Math.round((unitValueKk / (1 + 0.3 * tier)) * 100) / 100;
      const foundName = String(match.foundName || "");
      return { foundName, watchedName: foundName, baseValueKk, tier, unitValueKk, amount, totalKk: effectiveRowKk(index, foundName, totalKk) };
    });
    const effGoldKk = hasGoldOverride ? Number(viewOverride?.goldKk || 0) : Number(auction.itemsGoldKk || 0);
    const adjustedTotalKk = Math.round((matches.reduce((acc, m) => acc + Number(m.totalKk || 0), 0) + effGoldKk) * 10) / 10;
    return {
      server: String(auction.server || ""),
      totalKk: hasAnyOverride ? adjustedTotalKk : Number(auction.itemsTotalKk || 0),
      ...(effGoldKk > 0 ? { goldKk: effGoldKk } : {}),
      // A correção manual do Boss é local ao dispositivo dele — o publicado
      // é sempre o valor calculado pela consulta.
      manualTotalKk: null,
      matches,
      capturedAtMs: Date.now(),
    };
  }
  return undefined;
}

interface BazaarAuction {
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
  cryptCompleted?: boolean | null;
  soulWarBossCount?: number;
  sanguineBossCount?: number;
  cryptBossCount?: number;
  soulWarBossTotal?: number;
  sanguineBossTotal?: number;
  cryptBossTotal?: number;
  /**
   * Identificação usada na apuração das quests ("bosstiary" ausente/padrão;
   * "quests" = guia Quests da página oficial). Um único campo curto no
   * resumo mínimo: mantém o contador "X/Y" honesto (não se aplica ao método
   * Quests) também após recarga/importação da lista oficial.
   */
  questSource?: "bosstiary" | "quests";
  // ── VALOR ITENS (KK) EMBUTIDO NA LISTA OFICIAL ───────────────────────────
  // Gravados pela publicação da consulta da guia Itens do Boss
  // (publishBazaarItemsValues) DENTRO de cada personagem de `bazaar/current`
  // — mesmo padrão das quests acima. Chegam a TODOS os usuários junto da
  // lista que a tabela já carrega: zero leituras adicionais por personagem.
  // Ausentes = personagem sem itens monitorados na última consulta de itens.
  itemsTotalKk?: number;
  itemsGoldKk?: number;
  itemsMatches?: { foundName: string; tier: number; amount: number; totalKk: number }[];
  itemsCheckedAtMs?: number;
}

/**
 * SUBCONJUNTO estrutural de `BazaarDetails` com os campos que os helpers de
 * exibição das quests (status "Concl./Disp./Indisp." + contador "X/Y")
 * realmente usam. EXPORTADO para o BazaarItemsPanel: as colunas SW/SG da
 * guia Itens montam este shape a partir do resultado da consulta de itens
 * (que já deriva as quests pela MESMA função do Electron) e reutilizam os
 * MESMOS helpers/componente daqui — nenhuma segunda implementação.
 */
export interface BazaarQuestStatusDetail {
  soulwarCompleted: boolean | null;
  sanguineCompleted: boolean | null;
  /** Crypt ("The Roost of the Graveborn"). Ausente em dados antigos => "?". */
  cryptCompleted?: boolean | null;
  soulWarBossCount?: number;
  sanguineBossCount?: number;
  cryptBossCount?: number;
  soulWarBossTotal?: number;
  sanguineBossTotal?: number;
  cryptBossTotal?: number;
  /**
   * Como a situação foi identificada no método API JSON:
   *   • ausente/"bosstiary" = derivada da Bosstiary (contador "X/Y" faz
   *     sentido e aparece normalmente);
   *   • "quests" = lida da guia Quests da página oficial — resultado direto
   *     do site, SEM contagem de bosses (o contador não se aplica).
   * Campo apenas do cache local da consulta; não é publicado na lista oficial.
   */
  questSource?: "bosstiary" | "quests";
}

interface BazaarDetails extends BazaarQuestStatusDetail {
  id: string;
  fetchedAt: number;
  error?: string;
}

interface BazaarFetchResult {
  ok: boolean;
  fetchedAt: number;
  total: number;
  auctions: BazaarAuction[];
  error?: string;
  cancelled?: boolean;
  needsHumanVerification?: boolean;
  // Pré-validação de disponibilidade: servidor offline/manutenção ou com
  // menos de 1000 jogadores online. A consulta nem chegou a listar páginas.
  serverNotReady?: boolean;
  onlineCount?: number | null;
  // Navegador escolhido não pôde ser aberto (não instalado, por exemplo).
  browserUnavailable?: boolean;
  browserKey?: string;
  // ── Completude da listagem ────────────────────────────────────────────────
  // Preenchidos pelo processo principal. Quando `partial` é true, algumas
  // páginas da API do Rubinot não responderam nem após as retentativas: a
  // lista está correta, porém INCOMPLETA, e não pode substituir a lista
  // oficial sem confirmação explícita do Boss.
  partial?: boolean;
  totalPages?: number;
  loadedPageCount?: number;
  failedPageNumbers?: number[];
  failedPageDetails?: Record<string, { outcome?: string; status?: number; message?: string; attempts?: number }>;
  browserProfile?: { channel?: string; profile?: string; persistent?: boolean };
  // Telemetria da listagem: quantas páginas foram lidas e se houve parada
  // antecipada pelo limite de encerramento.
  pagesScanned?: number;
  stoppedEarly?: boolean;
  stoppedAtPage?: number;
}

/** Resume os números das páginas que falharam, agrupando faixas contíguas. */
function formatFailedPages(pages: number[]): string {
  if (!pages.length) return "";
  const sorted = [...pages].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    const current = sorted[i];
    if (current === prev + 1) { prev = current; continue; }
    ranges.push(start === prev ? String(start) : `${start}-${prev}`);
    start = current;
    prev = current;
  }
  return ranges.join(", ");
}

/** Retorno da análise individual, incluindo o resultado do retry final. */
interface BazaarDetailsResponse {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  details?: Record<string, BazaarDetails>;
  primaryBrowser?: string;
  retryBrowser?: string;
  // Cadeia de retries: quem tentou, quantos recebeu e quantos recuperou.
  retryStats?: { browser: string; attempted: number; recovered: number; attempt?: number; attempts?: number }[];
  retryBrowsers?: string[];
  totalRequested?: number;
  analyzedCount?: number;
  recoveredCount?: number;
  failedCount?: number;
  failedCharacterList?: { id: string; name: string; url: string; reason?: string }[];
  /** `true` quando a consulta foi encerrada pelo botão "Concluir agora". */
  stoppedManually?: boolean;
  /** Personagens que sequer chegaram a ser abertos por causa do encerramento. */
  notAnalyzedCount?: number;
  // Indício de que a sessão preparada não vale mais (muitas falhas seguidas,
  // cookies ausentes ou Cloudflare reaparecendo).
  sessionExpired?: boolean;
  sessionStatus?: string;
  consecutiveFailures?: number;
  // Métricas da consulta, para comparar execuções entre si.
  successRate?: number;
  totalDurationMs?: number;
}

/**
 * Resposta do canal `rubinot-bazaar-items-v2` quando executado como ETAPA da
 * consulta de QUESTS (integração Quests+Itens). É o MESMO handler e o MESMO
 * contrato usados pela guia Itens (ItemsDetailsResult do BazaarItemsPanel) —
 * declarado aqui apenas para tipar a chamada desta guia sem acoplar os dois
 * componentes. Os matches chegam BRUTOS (RawItemMatch); a precificação é
 * feita no renderer com a Lista de Itens do SERVIDOR de cada personagem,
 * pelas MESMAS funções da guia Itens (buildWatchlistIndex/buildCharacterMatches).
 */
interface QuestsItemsStepResponse {
  ok: boolean;
  error?: string;
  details?: Record<string, {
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
    /** Origem da identificação ("quests" = lista de quests do payload). */
    questSource?: "bosstiary" | "quests";
    /** Contadores de bosses ("X/Y") — mesma função, mesmo payload. */
    soulWarBossCount?: number;
    sanguineBossCount?: number;
    /** Graveborn (crypt) — o handler já envia; faltava declarar/transportar. */
    cryptBossCount?: number;
    error?: string;
  }>;
  analyzedCount?: number;
  failedCount?: number;
  stoppedManually?: boolean;
  totalDurationMs?: number;
}

/** Rótulo amigável do navegador, para o quadro "Última consulta". */
const BROWSER_LABELS: Record<string, string> = {
  chrome: "Chrome",
  edge: "Edge",
  firefox: "Firefox",
  webkit: "WebKit",
};
function browserLabel(key?: string): string {
  if (!key) return "";
  return BROWSER_LABELS[key] || key;
}

interface BazaarProgressEvent {
  stage: "bazaar" | "details";
  message: string;
  processed: number;
  total: number;
  percent: number;
  active?: boolean;
  startedAt?: number;
  updatedAt?: number;
  reason?: string;
  /**
   * GUIA DONA da consulta ('quests' | 'itens') — carimbado pelo processo
   * principal em todo evento. Cada guia só exibe o próprio progresso;
   * ausência do campo (versões antigas) = 'quests'.
   */
  scope?: string;
  /** Falhas já detectadas que serão reenviadas ao segundo navegador. */
  retryPending?: number;
  /** true quando a passada em curso JÁ É o retry com o navegador secundário. */
  isRetryPass?: boolean;
  /** Progresso por navegador: analisados, falhas e taxa, ao vivo. */
  browserStats?: BazaarBrowserProgress[];
  /** Passadas de retry que ainda não começaram (uma entrada por tentativa). */
  pendingBrowsers?: { browser: string; label: string; attempt?: number; attempts?: number }[];
  /** Total de passadas de retry planejadas nesta consulta e quantas faltam. */
  retryStepsTotal?: number;
  retryStepsPending?: number;
  /** Modo de velocidade em vigor nesta consulta. */
  speedMode?: string;
  speedModeLabel?: string;
  /** Navegadores com retry e quantas tentativas cada um — fixo na execução. */
  retrySelection?: { browser: string; label: string; attempts?: number }[];
}

interface BazaarBrowserProgress {
  browser: string;
  label: string;
  isRetry: boolean;
  /** Número da tentativa deste navegador (1..N). 0 na passada principal. */
  attempt?: number;
  attempts?: number;
  total: number;
  analyzed: number;
  failed: number;
  done: boolean;
  /** falhas / analisados, em % — atualizado durante a análise. */
  failureRate: number;
}

interface BazarLastSummary {
  completedAtMs: number;
  durationMs: number;
  approvedCount: number;
  // ── Análise individual (opcionais: resumos antigos não os possuem) ────────
  primaryBrowser?: string;   // navegador usado na consulta principal
  retryBrowser?: string;     // navegador do retry final, se houve
  retryStats?: { browser: string; attempted: number; recovered: number; attempt?: number; attempts?: number }[]; // cadeia de retries
  totalRequested?: number;   // personagens que passaram nos filtros
  analyzedCount?: number;    // analisados com sucesso
  recoveredCount?: number;   // recuperados no retry final
  failedCount?: number;      // falhas definitivas
  failedCharacters?: { id: string; name: string; url: string }[]; // links das falhas
  isPartialRun?: boolean;    // listagem incompleta (páginas que não responderam)
  stoppedManually?: boolean; // encerrada pelo botão "Concluir agora"
  // ── Listagem inicial ──────────────────────────────────────────────────────
  filteredCount?: number;    // personagens que passaram nos filtros
  pagesScanned?: number;     // páginas da listagem efetivamente lidas
  stoppedEarly?: boolean;    // parou ao ultrapassar o limite de encerramento
}

interface BazaarOpenedLinksState {
  opened: Record<string, number>;
  lastOpenedAuctionId: string;
}

/**
 * Prefixo dos ids de alerta do CANAL DE ITENS (definido no serviço de
 * alertas — bazaarInterestNotificationService). Este painel (quests) usa o
 * prefixo apenas para EXCLUIR os alertas da guia Itens dos seus chips: cada
 * guia exibe somente as notificações do próprio canal.
 */
const ITEMS_CHANNEL_ALERT_ID_PREFIX = "bazaar_items_ending_";

interface LocalBazaarNotification {
  id: string;
  title: string;
  body: string;
  url?: string;
  expiresAtMs?: number;
  /**
   * ID do leilão (mesma forma do getAuctionKey da lista) — usado para exibir
   * o status de abertura do link na própria notificação, reutilizando o
   * controle de aberturas da lista (openedLinksState).
   */
  auctionId?: string;
}

const BAZAR_CACHE_KEY = "rubinot_bazaar_last_result";
const BAZAR_DETAILS_CACHE_KEY = "rubinot_bazaar_details_cache";
const BAZAR_FILTERS_KEY = "rubinot_bazaar_filters";
const BAZAR_LAST_SUMMARY_KEY = "rubinot_bazaar_last_summary";
const BAZAR_TABLE_FILTERS_KEY = "rubinot_bazaar_table_filters";
const BAZAR_HIDE_ENDED_KEY = "rubinot_bazaar_hide_ended_auctions";
// Preferência LOCAL (padrão do app p/ estados de interface: loadUIState/
// saveUIState, zero Firestore): efeitos visuais da LEGENDA nos cards da
// tabela (destaques de linha + selos de prioridade/melhor vocação).
// O aviso de Quest suspeita NUNCA é afetado por esta preferência.
const BAZAAR_LEGEND_EFFECTS_KEY = "rubinot_bazaar_legend_effects_visible";
// ── ATUALIZAR VALORES (Boss) — preferências locais do dispositivo ─────────
const BAZAAR_AUTO_REMOVE_ENABLED_KEY = "rubinot_bazaar_auto_remove_interest_enabled";
const BAZAAR_AUTO_REMOVE_LIMIT_KEY = "rubinot_bazaar_auto_remove_interest_limit";
const BAZAR_OPENED_LINKS_KEY_PREFIX = "rubinot_bazaar_opened_links";
// Histórico do botão "Ver" (modal Detalhes do painel de ITENS) — MESMA
// estrutura/lógica do histórico do "Link" (BazaarOpenedLinksState), apenas
// com chave própria para que "Visto" (Ver) e "Aberto" (Link) não se misturem.
// Local por usuário (localStorage) — zero Firestore, como no Link.
const BAZAR_VIEWED_DETAILS_KEY_PREFIX = "rubinot_bazaar_items_viewed_details";
// Valor pessoal por usuário: guarda apenas a última conta escolhida no fluxo
// de compra inline, sem criar configuração de perfil nem estrutura de contas.
const BAZAR_LAST_PURCHASE_ACCOUNT_KEY_PREFIX = "rubinot_bazaar_last_purchase_account";
const BAZAR_ENDED_VISIBILITY_GRACE_SECONDS = 5 * 60;
const BAZAR_DETAILS_TTL_MS = 6 * 60 * 60 * 1000;
const BAZAR_DETAILS_ERROR_TTL_MS = 10 * 60 * 1000;

const VOCATIONS = ["Elite Knight", "Royal Paladin", "Master Sorcerer", "Elder Druid", "Exalted Monk"];
// Opções de fuso do seletor (UTC-12 a UTC+14). O VALOR INICIAL do seletor vem
// do fuso do DISPOSITIVO (getDeviceTimezoneOffsetMinutes) quando o usuário
// nunca configurou — não de uma constante fixa.
const BAZAR_TIMEZONE_OPTIONS = Array.from({ length: 27 }, (_, index) => {
  const hour = index - 12;
  const absHour = Math.abs(hour).toString().padStart(2, "0");
  return {
    value: hour * 60,
    label: `UTC${hour >= 0 ? "+" : "-"}${absHour}`,
  };
});

type ServerSelectionMode = "all" | "custom";
type QuestFilter = "all" | "available" | "completed";

/** Colunas de Quest da tabela — SW, SG e Crypt, avaliadas INDEPENDENTEMENTE. */
type QuestField = "soulwarCompleted" | "sanguineCompleted" | "cryptCompleted";

/**
 * Metadados por Quest usados pelos helpers de exibição. Totais: SW 6 bosses,
 * SG 5, Crypt 5. `minSuspicious` segue a régua existente (total-based):
 * SW 3/6..5/6; SG 2/5..4/5; Crypt (5 bosses) espelha a SG: 2/5..4/5.
 */
const QUEST_FIELD_META: Record<QuestField, { label: string; countKey: "soulWarBossCount" | "sanguineBossCount" | "cryptBossCount"; totalKey: "soulWarBossTotal" | "sanguineBossTotal" | "cryptBossTotal"; defaultTotal: number; minSuspicious: number }> = {
  soulwarCompleted: { label: "Soul War", countKey: "soulWarBossCount", totalKey: "soulWarBossTotal", defaultTotal: 6, minSuspicious: 3 },
  sanguineCompleted: { label: "Sanguine", countKey: "sanguineBossCount", totalKey: "sanguineBossTotal", defaultTotal: 5, minSuspicious: 2 },
  cryptCompleted: { label: "Graveborn", countKey: "cryptBossCount", totalKey: "cryptBossTotal", defaultTotal: 5, minSuspicious: 2 },
};

/**
 * Opções dos filtros das colunas de Quest da tabela (SW/SG/Crypt) — os
 * MESMOS estados que a coluna exibe. "?" = sem dado conclusivo (inconclusivo
 * ou dado antigo sem a quest): nunca vira Disponível nem Concluída.
 */
const QUEST_STATE_FILTER_OPTIONS = ["Disponível", "Concluída", "?"];
type SortKey = "name" | "vocation" | "level" | "server" | "bid" | "auctionEndTs";
type SortDir = "asc" | "desc";

type VocationLevelFilters = Record<string, { min: string; max: string }>;

interface BazarSavedFilters {
  search?: string;
  serverFilter?: string;
  serverSelectionMode?: ServerSelectionMode;
  selectedServers?: string[];
  vocationLevels?: VocationLevelFilters;
  maxValue?: string;
  soulwarFilter?: QuestFilter;
  sanguineFilter?: QuestFilter;
  /** Crypt. Ausente em configurações antigas => padrão "all" (Tanto Faz). */
  cryptFilter?: QuestFilter;
  endUntil?: string;
  timezoneOffsetMinutes?: number;
  /** Minutos de antecedência da notificação de encerramento (1 a 60). */
  notifyBeforeMinutes?: number;
  // ── MODO DO "ENCERRA ATÉ" ─────────────────────────────────────────────────
  // "manual"     -> usa a data/hora fixa de `endUntil` (comportamento original).
  // "automatico" -> ignora `endUntil` e calcula, NO MOMENTO DA CONSULTA,
  //                 "daqui a `endUntilAutoDays` dia(s) às HH:MM" a partir de
  //                 `endUntilAutoTime` (padrão 1 dia = "amanhã", comportamento
  //                 original).
  //
  // A DATA nunca é persistida no modo automático — só o horário e a
  // quantidade de dias. É isso que impede o filtro de congelar num dia antigo.
  endUntilMode?: BazaarEndUntilMode;
  /** Horário do modo automático, no formato "HH:MM". */
  endUntilAutoTime?: string;
  /** Dias à frente do modo automático (inteiro 1–10; padrão 1 = amanhã). */
  endUntilAutoDays?: number;
}

/** Modo do campo "Encerra até". Padrão `manual` (comportamento atual). */
type BazaarEndUntilMode = "manual" | "automatico";

/** Horário usado quando o modo automático é ativado sem configuração prévia. */
const DEFAULT_END_UNTIL_AUTO_TIME = "11:00";

/** Dias à frente do modo automático: padrão 1 (amanhã — comportamento original). */
const DEFAULT_END_UNTIL_AUTO_DAYS = 1;
/** Limites do campo "dias até o encerramento" (inteiros, inclusivos). */
export const END_UNTIL_AUTO_DAYS_MIN = 1;
export const END_UNTIL_AUTO_DAYS_MAX = 10;

interface BazarConsultationFilters {
  serverSelectionMode: ServerSelectionMode;
  selectedServers: string[];
  vocationLevels: VocationLevelFilters;
  maxValue: string;
  soulwarFilter: QuestFilter;
  sanguineFilter: QuestFilter;
  cryptFilter: QuestFilter;
  endUntil: string;
  timezoneOffsetMinutes: number;
}

interface BazaarTableFilters {
  name: string;
  vocations: string[];
  servers: string[];
  levelValue: number | null;
  levelOperator: "gte" | "lte";
  bidValue: number | null;
  bidOperator: "gte" | "lte";
  endUntil: string;
  /** Exibe apenas leilões marcados como interesse pelo usuário logado. */
  onlyMyInterests: boolean;
  // ── FILTROS DAS COLUNAS DE QUEST (SW/SG/Crypt) ─────────────────────────
  // Valores = rótulos exibidos ("Disponível" | "Concluída" | "?").
  // Vazio = coluna sem filtro (todas as linhas passam).
  swStates: string[];
  sgStates: string[];
  cryptStates: string[];
}

function defaultVocationFilters(): VocationLevelFilters {
  return VOCATIONS.reduce((acc, vocation) => {
    acc[vocation] = { min: "", max: "" };
    return acc;
  }, {} as VocationLevelFilters);
}

function readSavedBazarFilters(): BazarSavedFilters {
  try {
    const raw = localStorage.getItem(BAZAR_FILTERS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Grava as preferências de consulta POR MESCLAGEM. A chave é COMPARTILHADA
 * com outros módulos que guardam campos irmãos no mesmo objeto — hoje o Bid
 * Padrão (`defaultBidEnabled`/`defaultBidAmount`, via utils/bazaarDefaultBid)
 * — então reescrever o objeto inteiro apagaria silenciosamente o que os
 * outros módulos salvaram (era exatamente o que fazia a caixa "Bid Padrão"
 * voltar desmarcada ao reabrir o app: este save rodava na montagem do painel
 * e descartava a preferência). Os campos recebidos aqui sempre têm valor,
 * portanto a mesclagem nunca ressuscita valores antigos deles.
 */
function saveBazarFilters(filters: BazarSavedFilters) {
  try {
    const raw = localStorage.getItem(BAZAR_FILTERS_KEY);
    let base: Record<string, unknown> = {};
    try {
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") base = parsed as Record<string, unknown>;
    } catch {}
    localStorage.setItem(BAZAR_FILTERS_KEY, JSON.stringify({ ...base, ...filters }));
  } catch {}
}

function readBazarLastSummary(): BazarLastSummary | null {
  try {
    const raw = localStorage.getItem(BAZAR_LAST_SUMMARY_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && Number.isFinite(parsed.completedAtMs) && Number.isFinite(parsed.durationMs) ? parsed : null;
  } catch {
    return null;
  }
}

function saveBazarLastSummary(summary: BazarLastSummary) {
  try {
    localStorage.setItem(BAZAR_LAST_SUMMARY_KEY, JSON.stringify(summary));
  } catch {}
}

function defaultBazaarOpenedLinksState(): BazaarOpenedLinksState {
  return { opened: {}, lastOpenedAuctionId: "" };
}

function getBazaarOpenedLinksKey(uid?: string, prefix: string = BAZAR_OPENED_LINKS_KEY_PREFIX): string {
  return `${prefix}_${uid || "local"}`;
}

function getBazaarLastPurchaseAccountKey(uid?: string): string {
  return uid ? `${BAZAR_LAST_PURCHASE_ACCOUNT_KEY_PREFIX}_${uid}` : "";
}

function readBazaarLastPurchaseAccount(uid?: string): string {
  const key = getBazaarLastPurchaseAccountKey(uid);
  if (!key) return "";
  const stored = loadUIState<unknown>(key, "");
  return typeof stored === "string" ? stored.trim().slice(0, 40) : "";
}

function saveBazaarLastPurchaseAccount(uid: string | undefined, account: string) {
  const key = getBazaarLastPurchaseAccountKey(uid);
  const normalized = String(account || "").trim().slice(0, 40);
  if (!key || !normalized) return;
  saveUIState(key, normalized);
}

function readBazaarOpenedLinksState(uid?: string, prefix: string = BAZAR_OPENED_LINKS_KEY_PREFIX): BazaarOpenedLinksState {
  try {
    const raw = localStorage.getItem(getBazaarOpenedLinksKey(uid, prefix));
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return defaultBazaarOpenedLinksState();
    return {
      opened: parsed.opened && typeof parsed.opened === "object" && !Array.isArray(parsed.opened) ? parsed.opened : {},
      lastOpenedAuctionId: typeof parsed.lastOpenedAuctionId === "string" ? parsed.lastOpenedAuctionId : "",
    };
  } catch {
    return defaultBazaarOpenedLinksState();
  }
}

function saveBazaarOpenedLinksState(uid: string | undefined, state: BazaarOpenedLinksState, prefix: string = BAZAR_OPENED_LINKS_KEY_PREFIX) {
  try {
    localStorage.setItem(getBazaarOpenedLinksKey(uid, prefix), JSON.stringify(state));
  } catch {}
}

// ============================================================================
// CABEÇALHO FIXO DA TABELA
//
// A tabela usa `border-separate` (border-spacing 0) para que o destaque neon
// das linhas (borda/glow/pulso via `box-shadow` no <tr>) seja renderizado —
// em `border-collapse` o navegador descarta sombras e fundo do elemento
// <thead>/<tr>, o que tornava o efeito das linhas imperceptível.
// O sticky continua aplicado diretamente em cada <th>, que também carrega o
// próprio background (senão as linhas do corpo aparecem por baixo ao rolar).
//
// São duas faixas fixas empilhadas verticalmente:
//   linha 1 (títulos):  top-0    → altura h-10 (40px)
//   linha 2 (filtros):  top-10   → começa exatamente onde a linha 1 termina
//
// O z-index (20) mantém o cabeçalho acima do corpo da tabela, mas abaixo dos
// menus de filtro, que são renderizados via portal com z-[600]/z-[700] em
// FilterTypes.tsx — por isso os dropdowns continuam abrindo por cima.
// ============================================================================
// Exportadas para o BazaarItemsPanel: a tabela do modo ITENS usa o MESMO
// padrão visual de cabeçalho/filtros desta tabela (fonte única de estilo —
// nada de cópia paralela). Referenciadas apenas em tempo de render, então o
// ciclo de import BazarPanel ⇄ BazaarItemsPanel é inofensivo.
export const STICKY_HEAD_CELL_CLASS = "sticky top-0 z-20 bg-[var(--th-bg-base)] shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--th-brand)_80%,transparent)]";
export const STICKY_FILTER_CELL_CLASS = "sticky top-10 z-20 bg-[var(--th-bg-base)] shadow-[inset_0_1px_0_color-mix(in_oklab,var(--th-brand)_50%,transparent),inset_0_-1px_0_color-mix(in_oklab,var(--th-brand)_80%,transparent)]";

function defaultBazarTableFilters(): BazaarTableFilters {
  return {
    name: "",
    vocations: [],
    servers: [],
    levelValue: null,
    levelOperator: "gte",
    bidValue: null,
    bidOperator: "lte",
    endUntil: "",
    onlyMyInterests: false,
    swStates: [],
    sgStates: [],
    cryptStates: [],
  };
}

function readBazarTableFilters(): BazaarTableFilters {
  try {
    const raw = localStorage.getItem(BAZAR_TABLE_FILTERS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const saved = parsed && typeof parsed === "object" ? parsed : {};
    return {
      ...defaultBazarTableFilters(),
      ...saved,
      // Migração segura dos filtros já salvos: só `true` ativa o filtro novo.
      onlyMyInterests: saved.onlyMyInterests === true,
      // Colunas de quest: arrays válidos ou vazio (configurações antigas).
      swStates: Array.isArray(saved.swStates) ? saved.swStates : [],
      sgStates: Array.isArray(saved.sgStates) ? saved.sgStates : [],
      cryptStates: Array.isArray(saved.cryptStates) ? saved.cryptStates : [],
    };
  } catch {
    return defaultBazarTableFilters();
  }
}

function saveBazarTableFilters(filters: BazaarTableFilters) {
  try {
    localStorage.setItem(BAZAR_TABLE_FILTERS_KEY, JSON.stringify(filters));
  } catch {}
}

function readHideEndedAuctionsPreference(): boolean {
  try {
    const raw = localStorage.getItem(BAZAR_HIDE_ENDED_KEY);
    return raw === null ? true : JSON.parse(raw) !== false;
  } catch {
    return true;
  }
}

function saveHideEndedAuctionsPreference(value: boolean) {
  try {
    localStorage.setItem(BAZAR_HIDE_ENDED_KEY, JSON.stringify(value));
  } catch {}
}

function mergeVocationFilters(saved?: VocationLevelFilters): VocationLevelFilters {
  const defaults = defaultVocationFilters();
  Object.entries(saved || {}).forEach(([vocation, value]) => {
    if (defaults[vocation]) defaults[vocation] = { min: value?.min || "", max: value?.max || "" };
  });
  return defaults;
}

// getVocationAbbreviation / getVocationBadgeClass foram MOVIDAS para
// utils/bazaarCharacterDescription.ts na 105ª (fonte única com o modal
// "Próximo Bid" do rodapé) — corpos idênticos, importadas acima.

/**
 * Estilo da PÍLULA do contador "xN", na mesma paleta de
 * `getVocationBadgeClass`, porém em versão mais leve (fundo e borda mais
 * discretos). O contador precisa ser bem legível, mas o badge da vocação
 * continua sendo o elemento principal da coluna.
 */
function getVocationCountClass(vocation: string): string {
  const abbreviation = getVocationAbbreviation(vocation);
  if (abbreviation === "ED") return "bg-emerald-500/12 border-emerald-500/35 text-emerald-200";
  if (abbreviation === "EK") return "bg-slate-500/12 border-slate-400/35 text-slate-200";
  if (abbreviation === "MS") return "bg-rose-500/12 border-rose-500/35 text-rose-200";
  if (abbreviation === "RP") return "bg-yellow-500/12 border-yellow-500/35 text-yellow-200";
  if (abbreviation === "MK") return "bg-purple-500/12 border-purple-500/35 text-purple-200";
  return "bg-white/5 border-white/15 text-slate-200";
}

function getAuctionVocationCode(vocation: string): Vocation | null {
  const abbreviation = getVocationAbbreviation(vocation);
  return ["EK", "ED", "MS", "RP", "MK"].includes(abbreviation) ? abbreviation as Vocation : null;
}

function normalizeCharacterNameForCompare(name: string | undefined): string {
  return (name || "").trim().toLowerCase();
}

function getAuctionKey(auction: BazaarAuction): string {
  return String(auction.id || auction.url || auction.name || "");
}

/**
 * Canoniza o nome do servidor de cada leilão vindo de FONTE EXTERNA (consulta
 * ao vivo do Rubinot via Electron, cache local antigo). O site/API pode usar
 * outra nomenclatura/alias antigo (ex.: "Spectrum"); internamente o app usa
 * SEMPRE o padrão de `src/constants/servers.ts` ("Bellum"). Normalizar na entrada
 * garante que filtros, resumos, prioridades e notificações enxerguem um único
 * nome — sem tratamentos isolados por tela.
 */
function normalizeAuctionServers(auctions: BazaarAuction[]): BazaarAuction[] {
  return auctions.map(auction => {
    const normalized = normalizeServerName(auction.server);
    return normalized === auction.server ? auction : { ...auction, server: normalized };
  });
}

// `normalizeAuctionEndTimestamp`, `formatTimeZoneOffset`,
// `parseDateTimeLocalWithOffset`, `getBazarEndUntilAtConfiguredTime`,
// `getDefaultBazarEndUntil`, `formatDuration` e `formatDateTimeWithOffset`
// foram MOVIDOS para `utils/bazaarTime.ts` (fonte única) — o painel
// "Personagens com Itens" usa exatamente as mesmas regras. Nenhuma mudança
// de comportamento: os corpos são idênticos aos que viviam aqui.

// Consulta AUTOMÁTICA (notificação diária): NÃO existe mais cálculo próprio
// de "Encerra até" — o Auto-Bazaar consulta com EXATAMENTE a configuração do
// modal "Filtros da Consulta" (modo manual/automático, dias e horário),
// resolvida por getCurrentConsultationFilters/resolveEffectiveEndUntil no
// momento da execução, igual a um clique manual em "Consultar".

// ============================================================================
// MODO AUTOMÁTICO DO "ENCERRA ATÉ"
// ----------------------------------------------------------------------------
// O usuário configura apenas o HORÁRIO (ex.: "11:00"); a data é sempre o DIA
// SEGUINTE ao de hoje, calculada no instante da consulta.
//
// Por que a data não pode ser persistida: se ela fosse salva junto, o filtro
// congelaria no dia em que foi configurado e, um dia depois, a consulta usaria
// um limite no passado — descartando silenciosamente todos os leilões.
//
// `nowMs` é parâmetro (e não `Date.now()` fixo) para o cálculo ser testável de
// forma determinística em qualquer data.
// ============================================================================

/** Valida e normaliza "HH:MM". Entrada inválida devolve o padrão. */
function normalizeEndUntilAutoTime(value: unknown): string {
  const text = String(value ?? "").trim();
  const match = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return DEFAULT_END_UNTIL_AUTO_TIME;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return DEFAULT_END_UNTIL_AUTO_TIME;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return DEFAULT_END_UNTIL_AUTO_TIME;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Normaliza o modo persistido: qualquer valor inesperado vira "manual". */
function normalizeEndUntilMode(value: unknown): BazaarEndUntilMode {
  return value === "automatico" ? "automatico" : "manual";
}

/**
 * Valida os "dias até o encerramento" do modo automático: somente INTEIROS
 * de 1 a 10. Qualquer valor inesperado (ausente, texto, fração, fora da
 * faixa) volta ao padrão 1 — o comportamento original ("amanhã").
 */
function normalizeEndUntilAutoDays(value: unknown): number {
  const days = Number(value);
  if (!Number.isInteger(days)) return DEFAULT_END_UNTIL_AUTO_DAYS;
  if (days < END_UNTIL_AUTO_DAYS_MIN || days > END_UNTIL_AUTO_DAYS_MAX) return DEFAULT_END_UNTIL_AUTO_DAYS;
  return days;
}

/**
 * "Encerra até" do modo automático: daqui a `days` dia(s) (1–10; 1 = amanhã,
 * comportamento original), no horário dado.
 *
 * Reutiliza `getBazarEndUntilAtConfiguredTime` com `dayOffsetFromToday =
 * days`, a mesma função que o restante do painel já usa — o fuso configurado
 * é respeitado e a soma de dias usa `Date.UTC(ano, mês, dia + days)`, que
 * rola viradas de mês e de ano corretamente (semântica nativa do Date).
 */
function computeAutoEndUntilFromTime(offsetMinutes: number, time: string, days: number, nowMs = Date.now()): string {
  const [hourText, minuteText] = normalizeEndUntilAutoTime(time).split(":");
  return getBazarEndUntilAtConfiguredTime(offsetMinutes, normalizeEndUntilAutoDays(days), Number(hourText), Number(minuteText), nowMs);
}

/**
 * Valor efetivo do "Encerra até", resolvido no momento da chamada.
 *
 * É o ÚNICO ponto que decide entre manual e automático. Tudo o que precisa do
 * limite de encerramento (consulta, parada antecipada, filtro da lista e o
 * resumo de filtros usados) passa por aqui, garantindo um só resultado.
 */
function resolveEffectiveEndUntil(
  mode: BazaarEndUntilMode,
  manualValue: string,
  autoTime: string,
  autoDays: number,
  offsetMinutes: number,
  nowMs = Date.now(),
): string {
  return mode === "automatico"
    ? computeAutoEndUntilFromTime(offsetMinutes, autoTime, autoDays, nowMs)
    : manualValue;
}

/** "2026-08-17T11:00" -> "17/08/2026 11:00". Vazio devolve "—". */
function formatEndUntilForDisplay(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return "—";
  const [, year, month, day, hour, minute] = match;
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

// `formatAuctionEnd` foi MOVIDO para `utils/bazaarTime.ts` (fonte única) —
// o painel "Personagens com Itens" exibe a coluna "Encerra" com exatamente a
// mesma formatação. Corpo idêntico ao que vivia aqui.

// isAuctionStillActive / isAuctionEndingSoon / AuctionEndBadge foram MOVIDOS
// para components/AuctionEndBadge.tsx na 105ª (corpos idênticos — fonte
// única visual também para o modal "Próximo Bid" do rodapé, que não pode
// importar este painel lazy). Importados e reexportados acima — o
// BazaarItemsPanel continua importando AuctionEndBadge daqui, intacto.

// Exportada para o BazaarItemsPanel: o botão "Ocultar encerrados / Exibir
// todos" do modo itens usa EXATAMENTE a mesma regra de visibilidade (mesma
// carência de 5 minutos após o encerramento). Assinatura estrutural — aceita
// qualquer objeto com `auctionEndTs`.
export function isAuctionVisibleWithEndedGrace(auction: { auctionEndTs?: number | null }, nowUnixTs: number): boolean {
  const auctionEndTs = normalizeAuctionEndTimestamp(auction.auctionEndTs ?? null);
  if (!auctionEndTs) return true;
  return auctionEndTs + BAZAR_ENDED_VISIBILITY_GRACE_SECONDS > nowUnixTs;
}

function formatTimeOfDayWithOffset(ms: number | null | undefined, offsetMinutes: number): string {
  if (!ms || !Number.isFinite(ms)) return "--:--:--";
  const shifted = new Date(ms + offsetMinutes * 60 * 1000);
  const hours = String(shifted.getUTCHours()).padStart(2, "0");
  const minutes = String(shifted.getUTCMinutes()).padStart(2, "0");
  const seconds = String(shifted.getUTCSeconds()).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

// ════════════════════════════════════════════════════════════════════════
// RELÓGIO DA CONSULTA — componente ISOLADO (otimização de fluidez).
// Antes, um setInterval de 1s atualizava `queryNowMs` no estado do PAINEL
// INTEIRO: durante uma consulta longa, o BazarPanel completo (milhares de
// linhas de JSX) re-renderizava a cada segundo, em paralelo ao trabalho da
// própria consulta. Agora o tick de 1s vive AQUI DENTRO e re-renderiza só
// estes três cartões; o painel re-renderiza apenas quando o progresso real
// (processed/total) muda. Valores e layout IDÊNTICOS aos anteriores.
// ════════════════════════════════════════════════════════════════════════
function QueryClockCards({ queryStartMs, processed, total, timezoneOffsetMinutes }: {
  queryStartMs: number | null;
  processed: number;
  total: number;
  timezoneOffsetMinutes: number;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!queryStartMs) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [queryStartMs]);

  const elapsedMs = queryStartMs ? Math.max(0, nowMs - queryStartMs) : 0;
  const remainingMs = queryStartMs && processed > 0 && total > processed
    ? (elapsedMs / processed) * (total - processed)
    : total > 0 && processed >= total
      ? 0
      : null;
  const completionMs = remainingMs !== null ? nowMs + remainingMs : null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px]">
      <div className="rounded-lg border border-white/10 bg-black/25 px-3 py-2">
        <div className="text-slate-500 uppercase tracking-wide">Tempo decorrido</div>
        <div className="font-mono text-amber-200 text-xs mt-0.5">{formatDuration(elapsedMs)}</div>
      </div>
      <div className="rounded-lg border border-white/10 bg-black/25 px-3 py-2">
        <div className="text-slate-500 uppercase tracking-wide">Restante estimado</div>
        <div className="font-mono text-amber-200 text-xs mt-0.5">{remainingMs === null ? "Calculando..." : formatDuration(remainingMs)}</div>
      </div>
      <div className="rounded-lg border border-white/10 bg-black/25 px-3 py-2">
        <div className="text-slate-500 uppercase tracking-wide">Conclusão prevista</div>
        <div className="font-mono text-amber-200 text-xs mt-0.5">{completionMs === null ? "--:--:--" : formatTimeOfDayWithOffset(completionMs, timezoneOffsetMinutes)}</div>
      </div>
    </div>
  );
}

function getInterestCreatedAtMs(user: any): number {
  // Prefere o carimbo do SERVIDOR (momento real da ação, gravado com
  // serverTimestamp no agregado); cai para o relógio local usado na UI
  // otimista quando o valor do servidor ainda não chegou.
  const seconds = user?.createdAt?.seconds;
  if (Number.isFinite(seconds)) return Number(seconds) * 1000;
  const dateValue = typeof user?.createdAt?.toDate === "function" ? user.createdAt.toDate() : null;
  if (dateValue instanceof Date && Number.isFinite(dateValue.getTime())) return dateValue.getTime();
  if (Number.isFinite(user?.createdAtMs)) return Number(user.createdAtMs);
  return 0;
}

function sortInterestUsers<T extends { createdAtMs?: number }>(users: T[]): T[] {
  return [...users].sort((a, b) => getInterestCreatedAtMs(a) - getInterestCreatedAtMs(b));
}

function openExternal(url: string) {
  try {
    const electronRequire = (window as any).require;
    if (electronRequire) {
      const { shell } = electronRequire("electron");
      shell.openExternal(url);
      return;
    }
  } catch {}
  window.open(url, "_blank", "noopener,noreferrer");
}

// Exportada para o BazaarItemsPanel (Atualizar Valores do modo itens usa o
// MESMO encerramento de navegador) — referência em runtime, ciclo inofensivo.
export async function closeRubinotBrowserFromRenderer(reason: string) {
  try {
    const electronRequire = (window as any).require;
    if (!electronRequire) return;
    const { ipcRenderer } = electronRequire("electron");
    await ipcRenderer.invoke("rubinot-bazaar-close-browser", reason);
  } catch {}
}

function readBazarCache(): BazaarFetchResult | null {
  try {
    const raw = localStorage.getItem(BAZAR_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || !Array.isArray(parsed.auctions)) return null;
    // Cache gravado por versão antiga pode ter servidores na nomenclatura
    // externa (alias antigo, ex.: "Spectrum") — canoniza na leitura para o padrão interno.
    return { ...parsed, auctions: normalizeAuctionServers(parsed.auctions) };
  } catch {
    return null;
  }
}

function saveBazarCache(result: BazaarFetchResult) {
  try {
    localStorage.setItem(BAZAR_CACHE_KEY, JSON.stringify(result));
  } catch {}
}

function isDetailsCacheFresh(detail: BazaarDetails | undefined): boolean {
  if (!detail?.fetchedAt) return false;
  const ttl = detail.error ? BAZAR_DETAILS_ERROR_TTL_MS : BAZAR_DETAILS_TTL_MS;
  return Date.now() - detail.fetchedAt < ttl;
}

function readDetailsCache(): Record<string, BazaarDetails> {
  try {
    const raw = localStorage.getItem(BAZAR_DETAILS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const fresh: Record<string, BazaarDetails> = {};
    Object.entries(parsed || {}).forEach(([key, value]) => {
      const detail = value as BazaarDetails;
      if (isDetailsCacheFresh(detail)) {
        fresh[key] = detail;
      }
    });
    return fresh;
  } catch {
    return {};
  }
}

function saveDetailsCache(details: Record<string, BazaarDetails>) {
  try {
    localStorage.setItem(BAZAR_DETAILS_CACHE_KEY, JSON.stringify(details));
  } catch {}
}

function getAuctionEmbeddedDetails(auction: BazaarAuction): BazaarDetails | undefined {
  if (auction.soulwarCompleted === undefined && auction.sanguineCompleted === undefined && auction.cryptCompleted === undefined) return undefined;
  return {
    id: getAuctionKey(auction),
    soulwarCompleted: auction.soulwarCompleted ?? null,
    sanguineCompleted: auction.sanguineCompleted ?? null,
    cryptCompleted: auction.cryptCompleted ?? null,
    soulWarBossCount: auction.soulWarBossCount ?? 0,
    sanguineBossCount: auction.sanguineBossCount ?? 0,
    cryptBossCount: auction.cryptBossCount ?? 0,
    soulWarBossTotal: auction.soulWarBossTotal ?? 6,
    sanguineBossTotal: auction.sanguineBossTotal ?? 5,
    cryptBossTotal: auction.cryptBossTotal ?? 5,
    ...(auction.questSource ? { questSource: auction.questSource } : {}),
    fetchedAt: Date.now(),
  };
}

function hydrateDetailsFromAuctions(auctions: BazaarAuction[]): Record<string, BazaarDetails> {
  const details: Record<string, BazaarDetails> = {};
  auctions.forEach(auction => {
    const embedded = getAuctionEmbeddedDetails(auction);
    if (embedded) details[getAuctionKey(auction)] = embedded;
  });
  return details;
}

function mergeAuctionWithQuestDetails(auction: BazaarAuction, detail: BazaarDetails | undefined): BazaarAuction {
  if (!detail) return auction;
  return {
    ...auction,
    soulwarCompleted: detail.soulwarCompleted,
    sanguineCompleted: detail.sanguineCompleted,
    cryptCompleted: detail.cryptCompleted ?? null,
    soulWarBossCount: detail.soulWarBossCount ?? 0,
    sanguineBossCount: detail.sanguineBossCount ?? 0,
    cryptBossCount: detail.cryptBossCount ?? 0,
    soulWarBossTotal: detail.soulWarBossTotal ?? 6,
    sanguineBossTotal: detail.sanguineBossTotal ?? 5,
    cryptBossTotal: detail.cryptBossTotal ?? 5,
    ...(detail.questSource ? { questSource: detail.questSource } : {}),
  };
}

function matchesQuestFilter(detail: BazaarDetails | undefined, filter: QuestFilter, field: QuestField) {
  if (filter === "all") return true;
  // `== null` cobre `null` E `undefined` (Crypt ausente em dados antigos):
  // sem dado conclusivo, o personagem NÃO passa num filtro efetivo — regra
  // idêntica à que SW/SG já seguiam para `null`.
  if (!detail || detail[field] == null) return false;
  return filter === "completed" ? detail[field] === true : detail[field] === false;
}

/**
 * Texto da coluna SW/SG.
 *
 * Desde "Tanto Faz (consultar)", TODA consulta apura as duas quests — o
 * filtro nunca decide o que é consultado, apenas o que exclui personagens.
 * `questRequired` permanece por compatibilidade (default `true`): listas
 * antigas, geradas quando "Todas" pulava a apuração, ainda podem chegar sem
 * o dado da quest, e chamadas externas podem exibir "Não verificado".
 *
 * INCONCLUSIVO = "?": quando a consulta não obteve um dado CONFIÁVEL para a
 * quest (quest ausente da lista, ícone não identificado, resposta incompleta
 * ou erro), o valor fica `null` e a coluna exibe "?" — NUNCA um estado
 * presumido de disponível ("Disp.") ou indisponível ("Concl."). SW e SG são
 * independentes: uma pode ser conclusiva e a outra "?".
 */
export function formatQuestStatus(
  detail: BazaarQuestStatusDetail | undefined,
  field: QuestField,
  needsQuestDetails: boolean,
  questRequired = true,
) {
  if (!questRequired) return "Não verificado";
  if (!detail) return needsQuestDetails ? "..." : "—";
  if (detail[field] === true) return "Concl.";
  if (detail[field] === false) return "Disp.";
  return "?";
}

/**
 * INDICADOR VISUAL das colunas de Quest (SW/SG/Crypt) — ícones compactos no
 * lugar dos textos "Concl./Disp.":
 *
 *   • DISPONÍVEL (completed === false)  -> Check VERDE;
 *   • INDISPONÍVEL (completed === true) -> X (rose);
 *   • INCONCLUSIVO (null)               -> "?" preservado — o app NUNCA
 *     presume disponível nem indisponível;
 *   • sem detail / não verificado       -> textos atuais ("—", "...",
 *     "Não verificado") inalterados.
 *
 * O estado continua vindo de `formatQuestStatus` (fonte única) — este
 * componente apenas TROCA a representação dos dois estados conclusivos.
 */
export function QuestStatusIndicator({ detail, field, needsQuestDetails, questRequired = true }: {
  detail: BazaarQuestStatusDetail | undefined;
  field: QuestField;
  needsQuestDetails: boolean;
  questRequired?: boolean;
}) {
  const status = formatQuestStatus(detail, field, needsQuestDetails, questRequired);
  if (status === "Disp.") {
    return <Check size={14} strokeWidth={3.5} className="inline-block align-middle text-emerald-400" aria-label={`${QUEST_FIELD_META[field].label} disponível`} />;
  }
  if (status === "Concl.") {
    return <X size={14} strokeWidth={3.5} className="inline-block align-middle text-rose-400" aria-label={`${QUEST_FIELD_META[field].label} concluída (indisponível)`} />;
  }
  return <span>{status}</span>;
}

function getQuestBossCount(detail: BazaarQuestStatusDetail | undefined, field: QuestField) {
  const meta = QUEST_FIELD_META[field];
  const current = detail?.[meta.countKey];
  const total = detail?.[meta.totalKey] ?? meta.defaultTotal;
  return { current: Math.max(0, current ?? 0), total };
}

function formatQuestBossCount(detail: BazaarQuestStatusDetail | undefined, field: QuestField) {
  const { current, total } = getQuestBossCount(detail, field);
  return `${current}/${total}`;
}

export function isQuestSuspicious(detail: BazaarQuestStatusDetail | undefined, field: QuestField): boolean {
  if (!detail) return false;
  // Quest não apurada (falha na análise ou lista antiga gerada quando
  // "Todas" pulava a consulta) não pode ser suspeita: não houve apuração.
  // `null` aqui significa ausência de dado, não um resultado ruim.
  if (detail[field] === null || detail[field] === undefined) return false;
  const { current, total } = getQuestBossCount(detail, field);
  // FAIXA de suspeita, não um valor único.
  //
  //   Soul War  -> 3/6, 4/6 e 5/6
  //   Sanguine  -> 2/5, 3/5 e 4/5
  //
  // O limite superior é `total - 1` de propósito: com TODOS os bosses a quest
  // está concluída (resultado legítimo, não suspeito). O inferior é o ponto a
  // partir do qual o progresso parcial passa a indicar alta chance de a quest
  // estar indisponível.
  const minSuspicious = QUEST_FIELD_META[field].minSuspicious;
  const expectedTotal = QUEST_FIELD_META[field].defaultTotal;
  if (total !== expectedTotal) return false;
  return current >= minSuspicious && current <= total - 1;
}

function getQuestBossCountClass(detail: BazaarQuestStatusDetail | undefined, field: QuestField) {
  if (isQuestSuspicious(detail, field)) return "font-mono text-[9px] font-black text-rose-200";
  const { current } = getQuestBossCount(detail, field);
  return current > 0 ? "font-mono text-[9px] font-black text-amber-300" : "font-mono text-[9px] text-slate-500";
}

export function QuestBossCounter({ detail, field }: { detail: BazaarQuestStatusDetail | undefined; field: QuestField }) {
  if (!detail) return <div className="font-mono text-[9px] text-slate-500">—</div>;
  // Identificação pela guia QUESTS: o resultado vem direto do site (círculo
  // marcado/desmarcado) e NÃO existe contagem de bosses — exibir "0/6" aqui
  // seria inventar um dado. O status (Concl./Disp.) continua na coluna.
  if (detail.questSource === "quests") {
    return (
      <div
        className="font-mono text-[9px] text-slate-500"
        title="Identificação pela guia Quests da página do personagem — o contador de bosses não se aplica a este método."
      >
        —
      </div>
    );
  }
  const { current } = getQuestBossCount(detail, field);
  const hasBosses = current > 0;
  const suspicious = isQuestSuspicious(detail, field);
  const questLabel = QUEST_FIELD_META[field].label;
  const title = suspicious
    ? `${questLabel} suspeita: contador ${formatQuestBossCount(detail, field)} indica alta chance de quest indisponível.`
    : hasBosses
      ? "Este personagem possui bosses encontrados nesta quest."
      : undefined;
  return (
    <div className={`inline-flex items-center justify-center gap-1 rounded px-1 py-0.5 ${suspicious ? "border border-rose-400/45 bg-rose-500/15 shadow-[0_0_10px_color-mix(in_oklab,var(--color-red-600)_18%,transparent)]" : ""} ${getQuestBossCountClass(detail, field)}`} title={title} aria-label={suspicious ? `${questLabel} suspeita: ${formatQuestBossCount(detail, field)}` : hasBosses ? `${formatQuestBossCount(detail, field)} bosses encontrados nesta quest` : formatQuestBossCount(detail, field)}>
      {hasBosses && <AlertTriangle size={10} className={`${suspicious ? "text-rose-200" : "text-amber-300"} flex-shrink-0`} aria-hidden="true" />}
      <span>{formatQuestBossCount(detail, field)}</span>
    </div>
  );
}

function formatProgressMessage(progress: BazaarProgressEvent): string {
  if (progress.total > 0) {
    return `${progress.message} ${progress.percent}% (${progress.processed}/${progress.total})`;
  }
  return progress.message;
}

function isActiveProgress(progress: BazaarProgressEvent | null | undefined): progress is BazaarProgressEvent {
  // `scope === 'itens'` pertence à consulta da GUIA ITENS e `scope ===
  // 'history'` à consulta do HISTÓRICO (tela Estatísticas): o painel de
  // quests IGNORA esses eventos (progresso independente por guia). Eventos
  // sem scope (compatibilidade) continuam tratados como quests.
  if (progress?.scope === "itens" || progress?.scope === "history") return false;
  return !!progress?.active && !!progress.message && (progress.stage === "bazaar" || progress.stage === "details");
}

interface BazaarCharacterPurchase {
  name: string;
  level: number;
  server: string;
  vocation: string;
  account: string;
  valorPago: number;
  /**
   * Snapshot dos ITENS ENCONTRADOS na consulta para este personagem
   * (ver buildPurchaseItemsSnapshot). Ausente = sem itens na consulta.
   */
  items?: CharacterBazaarItemsSnapshot;
  /** Valor dos itens em RC no momento da compra (ganho potencial — 82ª). */
  itemsValueRc?: number;
  /**
   * QUESTS REAIS exibidas na linha da tabela (128ª — mesma fonte `detail`
   * da exibição: cache de detalhes > dados embutidos da lista oficial):
   * true = quest JÁ FEITA ⇒ importa como indisponível; false = disponível;
   * null/ausente = inconclusivo ("?") ⇒ o App mantém o padrão "disponível".
   */
  soulwarCompleted?: boolean | null;
  sanguineCompleted?: boolean | null;
  cryptCompleted?: boolean | null;
}

interface BazarPanelProps {
  sharedCharacters?: Character[];
  waitingList?: WaitingService[];
  activeParties?: PartyTab[];
  personalCharacters?: Character[];
  /** Contas existentes do usuário atual; derivadas em App.tsx de data.characters. */
  accounts?: string[];
  onAddCharacterFromBazaar?: (character: BazaarCharacterPurchase) => { ok: boolean; error?: string };
  /**
   * MODO DEMONSTRATIVO DO TUTORIAL: leilões/interesses/notificações fictícios
   * exibidos no lugar dos caches reais. Quando presente, o gate VIP é
   * ignorado (o tutorial precisa mostrar o painel por dentro para qualquer
   * usuário), consultas/sincronizações ficam desativadas e NADA é lido ou
   * gravado (Firestore, localStorage ou site do Rubinot).
   */
  demoBazaar?: {
    fetchedAt: number;
    auctions: BazaarAuction[];
    interests: BazaarInterestMap;
    notifications: LocalBazaarNotification[];
  };
}

// ============================================================================
// SEÇÃO "NOTIFICAR" — CONTROLE COMPARTILHADO ENTRE AS DUAS GUIAS.
//
// Mesmo controle (antecedência + "Repetir Alerta") no quadro "Última
// Consulta" das guias "Personagens Para SW/SG/GB" e "Personagens com Itens".
// A CONFIGURAÇÃO é uma só (vale para os dois canais de alerta): a
// antecedência é a preferência já persistida nos filtros do Bazaar
// (readBazarNotifyMinutes) — aplicar aqui sobe pelo callback para o
// BazarPanel, dono da persistência; "Repetir Alerta" vive em chave própria
// (saveBazarRepeatAlert) e é espelhado entre as instâncias pelo evento
// BAZAR_REPEAT_ALERT_CHANGED_EVENT. 0 minutos = notificações de
// encerramento DESATIVADAS (inicial e repetições).
// ============================================================================
export function BazaarNotifySettingsControl({ appliedMinutes, onApplyMinutes }: {
  /** Valor em vigor (persistido) — o rascunho local parte dele. */
  appliedMinutes: number;
  /** Persiste o novo valor (o BazarPanel grava nos filtros do Bazaar). */
  onApplyMinutes: (minutes: number) => void;
}) {
  const [draft, setDraft] = useState(appliedMinutes);
  const [savedAt, setSavedAt] = useState(0);
  // Espelha alterações aplicadas na OUTRA guia (uma única configuração).
  useEffect(() => { setDraft(appliedMinutes); }, [appliedMinutes]);
  // Esconde a confirmação discreta de "Aplicar" após alguns segundos.
  useEffect(() => {
    if (!savedAt) return;
    const timer = window.setTimeout(() => setSavedAt(0), 2600);
    return () => window.clearTimeout(timer);
  }, [savedAt]);
  const [repeatAlert, setRepeatAlert] = useState(() => readBazarRepeatAlert());
  useEffect(() => {
    const refresh = () => setRepeatAlert(readBazarRepeatAlert());
    window.addEventListener(BAZAR_REPEAT_ALERT_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(BAZAR_REPEAT_ALERT_CHANGED_EVENT, refresh);
  }, []);
  const isDirty = draft !== appliedMinutes;
  const isOff = draft <= 0;
  return (
    <div className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--th-line)]/70 bg-black/35 px-2" title="Minutos de antecedência para a notificação de encerramento do leilão. 0 = notificações de encerramento DESATIVADAS (nenhum alerta inicial e nenhuma repetição).">
      <span className="text-[10px] leading-none text-slate-400">Notificar</span>
      <div className="inline-flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => setDraft(prev => clampBazarNotifyMinutes(prev - 1))}
          disabled={draft <= BAZAR_NOTIFY_MINUTES_MIN}
          title="Diminuir 1 minuto (0 desativa as notificações de encerramento)"
          aria-label="Diminuir minutos de antecedência"
          className="inline-flex h-5 w-5 items-center justify-center rounded border border-white/10 bg-white/5 text-slate-300 transition-colors hover:bg-white/15 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-white/5 cursor-pointer"
        >
          <ChevronDown size={11} strokeWidth={3} />
        </button>
        <span
          role="spinbutton"
          aria-valuemin={BAZAR_NOTIFY_MINUTES_MIN}
          aria-valuemax={BAZAR_NOTIFY_MINUTES_MAX}
          aria-valuenow={draft}
          aria-label="Minutos de antecedência (0 = desativado)"
          title={isOff ? "0 = notificações de encerramento desativadas" : undefined}
          className={`min-w-[18px] select-none text-center font-mono text-[12px] font-black leading-none tabular-nums ${isOff ? "text-slate-500" : "text-amber-300"}`}
        >
          {draft}
        </span>
        <button
          type="button"
          onClick={() => setDraft(prev => clampBazarNotifyMinutes(prev + 1))}
          disabled={draft >= BAZAR_NOTIFY_MINUTES_MAX}
          title="Aumentar 1 minuto"
          aria-label="Aumentar minutos de antecedência"
          className="inline-flex h-5 w-5 items-center justify-center rounded border border-white/10 bg-white/5 text-slate-300 transition-colors hover:bg-white/15 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-white/5 cursor-pointer"
        >
          <ChevronUp size={11} strokeWidth={3} />
        </button>
      </div>
      <span className="text-[10px] leading-none text-slate-400">{isOff ? "min (desativado)" : "min antes"}</span>
      <button
        type="button"
        onClick={() => { const value = clampBazarNotifyMinutes(draft); setDraft(value); onApplyMinutes(value); setSavedAt(Date.now()); }}
        disabled={!isDirty}
        title={isDirty ? (isOff ? "Aplicar: 0 DESATIVA as notificações de encerramento (cancela também as repetições pendentes)" : "Aplicar novo tempo de antecedência") : "Nenhuma alteração para aplicar"}
        className={`inline-flex h-5 items-center justify-center rounded border px-1.5 text-[9px] font-black transition-colors ${
          isDirty
            ? "border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 cursor-pointer"
            : "border-white/10 bg-white/5 text-slate-600 cursor-not-allowed"
        }`}
      >
        Aplicar
      </button>
      {savedAt > 0 && (
        <span className="inline-flex items-center gap-0.5 text-[9px] font-black leading-none text-emerald-300" role="status">
          <Check size={10} strokeWidth={3} /> Salvo
        </span>
      )}
      <span className="h-4 w-px bg-white/10" aria-hidden="true" />
      {/* "REPETIR ALERTA" — após o alerta inicial de um leilão de interesse,
          repete o SOM a cada 30s (2 toques rápidos por repetição; a última
          EXATAMENTE 30s antes do fim), sem notificações adicionais. */}
      <label
        className="inline-flex cursor-pointer items-center gap-1"
        title="Repetir Alerta: após a notificação inicial de encerramento de um leilão com 'Tenho Interesse', repete o SOM do alerta a cada 30 segundos (tocado 2 vezes em sequência rápida a cada repetição), sem novas notificações no centro/desktop. A última repetição ocorre exatamente 30 segundos antes do encerramento e nenhuma após o fim. Desmarcar interrompe imediatamente as repetições pendentes."
      >
        <input
          type="checkbox"
          checked={repeatAlert}
          onChange={event => saveBazarRepeatAlert(event.target.checked)}
          className="h-3.5 w-3.5 cursor-pointer accent-amber-500"
        />
        <span className="text-[10px] leading-none text-slate-400">Repetir Alerta</span>
      </label>
    </div>
  );
}

function BazarPanelContent({ sharedCharacters = [], waitingList = [], activeParties = [], personalCharacters = [], accounts = [], onAddCharacterFromBazaar, demoBazaar }: BazarPanelProps) {
  // MODO DEMO (tutorial): dados fictícios, sem consultas nem persistência.
  const demoMode = !!demoBazaar;
  // demo: ref inicia VAZIA — os filtros de consulta persistidos do usuário
  // real não devem vazar para a interface demonstrativa (e os efeitos de
  // persistência abaixo já estão suspensos, então nada é sobrescrito).
  const savedFiltersRef = useRef<BazarSavedFilters>(demoBazaar ? {} : readSavedBazarFilters());
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingDetails, setIsCheckingDetails] = useState(false);
  // "Concluir agora": modal aberto e pedido já enviado ao processo principal.
  // `stopRequested` desabilita o botão para não enviar o pedido duas vezes.
  const [isStopConfirmOpen, setIsStopConfirmOpen] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  // demo: inicia VAZIO — o efeito de montagem injeta os leilões fictícios;
  // sem o guard, o cache REAL do usuário piscaria na tabela antes disso.
  const [result, setResult] = useState<BazaarFetchResult | null>(() => demoMode ? null : readBazarCache());
  const [detailsCache, setDetailsCache] = useState<Record<string, BazaarDetails>>(() => demoMode ? {} : readDetailsCache());
  const [error, setError] = useState<string | null>(null);
  // Seleção de navegador (somente Electron): o modal abre ao clicar em
  // "Consultar Bazaar" e a consulta só começa após a confirmação.
  const [isBrowserModalOpen, setIsBrowserModalOpen] = useState(false);
  // Popover com os links dos personagens que falharam na última consulta.
  const [isFailuresOpen, setIsFailuresOpen] = useState(false);
  // Aviso de consulta parcial: quais páginas falharam e se a lista parcial
  // chegou a ser publicada. `null` = a última consulta foi completa.
  const [partialNotice, setPartialNotice] = useState<{
    summary: string;
    failedPages: number[];
    loadedPageCount: number;
    totalPages: number;
    published: boolean;
  } | null>(null);
  const [queryStatus, setQueryStatus] = useState("");
  const [queryProgress, setQueryProgress] = useState<BazaarProgressEvent | null>(null);
  // Falhas que irão para o retry, exibidas ao vivo no quadro de progresso.
  const [retryPending, setRetryPending] = useState(0);
  const [isRetryPass, setIsRetryPass] = useState(false);
  // Progresso por navegador e cadeia pendente, exibidos ao vivo.
  const [browserStats, setBrowserStats] = useState<BazaarBrowserProgress[]>([]);
  const [pendingBrowsers, setPendingBrowsers] = useState<{ browser: string; label: string; attempt?: number; attempts?: number }[]>([]);
  // Configuração da consulta, exibida do início ao fim (inclusive nos retries).
  const [speedModeLabel, setSpeedModeLabel] = useState("");
  const [retrySelection, setRetrySelection] = useState<{ browser: string; label: string; attempts?: number }[]>([]);
  const [queryStartMs, setQueryStartMs] = useState<number | null>(null);
  const [lastSummary, setLastSummary] = useState<BazarLastSummary | null>(() => readBazarLastSummary());
  const [officialMetadata, setOfficialMetadata] = useState<OfficialBazaarMetadata | null>(() => readOfficialBazaarCache()?.metadata || null);
  const [bazaarInterests, setBazaarInterests] = useState<BazaarInterestMap>({});
  const [openedLinksState, setOpenedLinksState] = useState<BazaarOpenedLinksState>(() => defaultBazaarOpenedLinksState());
  // Histórico do "Ver" (Detalhes do painel de ITENS) — MESMA máquina de
  // estados do "Link" (opened + lastOpened), em chave própria por usuário.
  const [viewedDetailsState, setViewedDetailsState] = useState<BazaarOpenedLinksState>(() => defaultBazaarOpenedLinksState());
  // Valor de lance digitado por personagem (rascunho local; nunca persistido
  // e nunca enviado ao RubinOT — serve apenas para montar a URL oficial).
  const [bidDrafts, setBidDrafts] = useState<Record<string, string>>({});
  // Confirmação inline aberta logo abaixo da linha do personagem escolhido.
  // Desde a 71ª tarefa o FORMULÁRIO (conta/valor/validações/desconto) é o
  // componente compartilhado BazaarInlinePurchaseForm — aqui fica somente
  // QUAL linha está aberta e a conta inicial pré-preenchida na abertura.
  const [inlinePurchase, setInlinePurchase] = useState<{ auctionKey: string; initialAccount: string } | null>(null);
  // Espelho em memória da última conta do usuário. O valor é carregado e salvo
  // por UID com `loadUIState`/`saveUIState`, sobrevivendo ao reinício do app.
  const [lastBazaarPurchaseAccount, setLastBazaarPurchaseAccount] = useState("");
  const [localBazaarNotifications, setLocalBazaarNotifications] = useState<LocalBazaarNotification[]>([]);
  // `true` após a PRIMEIRA carga real do agregado de interesses. Necessário
  // para o filtro das notificações por interesse: antes da carga o mapa é {}
  // (indistinguível de "ninguém interessado") e filtrar cedo apagaria chips
  // válidos por um instante. Sem leitura extra: só marca as cargas existentes.
  const [bazaarInterestsLoaded, setBazaarInterestsLoaded] = useState(false);
  // ── BID PADRÃO ────────────────────────────────────────────────────────────
  // Valor de lance pré-configurado no quadro "Última consulta". Ativo somente
  // com a caixa marcada E um valor inteiro válido (parseBidAmount, o mesmo
  // gate do campo de lance da linha). Persistido no localStorage junto das
  // demais preferências do Bazaar — nada vai para o Firestore.
  const [defaultBid, setDefaultBid] = useState(() => readBazaarDefaultBid());
  const [defaultBidDraft, setDefaultBidDraft] = useState(() => {
    const saved = readBazaarDefaultBid();
    return saved.amount !== null ? String(saved.amount) : "";
  });
  const defaultBidActive = defaultBid.enabled && defaultBid.amount !== null;
  const [isOfficialSyncing, setIsOfficialSyncing] = useState(false);
  // ── ATUALIZAR VALORES (Boss) ──────────────────────────────────────────────
  // Releitura da LISTAGEM do Bazaar (sem análise de quests) que atualiza os
  // valores dos leilões APENAS localmente (overlay em memória + localStorage
  // deste dispositivo, atrelado à versão da lista oficial). NENHUM valor é
  // escrito no Firestore — a lista compartilhada dos demais usuários não muda.
  const [isValueRefreshing, setIsValueRefreshing] = useState(false);
  const [valueRefreshStatus, setValueRefreshStatus] = useState("");
  const [valueRefreshedAtMs, setValueRefreshedAtMs] = useState<number>(() => {
    if (demoMode) return 0;
    const version = readOfficialBazaarCache()?.metadata?.version || "";
    return readBazaarValueOverlay(version)?.updatedAtMs || 0;
  });
  // Auto Remover Interesse (checkbox + limite), persistidos por dispositivo.
  const [autoRemoveInterestEnabled, setAutoRemoveInterestEnabled] = useState<boolean>(() => demoMode ? false : loadUIState(BAZAAR_AUTO_REMOVE_ENABLED_KEY, false));
  const [autoRemoveInterestLimit, setAutoRemoveInterestLimit] = useState<string>(() => demoMode ? "" : loadUIState(BAZAAR_AUTO_REMOVE_LIMIT_KEY, ""));
  // MODO DEMO (tutorial): filtros de tabela NEUTROS. Os filtros persistidos
  // do usuário real (servidor/level/bid/encerramento/"Meus") foram feitos
  // para a lista oficial e eliminariam os leilões fictícios — a tabela do
  // tutorial apareceria vazia. Os efeitos de persistência abaixo também são
  // suspensos em demo, para nunca sobrescrever as preferências reais.
  const [tableFilters, setTableFilters] = useState<BazaarTableFilters>(() => demoMode ? defaultBazarTableFilters() : readBazarTableFilters());
  // demo: `false` para o leilão "Encerrado" fictício aparecer na tabela —
  // ele existe justamente para demonstrar esse estado.
  const [hideEndedAuctions, setHideEndedAuctions] = useState(() => demoMode ? false : readHideEndedAuctionsPreference());
  // "Mostrar/Ocultar Legenda": liga/desliga os efeitos visuais dos cards
  // EXPLICADOS pela legenda (fundo/borda/brilho da linha + selos). PADRÃO:
  // OCULTA (false) — quem nunca mexeu vê os cards neutros. A escolha do
  // usuário é persistida localmente e sempre prevalece sobre o padrão —
  // sobrevive à troca de guia e ao reinício, sem Firestore.
  // EXCEÇÃO permanente: o aviso de Quest suspeita continua sempre visível.
  const [showLegendEffects, setShowLegendEffects] = useState<boolean>(() => demoMode ? false : loadUIState(BAZAAR_LEGEND_EFFECTS_KEY, false));
  const toggleLegendEffects = () => {
    setShowLegendEffects(previous => {
      const next = !previous;
      if (!demoMode) saveUIState(BAZAAR_LEGEND_EFFECTS_KEY, next);
      return next;
    });
  };
  const [isFiltersModalOpen, setIsFiltersModalOpen] = useState(false);
  const [isUsedFiltersOpen, setIsUsedFiltersOpen] = useState(false);
  const [isFriendsSummaryOpen, setIsFriendsSummaryOpen] = useState(false);
  const [isAutoBidOpen, setIsAutoBidOpen] = useState(false);
  const [isFriendsSummaryFiltersOpen, setIsFriendsSummaryFiltersOpen] = useState(false);
  // Modal dedicado de seleção de usuários (botão "Filtrar Usuários" no quadro
  // "Última consulta"). Mesmo estado unificado — ver UserFilterModal.tsx.
  const [isUserFilterOpen, setIsUserFilterOpen] = useState(false);
  // Filtros compartilhados com a Visao Geral (OverviewPanel). Fonte unica em
  // src/hooks/useOverviewFilters.ts — alterar aqui reflete la na hora.
  const {
    filters: friendsSummaryFilters,
    questFilter: friendsSummaryQuestFilter, setQuestFilter: setFriendsSummaryQuestFilter,
    templateType: friendsSummaryTemplateType, setTemplateType: setFriendsSummaryTemplateType,
    minLevels: friendsSummaryMinLevels, setMinLevels: setFriendsSummaryMinLevels,
    userMode: friendsSummaryUserMode,
    selectedUsers: friendsSummarySelectedUsers,
    useCharacters: friendsSummaryUseCharacters, setUseCharacters: setFriendsSummaryUseCharacters,
    useWaitingList: friendsSummaryUseWaitingList, setUseWaitingList: setFriendsSummaryUseWaitingList,
    resetFilters: resetFriendsSummaryFilters,
  } = useOverviewFilters();
  // MODO DEMO: os filtros do Resumo de Amigos vivem num estado GLOBAL
  // persistido (useOverviewFilters), compartilhado com a Visão Geral. Os
  // destaques demonstrativos de prioridade não podem depender do que o
  // usuário real configurou lá (usuários selecionados/levels alterados
  // apagariam os destaques do tutorial) — em demo, usa-se SEMPRE o padrão.
  // Os dados demo (demoCharacters/demoBazaar) foram calibrados para esses
  // padrões. Nada é escrito de volta no store.
  const effFriendsFilters = useMemo(
    () => demoMode ? { ...DEFAULT_OVERVIEW_FILTERS } : friendsSummaryFilters,
    [demoMode, friendsSummaryFilters],
  );
  const effQuestFilter = demoMode ? DEFAULT_OVERVIEW_FILTERS.questFilter : friendsSummaryQuestFilter;
  const effMinLevels = demoMode ? DEFAULT_OVERVIEW_FILTERS.minLevels : friendsSummaryMinLevels;
  const effUserMode = demoMode ? DEFAULT_OVERVIEW_FILTERS.userMode : friendsSummaryUserMode;
  const effSelectedUsers = demoMode ? DEFAULT_OVERVIEW_FILTERS.selectedUsers : friendsSummarySelectedUsers;
  const [serverSelectionMode, setServerSelectionMode] = useState<ServerSelectionMode>(() => savedFiltersRef.current.serverSelectionMode || (savedFiltersRef.current.serverFilter ? "custom" : "all"));
  const [selectedServers, setSelectedServers] = useState<string[]>(() => savedFiltersRef.current.selectedServers || (savedFiltersRef.current.serverFilter ? [savedFiltersRef.current.serverFilter] : []));
  const [vocationLevels, setVocationLevels] = useState<VocationLevelFilters>(() => mergeVocationFilters(savedFiltersRef.current.vocationLevels));
  const [maxValue, setMaxValue] = useState(() => savedFiltersRef.current.maxValue || "");
  const [soulwarFilter, setSoulwarFilter] = useState<QuestFilter>(() => savedFiltersRef.current.soulwarFilter || "available");
  const [sanguineFilter, setSanguineFilter] = useState<QuestFilter>(() => savedFiltersRef.current.sanguineFilter || "available");
  // Crypt: padrão "Tanto Faz (consultar)" — consultas já configuradas seguem
  // retornando EXATAMENTE os mesmos personagens de antes (a Crypt é apurada
  // e exibida, mas só exclui quando o usuário escolher Disponível/Concluída).
  const [cryptFilter, setCryptFilter] = useState<QuestFilter>(() => savedFiltersRef.current.cryptFilter || "all");
  const [endUntil, setEndUntil] = useState(() => savedFiltersRef.current.endUntil || "");
  // Modo do "Encerra até", o horário e os DIAS (1–10) do modo automático.
  // Todos persistidos; a DATA do modo automático nunca é — ela é calculada a
  // cada consulta a partir de "hoje + dias" no fuso configurado.
  const [endUntilMode, setEndUntilMode] = useState<BazaarEndUntilMode>(() => normalizeEndUntilMode(savedFiltersRef.current.endUntilMode));
  const [endUntilAutoTime, setEndUntilAutoTime] = useState(() => normalizeEndUntilAutoTime(savedFiltersRef.current.endUntilAutoTime));
  const [endUntilAutoDays, setEndUntilAutoDays] = useState(() => normalizeEndUntilAutoDays(savedFiltersRef.current.endUntilAutoDays));
  const [timezoneOffsetMinutes, setTimezoneOffsetMinutes] = useState(() => Number.isFinite(savedFiltersRef.current.timezoneOffsetMinutes) ? Number(savedFiltersRef.current.timezoneOffsetMinutes) : getDeviceTimezoneOffsetMinutes());
  // Antecedência da notificação de encerramento.
  // `applied` é o valor persistido; `draft` é o que está nas setas e só vira
  // `applied` quando o usuário clica em "Aplicar".
  const [notifyBeforeMinutes, setNotifyBeforeMinutes] = useState(() => readBazarNotifyMinutes());
  const [sortKey, setSortKey] = useState<SortKey>("auctionEndTs");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [checkingDetailsCount, setCheckingDetailsCount] = useState(0);
  const [currentUnixTs, setCurrentUnixTs] = useState(() => Math.floor(Date.now() / 1000));
  const autoBazaarNotificationInFlightRef = useRef<string | null>(null);
  const { currentUser, userProfile } = useAuth();
  // Esta é somente uma projeção visual da fonte de contas já existente no App.
  // Não há coleção/localStorage extra para o fluxo do Bazaar.
  const availableInlineAccounts = useMemo(() => {
    return Array.from(new Set(accounts.map(account => account.trim()).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [accounts]);
  const isElectron = typeof window !== "undefined" && !!(window as any).require;
  const isBossUser = userProfile?.role === "Boss";
  // ── MODO DO PAINEL: "quests" (SW/SG, intacto), "itens" (só Boss) ou
  // "stats" (Estatísticas do Bazaar — visível a todos; CONSULTAR só Boss). ──
  // Estado deliberadamente NÃO persistido: o painel sempre abre no modo atual
  // de quests; os demais modos são navegação pontual. A restrição do modo
  // itens é real: além dos botões ocultos, ele nunca é renderizado sem Boss
  // (ver o JSX do corpo) — e o useEffect abaixo derruba o modo caso a
  // permissão mude com o painel aberto.
  const [panelMode, setPanelMode] = useState<"quests" | "itens" | "stats">("quests");
  const showItemsMode = panelMode === "itens" && isBossUser && !demoMode;
  // Estatísticas: leitura para TODOS os usuários do painel (os dados chegam
  // pelo doc publicado); a CONSULTA em si é bloqueada dentro do componente
  // (Boss + Electron). Tutorial (demoMode) permanece nas quests.
  const showStatsMode = panelMode === "stats" && !demoMode;
  // Consulta da GUIA ITENS em andamento (reportada pelo BazaarItemsPanel via
  // onRunningChange) — bloqueia o "Consultar Bazaar" das QUESTS enquanto
  // roda, exatamente como a consulta de quests bloqueia o da guia Itens.
  const [isItemsQueryRunning, setIsItemsQueryRunning] = useState(false);
  // Consulta do HISTÓRICO (tela Estatísticas) em andamento — mesmo bloqueio
  // cruzado: o navegador de sessão é um só para as três consultas.
  const [isStatsQueryRunning, setIsStatsQueryRunning] = useState(false);
  // O painel de ITENS permanece MONTADO (oculto via CSS) depois da primeira
  // visita: trocar de guia durante uma consulta de itens NÃO desmonta o
  // componente — a consulta continua, o progresso não se perde e o navegador
  // não é fechado prematuramente. (O estado das quests vive neste componente,
  // que nunca desmonta — o mesmo já valia para o caminho inverso.)
  const [itemsPanelMounted, setItemsPanelMounted] = useState(false);
  // Mesmo mecanismo para a tela de ESTATÍSTICAS: uma consulta do histórico
  // em curso sobrevive à troca de guia (painel oculto via CSS, não desmonta).
  const [statsPanelMounted, setStatsPanelMounted] = useState(false);
  useEffect(() => {
    // Permissão revogada (ou tutorial ativado) com o modo itens aberto:
    // volta imediatamente para o painel de quests. Tutorial também derruba
    // o modo estatísticas (o tutorial vive nas quests).
    if (panelMode === "itens" && (!isBossUser || demoMode)) setPanelMode("quests");
    if (panelMode === "stats" && demoMode) setPanelMode("quests");
  }, [panelMode, isBossUser, demoMode]);
  // Primeira visita à guia Itens marca o painel para permanecer montado
  // (oculto via CSS quando o usuário volta às quests). Perda de permissão
  // desmonta de verdade — o gate continua real.
  useEffect(() => {
    if (showItemsMode) setItemsPanelMounted(true);
    if (!isBossUser || demoMode) { setItemsPanelMounted(false); setIsItemsQueryRunning(false); }
  }, [showItemsMode, isBossUser, demoMode]);
  // Estatísticas: primeira visita mantém montado; tutorial desmonta.
  useEffect(() => {
    if (showStatsMode) setStatsPanelMounted(true);
    if (demoMode) { setStatsPanelMounted(false); setIsStatsQueryRunning(false); }
  }, [showStatsMode, demoMode]);
  // ── Coluna "Valor Itens (kk)" — dados da ÚLTIMA consulta da guia Itens ────
  // Fonte: `rubinot_bazaar_items_last_query` (local, gravada pela própria guia
  // Itens — NUNCA Firestore, NUNCA nova consulta ao site). O estado é lido uma
  // vez na montagem e atualizado por DOIS eventos, ambos locais:
  //   • BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT — a guia Itens salvou (mesma
  //     janela: nova consulta, correção manual, reprecificação, Atualizar);
  //   • "storage" — outra janela/aba gravou a chave.
  // Zero leituras redundantes: nada de reler localStorage a cada render.
  const [itemsLastQueryForQuests, setItemsLastQueryForQuests] = useState<BazaarItemsLastQuery | null>(() => loadItemsLastQuery());
  useEffect(() => {
    const refresh = () => setItemsLastQueryForQuests(loadItemsLastQuery());
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key !== "rubinot_bazaar_items_last_query") return;
      refresh();
    };
    window.addEventListener(BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(BAZAAR_ITEMS_LAST_QUERY_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  // Índice por ID DO LEILÃO (auction.id — o MESMO id nas duas consultas, que
  // ambas usam como chave primária). Fallback para URL/nome apenas quando um
  // dos lados não tem id — nunca matching por texto quando há id melhor.
  const itemsResultByAuctionKey = useMemo(() => {
    const map = new Map<string, BazaarItemsCharacterResult>();
    for (const result of itemsLastQueryForQuests?.results || []) {
      const key = String(result.id || result.url || result.name || "");
      if (key) map.set(key, result);
    }
    return map;
  }, [itemsLastQueryForQuests]);
  // Modal SOMENTE INFORMATIVO do "Ver" da coluna "Valor Itens (kk)".
  // Shape NEUTRO: alimentado tanto pela fonte LOCAL (última consulta da guia
  // Itens — dispositivo do Boss, inclui correção manual) quanto pelos campos
  // EMBUTIDOS na lista oficial (demais usuários) — os dois têm exatamente o
  // que o modal exibe (Item encontrado | Tier | QTD | Total).
  const [questsItemsDetailResult, setQuestsItemsDetailResult] = useState<QuestsItemsDetailView | null>(null);
  // COPIAR NOME DO ITEM (modal "Ver") — MESMO padrão do copiar nome de
  // personagem usado no app (CharTable/AvailableCharacter): clique no nome
  // copia SOMENTE o nome e exibe o Check verde por 1,5s. Nada além do nome
  // vai para a área de transferência; nenhuma outra ação do modal muda.
  const [copiedQuestsViewItemKey, setCopiedQuestsViewItemKey] = useState<string | null>(null);
  useEffect(() => { setCopiedQuestsViewItemKey(null); }, [questsItemsDetailResult]);
  // ── MINI DESCRIÇÃO DO PERSONAGEM (81ª — clique DIREITO no nome) ──────────
  // Botão direito sobre o nome na tabela copia "Nome, VOC Level, Servidor,
  // encerra às HH:MM DD/MM." + link direto do anúncio (ID REAL — nunca
  // derivado do nome). Núcleo único buildBazaarCharacterDescription + helper
  // único copyTextToClipboard. Feedback DISCRETO no próprio lugar do nome
  // (verde 1,5s no sucesso; vermelho 2,5s com o motivo na falha) — layout da
  // célula intacto. O clique ESQUERDO não é tocado.
  const [auctionDescFeedback, setAuctionDescFeedback] = useState<{ key: string; ok: boolean; message: string } | null>(null);
  const auctionDescTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (auctionDescTimerRef.current !== null) window.clearTimeout(auctionDescTimerRef.current); }, []);
  // ── SELEÇÃO MÚLTIPLA (ajuste atual — Ctrl + botão direito) ──────────────
  // Ctrl (ou Cmd) + clique direito ACUMULA as descrições de vários
  // personagens, na ordem de seleção, separadas por linha em branco — cada
  // uma no formato EXATO da cópia individual (núcleo único
  // appendDescriptionSelection/joinDescriptionSelection). A cada adição o
  // acumulado COMPLETO já vai para a área de transferência (a seleção está
  // sempre "finalizada" no clipboard); a barra flutuante mostra a contagem
  // e oferece "Copiar" (refinalizar) e "Limpar". Duplicado (mesmo anúncio)
  // não entra de novo. O clique direito SEM Ctrl segue copiando SÓ o
  // personagem clicado, intacto — e não mexe na seleção.
  const [auctionDescSelection, setAuctionDescSelection] = useState<BazaarDescriptionSelectionEntry[]>([]);
  const auctionDescSelectedKeys = useMemo(() => new Set(auctionDescSelection.map(entry => entry.rowKey)), [auctionDescSelection]);
  const [auctionDescBarCopied, setAuctionDescBarCopied] = useState(false);
  const auctionDescBarTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (auctionDescBarTimerRef.current !== null) window.clearTimeout(auctionDescBarTimerRef.current); }, []);
  async function copyAuctionDescSelectionAll() {
    if (auctionDescSelection.length === 0) return;
    const copied = await copyTextToClipboard(joinDescriptionSelection(auctionDescSelection));
    setAuctionDescBarCopied(copied);
    if (auctionDescBarTimerRef.current !== null) window.clearTimeout(auctionDescBarTimerRef.current);
    auctionDescBarTimerRef.current = window.setTimeout(() => { setAuctionDescBarCopied(false); auctionDescBarTimerRef.current = null; }, 1500);
  }
  async function copyAuctionDescription(auction: BazaarAuction, key: string, accumulate = false) {
    const built = buildBazaarCharacterDescription(
      { name: auction.name, vocation: auction.vocation, level: auction.level, server: auction.server, auctionEndTs: auction.auctionEndTs, url: auction.url, id: auction.id },
      timezoneOffsetMinutes,
    );
    let ok = false;
    let message = "";
    if (!built.ok) {
      message = built.error;
    } else if (accumulate) {
      // Ctrl + botão direito: acrescenta à seleção (sem duplicar) e copia o
      // ACUMULADO COMPLETO — o clipboard sempre contém todos os selecionados.
      const { selection, added } = appendDescriptionSelection(
        auctionDescSelection,
        { auctionId: built.auctionId, rowKey: key, text: built.text },
      );
      setAuctionDescSelection(selection);
      const copied = await copyTextToClipboard(joinDescriptionSelection(selection));
      ok = copied;
      message = !copied ? "Falha ao copiar." : added ? `Seleção copiada (${selection.length})!` : `Já na seleção (${selection.length}).`;
    } else {
      // Botão direito puro: comportamento atual, intacto (cópia individual).
      const copied = await copyTextToClipboard(built.text);
      ok = copied;
      message = copied ? "Descrição copiada!" : "Falha ao copiar.";
    }
    setAuctionDescFeedback({ key, ok, message });
    if (auctionDescTimerRef.current !== null) window.clearTimeout(auctionDescTimerRef.current);
    auctionDescTimerRef.current = window.setTimeout(() => { setAuctionDescFeedback(null); auctionDescTimerRef.current = null; }, ok ? 1500 : 2500);
  }
  // ── COLUNA "ATUALIZAR" DO MODAL "VER" (66ª tarefa — EXCLUSIVA DO BOSS) ───
  // Confirmação inline por linha/escopo (1º clique NUNCA executa), guard de
  // execução e feedback de sucesso/erro — mesmo padrão do "Atualizar" do
  // modal Detalhes da guia Itens. A gravação usa o núcleo único
  // applyOfficialWatchedItemUpdate (Lista de Itens oficial + reprecificação
  // da última consulta — zero fontes paralelas).
  const [questsViewUpdateConfirm, setQuestsViewUpdateConfirm] = useState<{ index: number; scope: "all" | "server" } | null>(null);
  const [questsViewUpdateBusy, setQuestsViewUpdateBusy] = useState(false);
  const [questsViewUpdateDone, setQuestsViewUpdateDone] = useState<{ index: number; ok: boolean; message: string } | null>(null);
  const questsViewUpdateTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (questsViewUpdateTimerRef.current !== null) window.clearTimeout(questsViewUpdateTimerRef.current); }, []);
  // ── 120ª — coluna "Valor Base" do modal "Ver" (EXCLUSIVA DO BOSS) ────────
  // Espelho VIVO da Lista de Itens (fonte única do valor BASE global por
  // servidor): recarregado pelo MESMO evento oficial que a guia Itens já
  // dispara em toda gravação — qualquer edição (guia Itens, Lucro Esperado,
  // Item Vendido ou esta coluna) reflete aqui em tempo real, sem recarregar.
  // É um mecanismo SEPARADO do Total (kk): o Total continua sendo a
  // personalização LOCAL por personagem (QuestsViewOverride) e NUNCA é
  // tocado pela edição do Valor Base — e vice-versa.
  const [questsViewWatchedVersion, setQuestsViewWatchedVersion] = useState(0);
  useEffect(() => {
    const bump = () => setQuestsViewWatchedVersion(version => version + 1);
    window.addEventListener(BAZAAR_WATCHED_ITEMS_UPDATED_EVENT, bump);
    return () => window.removeEventListener(BAZAAR_WATCHED_ITEMS_UPDATED_EVENT, bump);
  }, []);
  const questsViewWatchedByServer = useMemo(() => loadWatchedItemsByServer(), [questsViewWatchedVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rascunhos por linha (campo vive com o valor OFICIAL até o Boss digitar);
  // feedback por linha substitui o campo por 2,5s (mesmo padrão do Atualizar).
  const [questsViewBaseInputs, setQuestsViewBaseInputs] = useState<Record<string, string>>({});
  const [questsViewBaseDone, setQuestsViewBaseDone] = useState<{ index: number; ok: boolean; message: string } | null>(null);
  const questsViewBaseTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (questsViewBaseTimerRef.current !== null) window.clearTimeout(questsViewBaseTimerRef.current); }, []);
  // Troca de personagem no modal: rascunhos/feedback da coluna zerados.
  useEffect(() => { setQuestsViewBaseInputs({}); setQuestsViewBaseDone(null); }, [questsItemsDetailResult]);
  /**
   * SALVA o Valor Base de UMA linha (120ª): validação idêntica à da Lista
   * de Itens (kk > 0, até 1 casa) e gravação pelo MESMO mecanismo oficial
   * applyOfficialWatchedItemUpdate em escopo "server" — SOMENTE o item e o
   * servidor do personagem (demais servidores/itens intactos; idempotente:
   * valor vigente vira "Já atualizado" sem gravação). A reprecificação da
   * última consulta da guia Itens e o evento para os demais módulos (Lucro
   * Esperado incluso) são os do próprio mecanismo. NUNCA toca o Total
   * personalizado desta ou de outras linhas.
   */
  function saveQuestsViewBaseValue(view: QuestsItemsDetailView, index: number) {
    if (!isBossUser || questsViewUpdateBusy) return;
    const match = view.matches[index];
    if (!match) return;
    const key = questsViewItemKey(index, match.foundName);
    const itemName = match.watchedName || parseTieredItemName(match.foundName).baseName;
    const showDone = (ok: boolean, message: string) => {
      setQuestsViewBaseDone({ index, ok, message });
      if (questsViewBaseTimerRef.current !== null) window.clearTimeout(questsViewBaseTimerRef.current);
      questsViewBaseTimerRef.current = window.setTimeout(() => { setQuestsViewBaseDone(null); questsViewBaseTimerRef.current = null; }, 2500);
    };
    const parsed = parseDecimalKkText(questsViewBaseInputs[key] ?? "");
    if (parsed === null) { showDone(false, "Valor inválido"); return; }
    const result = applyOfficialWatchedItemUpdate({
      scope: "server",
      server: view.server,
      itemName,
      valueKk: parsed,
      serverUniverse: SERVER_OPTIONS,
    });
    if (!result.ok) { showDone(false, result.error || "Falha ao atualizar a Lista de Itens."); return; }
    // Sucesso: o rascunho é dispensado — o campo volta a espelhar o valor
    // OFICIAL vivo (que o evento acabou de atualizar).
    setQuestsViewBaseInputs(prev => { const next = { ...prev }; delete next[key]; return next; });
    showDone(true, result.changedServers.length + result.addedServers.length === 0 ? "Já atualizado" : `${view.server} atualizado`);
  }
  // ── ATUALIZAÇÃO EM LOTE DO MODAL "VER" (86ª — EXCLUSIVA DO BOSS) ────────
  // Grava o valor base de TODOS os itens encontrados NESTE personagem na
  // Lista de Itens, no escopo escolhido ("server" = só o servidor dele;
  // "all" = todos os servidores), reutilizando o MESMO núcleo por item dos
  // botões individuais (runQuestsViewOfficialUpdate). Itens sem valor base
  // válido são ignorados (mesma regra que desabilita o botão individual);
  // itens de OUTROS personagens/listas nunca são tocados. 1º clique NUNCA
  // executa — sempre abre a confirmação; feedback agregado por 5s.
  const [questsViewBulkConfirm, setQuestsViewBulkConfirm] = useState<"all" | "server" | null>(null);
  const [questsViewBulkDone, setQuestsViewBulkDone] = useState<{ ok: boolean; message: string } | null>(null);
  const questsViewBulkTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (questsViewBulkTimerRef.current !== null) window.clearTimeout(questsViewBulkTimerRef.current); }, []);
  // Troca de personagem no modal: descarta confirmação/feedback pendentes
  // (individuais E do lote).
  useEffect(() => { setQuestsViewUpdateConfirm(null); setQuestsViewUpdateDone(null); setQuestsViewBulkConfirm(null); setQuestsViewBulkDone(null); }, [questsItemsDetailResult]);
  // ── RC DO SERVIDOR — EDIÇÃO GLOBAL PELO MODAL "VER" (69ª — SÓ BOSS) ─────
  // Promove o valor digitado no campo "Valor do Coin" à cotação OFICIAL do
  // SERVIDOR do personagem exibido — a MESMA fonte única do app inteiro
  // (`appSettings/global.serverCoinRates`, editada também pelos modais
  // "RC Servidores", "Lista de Itens" e "Detalhes" da guia Itens): modal
  // "RC Servidores" e todos os cálculos/conversões refletem na hora pelo
  // evento do espelho + listener do App (outros dispositivos). Backend:
  // as Security Rules de `appSettings` (já deployadas) só aceitam gravação
  // de Boss — a autorização NÃO depende da interface. Busy evita gravações
  // duplicadas; valor já vigente não grava nada (idempotência).
  const [questsViewRateSaving, setQuestsViewRateSaving] = useState(false);
  const [questsViewRateFeedback, setQuestsViewRateFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const questsViewRateTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (questsViewRateTimerRef.current !== null) window.clearTimeout(questsViewRateTimerRef.current); }, []);
  // Troca de personagem: feedback pendente da cotação é descartado.
  useEffect(() => { setQuestsViewRateFeedback(null); }, [questsItemsDetailResult]);
  function flashQuestsViewRateFeedback(ok: boolean, message: string, ms: number) {
    setQuestsViewRateFeedback({ ok, message });
    if (questsViewRateTimerRef.current !== null) window.clearTimeout(questsViewRateTimerRef.current);
    questsViewRateTimerRef.current = window.setTimeout(() => { setQuestsViewRateFeedback(null); questsViewRateTimerRef.current = null; }, ms);
  }
  async function saveQuestsViewOfficialRate() {
    const view = questsItemsDetailResult;
    // Dupla checagem de cargo (além de o controle só ser exibido ao Boss);
    // o backend (Rules) revalida de novo na gravação.
    if (!view || !isBossUser || questsViewRateSaving) return;
    setQuestsViewRateSaving(true);
    try {
      // FLUXO ÚNICO (70ª — compartilhado com o modal "Ver" de Meus
      // Personagens): validação oficial (> 0, até 1 casa decimal),
      // idempotência ("Já atualizado" sem gravar) e persistência na fonte
      // oficial, alterando SOMENTE a chave deste servidor (histórico da
      // 54ª rotacionado junto, como sempre).
      const result = await saveOfficialServerCoinRate(String(view.server || "").trim(), questsViewInputs.coin);
      flashQuestsViewRateFeedback(result.ok, result.message, result.ok ? 2500 : result.saved ? 5000 : 4000);
      // O valor digitado virou a cotação OFICIAL: a personalização local do
      // Coin deste personagem deixa de existir (campo passa a casar com o
      // padrão). Itens/Ouro personalizados não são tocados.
      if (result.saved) {
        const overrideKey = questsOverrideKeyFor(view, String(view.auctionKey || ""));
        if (overrideKey) updateQuestsViewOverride(overrideKey, prev => ({ ...prev, coinRateKk: undefined }));
      }
    } catch (error) {
      // Nada além do espelho local pode ter mudado; valores dos demais
      // servidores permanecem intactos (mapa alterado só nesta chave).
      flashQuestsViewRateFeedback(false, String((error as Error)?.message || "Falha ao salvar a cotação."), 5000);
    } finally {
      setQuestsViewRateSaving(false);
    }
  }
  /**
   * Valor BASE (kk, 1 casa) que os botões "Todos"/"Servidor" do modal "Ver"
   * gravam para uma linha — FONTE ÚNICA do render (títulos/confirmação) e da
   * gravação (correção da 72ª: os dois exibem e gravam o MESMO número).
   *
   * CAUSA DO BUG CORRIGIDO: a gravação usava sempre `match.baseValueKk` (o
   * base vindo da CONSULTA), ignorando o valor que o Boss acabara de digitar
   * no campo Total (kk) da linha — o sistema regravava o valor antigo. Como
   * o modal só apresenta o TOTAL considerado (sem coluna de base), a edição
   * do Boss agora é convertida em valor base pela operação INVERSA oficial
   * do Tier (deriveWatchedBaseKkFromTotal: total ÷ QTD ÷ (1 + 0,3 × tier)) —
   * ex.: item sem tier e QTD 1 salvo como 35kk editado para 25kk grava 25kk.
   * SEM edição na linha, comportamento anterior intacto (base da consulta).
   */
  function questsViewUpdateBaseKk(view: QuestsItemsDetailView, index: number): number {
    const match = view.matches[index];
    if (!match) return 0;
    const officialBaseKk = Number(match.baseValueKk || 0);
    // Valor em edição AGORA no campo da linha (mesma leitura do effItemKk do
    // render) — texto inválido/vazio = sem edição = total automático.
    const parsed = parseQuestsViewNumber(questsViewInputs.items[questsViewItemKey(index, match.foundName)] ?? "");
    const effectiveTotal = parsed !== null ? parsed : Number(match.totalKk || 0);
    const edited = Math.abs(effectiveTotal - Number(match.totalKk || 0)) > 0.0001;
    if (!edited) return officialBaseKk;
    return deriveWatchedBaseKkFromTotal(effectiveTotal, match.amount, match.tier);
  }
  /**
   * NÚCLEO ÚNICO da gravação de UMA linha (86ª): reutilizado pelos botões
   * individuais "Todos"/"Servidor" E pela atualização EM LOTE — mesma
   * identificação do item (watchedName/baseName), mesmo valor base
   * (questsViewUpdateBaseKk: edição do Total da linha respeitada, 72ª) e o
   * mesmo applyOfficialWatchedItemUpdate. Nenhuma lógica paralela: o lote é
   * literalmente a execução deste núcleo item a item.
   */
  function runQuestsViewOfficialUpdate(view: QuestsItemsDetailView, index: number, scope: "all" | "server") {
    const match = view.matches[index];
    if (!match) {
      return { ok: false as const, error: "Item inexistente.", changedServers: [] as string[], addedServers: [] as string[] };
    }
    return applyOfficialWatchedItemUpdate({
      scope,
      server: view.server,
      itemName: match.watchedName || parseTieredItemName(match.foundName).baseName,
      // 72ª: valor efetivamente informado pelo Boss no modal (base derivado
      // do Total editado na linha); sem edição, o base da consulta.
      valueKk: questsViewUpdateBaseKk(view, index),
      serverUniverse: SERVER_OPTIONS,
    });
  }
  function confirmQuestsViewOfficialUpdate() {
    const pending = questsViewUpdateConfirm;
    const view = questsItemsDetailResult;
    // Dupla checagem de cargo (defesa além da visibilidade dos botões).
    if (!pending || !view || !isBossUser || questsViewUpdateBusy) return;
    const match = view.matches[pending.index];
    if (!match) { setQuestsViewUpdateConfirm(null); return; }
    setQuestsViewUpdateBusy(true);
    try {
      // MESMO núcleo de antes, agora compartilhado com o lote (86ª) —
      // comportamento e mensagens desta linha permanecem idênticos.
      const result = runQuestsViewOfficialUpdate(view, pending.index, pending.scope);
      const touched = result.changedServers.length + result.addedServers.length;
      const message = !result.ok
        ? (result.error || "Falha ao atualizar a Lista de Itens.")
        : touched === 0
          ? "Já atualizado"
          : pending.scope === "all"
            ? `${touched} servidor(es)`
            : `${view.server} atualizado`;
      setQuestsViewUpdateDone({ index: pending.index, ok: result.ok, message });
    } catch (error) {
      setQuestsViewUpdateDone({ index: pending.index, ok: false, message: String((error as Error)?.message || "Falha ao atualizar a Lista de Itens.") });
    } finally {
      setQuestsViewUpdateBusy(false);
      setQuestsViewUpdateConfirm(null);
      if (questsViewUpdateTimerRef.current !== null) window.clearTimeout(questsViewUpdateTimerRef.current);
      questsViewUpdateTimerRef.current = window.setTimeout(() => { setQuestsViewUpdateDone(null); questsViewUpdateTimerRef.current = null; }, 2500);
    }
  }
  /**
   * EXECUÇÃO DO LOTE (86ª): roda o MESMO núcleo dos botões individuais
   * (runQuestsViewOfficialUpdate) para CADA item encontrado no personagem
   * aberto, no escopo confirmado. Somente os itens deste personagem entram;
   * itens sem valor base válido são pulados (mesma regra do individual);
   * valores editados nas linhas são respeitados (72ª). Feedback agregado:
   * atualizados / já atualizados / ignorados / falhas.
   */
  function confirmQuestsViewBulkUpdate() {
    const scope = questsViewBulkConfirm;
    const view = questsItemsDetailResult;
    // Dupla checagem de cargo (defesa além da visibilidade dos botões).
    if (!scope || !view || !isBossUser || questsViewUpdateBusy) return;
    setQuestsViewUpdateBusy(true);
    try {
      let updated = 0, already = 0, skipped = 0, failed = 0;
      let firstError = "";
      view.matches.forEach((_match, index) => {
        // Mesma regra que desabilita o botão individual: sem base válida
        // (>= 0,1kk) não há o que gravar — o item é ignorado, não falha.
        if (questsViewUpdateBaseKk(view, index) < 0.1) { skipped += 1; return; }
        const result = runQuestsViewOfficialUpdate(view, index, scope);
        if (!result.ok) { failed += 1; if (!firstError) firstError = String(result.error || ""); return; }
        if (result.changedServers.length + result.addedServers.length > 0) updated += 1;
        else already += 1; // idempotência do núcleo: valor vigente não regrava
      });
      const parts: string[] = [];
      if (updated > 0) parts.push(`${updated} atualizado(s)`);
      if (already > 0) parts.push(`${already} já atualizado(s)`);
      if (skipped > 0) parts.push(`${skipped} sem valor base`);
      if (failed > 0) parts.push(`${failed} falha(s)${firstError ? `: ${firstError}` : ""}`);
      const where = scope === "all" ? "todos os servidores" : `somente ${view.server}`;
      setQuestsViewBulkDone({
        ok: failed === 0,
        message: parts.length > 0 ? `${parts.join(" · ")} (${where}).` : "Nada a atualizar.",
      });
    } catch (error) {
      setQuestsViewBulkDone({ ok: false, message: String((error as Error)?.message || "Falha ao atualizar a Lista de Itens.") });
    } finally {
      setQuestsViewUpdateBusy(false);
      setQuestsViewBulkConfirm(null);
      if (questsViewBulkTimerRef.current !== null) window.clearTimeout(questsViewBulkTimerRef.current);
      questsViewBulkTimerRef.current = window.setTimeout(() => { setQuestsViewBulkDone(null); questsViewBulkTimerRef.current = null; }, 5000);
    }
  }
  async function copyQuestsViewItemName(name: string, key: string) {
    const text = String(name || "").trim();
    if (!text) return;
    const markCopied = () => {
      setCopiedQuestsViewItemKey(key);
      window.setTimeout(() => setCopiedQuestsViewItemKey(current => (current === key ? null : current)), 1500);
    };
    try {
      await navigator.clipboard.writeText(text);
      markCopied();
    } catch {
      // Fallback (mobile/contexto sem clipboard API) — mesmo mecanismo do
      // copiar nome de personagem em AvailableCharacter.
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      area.style.pointerEvents = "none";
      document.body.appendChild(area);
      area.focus();
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
      markCopied();
    }
  }
  // ── Personalização LOCAL do "Ver" (Coin/itens/Ouro → RC) ─────────────────
  // Overrides por usuário/dispositivo (localStorage) — ver comentário do tipo
  // QuestsViewOverride. Nenhuma gravação no Firestore, nenhuma consulta nova.
  const [questsViewOverrides, setQuestsViewOverrides] = useState<QuestsViewOverridesMap>(() => readQuestsViewOverrides(currentUser?.uid));
  useEffect(() => { setQuestsViewOverrides(readQuestsViewOverrides(currentUser?.uid)); }, [currentUser?.uid]);
  // Textos em edição dos campos do modal (permitem digitação parcial "2,").
  const [questsViewInputs, setQuestsViewInputs] = useState<{ coin: string; gold: string; items: Record<string, string> }>({ coin: "", gold: "", items: {} });
  // Cotação padrão = a do SERVIDOR do personagem exibido, na configuração
  // persistente por servidor (appSettings/global.serverCoinRates — a MESMA editada
  // na Lista de Itens/modal Ver da guia Itens; lida do espelho local a cada
  // abertura do modal, sem leitura extra). Servidor sem cotação = 0 → o
  // campo abre vazio e o modal pede o valor (nunca inventa conversão nem
  // usa a taxa fixa legada). O valor digitado aqui continua sendo um
  // OVERRIDE LOCAL deste personagem — não altera a configuração persistida.
  // TEMPO REAL das cotações (69ª tarefa): o espelho local dispara
  // SERVER_COIN_RATES_EVENT a cada gravação (deste ou de outro modal) e o
  // listener onSnapshot do App o realimenta com alterações de outros
  // dispositivos. O contador força re-render: a cotação padrão do modal
  // "Ver" e a coluna "Valor Itens" refletem na hora, sem nenhuma leitura
  // nova ao Firestore.
  const [coinRatesVersion, setCoinRatesVersion] = useState(0);
  useEffect(() => {
    const bump = () => setCoinRatesVersion(v => v + 1);
    window.addEventListener(SERVER_COIN_RATES_EVENT, bump);
    return () => window.removeEventListener(SERVER_COIN_RATES_EVENT, bump);
  }, []);
  const questsViewDefaultCoinRate = useMemo(
    () => getServerCoinRate(readLocalCoinRates(), questsItemsDetailResult?.server),
    [questsItemsDetailResult, coinRatesVersion] // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Espelho local das cotações por servidor para a COLUNA "Valor Itens"
  // (conversão kk → RC por linha). Lido UMA vez por render (nunca por linha)
  // da mesma fonte usada pelo modal "Ver" e pela guia Itens — sem leituras
  // ao Firestore; qualquer render (troca de guia, edição, consulta) traz o
  // valor mais recente do espelho.
  const questsTableCoinRates = readLocalCoinRates();

  /**
   * 121ª — SNAPSHOT "Últimos Bids" de UM interesse de QUEST: congela, NO
   * INSTANTE do clique em "Tenho interesse", exatamente o que a linha exibe
   * hoje — valor dos itens com a personalização local do modal "Ver"
   * aplicada (questsViewAdjustedTotalKk: local > automático; fonte local da
   * guia Itens > campos embutidos) e conversão em RC pela MESMA prioridade
   * da coluna (cotação personalizada > cotação do servidor; sem cotação
   * válida, RC fica null — nunca inventado). Nenhuma fonte nova e nenhuma
   * leitura extra: só os espelhos que a própria linha já usa.
   */
  function buildQuestLastBidSnapshot(
    auction: AuctionWithEmbeddedItems & { id?: string; vocation?: string; level?: number; url?: string; auctionEndTs?: number | null },
    auctionKey: string,
  ) {
    const localResult = itemsResultByAuctionKey.get(auctionKey);
    const itemsView = localResult ? itemsViewFromLocalResult(localResult) : itemsViewFromAuction(auction);
    // 132ª: personalização indexada pela IDENTIDADE do personagem (o id de
    // leilão continua sendo a chave do resultado local acima e do snapshot).
    const viewOverride = questsViewOverrides[questsOverrideKeyFor(auction, auctionKey)];
    const adjustedTotal = itemsView ? questsViewAdjustedTotalKk(itemsView, viewOverride) : null;
    const coinRate = typeof viewOverride?.coinRateKk === "number" && viewOverride.coinRateKk > 0
      ? viewOverride.coinRateKk
      : getServerCoinRate(questsTableCoinRates, String(auction.server || ""));
    const valueKk = adjustedTotal ? adjustedTotal.kk : null;
    return {
      auctionKey,
      origin: "quest" as const,
      name: String(auction.name || ""),
      vocation: String(auction.vocation || ""),
      level: Number(auction.level || 0),
      server: String(auction.server || ""),
      url: String(auction.url || ""),
      endTs: normalizeAuctionEndTimestamp(auction.auctionEndTs ?? null),
      valueKk,
      valueRc: valueKk !== null && coinRate > 0 ? computeItemRC(coinRate, valueKk) : null,
    };
  }

  /**
   * 131ª — PERSISTÊNCIA CONSOLIDADA do "Valor dos Itens" do modal "Ver":
   * UMA gravação em `bazaarItemValues/{uid}` ao FECHAR o modal (X, clique
   * fora ou desmontagem do painel com ele aberto), NUNCA a cada edição. O
   * serviço deduplica contra o último valor gravado por este dispositivo —
   * fechar sem mudar nada (ou fechar e desmontar em seguida) custa ZERO
   * escritas. É este valor (o RC DO PRÓPRIO usuário) que a mensagem do
   * Telegram usa no campo "Valor dos Itens". O modo demo não persiste.
   */
  const flushQuestsItemsDetailValue = () => {
    const view = questsItemsDetailResult;
    const uid = currentUser?.uid || "";
    if (!view || demoMode || !uid) return;
    // 132ª: entrada chaveada pela IDENTIDADE nome|servidor (o serviço a
    // calcula) — sobrevive à rotação/repostagem; o backend não apaga mais.
    const override = questsViewOverrides[questsOverrideKeyFor(view, String(view.auctionKey || ""))];
    const adjusted = questsViewAdjustedTotalKk(view, override);
    // MESMA prioridade de cotação da coluna/snapshot: personalizada do
    // modal > cotação persistida do servidor; sem cotação válida, RC = null.
    const coinRate = typeof override?.coinRateKk === "number" && override.coinRateKk > 0
      ? override.coinRateKk
      : getServerCoinRate(readLocalCoinRates(), view.server);
    void persistQuestsViewItemValue(uid, view.name, view.server, {
      kk: adjusted.kk,
      rc: coinRate > 0 ? computeItemRC(coinRate, adjusted.kk) : null,
    });
  };
  // Ref sempre com o closure DESTE render — a limpeza de desmontagem nunca
  // persiste dados velhos nem perde a edição feita com o modal aberto.
  const questsDetailFlushRef = useRef(flushQuestsItemsDetailValue);
  questsDetailFlushRef.current = flushQuestsItemsDetailValue;
  useEffect(() => () => { questsDetailFlushRef.current(); }, []);

  /** Fecha o modal "Ver" persistindo o valor consolidado (fonte única). */
  const closeQuestsItemsDetail = () => {
    flushQuestsItemsDetailValue();
    setQuestsItemsDetailResult(null);
  };

  const persistQuestsViewOverrides = (next: QuestsViewOverridesMap) => {
    setQuestsViewOverrides(next);
    // DEMO: nada persiste (os leilões fictícios não podem sujar nem podar as
    // personalizações reais) — o estado vive só na sessão do tutorial.
    // 110ª: a gravação real delega à fonte única saveQuestsViewOverrides
    // (mesma chave/saveUIState de sempre + aviso local p/ o modal "Próximo
    // Bid" recalcular o total em RC na hora). Nada muda para esta guia.
    if (!demoMode) saveQuestsViewOverrides(currentUser?.uid, next);
  };

  /** Aplica um patch à personalização de um personagem, removendo campos devolvidos ao automático. */
  const updateQuestsViewOverride = (auctionKey: string, updater: (prev: QuestsViewOverride) => QuestsViewOverride) => {
    if (!auctionKey) return;
    const nextEntry = updater(questsViewOverrides[auctionKey] || {});
    const cleaned: QuestsViewOverride = {};
    if (typeof nextEntry.coinRateKk === "number" && nextEntry.coinRateKk > 0) cleaned.coinRateKk = nextEntry.coinRateKk;
    if (typeof nextEntry.goldKk === "number" && nextEntry.goldKk >= 0) cleaned.goldKk = nextEntry.goldKk;
    const items = nextEntry.items && Object.keys(nextEntry.items).length > 0 ? nextEntry.items : undefined;
    if (items) cleaned.items = items;
    const next = { ...questsViewOverrides };
    if (Object.keys(cleaned).length === 0) delete next[auctionKey];
    else next[auctionKey] = { ...cleaned, updatedAtMs: Date.now() }; // carimbo p/ retenção da poda (132ª)
    persistQuestsViewOverrides(next);
  };

  // DESCARTE AUTOMÁTICO (132ª — poda com MIGRAÇÃO e RETENÇÃO):
  //   • MIGRAÇÃO única: entradas legadas chaveadas por ID DE LEILÃO são
  //     re-chaveadas para a IDENTIDADE `nome|servidor` quando o leilão ainda
  //     está na lista (o id identifica o personagem uma última vez);
  //   • RETENÇÃO: personagem AUSENTE da lista NÃO perde mais a
  //     personalização na hora — a entrada permanece pela janela de
  //     QUESTS_OVERRIDE_RETENTION_MS e é reencontrada quando ele volta
  //     (repostagens ganham id novo, a identidade é a mesma); só expira
  //     quem está ausente E sem edição dentro da janela;
  //   • TETO: as mais antigas saem primeiro acima de QUESTS_OVERRIDE_MAX
  //     entradas — o mapa nunca cresce sem limite.
  //
  // CORREÇÃO (perda de personalizações): a poda SÓ pode rodar depois que o
  // efeito de hidratação do mount definiu a lista REALMENTE atual. O estado
  // `result` nasce de `readBazarCache()` (última consulta LOCAL do
  // dispositivo, possivelmente defasada da lista oficial sincronizada) e o
  // efeito de hidratação — declarado DEPOIS deste — é quem a substitui pela
  // lista oficial (`readOfficialBazaarCache()`), a mesma exibida na tabela e
  // sobre a qual o usuário editou. Sem o gate `bazaarListHydratedRef`, a
  // poda rodava no primeiro ciclo contra a lista defasada e mexia nos
  // overrides dos personagens da lista atual a cada reinício/remontagem.
  // Também não depende de `questsViewOverrides` (leria snapshot do closure a
  // cada edição): o mapa atual vem de um ref espelho e o efeito dispara
  // apenas quando a LISTA muda — o único evento que altera chaves.
  const bazaarListHydratedRef = useRef(false);
  const questsViewOverridesRef = useRef(questsViewOverrides);
  questsViewOverridesRef.current = questsViewOverrides;
  useEffect(() => {
    if (demoMode) return;
    if (!bazaarListHydratedRef.current) return;
    const auctions = result?.auctions || [];
    if (auctions.length === 0) return;
    const { next, changed } = reconcileQuestsViewOverrides(
      questsViewOverridesRef.current,
      auctions.map(a => ({ identityKey: questsOverrideKeyFor(a), legacyKey: getAuctionKey(a) })),
      Date.now(),
    );
    if (changed) persistQuestsViewOverrides(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.auctions, demoMode]);

  // Abertura do modal: inicializa os textos de edição a partir da
  // personalização salva (ou dos valores automáticos da consulta).
  useEffect(() => {
    const view = questsItemsDetailResult;
    if (!view) return;
    const ovr = questsViewOverrides[questsOverrideKeyFor(view, String(view.auctionKey || ""))] || {};
    const items: Record<string, string> = {};
    view.matches.forEach((match, index) => {
      const key = questsViewItemKey(index, match.foundName);
      const overridden = ovr.items?.[key];
      items[key] = questsViewInputText(overridden !== undefined ? overridden : match.totalKk);
    });
    setQuestsViewInputs({
      coin: ovr.coinRateKk !== undefined
        ? questsViewInputText(ovr.coinRateKk)
        : (questsViewDefaultCoinRate > 0 ? questsViewInputText(questsViewDefaultCoinRate) : ""),
      gold: questsViewInputText(ovr.goldKk !== undefined ? ovr.goldKk : view.goldKk),
      items,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questsItemsDetailResult]);
  // "Tanto Faz (consultar)" (`all`): TODA consulta apura as DUAS quests —
  // o filtro decide apenas quem é critério de inclusão/exclusão, nunca o que
  // é consultado. Por isso as colunas SW/SG sempre exibem o estado apurado
  // (com contador de bosses), independentemente da configuração do filtro.
  const needsQuestDetails = true;

  useEffect(() => {
    setOpenedLinksState(readBazaarOpenedLinksState(currentUser?.uid));
    setViewedDetailsState(readBazaarOpenedLinksState(currentUser?.uid, BAZAR_VIEWED_DETAILS_KEY_PREFIX));
  }, [currentUser?.uid]);

  // Troca de usuário nunca reaproveita a conta anterior: cada UID possui
  // uma chave própria, restaurada inclusive depois de reiniciar o aplicativo.
  useEffect(() => {
    setLastBazaarPurchaseAccount(readBazaarLastPurchaseAccount(currentUser?.uid));
    setInlinePurchase(null);
  }, [currentUser?.uid]);

  useEffect(() => {
    // Hidratação inicial concluída a partir daqui: a poda das
    // personalizações do modal "Ver" (gate `bazaarListHydratedRef`) fica
    // liberada SOMENTE após este efeito — os `setResult` abaixo disparam o
    // re-render que a executa já contra a lista correta (oficial quando
    // existir), nunca contra o cache local defasado do estado inicial.
    bazaarListHydratedRef.current = true;
    // MODO DEMO: alimenta a lista com os leilões fictícios do tutorial e
    // ignora os caches reais — nada é lido nem sobrescrito. A metadata
    // fictícia (version "demo") faz o quadro "Última Consulta" e os botões
    // de interesse renderizarem; as ações continuam bloqueadas (demoMode).
    if (demoMode && demoBazaar) {
      setResult({ ok: true, fetchedAt: demoBazaar.fetchedAt, total: demoBazaar.auctions.length, auctions: demoBazaar.auctions });
      setBazaarInterests(demoBazaar.interests);
      setLocalBazaarNotifications(demoBazaar.notifications);
      // Detalhes de quests (contadores SW x/6 e SG x/5) hidratados dos
      // próprios leilões fictícios — memória apenas, nunca localStorage.
      setDetailsCache(hydrateDetailsFromAuctions(demoBazaar.auctions));
      setOfficialMetadata({
        schemaVersion: 1,
        version: "demo",
        generatedAtMs: demoBazaar.fetchedAt,
        durationMs: 45000,
        totalCharacters: demoBazaar.auctions.length,
        generatedByUid: "demo",
        generatedByName: "Tutorial (demonstração)",
        status: "ready",
        filters: {},
      });
      return;
    }
    const officialCache = readOfficialBazaarCache();
    if (officialCache) {
      const embeddedDetails = hydrateDetailsFromAuctions(officialCache.characters);
      setOfficialMetadata(officialCache.metadata);
      // ATUALIZAR VALORES: se este dispositivo tem um overlay local de valores
      // da MESMA versão oficial, ele é reaplicado ao hidratar — a atualização
      // visual do Boss sobrevive a reinícios sem tocar na lista compartilhada.
      const valueOverlay = readBazaarValueOverlay(officialCache.metadata?.version || "");
      const hydratedAuctions = valueOverlay ? applyValueOverlay(officialCache.characters, valueOverlay.values) : officialCache.characters;
      setResult({ ok: true, fetchedAt: officialCache.loadedAtMs, total: hydratedAuctions.length, auctions: hydratedAuctions });
      setDetailsCache({ ...readDetailsCache(), ...embeddedDetails });
      return;
    }
    const cached = readBazarCache();
    if (cached) {
      setResult(cached);
      setDetailsCache({ ...readDetailsCache(), ...hydrateDetailsFromAuctions(cached.auctions || []) });
      return;
    }
    setDetailsCache(readDetailsCache());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode]);

  useEffect(() => {
    const updateCurrentTime = () => setCurrentUnixTs(Math.floor(Date.now() / 1000));
    updateCurrentTime();
    const interval = window.setInterval(updateCurrentTime, 15 * 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (demoMode) return; // demo: filtros de consulta reais intocados
    saveBazarFilters({
      serverSelectionMode,
      selectedServers,
      vocationLevels,
      maxValue,
      soulwarFilter,
      sanguineFilter,
      cryptFilter,
      endUntil,
      timezoneOffsetMinutes,
      // Precisa ser reenviado aqui: saveBazarFilters reescreve o objeto inteiro,
      // então omitir este campo apagaria a preferência já salva.
      notifyBeforeMinutes,
      // Só o MODO, o HORÁRIO e os DIAS são persistidos. A data do modo
      // automático fica deliberadamente de fora, para nunca congelar num dia
      // antigo.
      endUntilMode,
      endUntilAutoTime,
      endUntilAutoDays,
    });
    // Preferências de notificação (antecedência/fuso) ACABARAM de ser
    // persistidas: avisa o agendador local para re-varrer na hora — é o que
    // faz "antecedência 0" cancelar imediatamente alertas e repetições
    // pendentes (e um valor maior disparar sem esperar o próximo minuto).
    // Inócuo quando a gravação veio de outros filtros (varredura idempotente).
    try { window.dispatchEvent(new Event(BAZAR_NOTIFY_SETTINGS_CHANGED_EVENT)); } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverSelectionMode, selectedServers, vocationLevels, maxValue, soulwarFilter, sanguineFilter, cryptFilter, endUntil, timezoneOffsetMinutes, notifyBeforeMinutes, endUntilMode, endUntilAutoTime, endUntilAutoDays]);

  useEffect(() => {
    if (demoMode) return; // demo: nunca sobrescrever os filtros reais salvos
    saveBazarTableFilters(tableFilters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableFilters]);

  // ── FUSO ALTERADO → SINCRONIZA COM O BACKEND ─────────────────────────────
  // O watcher de encerramento (Cloud Function) usa o fuso de
  // `userNotificationPrefs/{uid}.bazaarTimezoneOffsetMinutes` para montar o
  // "Encerra às HH:MM" da notificação. Sem este sync, o backend ficava com o
  // fuso antigo (ou com o default fixo -180) até o próximo login — a hora
  // exibida na notificação divergia da que o usuário vê no painel.
  const lastSyncedTimezoneRef = useRef<number | null>(null);
  useEffect(() => {
    if (lastSyncedTimezoneRef.current === null) {
      lastSyncedTimezoneRef.current = timezoneOffsetMinutes;
      return;
    }
    if (lastSyncedTimezoneRef.current === timezoneOffsetMinutes) return;
    lastSyncedTimezoneRef.current = timezoneOffsetMinutes;
    if (currentUser?.uid) {
      // O efeito de filtros persiste o fuso no localStorage no mesmo commit;
      // o timeout dá tempo dele gravar antes de o sincronizador ler.
      window.setTimeout(() => { void syncNotificationPrefsToCloud(currentUser!.uid); }, 0);
    }
  }, [timezoneOffsetMinutes, currentUser?.uid]);

  useEffect(() => {
    if (demoMode) return; // demo: preferência real intocada
    saveHideEndedAuctionsPreference(hideEndedAuctions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hideEndedAuctions]);

  // ── ATUALIZAR VALORES: preferências do Auto Remover Interesse ────────────
  // Persistidas por dispositivo (localStorage), como os demais ajustes do
  // painel. Em demo nada é gravado.
  useEffect(() => {
    if (demoMode) return;
    saveUIState(BAZAAR_AUTO_REMOVE_ENABLED_KEY, autoRemoveInterestEnabled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRemoveInterestEnabled]);

  useEffect(() => {
    if (demoMode) return;
    saveUIState(BAZAAR_AUTO_REMOVE_LIMIT_KEY, autoRemoveInterestLimit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRemoveInterestLimit]);

  

  useEffect(() => {
    if (!isElectron) return;
    try {
      const { ipcRenderer } = (window as any).require("electron");
      const applyProgress = (progress: BazaarProgressEvent) => {
        // Progresso da GUIA ITENS (scope 'itens'): NUNCA toca nos estados
        // das quests — nem os eventos ativos nem o de finalização
        // (active=false), que senão zeraria isLoading/queryStatus de uma
        // consulta de quests. Cada guia exibe SOMENTE a própria consulta.
        if (progress?.scope === "itens") return;
        if (progress && progress.active === false) {
          setIsLoading(false);
          setIsCheckingDetails(false);
          setCheckingDetailsCount(0);
          setQueryProgress(null);
          setQueryStatus("");
          setQueryStartMs(null);
          setRetryPending(0);
          setIsRetryPass(false);
          setBrowserStats([]);
          setPendingBrowsers([]);
          setSpeedModeLabel("");
          setRetrySelection([]);
          return;
        }
        if (!isActiveProgress(progress)) return;
        setQueryProgress(progress);
        // Modo e cadeia de retry chegam em TODO evento — inclusive na
        // listagem —, então ficam visíveis desde o início da consulta.
        if (progress.speedModeLabel) setSpeedModeLabel(progress.speedModeLabel);
        if (progress.retrySelection) setRetrySelection(progress.retrySelection);
        // Só a etapa de detalhes reporta falhas para retry; a listagem não.
        if (progress.stage === "details") {
          setRetryPending(Math.max(0, Number(progress.retryPending || 0)));
          setIsRetryPass(progress.isRetryPass === true);
          setBrowserStats(progress.browserStats || []);
          setPendingBrowsers(progress.pendingBrowsers || []);
        }
        setQueryStatus(formatProgressMessage(progress));
        setQueryStartMs(progress.startedAt || Date.now());
        setIsLoading(progress.stage === "bazaar");
        setIsCheckingDetails(progress.stage === "details");
        if (progress.total > 0) {
          setCheckingDetailsCount(progress.total);
        }
      };
      const handleProgress = (_event: unknown, progress: BazaarProgressEvent) => applyProgress(progress);
      ipcRenderer.on("rubinot-bazaar-progress", handleProgress);
      ipcRenderer.invoke("rubinot-bazaar-current-progress")
        .then((progress: BazaarProgressEvent) => applyProgress(progress))
        .catch(() => {});
      return () => {
        ipcRenderer.removeListener("rubinot-bazaar-progress", handleProgress);
      };
    } catch {
      return;
    }
  }, [isElectron]);

  useEffect(() => {
    if (demoMode) return; // demo: nenhuma sincronização com o Firestore
    syncOfficialBazaarList({ force: false }).then(response => {
      if (response.cache) {
        setOfficialMetadata(response.cache.metadata);
        setResult({ ok: true, fetchedAt: response.cache.loadedAtMs, total: response.cache.characters.length, auctions: response.cache.characters });
        setDetailsCache(prev => ({ ...prev, ...hydrateDetailsFromAuctions(response.cache?.characters || []) }));
        // Leitura única do documento agregado; respeita o cache de 1h.
        syncBazaarInterests(response.cache.version, { force: false }).then(interestResponse => {
          if (!interestResponse.error) {
            setBazaarInterests(interestResponse.interests);
            setBazaarInterestsLoaded(true);
            // Alimenta o agendador LOCAL de encerramento (dispositivo).
            syncBazaarEndingAlerts({
              characters: response.cache!.characters,
              interestsByAuctionId: interestResponse.interests,
              currentUserUid: currentUser?.uid || "",
              bazaarVersion: response.cache!.version,
            });
          }
        }).catch(() => {});
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (demoMode) return; // demo: chips fictícios já semeados; sem listener real
    const handleLocalNotification = (event: Event) => {
      const detail = (event as CustomEvent).detail || {};
      // INDEPENDÊNCIA ENTRE GUIAS: o MESMO evento transporta os alertas dos
      // dois canais (quests e itens). Os do canal de ITENS carregam o
      // prefixo próprio no id — pertencem EXCLUSIVAMENTE à guia Itens e
      // nunca viram chip aqui (a guia Itens faz o filtro espelhado,
      // aceitando SÓ os prefixados). Sem este guard, um alerta de item
      // apareceria indevidamente no painel de quests.
      if (String(detail.id || "").startsWith(ITEMS_CHANNEL_ALERT_ID_PREFIX)) return;
      const notification: LocalBazaarNotification = {
        id: String(detail.id || detail.auctionId || `${Date.now()}_${Math.random().toString(36).slice(2)}`),
        title: detail.title || "Leilão encerrando",
        body: detail.body || "Um leilão de interesse está perto de encerrar.",
        url: detail.url,
        expiresAtMs: detail.expiresAtMs,
        // ID do leilão — alimenta o status de abertura do link na notificação
        // (mesma chave/controle da lista de personagens). Fallback: extrai o
        // ID da própria URL do leilão.
        auctionId: String(detail.auctionId || "") || extractBazaarAuctionId(detail.url, "") || undefined,
      };
      setLocalBazaarNotifications(prev => {
        const withoutSame = prev.filter(item => item.id !== notification.id);
        return [...withoutSame, notification].sort((a, b) => (a.expiresAtMs || 0) - (b.expiresAtMs || 0));
      });
    };
    window.addEventListener("bazaar-interest-local-notification", handleLocalNotification);

    // ── SEMEADURA NA MONTAGEM — recupera chips disparados com o painel FECHADO.
    //
    // O agendador local (bazaarInterestNotificationService) dispara o evento
    // "bazaar-interest-local-notification" no MINUTO do alerta. O BazarPanel,
    // porém, é montado condicionalmente (só na janela Bazaar): se o usuário
    // estava em outra janela naquele minuto, o evento se perdia (sem listener)
    // e o reencaminhador do App não repete o despacho (guard por id). A
    // notificação Desktop saía — o caminho do centro vive no App, sempre
    // montado — mas o chip interno nunca aparecia. Este era o defeito.
    //
    // A recuperação usa o que JÁ está persistido: as notificações pendentes
    // do centro (localStorage "tibia_notifications", gravadas pelo hook
    // useNotifications no momento do alerta). Filtra as de encerramento do
    // Bazaar ainda vigentes (leilão não encerrado) e materializa os chips com
    // o MESMO formato/dedup por id do evento normal — sem Firestore, sem
    // estado novo, sem tocar no fluxo Desktop.
    try {
      const nowMs = Date.now();
      const seeded: LocalBazaarNotification[] = loadNotifications()
        // Mesmo guard do listener: alertas do canal de ITENS (id prefixado)
        // pertencem à guia Itens — a semeadura das quests não os recupera.
        .filter(n => n?.type === "bazaar_interest_ending" && Number(n?.scheduledTime || 0) > nowMs && !String(n?.id || "").startsWith(ITEMS_CHANNEL_ALERT_ID_PREFIX))
        .map(n => ({
          id: String(n.id),
          title: n.title || "Leilão encerrando",
          body: n.body || "Um leilão de interesse está perto de encerrar.",
          url: n.url,
          expiresAtMs: Number(n.scheduledTime || 0) || undefined,
          auctionId: String(n.auctionId || "") || extractBazaarAuctionId(n.url || "", "") || undefined,
        }));
      if (seeded.length > 0) {
        setLocalBazaarNotifications(prev => {
          const byId = new Map<string, LocalBazaarNotification>();
          [...seeded, ...prev].forEach(item => byId.set(item.id, item));
          return Array.from(byId.values()).sort((a, b) => (a.expiresAtMs || 0) - (b.expiresAtMs || 0));
        });
      }
    } catch { /* semeadura é acessória — o listener segue funcionando */ }

    return () => {
      window.removeEventListener("bazaar-interest-local-notification", handleLocalNotification);
    };
  }, []);

  useEffect(() => {
    if (localBazaarNotifications.length === 0) return;
    const nowMs = Date.now();
    const nextExpirationMs = localBazaarNotifications.reduce((min, item) => {
      if (!item.expiresAtMs) return min;
      return Math.min(min, item.expiresAtMs);
    }, Number.POSITIVE_INFINITY);
    if (!Number.isFinite(nextExpirationMs)) return;
    const delay = Math.max(0, nextExpirationMs - nowMs);
    const timer = window.setTimeout(() => {
      const currentMs = Date.now();
      setLocalBazaarNotifications(prev => prev.filter(item => !item.expiresAtMs || item.expiresAtMs > currentMs));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [localBazaarNotifications]);

  // ── NOTIFICAÇÕES VISÍVEIS = notificações locais ∩ "Tenho Interesse" ───────
  // As notificações de encerramento só fazem sentido enquanto o usuário TEM
  // interesse no leilão. Este filtro derivado (zero Firestore, zero listener:
  // usa o `bazaarInterests` já em memória) remove o chip na HORA em que o
  // interesse some — clique manual em "Remover", Auto Remover Interesse ou
  // qualquer outro mecanismo que atualize o mapa. Individual por leilão: as
  // demais notificações ficam intactas. Guardas:
  //   • demo: chips fictícios do tutorial não são filtrados;
  //   • antes da 1ª carga do agregado (bazaarInterestsLoaded=false) o mapa
  //     vazio é ambíguo — nada é filtrado para não piscar chips válidos;
  //   • sem auctionId não há como cruzar — o chip permanece (expira sozinho).
  const visibleBazaarNotifications = useMemo(() => {
    if (demoMode) return localBazaarNotifications;
    if (!bazaarInterestsLoaded || !currentUser?.uid) return localBazaarNotifications;
    return localBazaarNotifications.filter(item => {
      if (!item.auctionId) return true;
      const users = bazaarInterests[item.auctionId] || [];
      return users.some(user => user.uid === currentUser.uid);
    });
  }, [localBazaarNotifications, bazaarInterests, bazaarInterestsLoaded, currentUser?.uid, demoMode]);

  // Servidores dos "Filtros Consulta": vêm SEMPRE da constante oficial
  // (`src/constants/servers.ts`), na ordem definida lá. Antes a lista era
  // derivada do resultado da última consulta, o que exigia consultar o Bazaar
  // uma vez só para descobrir quais servidores existiam — e deixava o filtro
  // vazio na primeira execução.
  //
  // Servidores já selecionados que não estejam na constante (dados antigos)
  // são preservados no fim, para não sumirem silenciosamente da seleção.
  const serverOptions = useMemo(() => {
    const official = [...SERVER_OPTIONS];
    const extras = selectedServers.filter(server => server && !official.includes(server));
    return [...official, ...extras];
  }, [selectedServers]);

  const tableVocationOptions = useMemo(() => {
    const set = new Set<string>();
    (result?.auctions || []).forEach(auction => { if (auction.vocation) set.add(auction.vocation); });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [result]);

  const tableServerOptions = useMemo(() => {
    const set = new Set<string>();
    (result?.auctions || []).forEach(auction => { if (auction.server) set.add(auction.server); });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [result]);


  // Prioridade de compra por servidor, em dois níveis.
  // O cálculo vive em buildServerSummaries (fonte única, mesmos filtros do
  // Resumo de Amigos) e é sempre isolado por servidor.
  const priorityVocationsByServer = useMemo(() => {
    const map = new Map<string, { max: Set<Vocation>; normal: Set<Vocation> }>();
    buildServerSummaries(sharedCharacters, waitingList, activeParties, effFriendsFilters).forEach(summary => {
      const max = new Set<Vocation>(summary.maxPriorityVocations);
      const normal = new Set<Vocation>(summary.priorityVocations);
      if (max.size > 0 || normal.size > 0) map.set(summary.server, { max, normal });
    });
    return map;
  }, [sharedCharacters, waitingList, activeParties, effFriendsFilters]);

  // ============================================================================
  // CONTAGEM POR SERVIDOR + VOCAÇÃO (badge "xN" na coluna VOC)
  //
  // Reaproveita `buildVocationCountsByServer` — a MESMA coleta e os MESMOS
  // filtros que alimentam o Resumo de Amigos — em vez de recriar uma segunda
  // regra de filtragem que poderia divergir.
  //
  // Usa essa função, e NÃO `buildServerSummaries`, porque o Resumo descarta
  // servidores com menos de 3 personagens (`total >= 3`) para não poluir os
  // cards. Esse corte é correto lá, mas aqui produziria "x0" num servidor que
  // de fato tem 2 personagens daquela vocação. A filtragem é idêntica; só o
  // corte de exibição fica de fora.
  //
  // O cálculo roda UMA única vez e produz um mapa `servidor|vocação -> total`,
  // reutilizado por todas as linhas da tabela. Como várias linhas repetem a
  // mesma combinação, isso evita refiltrar a base por linha.
  //
  // A chave usa `serverKey` (nome COMPLETO e canônico): "Grimoria I" jamais se
  // mistura com "Grimoria II"/"III"/"IV", e nomenclaturas antigas do mesmo
  // servidor caem no mesmo balde. Nenhum `includes`/`startsWith` envolvido.
  // ============================================================================
  const vocationCountByServer = useMemo(() => {
    const map = new Map<string, number>();
    const { counts } = buildVocationCountsByServer(sharedCharacters, waitingList, activeParties, effFriendsFilters);
    counts.forEach((vocationCounts, server) => {
      const key = serverKey(server);
      if (!key) return;
      (Object.keys(vocationCounts) as Vocation[]).forEach(vocation => {
        map.set(`${key}|${vocation}`, vocationCounts[vocation]);
      });
    });
    return map;
  }, [sharedCharacters, waitingList, activeParties, effFriendsFilters]);

  /** Quantos personagens daquela vocação existem NAQUELE servidor, com os filtros atuais. */
  function getVocationCountForAuction(server: string, vocation: Vocation | null): number {
    if (!vocation) return 0;
    const key = serverKey(server);
    if (!key) return 0;
    return vocationCountByServer.get(`${key}|${vocation}`) || 0;
  }

  const personalCharacterNameSet = useMemo(() => {
    return new Set(personalCharacters.map(character => normalizeCharacterNameForCompare(character.personagem)).filter(Boolean));
  }, [personalCharacters]);

  // ============================================================================
  // PRIORIDADE PARA VOCÊ — destaque de compra específico do usuário atual
  // ----------------------------------------------------------------------------
  // Regra (ADITIVA, não interfere nas prioridades atuais do Bazaar):
  //   • a MAIORIA dos amigos filtrados no Resumo de Amigos tem personagem no servidor;
  //   • o usuário atual NÃO tem personagem válido no servidor.
  // Quando vale, o servidor ganha um glow próprio e as vocações mais escassas
  // entre os amigos são marcadas como prioritárias para o usuário comprar.
  //
  // Reutiliza `buildVocationCountsByServer` (a MESMA fonte filtrada do Resumo de
  // Amigos) para os candidatos, e o cálculo é derivado UMA vez por `useMemo` —
  // a tabela apenas consulta conjuntos pré-computados, sem refiltrar por linha.
  // ============================================================================

  // Personagens do usuário atual já alocados em PTs ativas — POR QUEST:
  // mesma regra do Resumo de Amigos (`collectBusyIdsForQuest`), sob o MESMO
  // `friendsSummaryQuestFilter` usado logo abaixo. Estar em PT de Sanguine
  // não "cobre" nem bloqueia o servidor para o alvo Soul War (e vice-versa).
  const activeBusyIds = useMemo(
    () => collectBusyIdsForQuest(activeParties, effQuestFilter),
    [activeParties, effQuestFilter],
  );

  const currentUserName = userProfile?.nome || "Anônimo";
  const currentUserUid = currentUser?.uid || null;

  // Candidatos do Resumo de Amigos — mesma fonte/coleta que alimenta o resumo.
  const friendsSummaryCandidates = useMemo(() => {
    return buildVocationCountsByServer(sharedCharacters, waitingList, activeParties, effFriendsFilters).candidates;
  }, [sharedCharacters, waitingList, activeParties, effFriendsFilters]);

  // Servidores onde o usuário ATUAL tem personagem válido sob os MESMOS filtros
  // do Resumo de Amigos (Quest + level + vendido + indisponível). É passado à
  // parte porque, com `userMode === "filter"`, os candidatos podem excluir o
  // próprio usuário — a presença dele não pode depender da seleção de amigos.
  const currentUserServerKeys = useMemo(() => {
    // Servidores onde o usuário ATUAL possui personagem VÁLIDO sob os MESMOS
    // filtros do Resumo de Amigos.
    //
    // IMPORTANTE: derivamos de `sharedCharacters` (availableCharactersForParty),
    // que já aplica probableMarkers (soulwar/sanguine → false quando a Quest já
    // foi concluída) e os critérios de visibilidade/disponibilidade — igual ao
    // que o Resumo de Amigos enxerga. Usar `personalCharacters` brutos faria um
    // personagem com Quest já feita "cobrir" o servidor indevidamente,
    // impedindo o destaque "Prioridade para você".
    const set = new Set<string>();
    sharedCharacters.forEach(character => {
      const isOwn = character.ownerUid === currentUserUid
        || (character.ownerName && character.ownerName === currentUserName);
      if (!isOwn) return;
      if (character.vendido || activeBusyIds.has(character.id)) return;
      // Personagem À VENDA não conta como "disponível" para cobrir o servidor.
      if (character.aVenda === true) return;
      if (effQuestFilter === "soulwar" && !character.soulwar) return;
      if (effQuestFilter === "sanguine" && !character.sanguine) return;
      if ((character.level || 0) < (effMinLevels[character.voc] || 0)) return;
      const key = serverKey(character.servidor);
      if (key) set.add(key);
    });
    return set;
  }, [sharedCharacters, currentUserUid, currentUserName, activeBusyIds, effQuestFilter, effMinLevels]);

  // Resultado pré-derivado: servidores em destaque + vocações prioritárias.
  // A decisão de destaque é baseada apenas nos personagens PRÓPRIOS do usuário:
  // servidores do Bazaar onde o usuário não possui personagem válido recebem o
  // destaque "Prioridade para você", independente dos amigos.
  const userPriority = useMemo(() => {
    const bazaarServerKeys = new Set<string>();
    (result?.auctions || []).forEach(auction => {
      if (!auction.server) return;
      const sk = serverKey(auction.server);
      if (sk) bazaarServerKeys.add(sk);
    });
    return computeUserPriority({
      candidates: friendsSummaryCandidates,
      currentUserName,
      currentUserUid,
      userMode: effUserMode,
      selectedUsers: effSelectedUsers,
      currentUserServerKeys,
      bazaarServerKeys,
    });
  }, [friendsSummaryCandidates, currentUserName, currentUserUid, effUserMode, effSelectedUsers, currentUserServerKeys, result?.auctions]);

  const baseFilteredAuctions = useMemo(() => {
    const list = result?.auctions || [];
    return list.filter(auction => !hideEndedAuctions || isAuctionVisibleWithEndedGrace(auction, currentUnixTs));
  }, [result, currentUnixTs, hideEndedAuctions]);

  // ── Lista oficial COMPLETA para o Auto Bid ───────────────────────────────
  // A fonte correta dos personagens com Interesse é a LISTA OFICIAL em cache
  // (`readOfficialBazaarCache`), NÃO `result.auctions`: este último reflete a
  // última CONSULTA (que pode estar filtrada por servidor/vocação/quest ou até
  // zerada), e personagens com Interesse fora desse subconjunto nunca
  // apareceriam no modal. A lista oficial contém TODOS os leilões e é a mesma
  // que o `bazaarInterests` referencia.
  const autoBidCharacters = useMemo(() => {
    const cache = readOfficialBazaarCache();
    if (cache?.characters?.length) return cache.characters;
    return result?.auctions || [];
  }, [result, officialMetadata]);

  // ── IDENTIFICAÇÃO NUMÉRICA DA LISTA GERADA (#1, #2, ...) ──────────────────
  // Atribuída na ORDEM da lista gerada (result.auctions) no momento em que a
  // lista chega. Vinculada à LISTA, não ao personagem: filtros, ordenação,
  // re-render e atualizações de dados/detalhes NÃO renumeram — o useMemo só
  // recalcula quando `result` é substituído (nova consulta/geração/nova lista
  // oficial), recomeçando em 1. Totalmente local (derivada da própria lista):
  // zero Firestore, zero Cloud Function.
  const listNumberByAuctionKey = useMemo(() => {
    const map = new Map<string, number>();
    (result?.auctions || []).forEach((auction, index) => {
      const key = getAuctionKey(auction);
      if (key && !map.has(key)) map.set(key, index + 1);
    });
    return map;
  }, [result]);

  const filteredAuctions = useMemo(() => {
    const tableEndLimit = tableFilters.endUntil ? parseDateTimeLocalWithOffset(tableFilters.endUntil, timezoneOffsetMinutes) : 0;
    const filtered = baseFilteredAuctions.filter(auction => {
      if (tableFilters.name.trim() && !auction.name.toLowerCase().includes(tableFilters.name.trim().toLowerCase())) return false;
      if (tableFilters.vocations.length > 0 && !tableFilters.vocations.includes(auction.vocation)) return false;
      if (tableFilters.servers.length > 0 && !tableFilters.servers.includes(auction.server)) return false;
      if (tableFilters.levelValue !== null) {
        if (tableFilters.levelOperator === "gte" && auction.level < tableFilters.levelValue) return false;
        if (tableFilters.levelOperator === "lte" && auction.level > tableFilters.levelValue) return false;
      }
      if (tableFilters.bidValue !== null) {
        if (tableFilters.bidOperator === "gte" && auction.bid < tableFilters.bidValue) return false;
        if (tableFilters.bidOperator === "lte" && auction.bid > tableFilters.bidValue) return false;
      }
      if (tableFilters.onlyMyInterests) {
        const currentUserUid = currentUser?.uid;
        if (!currentUserUid) return false;
        const interestUsers = bazaarInterests[getAuctionKey(auction)] || [];
        if (!interestUsers.some(user => user.uid === currentUserUid)) return false;
      }
      const auctionEndTs = normalizeAuctionEndTimestamp(auction.auctionEndTs);
      if (tableEndLimit > 0 && auctionEndTs && auctionEndTs > tableEndLimit) return false;
      // ── FILTROS DAS COLUNAS SW/SG/Crypt ─────────────────────────────────
      // Mesmo detail da renderização da linha (cache local ou embutido na
      // lista). Estado exibido → rótulo: Concl.="Concluída", Disp.=
      // "Disponível", sem dado conclusivo="?". Filtro vazio = coluna livre.
      if (tableFilters.swStates.length > 0 || tableFilters.sgStates.length > 0 || tableFilters.cryptStates.length > 0) {
        const rowDetail = detailsCache[getAuctionKey(auction)] || getAuctionEmbeddedDetails(auction);
        const stateLabel = (field: QuestField) => {
          const value = rowDetail?.[field];
          return value === true ? "Concluída" : value === false ? "Disponível" : "?";
        };
        if (tableFilters.swStates.length > 0 && !tableFilters.swStates.includes(stateLabel("soulwarCompleted"))) return false;
        if (tableFilters.sgStates.length > 0 && !tableFilters.sgStates.includes(stateLabel("sanguineCompleted"))) return false;
        if (tableFilters.cryptStates.length > 0 && !tableFilters.cryptStates.includes(stateLabel("cryptCompleted"))) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      const av = a[sortKey] ?? 0;
      const bv = b[sortKey] ?? 0;
      let cmp = 0;
      if (typeof av === "string" || typeof bv === "string") {
        cmp = String(av).localeCompare(String(bv), "pt-BR");
      } else {
        cmp = Number(av || 0) - Number(bv || 0);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return filtered;
  }, [baseFilteredAuctions, bazaarInterests, currentUser?.uid, detailsCache, sortKey, sortDir, tableFilters, timezoneOffsetMinutes]);

  function setVocationLevel(vocation: string, key: "min" | "max", value: string) {
    setVocationLevels(prev => ({
      ...prev,
      [vocation]: { ...prev[vocation], [key]: value.replace(/\D/g, "") },
    }));
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(prev => prev === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function getCurrentConsultationFilters(): BazarConsultationFilters {
    return {
      serverSelectionMode,
      selectedServers,
      vocationLevels,
      maxValue,
      soulwarFilter,
      sanguineFilter,
      cryptFilter,
      // ── LIMITE DE ENCERRAMENTO RESOLVIDO AGORA ──────────────────────────
      // No modo automático o valor é calculado NESTE INSTANTE ("daqui a N
      // dia(s) às HH:MM", N = 1–10 configurado). Como esta função é chamada
      // no início de cada consulta, a data nunca é reaproveitada de uma
      // execução anterior.
      endUntil: resolveEffectiveEndUntil(endUntilMode, endUntil, endUntilAutoTime, endUntilAutoDays, timezoneOffsetMinutes),
      timezoneOffsetMinutes,
    };
  }

  function getApiFilteredAuctions(list: BazaarAuction[], filters: BazarConsultationFilters): BazaarAuction[] {
    const maxCoins = parseInt(filters.maxValue, 10);
    const endLimit = filters.endUntil ? parseDateTimeLocalWithOffset(filters.endUntil, filters.timezoneOffsetMinutes) : 0;

    const nowUnixTs = Math.floor(Date.now() / 1000);

    return list.filter(auction => {
      if (!isAuctionStillActive(auction, nowUnixTs)) return false;
      if (filters.serverSelectionMode === "custom" && !filters.selectedServers.includes(auction.server)) return false;
      const vocRule = filters.vocationLevels[auction.vocation];
      if (!vocRule) return false;
      const minLv = parseInt(vocRule.min, 10);
      const maxLv = parseInt(vocRule.max, 10);
      if (Number.isFinite(minLv) && auction.level < minLv) return false;
      if (Number.isFinite(maxLv) && auction.level > maxLv) return false;
      if (Number.isFinite(maxCoins) && auction.bid > maxCoins) return false;
      const auctionEndTs = normalizeAuctionEndTimestamp(auction.auctionEndTs);
      if (endLimit > 0 && auctionEndTs && auctionEndTs > endLimit) return false;
      return true;
    });
  }

  function getOfficialFiltersSnapshot(filters: BazarConsultationFilters = getCurrentConsultationFilters()) {
    return filters;
  }

  async function handleSyncOfficialBazaar(force = true) {
    if (demoMode) return; // demo: sem sincronização real
    const remaining = getManualSyncCooldownRemainingMs();
    if (force && remaining > 0) {
      setError(`Aguarde ${Math.ceil(remaining / 1000)}s para atualizar novamente.`);
      return;
    }
    if (isOfficialSyncing) return;
    setIsOfficialSyncing(true);
    setError(null);
    try {
      if (force) markManualSyncAttempt();
      const response = await syncOfficialBazaarList({ force });
      if (response.cache) {
        setOfficialMetadata(response.cache.metadata);
        // ATUALIZAR VALORES: overlay local reaplicado apenas se ainda for da
        // MESMA versão oficial; versão nova invalida o overlay sozinha.
        const valueOverlay = readBazaarValueOverlay(response.cache.metadata?.version || "");
        const syncedAuctions = valueOverlay ? applyValueOverlay(response.cache.characters, valueOverlay.values) : response.cache.characters;
        if (!valueOverlay) setValueRefreshedAtMs(0);
        setResult({ ok: true, fetchedAt: response.cache.loadedAtMs, total: syncedAuctions.length, auctions: syncedAuctions });
        setDetailsCache(prev => ({ ...prev, ...hydrateDetailsFromAuctions(response.cache?.characters || []) }));
        // "Atualizar" manual: 1 leitura do agregado (antes eram N+1).
        const interests = await syncBazaarInterests(response.cache.version, { force });
        if (!interests.error) {
          setBazaarInterests(interests.interests);
          setBazaarInterestsLoaded(true);
          syncBazaarEndingAlerts({
            characters: response.cache.characters,
            interestsByAuctionId: interests.interests,
            currentUserUid: currentUser?.uid || "",
            bazaarVersion: response.cache.version,
          });
        } else {
          setError(interests.error);
        }
      } else if (response.error) {
        setError(response.error);
      }
    } finally {
      setIsOfficialSyncing(false);
    }
  }

  /**
   * ATUALIZAR VALORES (Boss) — relê SOMENTE a listagem do Bazaar (mesma
   * infraestrutura da consulta: `rubinot-bazaar-fetch`, fila e navegador já
   * configurados; SEM análise de quests) e atualiza os valores dos leilões
   * da lista oficial APENAS NESTE DISPOSITIVO:
   *
   *   • Os novos valores viram um overlay local (memória + localStorage,
   *     atrelado à versão oficial). NENHUM valor é escrito no Firestore —
   *     lista compartilhada, metadados e caches dos outros usuários intactos.
   *   • Leilões da lista não reencontrados na listagem (encerrados/expirados)
   *     mantêm os valores originais.
   *   • AUTO REMOVER INTERESSE (opcional): com o checkbox ligado e um limite
   *     definido, leilões cujo NOVO valor ficou ESTRITAMENTE ACIMA do limite
   *     têm APENAS a marcação "Tenho Interesse" DO EXECUTOR removida, em UMA
   *     única transação no doc agregado (1 leitura + 1 escrita no total;
   *     nada a remover = 0 escrita). Interesses de outros usuários e o
   *     personagem na lista permanecem intactos.
   *
   * A consulta oficial (requestBazaarQuery/executeBazaarQuery) permanece
   * intocada — este fluxo nunca publica lista nem mexe nos filtros.
   */
  async function handleRefreshValues() {
    if (demoMode) return; // demo: nada real é lido/gravado
    if (!isBossUser) {
      setError("Apenas usuários Boss podem atualizar os valores do Bazaar.");
      return;
    }
    if (!isElectron) {
      setError("A atualização de valores precisa ser executada no aplicativo Desktop (Electron).");
      return;
    }
    if (isLoading || isOfficialSyncing || isValueRefreshing || isItemsQueryRunning) return;
    const officialCache = readOfficialBazaarCache();
    const officialVersion = officialCache?.metadata?.version || officialMetadata?.version || "";
    const officialAuctions = officialCache?.characters || [];
    if (!officialVersion || officialAuctions.length === 0) {
      setError("Não há lista oficial carregada para atualizar valores.");
      return;
    }
    setError(null);
    setIsValueRefreshing(true);
    setValueRefreshStatus("Relendo a listagem do Bazaar...");
    try {
      const { ipcRenderer } = (window as any).require("electron");
      // Parada antecipada: a listagem da API é ordenada por encerramento; o
      // maior encerramento da lista oficial (+ folga) cobre todos os leilões
      // que interessam — páginas além disso não têm nada da lista.
      let maxEndTs = 0;
      officialAuctions.forEach(auction => {
        const ts = normalizeAuctionEndTimestamp(auction.auctionEndTs ?? null);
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
        // "Atualizar Valores": releitura de bids de personagens JÁ listados —
        // o processo principal pula SOMENTE a verificação de jogadores online
        // (funciona com qualquer quantidade, inclusive zero). Sessão,
        // Cloudflare, fila, retries e parada manual seguem obrigatórios, e as
        // consultas normais continuam exigindo o mínimo de players.
        valueRefresh: true,
      }) as BazaarFetchResult;
      if (!response?.ok || response?.cancelled || !Array.isArray(response.auctions)) {
        setError(response?.error || "Não foi possível reler a listagem do Bazaar. Os valores atuais foram mantidos.");
        return;
      }

      // Overlay {auctionKey → novos valores} apenas dos leilões reencontrados.
      const { values, matchedCount } = buildValueOverlay(officialAuctions, response.auctions);
      const updatedAtMs = Date.now();
      saveBazaarValueOverlay({ version: officialVersion, updatedAtMs, values });
      setValueRefreshedAtMs(updatedAtMs);

      // Atualização LOCAL da tabela: mesma lista, valores novos onde houve match.
      const updatedAuctions = applyValueOverlay(result?.auctions || officialAuctions, values);
      setResult(prev => prev
        ? { ...prev, auctions: updatedAuctions }
        : { ok: true, fetchedAt: updatedAtMs, total: updatedAuctions.length, auctions: updatedAuctions });

      let statusMessage = `Valores atualizados localmente: ${matchedCount} de ${officialAuctions.length} leilões reencontrados.`;

      // ── AUTO REMOVER INTERESSE ────────────────────────────────────────────
      // Remove SOMENTE a marcação "Tenho Interesse" do PRÓPRIO executor nos
      // leilões cujo novo valor passou do limite. Interesses de outros
      // usuários e o personagem na lista permanecem intactos.
      const limit = parseAutoRemoveLimit(autoRemoveInterestLimit);
      const executorUid = currentUser?.uid || "";
      if (autoRemoveInterestEnabled && limit !== null && executorUid) {
        const officialWithNewValues = applyValueOverlay(officialAuctions, values);
        const { auctionIds, removedInterestCount } = computeAutoRemoveAuctions(officialWithNewValues, bazaarInterests, limit, executorUid);
        if (auctionIds.length > 0) {
          setValueRefreshStatus("Removendo os seus interesses acima do limite...");
          // UMA transação no doc agregado remove só as marcações do executor
          // (1 leitura + 1 escrita, independente da quantidade de leilões).
          const confirmed = await removeBazaarInterestsForAuctions({ auctionIds, uid: executorUid, bazaarVersion: officialVersion });
          setBazaarInterests(confirmed);
          setBazaarInterestsLoaded(true);
          syncBazaarEndingAlerts({
            characters: autoBidCharacters,
            interestsByAuctionId: confirmed,
            currentUserUid: executorUid,
            bazaarVersion: officialVersion,
          });
          // 121ª — "Últimos Bids": interesses desmarcados em lote saem do
          // histórico local também (mesma sincronia da remoção individual).
          removeLastBidSnapshotsByAuctionKeys(executorUid, auctionIds);
          statusMessage += ` Seus interesses removidos: ${removedInterestCount} (leilões acima de ${limit.toLocaleString("de-DE")}).`;
        } else {
          statusMessage += " Nenhum interesse seu acima do limite.";
        }
      }
      setValueRefreshStatus(statusMessage);
    } catch (err: any) {
      setError(err?.message || "Erro ao atualizar os valores do Bazaar.");
    } finally {
      await closeRubinotBrowserFromRenderer("atualizar-valores-finalizado");
      setIsValueRefreshing(false);
    }
  }

  function openSearchFiltersModal() {
    // O preenchimento automático da data só vale para o modo MANUAL. No modo
    // automático o campo de data nem é usado, e escrever nele aqui deixaria
    // um valor obsoleto pronto para ser exibido caso o usuário voltasse ao
    // manual mais tarde.
    if (endUntilMode === "manual" && !endUntil) {
      setEndUntil(getDefaultBazarEndUntil(timezoneOffsetMinutes));
    }
    setIsFiltersModalOpen(true);
  }

  /**
   * Clique em "Consultar Bazaar": abre o seletor de navegador em vez de
   * iniciar direto. A consulta só começa quando o usuário confirma.
   */
  function requestBazaarQuery() {
    if (demoMode) {
      setError("Modo demonstrativo do tutorial: a consulta real ao Bazaar está desativada.");
      return;
    }
    if (!isBossUser) {
      setError("Apenas usuários Boss podem iniciar uma nova consulta do Bazaar.");
      return;
    }
    // Consulta da GUIA ITENS em andamento: o navegador está em uso — o
    // "Consultar Bazaar" fica bloqueado nas DUAS guias até ela terminar.
    if (isItemsQueryRunning) {
      setError("Há uma consulta de Itens em andamento. Aguarde a finalização para iniciar uma nova consulta.");
      return;
    }
    if (isLoading || isCheckingDetails) return;
    if (!isElectron) {
      setError("A consulta direta ao Rubinot precisa ser executada no aplicativo Desktop (Electron).");
      return;
    }
    setError(null);
    setIsBrowserModalOpen(true);
  }

  /**
   * Confirmação do "Concluir agora".
   *
   * Apenas SINALIZA o processo principal. Nada é abortado aqui: o laço da
   * consulta lê a bandeira no próximo ponto seguro, encerra sozinho e devolve
   * normalmente o que já analisou. O fluxo de publicação segue o mesmo de
   * sempre — inclusive a proteção da lista oficial.
   */
  async function confirmStopNow() {
    setIsStopConfirmOpen(false);
    if (!isElectron) return;
    try {
      const { ipcRenderer } = (window as any).require("electron");
      setStopRequested(true);
      await ipcRenderer.invoke("rubinot-bazaar-request-stop");
      setQueryStatus("Encerrando a consulta... aguardando o ponto seguro de parada.");
    } catch {
      // Falha ao sinalizar não pode quebrar a consulta em andamento: ela
      // continua normalmente e o botão volta a ficar disponível.
      setStopRequested(false);
    }
  }

  async function handleFetchBazaar(options?: { filtersOverride?: Partial<BazarConsultationFilters>; browserKey?: string; browserOrder?: string[]; cleanProfile?: boolean; retryBrowsers?: string[]; retryCounts?: BazaarRetryCounts; speedMode?: BazaarSpeedMode; method?: BazaarMethod; questSource?: BazaarQuestSource; autoRun?: boolean; forceQuery?: boolean }) {
    if (!isBossUser) {
      setError("Apenas usuários Boss podem iniciar uma nova consulta do Bazaar.");
      return;
    }
    if (!isElectron) {
      setError("A consulta direta ao Rubinot precisa ser executada no aplicativo Desktop (Electron).");
      return;
    }
    // Proteção REAL contra consultas simultâneas (não apenas visual): outra
    // instância do controle não consegue disparar enquanto uma consulta de
    // quests OU de itens estiver em andamento.
    if (isLoading || isCheckingDetails || isItemsQueryRunning) {
      setError("Já existe uma consulta do Bazaar em andamento. Aguarde a finalização.");
      return;
    }

    const activeFilters: BazarConsultationFilters = {
      ...getCurrentConsultationFilters(),
      ...(options?.filtersOverride || {}),
    };
    // ── CONSULTAR ≠ FILTRAR ───────────────────────────────────────────────
    // As DUAS quests são SEMPRE apuradas na análise individual — inclusive
    // quando o filtro está em "Tanto Faz (consultar)" (`all`). O valor do
    // filtro decide somente quem entra/sai da lista (matchesQuestFilter,
    // mais abaixo): `all` nunca exclui ninguém, mas o estado consultado da
    // quest continua sendo armazenado e exibido normalmente.

    // ── MÉTODO DE CONSULTA ────────────────────────────────────────────────
    // Escolhido no modal, antes da consulta. "antigo" (padrão) mantém o fluxo
    // atual byte a byte; "novo" apenas troca o CANAL da fase de detalhes.
    //
    // A listagem, os filtros e todo o tratamento do resultado são os MESMOS
    // nos dois métodos — por isso o fork se resume ao nome do canal IPC.
    const activeMethod: BazaarMethod = normalizeBazaarMethod(
      options?.method || loadUIState<BazaarMethod>(BAZAAR_METHOD_KEY, DEFAULT_BAZAAR_METHOD),
    );
    const detailsChannel = activeMethod === "novo" ? "rubinot-bazaar-details-v2" : "rubinot-bazaar-details";
    // ── IDENTIFICAÇÃO DAS QUESTS (só no método API JSON) ──────────────────
    // "bosstiary" (padrão) = comportamento atual do método novo, intacto.
    // "quests" = NOVO: identifica Soul War/Rotten Blood pela guia Quests da
    // página oficial do personagem. O método Paginação ignora esta opção.
    const activeQuestSource: BazaarQuestSource = normalizeBazaarQuestSource(
      options?.questSource || loadUIState<BazaarQuestSource>(BAZAAR_QUEST_SOURCE_KEY, DEFAULT_BAZAAR_QUEST_SOURCE),
    );

    const startedAt = Date.now();
    setIsLoading(true);
    setIsCheckingDetails(false);
    setCheckingDetailsCount(0);
    setQueryStartMs(startedAt);
    setQueryProgress({ stage: "bazaar", message: "Consultando Bazaar...", processed: 0, total: 0, percent: 0 });
    setQueryStatus("Consultando Bazaar...");
    setRetryPending(0);
    setIsRetryPass(false);
    // Consulta nova nasce sem pedido de encerramento pendente.
    setIsStopConfirmOpen(false);
    setStopRequested(false);
    setBrowserStats([]);
    setPendingBrowsers([]);
    setSpeedModeLabel("");
    setRetrySelection([]);
    setError(null);
    setResult(null);
    setDetailsCache({});
    saveDetailsCache({});

    let ipcRenderer: any = null;
    let consultationSucceeded = false;
    try {
      ({ ipcRenderer } = (window as any).require("electron"));

      // Etapa 2: consulta principal do Bazaar. A validação Cloudflare e a fila
      // global ficam no processo principal/Electron.
      setQueryStatus("Buscando personagens...");
      // O navegador escolhido no modal vale para toda a consulta.
      // O limite de encerramento habilita a PARADA ANTECIPADA na listagem:
      // como a API ordena por auction_end asc, ao passar do limite não há mais
      // nada útil nas páginas seguintes.
      const earlyStopEndTs = activeFilters.endUntil
        ? parseDateTimeLocalWithOffset(activeFilters.endUntil, activeFilters.timezoneOffsetMinutes)
        : 0;
      const response = await ipcRenderer.invoke("rubinot-bazaar-fetch", {
        browser: options?.browserKey || loadUIState(BAZAAR_BROWSER_KEY, "webkit"),
        endUntilTs: earlyStopEndTs,
        // Perfil temporário só quando o usuário marcar no modal.
        cleanProfile: options?.cleanProfile === true,
        // Modo de velocidade: vale para a consulta inteira e para os retries.
        speedMode: options?.speedMode || loadUIState<BazaarSpeedMode>(BAZAAR_SPEED_MODE_KEY, "moderado"),
        // Repassados já aqui (e não só na etapa de detalhes) para que o painel
        // de progresso mostre a cadeia de retry desde a listagem.
        browserOrder: options?.browserOrder || loadUIState<string[]>(BAZAAR_BROWSER_ORDER_KEY, DEFAULT_BROWSER_ORDER),
        retryBrowsers: options?.retryBrowsers || loadUIState<string[]>(BAZAAR_RETRY_BROWSERS_KEY, []),
        // Quantidade de retries por navegador: é o que define o plano real.
        retryCounts: options?.retryCounts || normalizeRetryCounts(loadUIState<BazaarRetryCounts | null>(BAZAAR_RETRY_COUNTS_KEY, null)),
        // Auto-Bazaar: a pré-validação de disponibilidade aguarda o servidor
        // (recarga a cada 1 min) em vez de abortar; manual aborta e informa.
        autoRun: options?.autoRun === true,
        // "Forçar Consulta" (checkbox do modal): SOMENTE esta consulta pula a
        // verificação de jogadores online. Auto-Bazaar e consultas sem a
        // caixa marcada seguem o fluxo padrão (flag ausente/false).
        forceQuery: options?.forceQuery === true,
      }) as BazaarFetchResult;
      // Qualquer falha aqui (rede, Cloudflare, janela fechada, cancelamento)
      // encerra o fluxo ANTES de qualquer escrita no Firestore.
      if (!response?.ok || response?.cancelled) {
        // Pré-validação de disponibilidade: o servidor/site ainda não está
        // pronto (manutenção, página sem carregar ou menos de 1000 jogadores
        // online). Mensagem específica para o Boss, com o número detectado.
        if (response?.serverNotReady) {
          const detected = typeof response.onlineCount === "number" && Number.isFinite(response.onlineCount)
            ? ` Jogadores online detectados: ${response.onlineCount}.`
            : "";
          setError((response.error || "O servidor/site do Bazaar ainda não está pronto para a consulta.") + detected);
          return;
        }
        setError(response?.error || "Não foi possível consultar o Bazaar do Rubinot.");
        // Navegador indisponível: reabre o seletor para escolher outro,
        // em vez de deixar o usuário preso num erro genérico.
        if (response?.browserUnavailable) setIsBrowserModalOpen(true);
        return;
      }
      if (!Array.isArray(response.auctions)) {
        setError("A consulta do Bazaar retornou um resultado incompleto. A lista oficial foi preservada.");
        return;
      }

      // ── Consulta PARCIAL ────────────────────────────────────────────────
      // Algumas páginas da listagem não responderam mesmo após as
      // retentativas. Os personagens coletados são válidos, mas a lista está
      // incompleta — então ela NUNCA substitui a lista oficial em silêncio.
      // Encerramento manual: definido pela resposta da análise individual.
      // Uma consulta encerrada à mão é SEMPRE tratada como parcial.
      let stoppedManuallyRun = false;
      // Parcial por páginas que não responderam. O encerramento manual pode
      // torná-la parcial mais adiante (a análise individual é que informa).
      const listingPartial = response.partial === true;
      let isPartialRun = listingPartial;
      const failedPages = response.failedPageNumbers || [];
      const loadedPageCount = response.loadedPageCount || 0;
      const totalPagesCount = response.totalPages || 0;
      let partialSummary = listingPartial
        ? `Consulta parcial concluída: ${loadedPageCount} de ${totalPagesCount} páginas carregadas. `
          + `${failedPages.length} página(s) não responderam (${formatFailedPages(failedPages)}).`
        : "";
      if (listingPartial) {
        setPartialNotice({
          summary: partialSummary,
          failedPages,
          loadedPageCount,
          totalPages: totalPagesCount,
          published: false,
        });
      } else {
        setPartialNotice(null);
      }

      // Etapa 2.1: lista intermediária apenas com filtros resolvíveis pela API.
      // Esta lista ainda não é exibida quando há filtro de quest ativo.
      // Servidores canonizados ANTES de filtrar: a seleção de servidores do
      // usuário usa os nomes internos ("Bellum"), então um leilão que
      // chegasse como "Spectrum" escaparia do filtro sem esta normalização.
      const apiFilteredAuctions = getApiFilteredAuctions(normalizeAuctionServers(response.auctions || []), activeFilters);
      let nextDetailsCache = readDetailsCache();
      let finalAuctions = apiFilteredAuctions;
      // Preenchido apenas quando a análise individual roda (filtros de quest).
      let detailsStats: {
        primaryBrowser: string; retryBrowser: string;
        retryStats: { browser: string; attempted: number; recovered: number; attempt?: number; attempts?: number }[];
        totalRequested: number;
        analyzedCount: number; recoveredCount: number; failedCount: number;
        failedCharacterList: { id: string; name: string; url: string }[];
      } | null = null;

      // Etapa 3: consultas individuais somente para quem passou nos filtros da API.
      if (apiFilteredAuctions.length > 0) {
        setQueryStatus("Verificando disponibilidade das Quests...");
        setIsCheckingDetails(true);
        setCheckingDetailsCount(apiFilteredAuctions.length);
        // As TRÊS quests (SW/SG/Crypt) são SEMPRE apuradas — "Tanto Faz
        // (consultar)" (`all`) significa "consultar e informar, sem filtrar".
        // A separação entre consulta e filtro acontece depois, em
        // `matchesQuestFilter`: só as quests em Disponível/Concluída excluem
        // personagens; a quest em `all` tem o estado apurado
        // exibido/publicado, mas nunca descarta.
        const detailsResponse = await ipcRenderer.invoke(detailsChannel, apiFilteredAuctions, {
          quests: { soulwar: true, sanguine: true, crypt: true },
          // Identificação das quests — consumida apenas pelo canal v2 (API
          // JSON): "bosstiary" mantém a derivação atual; "quests" usa a guia
          // Quests da página do personagem. O canal antigo ignora o campo.
          questSource: activeQuestSource,
          // Ordem de preferência que decide a sequência do retry.
          browserOrder: options?.browserOrder || loadUIState<string[]>(BAZAAR_BROWSER_ORDER_KEY, DEFAULT_BROWSER_ORDER),
          // Navegadores marcados para a cadeia de retries. Vazio = retry único.
          retryBrowsers: options?.retryBrowsers || loadUIState<string[]>(BAZAAR_RETRY_BROWSERS_KEY, []),
          // Quantas vezes cada navegador repete os personagens pendentes.
          retryCounts: options?.retryCounts || normalizeRetryCounts(loadUIState<BazaarRetryCounts | null>(BAZAAR_RETRY_COUNTS_KEY, null)),
        }) as BazaarDetailsResponse;
        // Detalhes incompletos = consulta incompleta: nada é publicado.
        // ATENÇÃO: `stoppedManually` NÃO é erro — é encerramento limpo, com
        // `ok: true`, e o que já foi analisado segue o fluxo normal.
        if (!detailsResponse?.ok || detailsResponse?.cancelled) {
          setError(detailsResponse?.error || "Não foi possível concluir a consulta individual das quests.");
          return;
        }

        stoppedManuallyRun = detailsResponse.stoppedManually === true;
        if (stoppedManuallyRun) {
          // Encerramento manual = lista incompleta por definição: existem
          // personagens que sequer foram abertos. Marcar como PARCIAL faz a
          // proteção da lista oficial entrar em ação (confirmação antes de
          // substituir) e o selo de incompleta ser gravado.
          isPartialRun = true;
          const naoAnalisados = detailsResponse.notAnalyzedCount ?? 0;
          const manualSummary =
            `Consulta encerrada manualmente: ${detailsResponse.analyzedCount ?? 0} de `
            + `${detailsResponse.totalRequested ?? apiFilteredAuctions.length} personagens analisados`
            + (naoAnalisados > 0 ? `. ${naoAnalisados} não chegaram a ser verificados.` : ".");
          partialSummary = partialSummary ? `${partialSummary}\n${manualSummary}` : manualSummary;
          setPartialNotice({
            summary: partialSummary,
            failedPages,
            loadedPageCount,
            totalPages: totalPagesCount,
            published: false,
          });
        }

        // Estatísticas da análise individual, exibidas em "Última consulta".
        detailsStats = {
          primaryBrowser: detailsResponse.primaryBrowser || "",
          retryBrowser: detailsResponse.retryBrowser || "",
          retryStats: detailsResponse.retryStats || [],
          totalRequested: detailsResponse.totalRequested ?? apiFilteredAuctions.length,
          analyzedCount: detailsResponse.analyzedCount ?? 0,
          recoveredCount: detailsResponse.recoveredCount ?? 0,
          failedCount: detailsResponse.failedCount ?? 0,
          failedCharacterList: detailsResponse.failedCharacterList || [],
        };

        // ── DIAGNÓSTICO DE REDE ───────────────────────────────────────────
        // Resumo enxuto no console para comparar execuções entre si.
        // Só números; nada é publicado no Firestore.
        console.info("[Bazaar] Resumo da consulta", {
          navegador: detailsStats.primaryBrowser,
          navegadoresRetry: detailsStats.retryStats.length > 0
            ? detailsStats.retryStats.map(r => `${r.browser}:+${r.recovered}/${r.attempted}`).join(" ")
            : "(nenhum)",
          personagensAnalisados: detailsStats.analyzedCount,
          falhas: detailsStats.failedCount,
          taxaSucesso: `${detailsResponse.successRate ?? 0}%`,
          tempoTotalMs: detailsResponse.totalDurationMs ?? 0,
        });

        // Sessão possivelmente expirada: apenas AVISAMOS. O app nunca tenta
        // autenticar sozinho — quem prepara a sessão é o usuário.
        if (detailsResponse.sessionExpired) {
          setError(
            "A sessão do RubinOT parece ter expirado durante a consulta"
            + (detailsResponse.consecutiveFailures ? ` (${detailsResponse.consecutiveFailures} falhas seguidas)` : "")
            + '. Abra "Consultar Bazaar" e use "Preparar sessão do RubinOT" para entrar novamente.',
          );
        }

        nextDetailsCache = { ...nextDetailsCache, ...(detailsResponse.details || {}) };
        saveDetailsCache(nextDetailsCache);
        setDetailsCache(nextDetailsCache);

        finalAuctions = apiFilteredAuctions.filter(auction => {
          const detail = nextDetailsCache[getAuctionKey(auction)];
          if (!matchesQuestFilter(detail, activeFilters.soulwarFilter, "soulwarCompleted")) return false;
          if (!matchesQuestFilter(detail, activeFilters.sanguineFilter, "sanguineCompleted")) return false;
          // Crypt: MESMA regra e INDEPENDENTE — uma quest nunca descarta
          // pela outra; "all" nunca exclui (matchesQuestFilter retorna true).
          if (!matchesQuestFilter(detail, activeFilters.cryptFilter ?? "all", "cryptCompleted")) return false;
          return true;
        });
      } else {
        setDetailsCache(nextDetailsCache);
      }

      // ═══ ETAPA DE ITENS — integração Quests+Itens ═══════════════════════
      // TODA consulta de Quests (manual e Auto-Bazaar, método antigo e novo)
      // consulta também os ITENS dos personagens aprovados pelos filtros da
      // API (data/servidor/vocação/level/valor — `apiFilteredAuctions`).
      // A disponibilidade de QUEST não descarta ninguém desta etapa: SW/SG
      // são INFORMAÇÃO das colunas da guia Itens, não critério de inclusão
      // (ver `itemsStepAuctions` abaixo). Mecanismo 100% reutilizado:
      //   • canal `rubinot-bazaar-items-v2` (o MESMO da guia Itens) — mesma
      //     sessão/navegador já aberto pela listagem (fila global do
      //     Electron), 1 fetch JSON por personagem, zero navegador extra;
      //   • watchKeys = união dos itens de TODOS os servidores; o PREÇO
      //     aplicado é sempre o da Lista de Itens do SERVIDOR do personagem
      //     (buildWatchlistIndex/buildCharacterMatches — as MESMAS funções da
      //     guia Itens; nenhuma segunda regra de precificação);
      //   • progresso com scope 'quests': a etapa "Analisando itens..."
      //     aparece AQUI (guia Quests); a guia Itens ignora esses eventos;
      //   • resultado salvo em `rubinot_bazaar_items_last_query` (mesma
      //     persistência local da guia Itens — a "Última Consulta" de lá
      //     passa a refletir esta etapa) e EMBUTIDO nos personagens antes da
      //     publicação (campos items* já existentes na lista oficial): o
      //     "Valor Itens (KK)" e o modal "Ver" chegam a todos os usuários no
      //     MESMO commit da lista — zero leituras/gravações extras.
      // FALHA/parada manual NESTA etapa não invalida a consulta de Quests
      // (aviso não bloqueante, mesmo padrão da publicação de valores da guia
      // Itens); sem itens cadastrados a etapa é dispensada em silêncio.
      let itemsStepNotice = "";
      // Carimbo da etapa de itens (0 = etapa não rodou/sem itens cadastrados)
      // — vai para os metadados da publicação (itemsValuesUpdatedAtMs), com a
      // MESMA semântica do publishBazaarItemsValues da guia Itens.
      let itemsStepCheckedAtMs = 0;
      const itemsEmbeddedByAuctionId = new Map<string, Pick<BazaarAuction, "itemsTotalKk" | "itemsGoldKk" | "itemsMatches" | "itemsCheckedAtMs">>();
      // ── CONJUNTO ANALISADO PELA ETAPA DE ITENS ──────────────────────────
      // `apiFilteredAuctions` (PRÉ-filtro de quest), NÃO `finalAuctions`
      // (pós-filtro). A disponibilidade de SW/SG é INFORMAÇÃO exibida nas
      // colunas da guia Itens — nunca critério de descarte: um personagem
      // com item monitorado aparece na guia Itens mesmo sem nenhuma Quest
      // disponível. Os demais filtros da consulta (data/servidor/vocação/
      // level/valor) continuam valendo, e a LISTA OFICIAL das Quests segue
      // sendo `finalAuctions` (o filtro de quest dela está intacto) — os
      // personagens analisados aqui além dela existem SOMENTE no resultado
      // local da guia Itens.
      const itemsStepAuctions = apiFilteredAuctions;
      // Encerramento manual DURANTE as quests: interrupção existente — a
      // etapa de itens nem inicia (o pedido de parada seguiria valendo e a
      // análise encerraria no 1º personagem; pular evita o custo à toa).
      if (itemsStepAuctions.length > 0 && !stoppedManuallyRun) {
        const watchedByServerNow = loadWatchedItemsByServer();
        const watchKeys = collectAllWatchKeys(watchedByServerNow);
        if (watchKeys.length > 0) {
          setQueryStatus("Analisando itens dos personagens aprovados...");
          setIsCheckingDetails(true);
          setCheckingDetailsCount(itemsStepAuctions.length);
          const itemsStartedAt = Date.now();
          const itemsResponse = await ipcRenderer.invoke("rubinot-bazaar-items-v2", itemsStepAuctions, {
            watchKeys,
            // Progresso pertence à GUIA QUESTS (etapa desta consulta) — a
            // guia Itens não exibe nada desta execução.
            progressScope: "quests",
            // A etapa de itens HERDA a identificação das quests da consulta
            // principal (Bosstiary × Quests) — a seleção vale para a
            // consulta INTEIRA, incluindo os dados de SW/SG embutidos nos
            // resultados de itens.
            questSource: activeQuestSource,
          }) as QuestsItemsStepResponse;
          if (!itemsResponse?.ok) {
            itemsStepNotice = "Consulta de Quests concluída, mas a etapa de itens falhou: "
              + `${itemsResponse?.error || "erro desconhecido"}. Os valores de itens não foram atualizados nesta consulta.`;
          } else {
            // Precificação IDÊNTICA à da guia Itens (etapa 4 do
            // executeItemsQuery): índice por servidor, sem fallback de preço
            // de outro servidor; Tier +30%/nível via computeTieredValueKk
            // (dentro de buildCharacterMatches); ouro somado UMA única vez.
            const indexByServer = new Map<string, Map<string, WatchedItem>>();
            const getServerIndex = (server: string) => {
              const serverKeyName = canonicalServerKey(server);
              let index = indexByServer.get(serverKeyName);
              if (!index) {
                index = buildWatchlistIndex(getServerWatchedItems(watchedByServerNow, serverKeyName));
                indexByServer.set(serverKeyName, index);
              }
              return index;
            };
            const itemsResults: BazaarItemsCharacterResult[] = [];
            // Itera o conjunto PRÉ-filtro de quest: personagem com item
            // monitorado entra nos resultados da guia Itens mesmo com SW/SG
            // indisponíveis (as quests viram INFORMAÇÃO das colunas SW/SG,
            // preenchidas logo abaixo a partir do MESMO payload — nunca
            // critério de exclusão).
            for (const auction of itemsStepAuctions) {
              const key = auction.id || auction.name || auction.url;
              const detail = key ? itemsResponse.details?.[key] : null;
              if (!detail || detail.error) continue;
              const { matches, totalKk } = buildCharacterMatches(
                Array.isArray(detail.matches) ? detail.matches : [],
                getServerIndex(String(auction.server || "")),
              );
              const goldRaw = Number(detail.gold || 0);
              const goldKk = Number.isFinite(goldRaw) && goldRaw > 0 ? Math.round((goldRaw / 1_000_000) * 100) / 100 : 0;
              // Resultado VÁLIDO = itens monitorados OU Ouro relevante
              // (> 1kk) — regra única (hasRelevantLoot). Personagem só com
              // Ouro acima de 1kk agora entra nos resultados (coluna "Valor
              // Itens (kk)" + "Ver" + embutido publicado); sem itens e com
              // Ouro até 1kk continua fora, como antes.
              if (!hasRelevantLoot(matches.length, goldKk)) continue;
              itemsResults.push({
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
                ...(detail.soulwarCompleted !== undefined ? { soulwarCompleted: detail.soulwarCompleted } : {}),
                ...(detail.sanguineCompleted !== undefined ? { sanguineCompleted: detail.sanguineCompleted } : {}),
                // GRAVEBORN (106ª — id interno `crypt` preservado): o handler
                // `rubinot-bazaar-items-v2` SEMPRE derivou o status pelo MESMO
                // payload/funções das quests (deriveQuestsFromApiPayload /
                // deriveQuestsFromQuestEntries), mas ESTE caminho (etapa de
                // itens DENTRO da consulta de Quests) descartava o campo ao
                // montar o resultado persistido — a guia "Personagens com
                // Itens" ficava sem o dado ("—" na coluna Graveborn) sempre
                // que a última consulta vinha daqui. Agora o campo é
                // transportado EXATAMENTE como na consulta avulsa da própria
                // guia Itens (executeItemsQuery) — mesma semântica: true =
                // feita, false = disponível, null = inconclusivo ("?"),
                // ausente = consulta antiga ("—"). Itens/valores intactos.
                ...(detail.cryptCompleted !== undefined ? { cryptCompleted: detail.cryptCompleted } : {}),
                ...(detail.questSource === "quests" ? { questSource: "quests" as const } : {}),
                ...(typeof detail.soulWarBossCount === "number" ? { soulWarBossCount: detail.soulWarBossCount } : {}),
                ...(typeof detail.sanguineBossCount === "number" ? { sanguineBossCount: detail.sanguineBossCount } : {}),
                // Contador de bosses do Graveborn — mesmo transporte da guia
                // Itens (alimenta o "X/Y" e a detecção de quest suspeita).
                ...(typeof detail.cryptBossCount === "number" ? { cryptBossCount: detail.cryptBossCount } : {}),
                bid: Number(auction.bid || 0),
                auctionEndTs: auction.auctionEndTs ?? null,
              });
            }
            itemsResults.sort((a, b) => b.totalKk - a.totalKk);

            // Persistência LOCAL — a MESMA da guia Itens (saveItemsLastQuery
            // dispara o evento que atualiza a coluna "Valor Itens (kk)" desta
            // guia e a "Última Consulta" da guia Itens, sem releitura).
            const itemsCompletedAtMs = Date.now();
            itemsStepCheckedAtMs = itemsCompletedAtMs;
            const itemsSummary: BazaarItemsLastQuery = {
              completedAtMs: itemsCompletedAtMs,
              durationMs: Number(itemsResponse.totalDurationMs || (itemsCompletedAtMs - itemsStartedAt)),
              listedCount: Array.isArray(response.auctions) ? response.auctions.length : 0,
              eligibleCount: itemsStepAuctions.length,
              analyzedCount: Number(itemsResponse.analyzedCount || 0),
              failedCount: Number(itemsResponse.failedCount || 0),
              stoppedManually: itemsResponse.stoppedManually === true,
              endUntilLabel: activeFilters.endUntil,
              // MESMO núcleo da guia Itens: correções manuais do "Valor
              // Itens (KK)" da consulta anterior seguem na nova (o espelho
              // publicado continua 100% calculado — ver abaixo).
              results: carryManualTotalsForward(itemsResults),
            };
            saveItemsLastQuery(itemsSummary);

            // Forma mínima EMBUTIDA nos personagens publicados — mesmos
            // campos items* gravados por publishBazaarItemsValues (guia
            // Itens): sempre o valor CALCULADO (correção manual é local).
            for (const itemsResult of itemsResults) {
              const auctionId = String(itemsResult.id || "").trim();
              if (!auctionId) continue;
              itemsEmbeddedByAuctionId.set(auctionId, {
                itemsTotalKk: Number(itemsResult.totalKk || 0),
                ...(Number(itemsResult.goldKk || 0) > 0 ? { itemsGoldKk: Number(itemsResult.goldKk || 0) } : {}),
                itemsMatches: (itemsResult.matches || []).map(match => ({
                  foundName: String(match.foundName || ""),
                  tier: Number(match.tier || 0),
                  amount: Number(match.amount || 0),
                  totalKk: Number(match.totalKk || 0),
                })),
                itemsCheckedAtMs: itemsCompletedAtMs,
              });
            }

            if (itemsResponse.stoppedManually) {
              // Encerramento manual DURANTE a etapa de itens: as Quests já
              // estavam completas — a lista NÃO vira parcial por isso; só os
              // personagens analisados carregam valores de itens.
              itemsStepNotice = "A etapa de itens foi encerrada manualmente: "
                + `${itemsSummary.analyzedCount} de ${itemsStepAuctions.length} personagem(ns) tiveram os itens analisados. `
                + "Os demais ficam sem valor de itens nesta consulta.";
            }
          }
        }
      }

      const finalAuctionsWithQuestDetails = finalAuctions.map(auction => {
        const merged = mergeAuctionWithQuestDetails(auction, nextDetailsCache[getAuctionKey(auction)]);
        // Valores de itens EMBUTIDOS no personagem: seguem para a tabela
        // local, o cache local e a publicação da lista oficial (o spread de
        // normalizeOfficialCharacter preserva os campos items*).
        const embeddedItems = itemsEmbeddedByAuctionId.get(String(auction.id || "").trim());
        return embeddedItems ? { ...merged, ...embeddedItems } : merged;
      });
      const finalResult: BazaarFetchResult = {
        ...response,
        total: finalAuctionsWithQuestDetails.length,
        auctions: finalAuctionsWithQuestDetails,
      };

      // Etapa 4: somente agora a tabela recebe o resultado final.
      setResult(finalResult);
      saveBazarCache(finalResult);
      const summary: BazarLastSummary = {
        completedAtMs: Date.now(),
        durationMs: Date.now() - startedAt,
        approvedCount: finalAuctionsWithQuestDetails.length,
        isPartialRun,
        stoppedManually: stoppedManuallyRun,
        failedCharacters: detailsStats?.failedCharacterList ?? [],
        filteredCount: apiFilteredAuctions.length,
        pagesScanned: response.pagesScanned ?? 0,
        stoppedEarly: response.stoppedEarly === true,
        ...(detailsStats || {}),
      };
      setLastSummary(summary);
      saveBazarLastSummary(summary);

      // Etapa 5: publicação + limpeza dos interesses. Só chega aqui quando a
      // consulta terminou 100%: lista, metadados e `bazaarInterests` são
      // atualizados num único commit (ver publishOfficialBazaarList).
      if (isBossUser) {
        // ── Proteção da lista oficial ─────────────────────────────────────
        // Consulta completa publica direto, como sempre. Consulta PARCIAL
        // exige confirmação explícita do Boss: a lista local já está na tela,
        // e a oficial permanece intacta se ele recusar. Assim nunca trocamos
        // uma lista completa por uma menor sem que alguém decida isso.
        let mayPublish = true;

        // ── LISTA VAZIA APÓS ENCERRAMENTO MANUAL ──────────────────────────
        // Nenhum personagem sobreviveu aos filtros/análise. Publicar isso
        // apagaria uma lista oficial válida e a trocaria por nada. Avisamos e
        // NÃO publicamos — o resultado (vazio) continua visível só aqui.
        if (finalAuctionsWithQuestDetails.length === 0) {
          mayPublish = false;
          const motivo = stoppedManuallyRun
            ? "A consulta foi encerrada antes que algum personagem fosse analisado com sucesso."
            : "Nenhum personagem passou pelos filtros desta consulta.";
          setError(
            `${motivo} A lista oficial atual`
            + (typeof officialMetadata?.totalCharacters === "number"
              ? ` (${officialMetadata.totalCharacters} personagens)`
              : "")
            + " foi preservada e nada foi publicado.",
          );
        } else if (isPartialRun) {
          mayPublish = window.confirm(
            `${partialSummary}\n\n`
            + `Publicar assim mesmo substituirá a lista oficial (${officialMetadata?.totalCharacters ?? "?"} personagens) `
            + `por esta lista parcial de ${finalAuctionsWithQuestDetails.length}.\n\n`
            + `• OK  = publicar como PARCIAL (fica marcada como incompleta)\n`
            + `• Cancelar = manter a lista oficial atual e ver esta apenas aqui\n\n`
            + `Recomendado: Cancelar e refazer a consulta mais tarde.`,
          );
        }

        if (!mayPublish) {
          // Lista oficial preservada; o resultado parcial segue visível só localmente.
          setPartialNotice(prev => (prev ? { ...prev, published: false } : prev));
        } else {
          const published = await publishOfficialBazaarList({
            characters: finalAuctionsWithQuestDetails,
            durationMs: summary.durationMs,
            generatedByUid: currentUser?.uid || "",
            generatedByName: userProfile?.nome || "Boss",
            filters: getOfficialFiltersSnapshot(activeFilters),
            partial: isPartialRun,
            loadedPageCount,
            totalPages: totalPagesCount,
            failedPageNumbers: failedPages,
            // Vai junto da lista oficial, no MESMO commit — sem consulta extra.
            failedCharacters: detailsStats?.failedCount ?? 0,
            failedCharacterList: detailsStats?.failedCharacterList ?? [],
            // Etapa de itens desta MESMA consulta: os characters acima já
            // carregam os campos items* — o carimbo segue nos metadados no
            // MESMO commit (semântica do publishBazaarItemsValues, sem
            // transação extra). 0 = etapa não rodou (campo omitido).
            itemsValuesUpdatedAtMs: itemsStepCheckedAtMs,
          });
          if (published) {
            setOfficialMetadata(published.metadata);
            // ATUALIZAR VALORES: lista nova publicada → o overlay local de
            // valores da versão anterior perde o sentido e é descartado.
            clearBazaarValueOverlay();
            setValueRefreshedAtMs(0);
            // Etapa 6: a publicação ROTACIONA os interesses no MESMO commit —
            // leilões que continuam na lista nova preservam os interessados
            // (uid + id estável do leilão); os demais morrem com a versão
            // anterior. A UI exibe exatamente o que foi gravado.
            setBazaarInterests(published.interests);
            setBazaarInterestsLoaded(true);
            // Alertas de encerramento seguem os interesses preservados da
            // versão nova (a versão nova zera o registro de alertas enviados
            // deste dispositivo).
            syncBazaarEndingAlerts({
              characters: finalAuctionsWithQuestDetails,
              interestsByAuctionId: published.interests,
              currentUserUid: currentUser?.uid || "",
              bazaarVersion: published.metadata.version,
            });
            consultationSucceeded = !isPartialRun;
            if (isPartialRun) setPartialNotice(prev => (prev ? { ...prev, published: true } : prev));
          }
        }
      }
      // Aviso NÃO BLOQUEANTE da etapa de itens (falha ou encerramento manual
      // durante a análise de itens): a consulta de Quests está íntegra e a
      // publicação seguiu o fluxo normal — o aviso apenas explica por que os
      // valores de itens podem estar ausentes/incompletos nesta consulta.
      if (itemsStepNotice) setError(itemsStepNotice);
    } catch (err: any) {
      setError(err?.message || "Erro ao consultar o Bazaar.");
    } finally {
      if (ipcRenderer) {
        await closeRubinotBrowserFromRenderer("consulta-bazar-finalizada");
      }
      setIsLoading(false);
      setIsCheckingDetails(false);
      setCheckingDetailsCount(0);
      setQueryStatus("");
      setQueryProgress(null);
      setQueryStartMs(null);
      // Botão "Concluir agora" volta ao estado inicial junto com o quadro de
      // progresso, que some quando `isLoading`/`isCheckingDetails` zeram.
      setIsStopConfirmOpen(false);
      setStopRequested(false);
      if (consultationSucceeded && autoBazaarNotificationInFlightRef.current) {
        window.dispatchEvent(new CustomEvent("auto-bazaar-success", { detail: { notificationId: autoBazaarNotificationInFlightRef.current } }));
      }
      // ── AUTO-BAZAAR: encadeamento Quests → Itens ELIMINADO ──────────────
      // A consulta de ITENS agora é uma ETAPA da própria consulta de Quests
      // (manual E automática): os itens dos personagens aprovados já foram
      // analisados, precificados, salvos localmente e publicados JUNTO da
      // lista oficial. Disparar aqui a segunda consulta da guia Itens
      // repetiria os MESMOS personagens (navegador + fetches + publicação
      // duplicados) — exatamente a redundância que a integração elimina.
      autoBazaarNotificationInFlightRef.current = null;
    }
  }

  useEffect(() => {
    function handleAutoBazaarRun(event: Event) {
      if (!isBossUser || !isElectron || isLoading || isCheckingDetails || isItemsQueryRunning) return;
      const notificationId = (event as CustomEvent).detail?.notificationId;
      if (!notificationId) return;
      autoBazaarNotificationInFlightRef.current = String(notificationId);
      // Itens: já fazem parte da PRÓPRIA consulta de Quests (etapa interna
      // do handleFetchBazaar) — o antigo encadeamento Quests → Itens do
      // Auto-Bazaar foi eliminado por redundante.
      // ── "ENCERRA ATÉ": EXATAMENTE A CONFIGURAÇÃO DO MODAL ───────────────
      // Nenhuma sobrescrita: a consulta automática usa o MESMO caminho de um
      // clique manual em "Consultar" (getCurrentConsultationFilters →
      // resolveEffectiveEndUntil). Modo automático → "hoje + N dias às
      // HH:MM" com os DIAS e o HORÁRIO configurados no modal "Filtros da
      // Consulta" (data recalculada neste instante, nunca congelada); modo
      // manual → a data/hora fixa escolhida pelo usuário. O antigo horário
      // fixo 11:00 do Auto-Bazaar foi eliminado.
      handleFetchBazaar({
        // Consulta iniciada automaticamente: a pré-validação de disponibilidade
        // aguarda o servidor ficar pronto (recarga a cada 1 min) em vez de
        // abortar — nenhuma ação manual é necessária.
        autoRun: true,
      });
    }
    window.addEventListener("auto-bazaar-run-request", handleAutoBazaarRun);
    return () => window.removeEventListener("auto-bazaar-run-request", handleAutoBazaarRun);
  }, [isBossUser, isElectron, isLoading, isCheckingDetails, isItemsQueryRunning, serverSelectionMode, selectedServers, vocationLevels, maxValue, soulwarFilter, sanguineFilter, cryptFilter, endUntil, timezoneOffsetMinutes, endUntilMode, endUntilAutoTime, endUntilAutoDays]);

  function updateTableFilters(patch: Partial<BazaarTableFilters>) {
    setTableFilters(prev => ({ ...prev, ...patch }));
  }

  function closeInlinePurchase() {
    setInlinePurchase(null);
  }

  function openInlinePurchase(auctionKey: string) {
    // O fallback de leitura cobre o primeiro clique que ocorrer antes de o
    // efeito de hidratação do usuário ter sido executado. A conta herdada da
    // última compra chega ao formulário compartilhado como pré-preenchida
    // (aviso "última usada — confira", mesma apresentação de sempre).
    const persistedAccount = lastBazaarPurchaseAccount || readBazaarLastPurchaseAccount(currentUser?.uid);
    setInlinePurchase({ auctionKey, initialAccount: persistedAccount });
  }

  function rememberBazaarPurchaseAccount(account: string) {
    const normalized = String(account || "").trim();
    if (!normalized) return;
    setLastBazaarPurchaseAccount(normalized);
    saveBazaarLastPurchaseAccount(currentUser?.uid, normalized);
  }

  function resetTableFilters() {
    setTableFilters(defaultBazarTableFilters());
  }

  /**
   * Aplica a antecedência vinda do controle "Notificar" (compartilhado com a
   * guia Itens — BazaarNotifySettingsControl). A persistência continua a
   * MESMA: o estado entra no efeito de filtros acima, que grava o objeto no
   * localStorage e avisa o agendador local. 0 = desativado (nenhum alerta).
   */
  function handleApplyNotifyMinutes(value: number) {
    const safe = clampBazarNotifyMinutes(value);
    setNotifyBeforeMinutes(safe);
    // O espelho no Firestore (userNotificationPrefs) continua sendo
    // atualizado como antes — o sincronizador lê o localStorage já
    // persistido pelo efeito de filtros.
    if (currentUser?.uid) {
      window.setTimeout(() => { void syncNotificationPrefsToCloud(currentUser!.uid); }, 0);
    }
  }

  // ── CLIQUE DIREITO no botão "Abrir" → COPIA a URL do personagem ──────────
  // Nunca abre o link nem exibe o menu de contexto; feedback discreto no
  // próprio botão ("Copiado!"/"Falhou" por 1,5s — mesmo padrão dos botões de
  // copiar do app). O estado de "Aberto/Último Aberto" não muda.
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

  function markBazaarLinkOpened(auctionKey: string) {
    if (!auctionKey) return;
    setOpenedLinksState(prev => {
      const next = {
        opened: { ...prev.opened, [auctionKey]: Date.now() },
        lastOpenedAuctionId: auctionKey,
      };
      saveBazaarOpenedLinksState(currentUser?.uid, next);
      return next;
    });
  }

  function getBazaarLinkState(auctionKey: string): "open" | "opened" | "last" {
    if (!auctionKey) return "open";
    if (openedLinksState.lastOpenedAuctionId === auctionKey) return "last";
    return openedLinksState.opened[auctionKey] ? "opened" : "open";
  }

  // ── Histórico do "Ver" (Detalhes/itens) — ESPELHO do mecanismo do Link ────
  // Mesmas funções de leitura/gravação/estado (reutilizadas com prefixo
  // próprio), mesma máquina "open|opened|last". Local por usuário.
  function markBazaarDetailViewed(auctionKey: string) {
    if (!auctionKey) return;
    setViewedDetailsState(prev => {
      const next = {
        opened: { ...prev.opened, [auctionKey]: Date.now() },
        lastOpenedAuctionId: auctionKey,
      };
      saveBazaarOpenedLinksState(currentUser?.uid, next, BAZAR_VIEWED_DETAILS_KEY_PREFIX);
      return next;
    });
  }

  function getBazaarDetailViewState(auctionKey: string): "open" | "opened" | "last" {
    if (!auctionKey) return "open";
    if (viewedDetailsState.lastOpenedAuctionId === auctionKey) return "last";
    return viewedDetailsState.opened[auctionKey] ? "opened" : "open";
  }

  function openAuctionLink(auction: BazaarAuction) {
    const auctionKey = getAuctionKey(auction);
    markBazaarLinkOpened(auctionKey);
    openExternal(auction.url);
  }

  function setBidDraft(auctionKey: string, raw: string) {
    if (!auctionKey) return;
    const digits = sanitizeBidInput(raw);
    setBidDrafts(prev => {
      if ((prev[auctionKey] || "") === digits) return prev;
      const next = { ...prev };
      if (digits) next[auctionKey] = digits;
      else delete next[auctionKey];
      return next;
    });
  }

  // ── BID PADRÃO: handlers do quadro "Última consulta" ──────────────────────
  /** Marca/desmarca a caixa; o valor digitado é validado e persistido junto. */
  function toggleDefaultBid(nextEnabled: boolean) {
    const next = { enabled: nextEnabled, amount: parseBidAmount(defaultBidDraft) };
    saveBazaarDefaultBid(next);
    setDefaultBid(next);
  }

  /** Digitação do valor: apenas dígitos (mesma sanitização da linha). */
  function changeDefaultBidDraft(raw: string) {
    const digits = sanitizeBidInput(raw);
    setDefaultBidDraft(digits);
    setDefaultBid(prev => {
      const next = { enabled: prev.enabled, amount: parseBidAmount(digits) };
      saveBazaarDefaultBid(next);
      return next;
    });
  }

  /**
   * Abre a página oficial de lance do personagem com o valor já na URL.
   * Prioridade (resolveBazaarBid): valor INDIVIDUAL da linha, se preenchido
   * com valor válido; campo individual vazio cai para o Bid Padrão ativo
   * (fallback); sem valor válido, nada é aberto. O campo individual nunca é
   * bloqueado ou sobrescrito pelo padrão. Nenhum lance é executado aqui: o
   * usuário confirma no próprio site.
   */
  function openAuctionBidPage(auction: BazaarAuction) {
    const auctionKey = getAuctionKey(auction);
    const resolution = resolveBazaarBid(bidDrafts[auctionKey] || "", defaultBid);
    if (resolution.amount === null) return;
    const bidUrl = buildBazaarBidUrl(auction.url, auction.id, String(resolution.amount));
    if (!bidUrl) return;
    markBazaarLinkOpened(auctionKey);
    openExternal(bidUrl);
  }


  const hasActiveTableFilters = !!(
    tableFilters.name.trim() ||
    tableFilters.vocations.length > 0 ||
    tableFilters.servers.length > 0 ||
    tableFilters.levelValue !== null ||
    tableFilters.bidValue !== null ||
    !!tableFilters.endUntil ||
    tableFilters.onlyMyInterests ||
    tableFilters.swStates.length > 0 ||
    tableFilters.sgStates.length > 0 ||
    tableFilters.cryptStates.length > 0
  );

  const activeProcessed = queryProgress?.processed || 0;
  const activeTotal = queryProgress?.total || 0;
  const activePercent = activeTotal > 0 ? Math.min(100, Math.max(0, queryProgress?.percent ?? Math.round((activeProcessed / activeTotal) * 100))) : 0;

  // Quando há lista oficial, o quadro reflete os METADADOS publicados — é o
  // que todos os usuários recebem. Antes só 3 campos eram repassados aqui, e
  // as estatísticas da análise ficavam visíveis apenas para quem rodou a
  // consulta (via `lastSummary`, que é local). Agora `failedCharacters` vem do
  // Firestore, então a contagem de falhas aparece para todo mundo.
  const displayedLastSummary: BazarLastSummary | null = officialMetadata
    ? {
      completedAtMs: officialMetadata.generatedAtMs,
      durationMs: officialMetadata.durationMs,
      approvedCount: officialMetadata.totalCharacters,
      failedCount: officialMetadata.failedCharacters ?? 0,
      failedCharacters: officialMetadata.failedCharacterList ?? [],
      // Demais estatísticas seguem sendo locais (só de quem consultou).
      ...(lastSummary && lastSummary.completedAtMs === officialMetadata.generatedAtMs
        ? {
          primaryBrowser: lastSummary.primaryBrowser,
          retryBrowser: lastSummary.retryBrowser,
          retryStats: lastSummary.retryStats,
          totalRequested: lastSummary.totalRequested,
          recoveredCount: lastSummary.recoveredCount,
          filteredCount: lastSummary.filteredCount,
          pagesScanned: lastSummary.pagesScanned,
          stoppedEarly: lastSummary.stoppedEarly,
          stoppedManually: lastSummary.stoppedManually,
        }
        : {}),
    }
    : lastSummary;

  function SortHeader({ label, column }: { label: string; column: SortKey; align?: "left" | "center" | "right" }) {
    return (
      <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle cursor-pointer select-none`} onClick={() => toggleSort(column)}>
        <span className="inline-flex w-full items-center justify-center gap-1 leading-none">
          {label}
          <ArrowDownUp size={10} className={sortKey === column ? "text-amber-400" : "text-slate-600"} />
        </span>
      </th>
    );
  }

  return (
    <div className="h-full w-full overflow-hidden relative bg-cover bg-center" style={{ backgroundImage: `url(${bazarBgUrl})` }}>
      <div className="absolute inset-0 bg-[var(--th-n-panel)]/85 pointer-events-none" />
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[12%] left-[10%] w-[35%] h-[35%] rounded-full bg-amber-500/5 blur-[100px]" />
        <div className="absolute bottom-[10%] right-[12%] w-[35%] h-[35%] rounded-full bg-red-500/5 blur-[100px]" />
      </div>

      <div className="relative z-10 h-full flex flex-col p-1.5 gap-1.5">
        {/* ── LINHA DO CABEÇALHO ──────────────────────────────────────────
            Título centralizado no quadro; controles FORA do quadro, na MESMA
            linha: seletor de painéis no canto superior ESQUERDO e ações do
            painel ativo no canto superior DIREITO. */}

        {/* ── AÇÕES DO PAINEL (canto superior direito, fora do quadro do
            título — espelho do seletor à esquerda, na MESMA linha do
            cabeçalho). Cada painel exibe SOMENTE os seus botões:
              • Quests: "Filtros Consulta" + "Consultar Bazaar";
              • Itens: "Consultar Bazaar" + "Lista de Itens" (injetados pelo
                BazaarItemsPanel via portal — a lógica permanece lá; sem
                "Filtros Consulta" no modo itens).
            Mesmo cartão compacto do seletor segmentado, para um padrão
            visual consistente entre os dois painéis. */}
        {isBossUser && !demoMode && (
          <>
            {/* O contêiner do portal dos botões do modo ITENS existe nos
                DOIS modos (oculto nas quests) — assim o BazaarItemsPanel,
                que agora permanece MONTADO durante a troca de guia, nunca
                perde a referência do portal. */}
            <div
              id="bazaar-items-title-actions"
              className={showItemsMode
                ? "absolute right-2 top-2 z-20 inline-flex items-center gap-1.5 rounded-xl border border-[var(--th-line)]/60 bg-[var(--th-n-base)]/90 backdrop-blur-md p-0.5 shadow-lg shadow-black/40 empty:hidden"
                : "hidden"}
            />
            {panelMode === "quests" && (
              <div className="absolute right-2 top-2 z-20 inline-flex items-center gap-1.5 rounded-xl border border-[var(--th-line)]/60 bg-[var(--th-n-base)]/90 backdrop-blur-md p-0.5 shadow-lg shadow-black/40">
                <button type="button" onClick={openSearchFiltersModal} disabled={isLoading || isCheckingDetails} className="inline-flex h-7 items-center gap-1 px-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-300 text-[10px] font-black transition-all cursor-pointer hover:bg-amber-500/20 disabled:opacity-50 disabled:cursor-not-allowed">
                  <Filter size={12} /> Filtros Consulta
                </button>
                {isElectron && (
                  <button
                    type="button"
                    onClick={requestBazaarQuery}
                    // Bloqueado também enquanto a consulta da GUIA ITENS ou
                    // do HISTÓRICO (Estatísticas) roda — nenhuma consulta
                    // nova com o navegador em uso.
                    disabled={isLoading || isOfficialSyncing || isItemsQueryRunning || isStatsQueryRunning}
                    title={isItemsQueryRunning ? "Consulta de Itens em andamento — aguarde a finalização." : isStatsQueryRunning ? "Consulta do Histórico em andamento — aguarde a finalização." : undefined}
                    className="inline-flex h-7 items-center gap-1 px-2.5 rounded-lg bg-gradient-to-r from-amber-700/80 to-amber-600/80 hover:from-amber-600 hover:to-amber-500 border border-amber-500/40 text-black text-[10px] font-black transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-amber-900/15"
                  >
                    <RefreshCw size={12} className={isLoading ? "animate-spin" : ""} />
                    {isLoading ? "Consultando..." : "Consultar Bazaar"}
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* ── NAVEGAÇÃO DO PAINEL — o título "Painel Bazaar" foi REMOVIDO;
            no lugar dele, TRÊS BOTÕES GRANDES de navegação entre as telas
            (textos exatos exigidos pela funcionalidade):
              • "Personagens para SW/SG/GB" — a tela atual de quests (intacta);
              • "Personagens com Itens" — exclusiva do Boss (gate real:
                `showItemsMode` embute a permissão e o useEffect derruba o
                modo se ela cair);
              • "Estatísticas do Bazaar" — visível a todos os usuários do
                painel (a CONSULTA do histórico é só Boss + Electron, dentro
                da própria tela).
            Alternância SEMPRE liberada, inclusive durante consultas: os
            painéis permanecem MONTADOS (ocultos via CSS) e o progresso é
            reconstruído via current-progress — nada é cancelado na troca. */}
        <div className="relative mx-auto w-full max-w-3xl flex items-stretch justify-center gap-1.5 rounded-2xl border border-amber-500/35 bg-[linear-gradient(135deg,color-mix(in_oklab,var(--th-brand)_94%,transparent),color-mix(in_oklab,var(--th-brand)_72%,transparent),color-mix(in_oklab,var(--th-brand)_94%,transparent))] backdrop-blur-md px-2 py-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.34),0_0_28px_color-mix(in_oklab,var(--color-amber-500)_10%,transparent)] min-h-[46px] transition-all duration-500">
          <div className="pointer-events-none absolute inset-0 rounded-2xl bg-[radial-gradient(circle_at_50%_0%,color-mix(in_oklab,var(--color-amber-500)_18%,transparent),transparent_55%)]" />
          <div className="pointer-events-none absolute left-1/2 top-0 h-px w-2/3 -translate-x-1/2 bg-gradient-to-r from-transparent via-amber-300/60 to-transparent" />
          <button
            type="button"
            onClick={() => setPanelMode("quests")}
            className={`relative flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.06em] transition-all cursor-pointer ${
              panelMode === "quests"
                ? "bg-amber-500/20 border border-amber-400/50 text-amber-100 shadow-[0_0_14px_color-mix(in_oklab,var(--color-amber-500)_22%,transparent)]"
                : "border border-transparent text-slate-400 hover:text-amber-300 hover:bg-amber-500/10"
            }`}
            title="Personagens do Bazaar para as quests Soul War / Sanguine / GB (The Roost of the Graveborn)"
          >
            <ShoppingBag size={15} /> Personagens para SW/SG/GB
          </button>
          {isBossUser && !demoMode && (
            <button
              type="button"
              onClick={() => setPanelMode("itens")}
              className={`relative flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.06em] transition-all cursor-pointer ${
                showItemsMode
                  ? "bg-fuchsia-500/20 border border-fuchsia-400/50 text-fuchsia-100 shadow-[0_0_14px_color-mix(in_oklab,var(--color-fuchsia-500)_22%,transparent)]"
                  : "border border-transparent text-slate-400 hover:text-fuchsia-300 hover:bg-fuchsia-500/10"
              }`}
              title="Personagens do Bazaar com itens monitorados"
            >
              <Package size={15} /> Personagens com Itens
            </button>
          )}
          {!demoMode && (
            <button
              type="button"
              onClick={() => setPanelMode("stats")}
              className={`relative flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.06em] transition-all cursor-pointer ${
                showStatsMode
                  ? "bg-sky-500/20 border border-sky-400/50 text-sky-100 shadow-[0_0_14px_color-mix(in_oklab,var(--color-sky-500)_22%,transparent)]"
                  : "border border-transparent text-slate-400 hover:text-sky-300 hover:bg-sky-500/10"
              }`}
              title="Estatísticas do histórico oficial do Bazaar (leilões finalizados com lance vencedor)"
            >
              <BarChart3 size={15} /> Estatísticas do Bazaar
            </button>
          )}
        </div>

        {/* ── CORPO DO PAINEL ─────────────────────────────────────────────
            Modo "itens" (exclusivo Boss): componente próprio, 100% local.
            Modo "stats" (Estatísticas do Bazaar): componente próprio,
            visível a todos. Modo "quests": todo o conteúdo atual, intacto.
            O modo itens NUNCA monta sem Boss — `showItemsMode` já embute o
            gate. */}
        {itemsPanelMounted && (
          // MONTADO após a primeira visita; oculto via CSS fora do modo
          // itens ("hidden"). Assim, alternar de guia DURANTE uma consulta
          // de itens não desmonta o componente: a consulta continua, o
          // progresso segue ao vivo e o navegador só fecha no final normal.
          <div className={showItemsMode ? "flex-1 min-h-0 flex flex-col" : "hidden"}>
            <BazaarItemsPanel
              isBossUser={isBossUser}
              isElectron={isElectron}
              timezoneOffsetMinutes={timezoneOffsetMinutes}
              // Botão "Link": EXATAMENTE o mesmo mecanismo do painel de quests —
              // mesmo estado compartilhado de aberturas (openedLinksState),
              // mesma marcação e mesmo openExternal. Um personagem aberto em um
              // painel aparece como "Aberto" também no outro.
              getLinkState={getBazaarLinkState}
              openLink={(auctionKey, url) => {
                markBazaarLinkOpened(auctionKey);
                openExternal(url);
              }}
              // Botão "Ver": mesmo mecanismo de histórico do Link (opened +
              // último), em registro separado — "Visto"/"Último Aberto".
              getViewState={getBazaarDetailViewState}
              markViewed={markBazaarDetailViewed}
              // Bloqueio CRUZADO das consultas: itens avisa quando roda
              // (bloqueia o Consultar das quests) e recebe se quests OU o
              // histórico (Estatísticas) roda (bloqueia o próprio
              // Consultar) — o navegador de sessão é um só.
              onRunningChange={setIsItemsQueryRunning}
              isQuestsQueryRunning={isLoading || isCheckingDetails || isStatsQueryRunning}
              // Coluna "Comprado" da guia Itens (71ª): nomes já cadastrados
              // (mesma fonte da guia Quests) + CONFIRMAÇÃO INLINE compartilhada
              // (mesmo formulário/contas/última conta usada das quests) com
              // inclusão DIRETA em Meus Personagens — o CharacterModal não
              // abre mais neste fluxo.
              personalCharacterNames={personalCharacterNameSet}
              onAddPurchasedCharacter={onAddCharacterFromBazaar}
              purchaseAccounts={availableInlineAccounts}
              getPurchaseInitialAccount={() => lastBazaarPurchaseAccount || readBazaarLastPurchaseAccount(currentUser?.uid)}
              onRememberPurchaseAccount={rememberBazaarPurchaseAccount}
              // Seção "Notificar" (antecedência + Repetir Alerta) no quadro
              // "Última Consulta" da guia Itens — MESMO controle e MESMA
              // configuração da guia de quests (persistência única, aqui).
              notifyBeforeMinutes={notifyBeforeMinutes}
              onApplyNotifyMinutes={handleApplyNotifyMinutes}
            />
          </div>
        )}
        {/* Estatísticas do Bazaar — mesmo padrão de montagem persistente:
            uma consulta do histórico em curso sobrevive à troca de guia
            (painel oculto via CSS, nunca desmontado no meio da consulta). */}
        {statsPanelMounted && (
          <div className={showStatsMode ? "flex-1 min-h-0 flex flex-col" : "hidden"}>
            <BazaarStatsPanel
              isBossUser={isBossUser}
              isElectron={isElectron}
              // Bloqueio CRUZADO: o histórico avisa quando roda (bloqueia o
              // Consultar das quests e dos itens) e recebe se qualquer uma
              // das outras consultas roda (bloqueia o próprio Consultar).
              isOtherQueryRunning={isLoading || isCheckingDetails || isItemsQueryRunning}
              onRunningChange={setIsStatsQueryRunning}
            />
          </div>
        )}
        {panelMode === "quests" && (
        <>
        {/* SELEÇÃO MÚLTIPLA (ajuste atual): barra flutuante enquanto há
            personagens acumulados por Ctrl + clique direito — contagem,
            "Copiar" (finaliza/recopia o texto completo) e "Limpar". Só na
            guia de quests (a guia Itens tem a sua própria). */}
        {auctionDescSelection.length > 0 && (
          <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-xl border border-sky-500/40 bg-slate-900/95 px-3 py-2 shadow-xl shadow-black/50 backdrop-blur-md">
            <span className="text-[10px] font-black uppercase tracking-wide text-sky-300" title="Personagens acumulados por Ctrl + clique direito, na ordem de seleção — o texto completo já está na área de transferência a cada adição.">
              Seleção: {auctionDescSelection.length} {auctionDescSelection.length === 1 ? "personagem" : "personagens"}
            </span>
            <button type="button" onClick={() => { void copyAuctionDescSelectionAll(); }} title="Copiar o texto completo da seleção (todas as descrições, na ordem, separadas por linha em branco)." className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black transition-colors cursor-pointer ${auctionDescBarCopied ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300" : "border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"}`}>
              {auctionDescBarCopied ? <><Check size={11} /> Copiado!</> : <><Copy size={11} /> Copiar</>}
            </button>
            <button type="button" onClick={() => { setAuctionDescSelection([]); setAuctionDescBarCopied(false); }} title="Limpar a seleção acumulada (não mexe na área de transferência)." className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[10px] font-black text-slate-300 transition-colors hover:bg-white/10 cursor-pointer">
              <X size={11} /> Limpar
            </button>
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 flex items-center gap-2">
            <AlertTriangle size={15} /> {error}
          </div>
        )}

        {/* Consulta parcial: âmbar (aviso), não rosa (erro) — a lista exibida
            é válida, apenas não cobre todo o Bazaar. */}
        {partialNotice && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 space-y-1">
            <div className="flex items-start gap-2">
              <AlertTriangle size={15} className="flex-shrink-0 mt-0.5 text-amber-400" />
              <div className="space-y-1 min-w-0">
                <div className="font-bold">{partialNotice.summary}</div>
                <div className="text-amber-300/80">
                  Páginas que não responderam:{" "}
                  <span className="font-mono">{formatFailedPages(partialNotice.failedPages)}</span>
                </div>
                <div className="text-amber-300/70">
                  {partialNotice.published
                    ? "Publicada como PARCIAL — a lista oficial está marcada como incompleta."
                    : "A lista oficial anterior foi preservada. Este resultado está visível apenas para você."}
                </div>
                <div className="text-amber-300/60">
                  Os personagens das páginas que falharam não foram analisados e não aparecem nesta lista.
                </div>
              </div>
            </div>
          </div>
        )}

        {visibleBazaarNotifications.length > 0 && (
          <div className="space-y-1">
            {/* ── CABEÇALHO DAS NOTIFICAÇÕES + "ABRIR TODOS" / "BIDAR TODOS" ─
                Só existe quando há ≥1 notificação de encerramento visível no
                painel (o bloco inteiro é condicional). "Abrir todos" abre o
                link de CADA personagem notificado no momento do clique, com
                dedupe por leilão, usando os MESMOS openExternal e
                markBazaarLinkOpened dos cliques individuais. */}
            <div className="flex items-center justify-end gap-1.5">
              {/* BIDAR TODOS — só com Bid Padrão ATIVO (caixa marcada + valor
                  válido). Abre a página de LANCE de cada personagem notificado
                  com o valor do Bid Padrão na URL, usando EXATAMENTE o mesmo
                  construtor do botão individual "Bid" (buildBazaarBidUrl) e o
                  mesmo registro de abertura. Dedupe por leilão. Nenhum lance é
                  executado: o usuário confirma no site, como no Bid normal. */}
              {defaultBidActive && (
                <button
                  type="button"
                  onClick={() => {
                    const amount = String(defaultBid.amount ?? "");
                    const seen = new Set<string>();
                    visibleBazaarNotifications.forEach(item => {
                      const dedupeKey = item.auctionId || item.url || "";
                      if (!dedupeKey || seen.has(dedupeKey)) return;
                      seen.add(dedupeKey);
                      // MESMA estrutura de link do Bid individual: extrai o ID
                      // do leilão da URL/auctionId e monta .../bid?amount=N.
                      const bidUrl = buildBazaarBidUrl(item.url, item.auctionId, amount);
                      if (!bidUrl) return;
                      if (item.auctionId) markBazaarLinkOpened(item.auctionId);
                      openExternal(bidUrl);
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black text-emerald-200 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                  title={`Abrir a página de lance de cada personagem notificado com o Bid Padrão (${defaultBid.amount})`}
                >
                  <Coins size={10} /> Bidar todos
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const seen = new Set<string>();
                  visibleBazaarNotifications.forEach(item => {
                    const dedupeKey = item.auctionId || item.url || "";
                    if (!dedupeKey || seen.has(dedupeKey)) return;
                    seen.add(dedupeKey);
                    if (!item.url) return;
                    if (item.auctionId) markBazaarLinkOpened(item.auctionId);
                    openExternal(item.url);
                  });
                }}
                className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-black text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer"
                title={`Abrir o link de cada personagem notificado (${visibleBazaarNotifications.length} notificaç${visibleBazaarNotifications.length === 1 ? "ão" : "ões"})`}
              >
                <ExternalLink size={10} /> Abrir todos
              </button>
            </div>
            {visibleBazaarNotifications.map(notification => {
              // Status de abertura do link — MESMO controle da lista de
              // personagens (openedLinksState/getBazaarLinkState). Clicar
              // novamente atualiza o registro de última abertura.
              const notifAuctionKey = notification.auctionId || "";
              const notifLinkState = getBazaarLinkState(notifAuctionKey);
              const notifOpenedAtMs = notifAuctionKey ? openedLinksState.opened[notifAuctionKey] : undefined;
              const notifOpenedLabel = notifOpenedAtMs
                ? `Última abertura: ${new Date(notifOpenedAtMs).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
                : "Link já aberto neste dispositivo";
              // ── ENRIQUECIMENTO COM OS DADOS DA TABELA ─────────────────────
              // Cruza a notificação com a linha correspondente da última
              // consulta (result.auctions, já em memória — zero Firestore) e
              // reutiliza EXATAMENTE os mesmos derivados da tabela: contagem
              // da vocação no servidor (getVocationCountForAuction) e
              // prioridades (priorityVocationsByServer / userPriority).
              const notifAuction = notifAuctionKey
                ? (result?.auctions || []).find(a => getAuctionKey(a) === notifAuctionKey)
                : undefined;
              const notifVocCode = notifAuction ? getAuctionVocationCode(notifAuction.vocation) : null;
              const notifVocCount = notifAuction ? getVocationCountForAuction(notifAuction.server, notifVocCode) : 0;
              const notifServerPriority = notifAuction && notifVocCode ? priorityVocationsByServer.get(notifAuction.server) : undefined;
              const notifIsMaxPriority = !!notifVocCode && !!notifServerPriority?.max.has(notifVocCode);
              const notifIsPriority = !!notifVocCode && !!notifServerPriority?.normal.has(notifVocCode);
              const notifIsUserPriority = !!notifAuction
                && userPriority.highlightedServers.has(serverKey(notifAuction.server))
                && !!notifVocCode
                && !!userPriority.priorityVocationsByServer.get(serverKey(notifAuction.server))?.has(notifVocCode);
              return (
                <button
                  key={notification.id}
                  type="button"
                  onClick={() => {
                    if (notifAuctionKey) markBazaarLinkOpened(notifAuctionKey);
                    openExternal(notification.url || "");
                  }}
                  onContextMenu={event => handleAuctionLinkContextMenu(event, `notif_${notification.id}`, notification.url || "")}
                  className="w-full rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-left text-[11px] leading-tight text-amber-200 flex items-center justify-between gap-2 hover:bg-amber-500/20 transition-colors cursor-pointer"
                  title={`${notifLinkState === "open" ? "Abrir personagem no Bazaar" : notifOpenedLabel}. Clique direito: copiar a URL do personagem (não abre).`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <AlertTriangle size={12} className="flex-shrink-0" />
                    <strong className="truncate">{notification.title}</strong>
                    <span className="truncate text-amber-200/80">{notification.body}</span>
                    {/* Complementos da TABELA na MESMA linha (altura intacta):
                        pílula "VOC xN" + selo de prioridade quando houver. */}
                    {notifAuction && notifVocCode && (
                      <span
                        className={`inline-flex items-baseline gap-[1px] rounded-md border px-1 py-0.5 text-[9px] font-black tabular-nums leading-none flex-shrink-0 ${notifVocCount === 0 ? "bg-white/[0.03] border-white/10 text-slate-500" : getVocationCountClass(notifAuction.vocation)}`}
                        title={`${notifVocCount} ${getVocationAbbreviation(notifAuction.vocation)} em ${notifAuction.server} com os filtros atuais do Resumo de Amigos`}
                      >
                        {getVocationAbbreviation(notifAuction.vocation)}&nbsp;x{notifVocCount}
                      </span>
                    )}
                    {/* Selos de prioridade — MESMAS classes/paleta da tabela,
                        compactados a 16px inline para caber na altura atual
                        da linha (o .bazaar-badge padrão tem 20px). */}
                    {notifIsMaxPriority && (
                      <span aria-label="Prioridade Máxima" title="Prioridade Máxima — nenhum personagem desta vocação neste servidor" className="bazaar-badge bazaar-badge-max flex-shrink-0" style={{ width: 16, height: 16 }}><Flame size={10} strokeWidth={2.5} /></span>
                    )}
                    {notifIsPriority && (
                      <span aria-label="Prioridade" title="Prioridade — menor quantidade desta vocação neste servidor" className="bazaar-badge bazaar-badge-priority flex-shrink-0" style={{ width: 16, height: 16 }}><Star size={9} strokeWidth={2.5} /></span>
                    )}
                    {notifIsUserPriority && (
                      <span aria-label="Prioridade para você" title="Prioridade para você — você não possui personagem neste servidor" className="bazaar-badge bazaar-badge-you flex-shrink-0" style={{ width: 16, height: 16 }}><Star size={9} strokeWidth={2.5} /></span>
                    )}
                  </span>
                  <span className="inline-flex flex-shrink-0 items-center gap-1">
                    {notifLinkState !== "open" && (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 text-[8px] font-black uppercase tracking-wide ${
                          notifLinkState === "last"
                            ? "border-amber-400/45 bg-amber-500/15 text-amber-200"
                            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        }`}
                        title={notifOpenedLabel}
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

        <div className="rounded-lg border border-[var(--th-line)]/60 bg-[var(--th-n-base)]/85 px-2.5 py-1 text-[11px] text-slate-400">
          <div className="flex flex-col gap-0.5 lg:flex-row lg:items-start lg:justify-between lg:gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              {/* LINHA 1 — título INLINE com as informações da consulta: o
                  título deixa de ocupar uma linha própria e vira o primeiro
                  item da linha de infos (mesmos dados, menos altura). As
                  informações principais vêm primeiro; as secundárias
                  continuam na mesma corrente com quebra automática. */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] leading-tight">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-black text-amber-300 uppercase tracking-wide">
                  <Sparkles size={12} /> Última consulta
                </div>
                {displayedLastSummary ? (
                  <>
                    <span>Concluída: <span className="font-mono text-slate-200">{formatDateTimeWithOffset(displayedLastSummary.completedAtMs, timezoneOffsetMinutes)}</span></span>
                    {isBossUser && <span>Duração: <span className="font-mono text-slate-200">{formatDuration(displayedLastSummary.durationMs)}</span></span>}
                    <span>Personagens: <span className="font-mono text-slate-200">{displayedLastSummary.approvedCount}</span></span>

                    {/* Selo de encerramento manual: deixa explícito que esta
                        lista não é o resultado de uma varredura completa. */}
                    {displayedLastSummary.stoppedManually && (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border border-amber-500/40 bg-amber-500/10 font-bold text-amber-300"
                        title="A consulta foi encerrada manualmente pelo botão 'Concluir agora'. Apenas os personagens já analisados até aquele momento entraram na lista."
                      >
                        <FlagTriangleRight size={10} /> Encerrada manualmente
                      </span>
                    )}

                    {/* Falhas da análise individual. Vem dos METADADOS oficiais,
                        então aparece para todos os usuários — não só para quem
                        executou a consulta. Exibido mesmo quando é 0. */}
                    {typeof displayedLastSummary.failedCount === "number" && (() => {
                      const failedTotal = displayedLastSummary.failedCount || 0;
                      const failedLinks = displayedLastSummary.failedCharacters || [];
                      const canOpen = failedTotal > 0 && failedLinks.length > 0;
                      return (
                        <span className="relative inline-flex">
                          <button
                            type="button"
                            disabled={!canOpen}
                            onClick={() => canOpen && setIsFailuresOpen(open => !open)}
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                              failedTotal > 0
                                ? `border border-rose-500/40 bg-rose-500/10 font-bold text-rose-300 ${canOpen ? "hover:bg-rose-500/20 cursor-pointer" : "cursor-default"}`
                                : "cursor-default"
                            }`}
                            title={canOpen
                              ? "Ver os links dos personagens que falharam"
                              : "Personagens que não puderam ser analisados e não entraram na lista."}
                          >
                            {failedTotal > 0 && <AlertTriangle size={10} />}
                            Falhas:{" "}
                            <span className={failedTotal > 0 ? "font-mono" : "font-mono text-emerald-400"}>
                              {failedTotal} {failedTotal === 1 ? "personagem" : "personagens"}
                            </span>
                            {canOpen && <ChevronDown size={9} className={`transition-transform ${isFailuresOpen ? "rotate-180" : ""}`} />}
                          </button>

                          {/* Lista dos leilões que falharam. Os dados já vieram
                              com os metadados — nenhuma consulta adicional. */}
                          {canOpen && isFailuresOpen && (
                            <>
                              <button
                                type="button"
                                aria-label="Fechar"
                                className="fixed inset-0 z-[60] cursor-default"
                                onClick={() => setIsFailuresOpen(false)}
                              />
                              <div className="absolute left-0 top-full z-[61] mt-1 w-[280px] rounded-lg border border-[var(--th-line)]/60 bg-[var(--th-bg-raised)] shadow-2xl shadow-black/60">
                                <div className="flex items-center justify-between gap-2 border-b border-[var(--th-line)]/40 px-2.5 py-1.5">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-300">
                                    {failedTotal} {failedTotal === 1 ? "falha" : "falhas"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setIsFailuresOpen(false)}
                                    className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                                  >
                                    <X size={11} />
                                  </button>
                                </div>
                                <div className="max-h-[220px] overflow-y-auto custom-scrollbar py-1">
                                  {failedLinks.map((entry, index) => (
                                    <button
                                      key={entry.id || entry.url || index}
                                      type="button"
                                      onClick={() => openExternal(entry.url)}
                                      className="flex w-full items-center gap-1.5 px-2.5 py-1 text-left hover:bg-white/5 transition-colors cursor-pointer"
                                      title={entry.url}
                                    >
                                      <span className="w-4 flex-shrink-0 text-right font-mono text-[9px] text-slate-600">{index + 1}</span>
                                      <span className="min-w-0 flex-1 truncate text-[10px] text-slate-200">{entry.name || entry.id || entry.url}</span>
                                      <ExternalLink size={10} className="flex-shrink-0 text-slate-500" />
                                    </button>
                                  ))}
                                </div>
                                {failedTotal > failedLinks.length && (
                                  <div className="border-t border-[var(--th-line)]/40 px-2.5 py-1 text-[9px] text-slate-500">
                                    Exibindo {failedLinks.length} de {failedTotal}.
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                        </span>
                      );
                    })()}

                    {/* Listagem inicial: quantos passaram nos filtros e quantas
                        páginas foram realmente lidas. O selo "parada antecipada"
                        indica que o limite de encerramento evitou baixar o resto. */}
                    {isBossUser && typeof displayedLastSummary.filteredCount === "number" && (
                      <span title="Personagens que passaram nos filtros da listagem">
                        Filtrados: <span className="font-mono text-slate-200">{displayedLastSummary.filteredCount}</span>
                      </span>
                    )}
                    {isBossUser && !!displayedLastSummary.pagesScanned && (
                      <span title="Páginas da listagem efetivamente percorridas">
                        Páginas: <span className="font-mono text-slate-200">{displayedLastSummary.pagesScanned}</span>
                      </span>
                    )}
                    {isBossUser && displayedLastSummary.stoppedEarly && (
                      <span
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-bold text-emerald-300"
                        title="A leitura parou ao encontrar leilões que encerram depois do limite configurado — as páginas seguintes foram dispensadas."
                      >
                        <Sparkles size={10} /> parada antecipada
                      </span>
                    )}

                    {/* Resultado da análise individual: navegador usado, quantos
                        foram analisados, quantos o retry recuperou e as falhas
                        finais. Só aparece quando a análise chegou a rodar. */}
                    {isBossUser && typeof displayedLastSummary.totalRequested === "number" && displayedLastSummary.totalRequested > 0 && (
                      <>
                        <span title="Personagens analisados individualmente com sucesso">
                          Analisados:{" "}
                          <span className={`font-mono ${(displayedLastSummary.failedCount || 0) > 0 ? "text-amber-300" : "text-emerald-400"}`}>
                            {displayedLastSummary.analyzedCount ?? 0}/{displayedLastSummary.totalRequested}
                          </span>
                        </span>

                        {!!displayedLastSummary.primaryBrowser && (
                          <span title="Navegador usado na consulta principal">
                            Navegador: <span className="font-mono text-sky-300">{browserLabel(displayedLastSummary.primaryBrowser)}</span>
                          </span>
                        )}

                        {/* Cadeia de retries: cada navegador com quantos
                            personagens recuperou. Resumos antigos só têm
                            `retryBrowser`, então o formato antigo é mantido
                            como alternativa. */}
                        {(displayedLastSummary.retryStats?.length ?? 0) > 0 ? (
                          <span title="Navegadores usados nas tentativas finais e quantos personagens cada um recuperou">
                            Retry:{" "}
                            {displayedLastSummary.retryStats!.map((stat, index) => (
                              <span key={`${stat.browser}-${index}`}>
                                {index > 0 && <span className="text-slate-600"> → </span>}
                                <span className="font-mono text-violet-300">
                                  {browserLabel(stat.browser)}
                                  {(stat.attempts ?? 0) > 1 && (
                                    <span className="text-slate-500">{` ${stat.attempt}/${stat.attempts}`}</span>
                                  )}
                                </span>
                                <span className={stat.recovered > 0 ? "text-emerald-400" : "text-slate-500"}>
                                  {" "}(+{stat.recovered}/{stat.attempted})
                                </span>
                              </span>
                            ))}
                          </span>
                        ) : !!displayedLastSummary.retryBrowser && (
                          <span title="Navegador usado na tentativa final dos personagens que falharam">
                            Retry: <span className="font-mono text-violet-300">{browserLabel(displayedLastSummary.retryBrowser)}</span>
                            {(displayedLastSummary.recoveredCount || 0) > 0 && (
                              <span className="text-emerald-400"> (+{displayedLastSummary.recoveredCount} recuperados)</span>
                            )}
                          </span>
                        )}
                      </>
                    )}
                    {officialMetadata?.version && <span>Versão: <span className="font-mono text-slate-500">{officialMetadata.version}</span></span>}
                    {isBossUser && officialMetadata?.generatedByName && <span>Responsável: <span className="font-mono text-slate-200">{officialMetadata.generatedByName}</span></span>}
                    {/* Selo permanente: a lista oficial vigente foi gerada a
                        partir de uma consulta incompleta. Visível a todos. */}
                    {isBossUser && officialMetadata?.partial && (
                      <span
                        className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-bold text-amber-300"
                        title={`Lista gerada a partir de ${officialMetadata.loadedPageCount ?? "?"} de ${officialMetadata.totalPages ?? "?"} páginas.`
                          + (officialMetadata.failedPageNumbers?.length ? ` Páginas ausentes: ${formatFailedPages(officialMetadata.failedPageNumbers)}.` : "")}
                      >
                        <AlertTriangle size={10} /> PARCIAL
                        {typeof officialMetadata.loadedPageCount === "number" && typeof officialMetadata.totalPages === "number" && officialMetadata.totalPages > 0 && (
                          <span className="font-mono opacity-80">{officialMetadata.loadedPageCount}/{officialMetadata.totalPages}</span>
                        )}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-500">Nenhuma consulta oficial carregada ainda.</span>
                )}
              </div>
              {/* LINHA 2 — legenda + controle (esquerda) · status + Filtros
                  Usados (direita), numa ÚNICA linha com quebra automática:
                  duas linhas antigas viram uma no desktop; no mobile os dois
                  grupos quebram naturalmente um abaixo do outro. */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                {/* Legenda compacta dos indicadores da coluna Personagem +
                    botão Mostrar/Ocultar Legenda. O botão alterna SOMENTE os
                    efeitos visuais explicados pela legenda; o aviso de Quest
                    suspeita é permanente e segue listado mesmo com a legenda
                    oculta (o destaque dele continua ativo na tabela). */}
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[9px] leading-tight text-slate-500">
                  <button
                    type="button"
                    onClick={toggleLegendEffects}
                    aria-pressed={!showLegendEffects}
                    className={`inline-flex h-6 flex-shrink-0 items-center gap-1 rounded-md border px-2 text-[9px] font-black uppercase tracking-wide transition-colors cursor-pointer ${
                      showLegendEffects
                        ? "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                        : "border-sky-500/30 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20"
                    }`}
                    title={showLegendEffects
                      ? "Desativa os destaques visuais da legenda nos cards da tabela (cores de fundo, bordas, brilhos e selos de prioridade). O aviso de Quest suspeita permanece sempre visível."
                      : "Reativa os destaques visuais da legenda nos cards da tabela."}
                  >
                    {showLegendEffects ? <><EyeOff size={11} /> Ocultar Legenda</> : <><Eye size={11} /> Mostrar Legenda</>}
                  </button>
                  <span className="font-black uppercase tracking-wide text-slate-600">Legenda:</span>
                  {showLegendEffects && (
                    <>
                      <span className="inline-flex items-center gap-1"><span aria-label="Prioridade" title="Prioridade — menor quantidade desta vocação neste servidor" className="bazaar-badge bazaar-badge-priority"><Star size={11} strokeWidth={2.5} /></span> Prioridade</span>
                      <span className="inline-flex items-center gap-1"><span aria-label="Prioridade Máxima" title="Prioridade Máxima — nenhum personagem desta vocação neste servidor" className="bazaar-badge bazaar-badge-max"><Flame size={12} strokeWidth={2.5} /></span> Prioridade Máxima</span>
                      <span className="inline-flex items-center gap-1"><span aria-label="Prioridade para você" title="Prioridade para você — você não possui personagem neste servidor" className="bazaar-badge bazaar-badge-you"><Star size={11} strokeWidth={2.5} /></span> Prioridade p/ você</span>
                    </>
                  )}
                  <span className="inline-flex items-center gap-1"><span aria-label="Quest suspeita" title="Quest suspeita — alta chance de quest indisponível" className="bazaar-badge bazaar-badge-suspicious"><ShieldAlert size={12} strokeWidth={2.5} /></span> Quest suspeita</span>
                  {showLegendEffects ? (
                    <span className="inline-flex items-center gap-1"><span aria-label="Melhor vocação para você" title="Melhor vocação para você neste servidor" className="bazaar-badge bazaar-badge-bestvoc"><Target size={11} strokeWidth={2.5} /></span> Melhor vocação</span>
                  ) : (
                    <span className="text-slate-600" title="Os destaques de prioridade e melhor vocação estão desativados nos cards. O aviso de Quest suspeita permanece sempre ativo.">demais destaques ocultos</span>
                  )}
                </div>
                <div className="flex min-w-0 items-center gap-2 text-[11px] leading-tight">
                  <span className="truncate text-slate-400">{queryStatus || (result?.ok ? `${filteredAuctions.length}/${result.total} personagem(ns) na lista oficial` : isBossUser && isElectron ? "Defina filtros de consulta e clique em Consultar Bazaar" : "Clique em Atualizar para sincronizar a lista oficial")}</span>
                  <button type="button" onClick={() => setIsUsedFiltersOpen(true)} className="inline-flex h-6 flex-shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 text-[10px] font-black text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer">
                    Filtros Usados
                  </button>
                </div>
              </div>
            </div>

            {/* COLUNA DE AÇÕES — reorganizada em LINHAS horizontais para não
                esticar o quadro na vertical: a 1ª linha reúne os controles e
                ações de TODOS os usuários; a 2ª linha é a SEÇÃO BOSS, um grupo
                destacado só com as ações exclusivas do cargo. Os botões, cores
                e funções são exatamente os mesmos — apenas a distribuição
                mudou (empilhamento vertical → linhas com quebra automática). */}
            <div className="flex min-w-0 flex-col items-end gap-1.5">
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <select value={timezoneOffsetMinutes} onChange={event => setTimezoneOffsetMinutes(Number(event.target.value))} title={`Fuso usado para exibir e filtrar encerramento (${formatTimeZoneOffset(timezoneOffsetMinutes)})`} className="h-7 rounded-md border border-[var(--th-line)]/70 bg-black/35 px-2 text-[11px] text-white outline-none focus:border-amber-600/60">
                  {BAZAR_TIMEZONE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>

                {/* BID PADRÃO — caixa + valor inteiro. Ativo (caixa marcada E
                    valor válido), funciona como VALOR RESERVA: o botão "Bid"
                    usa este valor apenas quando o campo individual da linha
                    está vazio (o individual sempre tem prioridade); desativado,
                    cada linha usa o próprio valor digitado (comportamento
                    original). Persistido no localStorage junto das demais
                    preferências do Bazaar. */}
                <div
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--th-line)]/70 bg-black/35 px-2"
                  title="Valor de lance pré-configurado (reserva): com a caixa marcada e um valor válido, o botão Bid de uma linha usa este valor apenas quando o campo individual estiver vazio"
                >
                  <label className="inline-flex cursor-pointer items-center gap-1" title="Ativar o Bid Padrão como valor reserva (usado quando o campo individual da linha estiver vazio)">
                    <input
                      type="checkbox"
                      checked={defaultBid.enabled}
                      onChange={event => toggleDefaultBid(event.target.checked)}
                      className="h-3.5 w-3.5 cursor-pointer accent-amber-500"
                    />
                    <span className="text-[10px] leading-none text-slate-400">Bid Padrão</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={defaultBidDraft}
                    onChange={event => changeDefaultBidDraft(event.target.value)}
                    placeholder="500"
                    aria-label="Valor do Bid Padrão (apenas números inteiros)"
                    title={
                      defaultBid.enabled
                        ? defaultBidActive
                          ? `Bid Padrão ATIVO (${defaultBid.amount}) — usado pelo botão Bid quando o campo individual da linha estiver vazio`
                          : "Informe um número inteiro válido (maior que zero) para ativar o Bid Padrão"
                        : "Valor reserva usado quando a caixa Bid Padrão estiver marcada e o campo individual da linha estiver vazio (apenas números inteiros)"
                    }
                    className={`h-5 w-[58px] rounded border px-1 text-center font-mono text-[11px] font-black leading-none tabular-nums outline-none transition-colors ${
                      defaultBidActive
                        ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
                        : defaultBidDraft
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                          : "border-white/10 bg-white/5 text-slate-300 placeholder:font-bold placeholder:text-slate-600"
                    }`}
                  />
                </div>

                {/* Antecedência da notificação de encerramento (0 a 60 min;
                    0 = desativado) + "Repetir Alerta" — controle COMPARTILHADO
                    com a guia Itens (BazaarNotifySettingsControl): uma única
                    configuração para os dois canais de alerta. */}
                <BazaarNotifySettingsControl appliedMinutes={notifyBeforeMinutes} onApplyMinutes={handleApplyNotifyMinutes} />
                <button type="button" onClick={() => setHideEndedAuctions(prev => !prev)} className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[10px] font-black transition-colors cursor-pointer ${hideEndedAuctions ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20" : "border-amber-500/25 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"}`} title={hideEndedAuctions ? "Mostrar também leilões encerrados" : "Ocultar leilões encerrados"}>
                  {hideEndedAuctions ? "Ocultar encerrados" : "Exibir todos"}
                </button>
                {/* FILTRAR USUÁRIOS — abre o modal dedicado de seleção de
                    usuários (mesmo estado unificado da Visão Geral). Mesmo
                    formato dos demais botões (h-7), cor própria (violeta).
                    A função e o estado do filtro são exatamente os mesmos. */}
                <button
                  type="button"
                  onClick={() => setIsUserFilterOpen(true)}
                  className={`inline-flex h-7 items-center justify-center gap-1 rounded-md border px-2.5 text-[10px] font-black transition-colors cursor-pointer ${
                    friendsSummaryUserMode === "filter" && friendsSummarySelectedUsers.length > 0
                      ? "border-red-500/60 bg-red-900/30 text-amber-200 hover:bg-red-900/45"
                      : "border-violet-500/30 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20"
                  }`}
                  title="Selecionar quais usuários têm os personagens considerados no Bazaar e na Visão Geral"
                >
                  <Users size={12} />
                  Filtrar Usuários
                  {friendsSummaryUserMode === "filter" && friendsSummarySelectedUsers.length > 0 && (
                    <span className="rounded-full bg-amber-500 px-1.5 font-mono text-[9px] font-black leading-[14px] text-black">
                      {friendsSummarySelectedUsers.length}
                    </span>
                  )}
                </button>
                <button type="button" onClick={() => setIsFriendsSummaryOpen(true)} className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-2.5 text-[10px] font-black text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer">
                  Resumo de Amigos
                </button>
                <button type="button" onClick={() => handleSyncOfficialBazaar(true)} disabled={isOfficialSyncing} className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-cyan-500/25 bg-cyan-500/10 px-2.5 text-[10px] font-black text-cyan-300 hover:bg-cyan-500/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                  Atualizar
                </button>
              </div>

              {/* ── SEÇÃO BOSS ──────────────────────────────────────────────
                  Grupo destacado só com as ações exclusivas do cargo Boss,
                  numa ÚNICA linha horizontal (com quebra automática quando
                  faltar largura) para não esticar o quadro na vertical.
                  Botões/estados idênticos aos de antes — só a posição mudou. */}
              {isBossUser && isElectron && !demoMode && (
                <div className="flex flex-wrap items-center justify-end gap-1.5 rounded-md border border-amber-500/20 bg-amber-500/[0.04] px-1.5 py-1">
                  <span className="inline-flex items-center gap-1 pl-0.5 text-[8px] font-black uppercase tracking-widest text-amber-400/80" title="Ações exclusivas do cargo Boss">
                    <Crown size={10} /> Boss
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsAutoBidOpen(true)}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-[10px] font-black text-emerald-300 hover:bg-emerald-500/20 transition-colors cursor-pointer"
                    title="Auto Bid — lance automático nos personagens com interesse (apenas Boss no app de desktop)"
                  >
                    Auto Bid
                  </button>
                  {/* ATUALIZAR VALORES — relê SÓ a listagem do Bazaar e
                      atualiza os valores LOCALMENTE (este dispositivo); nada é
                      publicado/gravado no Firestore. Com o "Auto Remover
                      Interesse" ligado, interesses de leilões cujo novo valor
                      passou do limite são removidos numa única transação do
                      doc agregado. */}
                  <button
                    type="button"
                    onClick={() => { void handleRefreshValues(); }}
                    disabled={isValueRefreshing || isLoading || isOfficialSyncing}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 text-[10px] font-black text-sky-300 hover:bg-sky-500/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Relê a listagem do Bazaar e atualiza os valores dos leilões apenas neste dispositivo (nada é publicado para os demais usuários)"
                  >
                    {isValueRefreshing && <RefreshCw size={11} className="animate-spin" />}
                    {isValueRefreshing ? "Atualizando..." : "Atualizar Valores"}
                  </button>
                  <label
                    className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md border border-rose-500/25 bg-rose-500/10 px-2 text-[9px] font-black text-rose-300 cursor-pointer select-none"
                    title="Ao atualizar valores, remove automaticamente a SUA marcação 'Tenho Interesse' dos leilões cujo NOVO valor ficou ACIMA do limite; valor igual ou abaixo mantém. Interesses de outros usuários e o personagem na lista não são afetados"
                  >
                    <input
                      type="checkbox"
                      checked={autoRemoveInterestEnabled}
                      onChange={event => setAutoRemoveInterestEnabled(event.target.checked)}
                      className="h-3 w-3 accent-rose-400 cursor-pointer"
                    />
                    Auto Remover Interesse
                    <input
                      type="text"
                      inputMode="numeric"
                      value={autoRemoveInterestLimit}
                      onChange={event => setAutoRemoveInterestLimit(sanitizeAutoRemoveLimit(event.target.value))}
                      onClick={event => event.stopPropagation()}
                      placeholder="Limite"
                      aria-label="Limite de valor para remoção automática de interesse"
                      disabled={!autoRemoveInterestEnabled}
                      className="h-5 w-16 rounded border border-rose-500/25 bg-black/40 px-1 text-right font-mono text-[9px] font-bold text-rose-200 placeholder:text-rose-300/40 outline-none focus:border-rose-400/50 disabled:opacity-40"
                    />
                  </label>
                  {(valueRefreshStatus || valueRefreshedAtMs > 0) && (
                    <div className="max-w-[260px] text-right text-[8px] font-bold leading-tight text-sky-300/80" role="status">
                      {valueRefreshStatus || `Valores atualizados localmente às ${new Date(valueRefreshedAtMs).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.`}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto custom-scrollbar rounded-xl border border-[var(--th-line)]/70 bg-[var(--th-n-deep)]/90">
          {isLoading || isCheckingDetails ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-8 text-slate-500 gap-4">
              <div className="w-14 h-14 rounded-2xl border border-amber-500/30 bg-amber-500/10 flex items-center justify-center shadow-[0_0_28px_color-mix(in_oklab,var(--color-amber-500)_10%,transparent)]">
                <RefreshCw size={24} className="text-amber-300 animate-spin" />
              </div>
              <div className="w-full max-w-md space-y-3">
                <div className="text-sm font-black text-amber-200">{queryProgress?.message || queryStatus || "Consultando Bazaar..."}</div>
                <div className="space-y-1.5">
                  <div className="h-2 rounded-full bg-black/40 border border-white/10 overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-to-r from-amber-600 to-amber-300 transition-all duration-300" style={{ width: `${activePercent}%` }} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                    <span>{activePercent}%</span>
                    <span>{activeTotal > 0 ? `${activeProcessed} / ${activeTotal} personagem(ns)` : checkingDetailsCount > 0 ? `0 / ${checkingDetailsCount} personagem(ns)` : "Preparando..."}</span>
                  </div>
                </div>
                {/* Configuração desta consulta: modo e cadeia de retry.
                    Chega em todo evento de progresso, então fica visível desde
                    a listagem e permanece durante os retries. */}
                {!!speedModeLabel && (
                  <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px]">
                    <span className="text-slate-500">
                      Modo: <span className="font-semibold text-sky-300">{speedModeLabel}</span>
                    </span>
                    <span className="text-slate-500">
                      Retry:{" "}
                      {retrySelection.length > 0 ? (
                        <span className="font-semibold text-violet-300">
                          {retrySelection
                            .map(b => ((b.attempts ?? 1) > 1 ? `${b.label} ×${b.attempts}` : b.label))
                            .join(", ")}
                        </span>
                      ) : (
                        <span className="text-slate-600">Nenhum</span>
                      )}
                    </span>
                  </div>
                )}

                <QueryClockCards queryStartMs={queryStartMs} processed={activeProcessed} total={activeTotal} timezoneOffsetMinutes={timezoneOffsetMinutes} />

                {/* Progresso POR NAVEGADOR: taxa de falhas ao vivo de cada um
                    que já rodou, mais os que ainda faltam na cadeia de retry.
                    Sem cor fixa — usa a mesma paleta do restante do quadro. */}
                {isCheckingDetails && browserStats.length > 0 && (
                  <div className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-[10px] space-y-1">
                    {/* A chave inclui o índice: o MESMO navegador pode
                        aparecer várias vezes quando tem mais de um retry. */}
                    {browserStats.map((stat, statIndex) => (
                      <div key={`${stat.browser}-${statIndex}`} className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className={`truncate font-semibold ${stat.done ? "text-slate-400" : "text-amber-200"}`}>
                            {stat.label}
                          </span>
                          {stat.isRetry && (
                            <span className="flex-shrink-0 text-[9px] font-black uppercase text-violet-400">
                              retry{(stat.attempts ?? 0) > 1 ? ` ${stat.attempt}/${stat.attempts}` : ""}
                            </span>
                          )}
                          {!stat.done && (
                            <span className="flex-shrink-0 text-[9px] font-black uppercase text-amber-400">em curso</span>
                          )}
                        </span>
                        <span className="flex-shrink-0 font-mono">
                          {stat.analyzed === 0 ? (
                            <span className="text-slate-500">aguardando</span>
                          ) : (
                            <>
                              <span className={stat.failureRate > 0 ? "text-rose-300" : "text-emerald-400"}>
                                {stat.failureRate}% falhas
                              </span>
                              <span className="text-slate-600"> ({stat.failed}/{stat.analyzed})</span>
                            </>
                          )}
                        </span>
                      </div>
                    ))}

                    {pendingBrowsers.length > 0 && (
                      <div className="border-t border-white/10 pt-1 text-slate-500">
                        Pendentes:{" "}
                        <span className="text-slate-400">
                          {pendingBrowsers
                            .map(b => ((b.attempts ?? 0) > 1 ? `${b.label} ${b.attempt}/${b.attempts}` : b.label))
                            .join(", ")}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Falhas que irão para a segunda tentativa. Só aparece na
                    etapa de detalhes, que é a única que gera retry. Durante o
                    próprio retry o rótulo muda: ali os pendentes são os que
                    ainda não foram recuperados. Cores por token, sem valor
                    fixo, para funcionar nos 7 temas. */}
                {isCheckingDetails && (
                  <div className={`rounded-lg border px-3 py-2 text-[10px] ${
                    retryPending > 0
                      ? "border-rose-500/30 bg-rose-500/10"
                      : "border-white/10 bg-black/25"
                  }`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 uppercase tracking-wide">
                        {isRetryPass ? "Ainda com falha" : "Falhas para retry"}
                      </span>
                      <span className={`font-mono text-xs ${retryPending > 0 ? "text-rose-300" : "text-slate-400"}`}>
                        {retryPending} personagem{retryPending === 1 ? "" : "s"}
                      </span>
                    </div>
                    {retryPending > 0 && (
                      <div className="mt-1 leading-snug text-slate-500">
                        {isRetryPass
                          ? "Serão marcados como falha ao final desta etapa."
                          : "Serão reenviados ao segundo navegador ao final desta etapa."}
                      </div>
                    )}
                  </div>
                )}

                {/* ── CONCLUIR AGORA ──────────────────────────────────────
                    Encerra a consulta preservando o que já foi analisado.

                    Só existe no Electron (a consulta é exclusiva de lá) e só
                    enquanto há consulta em andamento — o quadro inteiro some
                    quando `isLoading`/`isCheckingDetails` zeram, então o botão
                    desaparece junto, sem precisar de condição extra.

                    Tom ÂMBAR, o mesmo do quadro de progresso: é uma ação
                    importante, mas não destrutiva — nada é apagado, apenas
                    encerrado mais cedo. Vermelho daria a impressão errada. */}
                {isElectron && (
                  <button
                    type="button"
                    onClick={() => setIsStopConfirmOpen(true)}
                    disabled={stopRequested}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-black text-amber-200 hover:bg-amber-500/20 hover:border-amber-400/60 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    title={stopRequested
                      ? "Encerramento já solicitado — aguardando o ponto seguro de parada."
                      : "Encerrar a consulta agora, mantendo os personagens já analisados"}
                  >
                    <FlagTriangleRight size={12} />
                    {stopRequested ? "Encerrando..." : "Concluir agora"}
                  </button>
                )}
              </div>
            </div>
          ) : !result?.ok ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-8 text-slate-500 gap-3">
              <ShoppingBag size={40} className="text-amber-700/50" />
              <div className="text-sm font-bold text-slate-400">{isBossUser && isElectron ? "Clique em Consultar Bazaar para carregar os personagens." : "Clique em Atualizar para carregar a lista oficial."}</div>
              <p className="text-xs max-w-md leading-relaxed">
                Na primeira execução, caso o Cloudflare exija verificação humana, resolva a etapa no Chromium aberto. A sessão será reaproveitada nas próximas consultas.
              </p>
            </div>
          ) : (
            <table className="w-full min-w-[950px] table-fixed border-separate border-spacing-0 text-xs">
              {/* Distribuição responsiva (abordagem original restaurada):
                  table-fixed + colgroup percentual — as 12 colunas de dados
                  redistribuem o espaço de forma dinâmica conforme a largura
                  da janela (proporções fixas, largura total aproveitada).
                  Única exceção: a coluna "#" tem largura FIXA mínima (w-9),
                  suficiente para identificadores de até 3 dígitos ("#100"),
                  sem crescer junto com a janela. Os percentuais somam 96%:
                  somados ao w-9 da "#" a tabela nunca ultrapassa o
                  min-w-[920px] e o pequeno excedente é redistribuído. */}
              <colgroup>
                <col className="w-9" />
                <col className="w-[11%]" />
                <col className="w-[5%]" />
                <col className="w-[6%]" />
                <col className="w-[6%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                {/* Valor Itens (kk) — integração com a guia Itens. */}
                <col className="w-[8%]" />
                <col className="w-[5%]" />
                <col className="w-[5%]" />
                {/* Crypt — mesma largura de SW/SG. */}
                <col className="w-[5%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
              </colgroup>
              <thead className="text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  {/* Identificação da lista gerada (#1, #2, ...) — coluna
                      mínima, sem ordenação própria (a ordem vem da lista).
                      Largura fixa w-9 definida no colgroup (única exceção à
                      distribuição percentual das demais colunas). */}
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-0.5 py-2 text-center align-middle text-[9px] leading-none text-slate-500`} title="Identificação do personagem nesta lista gerada (renumera apenas quando uma nova lista é gerada)">#</th>
                  <SortHeader label="Personagem" column="name" />
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>Comprado</th>
                  <SortHeader label="Vocação" column="vocation" />
                  <SortHeader label="Level" column="level" align="center" />
                  <SortHeader label="Servidor" column="server" />
                  <SortHeader label="Valor" column="bid" align="right" />
                  <SortHeader label="Encerra" column="auctionEndTs" />
                  {/* VALOR ITENS (KK) — total dos itens monitorados deste
                      personagem, vindo da ÚLTIMA consulta da guia Itens
                      (mesmos valores/regras — effectiveTotalKk com correção
                      manual prioritária; cruzamento pelo id do leilão).
                      Sem consulta da guia Itens para este leilão => "—". */}
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`} title="Valor total dos itens monitorados encontrados para este personagem na última consulta da guia Itens (mesmos valores e regras de cálculo/Tier da guia Itens — nenhuma consulta extra), em kk e, entre parênteses, o equivalente em RC pela cotação do servidor. Personalizações feitas no modal 'Ver' refletem aqui imediatamente. '—' = personagem sem itens na última consulta da guia Itens.">Valor Itens</th>
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>SW</th>
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>SG</th>
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`} title="The Roost of the Graveborn">GB</th>
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>Interessados</th>
                  <th className={`${STICKY_HEAD_CELL_CLASS} h-10 px-1 py-2 text-center align-middle leading-none`}>Link</th>
                </tr>
                <tr className="h-10 normal-case tracking-normal">
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-0.5 py-1.5 text-center align-middle text-[10px] text-slate-600`}>—</th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}>
                    <div className="flex w-full items-center justify-center gap-1">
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
                      <div className="flex min-w-0 flex-1 items-center justify-center [&>div]:w-full [&>div]:max-w-[112px]"><FilterInline value={tableFilters.name} onChange={value => updateTableFilters({ name: value })} placeholder="Personagem" maxWidth="100%" /></div>
                    </div>
                  </th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`}>—</th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[90px]"><FilterMulti label="Vocação" options={tableVocationOptions} selected={tableFilters.vocations} onApply={values => updateTableFilters({ vocations: values })} placeholder="Vocação" searchable /></div></th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[74px]"><FilterNumber label="Level" value={tableFilters.levelValue} operator={tableFilters.levelOperator} onChange={(value, operator) => updateTableFilters({ levelValue: value, levelOperator: operator })} placeholder="Level" /></div></th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[96px]"><FilterMulti label="Servidor" options={tableServerOptions} selected={tableFilters.servers} onApply={values => updateTableFilters({ servers: values })} placeholder="Servidor" searchable renderOption={renderServerOption} /></div></th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[80px]"><FilterNumber label="Valor" value={tableFilters.bidValue} operator={tableFilters.bidOperator} onChange={(value, operator) => updateTableFilters({ bidValue: value, bidOperator: operator })} placeholder="Valor" /></div></th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>div]:w-full [&>div]:max-w-[122px]"><FilterDateMax label="Encerra até" value={tableFilters.endUntil} onChange={value => updateTableFilters({ endUntil: value })} placeholder="Encerra" /></div></th>
                  {/* Valor Itens (kk): sem filtro próprio. */}
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle text-[10px] text-slate-600`}>—</th>
                  {/* Filtros das colunas de Quest (SW/SG/Crypt): estado
                      exibido na coluna — Disponível / Concluída / "?". */}
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[64px]"><FilterMulti label="SW" options={QUEST_STATE_FILTER_OPTIONS} selected={tableFilters.swStates} onApply={values => updateTableFilters({ swStates: values })} placeholder="SW" /></div></th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[64px]"><FilterMulti label="SG" options={QUEST_STATE_FILTER_OPTIONS} selected={tableFilters.sgStates} onApply={values => updateTableFilters({ sgStates: values })} placeholder="SG" /></div></th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 align-middle`}><div className="flex w-full items-center justify-center [&>button]:w-full [&>button]:max-w-[64px]"><FilterMulti label="GB" options={QUEST_STATE_FILTER_OPTIONS} selected={tableFilters.cryptStates} onApply={values => updateTableFilters({ cryptStates: values })} placeholder="GB" /></div></th>
                  <th className={`${STICKY_FILTER_CELL_CLASS} h-10 px-1 py-1.5 text-center align-middle`}>
                    <button
                      type="button"
                      aria-label="Filtrar somente meus interesses"
                      aria-pressed={tableFilters.onlyMyInterests}
                      disabled={!currentUser?.uid}
                      onClick={() => updateTableFilters({ onlyMyInterests: !tableFilters.onlyMyInterests })}
                      title={tableFilters.onlyMyInterests
                        ? "Exibindo somente os personagens em que você marcou interesse"
                        : "Exibir somente os personagens em que você marcou interesse"}
                      className={`inline-flex h-7 items-center justify-center gap-1 rounded-md border px-2 text-[10px] font-black transition-all ${
                        tableFilters.onlyMyInterests
                          ? "border-cyan-400/55 bg-cyan-500/20 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.18)] cursor-pointer"
                          : currentUser?.uid
                            ? "border-white/10 bg-white/5 text-slate-400 hover:border-cyan-400/35 hover:bg-cyan-500/10 hover:text-cyan-200 cursor-pointer"
                            : "border-white/5 bg-white/[0.03] text-slate-600 cursor-not-allowed"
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
                {filteredAuctions.length === 0 && (
                  // Estado vazio renderizado DENTRO da tabela para que o cabeçalho e a
                  // linha de filtros continuem visíveis — caso contrário o usuário
                  // perderia o acesso ao botão de limpar justamente quando os filtros
                  // não retornam resultados.
                  <tr>
                    <td colSpan={14} className="px-4 py-10 text-center align-middle text-sm text-slate-500">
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
                {filteredAuctions.map(auction => {
                  const auctionKey = getAuctionKey(auction);
                  // Identificação #N da LISTA gerada (estável durante toda a
                  // vida desta lista — filtros/ordenação não renumeram).
                  const listNumber = listNumberByAuctionKey.get(auctionKey);
                  const isAlreadyAddedToPersonalList = personalCharacterNameSet.has(normalizeCharacterNameForCompare(auction.name));
                  const interestUsers = sortInterestUsers(bazaarInterests[auctionKey] || []);
                  const isCurrentUserInterested = !!currentUser?.uid && interestUsers.some(user => user.uid === currentUser.uid);
                  const detail = detailsCache[auctionKey] || getAuctionEmbeddedDetails(auction);
                  const auctionVocCode = getAuctionVocationCode(auction.vocation);
                  const sameVocOnServer = getVocationCountForAuction(auction.server, auctionVocCode);
                  const serverPriority = auctionVocCode ? priorityVocationsByServer.get(auction.server) : undefined;
                  const isMaxPriorityPurchase = !!auctionVocCode && !!serverPriority?.max.has(auctionVocCode);
                  const isPriorityPurchase = !!auctionVocCode && !!serverPriority?.normal.has(auctionVocCode);
                  // "Prioridade para você" — destaque ADITIVO, específico do usuário
                  // atual (não substitui Prioridade Máxima/Prioridade acima).
                  const auctionServerKey = serverKey(auction.server);
                  const isUserPriorityServer = userPriority.highlightedServers.has(auctionServerKey);
                  const isUserPriorityVocation = isUserPriorityServer
                    && !!auctionVocCode
                    && !!userPriority.priorityVocationsByServer.get(auctionServerKey)?.has(auctionVocCode);
                  const linkState = getBazaarLinkState(auctionKey);
                  const bidDraft = bidDrafts[auctionKey] || "";
                  const auctionBidId = extractBazaarAuctionId(auction.url, auction.id);
                  // Prioridade do Bid INDIVIDUAL (resolveBazaarBid): valor
                  // válido na linha habilita o botão; campo VAZIO com Bid
                  // Padrão ativo também habilita (fallback). Preenchido com
                  // valor INVÁLIDO, o padrão NÃO é usado — botão desabilitado.
                  const bidResolution = resolveBazaarBid(bidDraft, defaultBid);
                  const canOpenBidPage = !!auctionBidId && bidResolution.amount !== null;
                  const linkButtonLabel = linkState === "last" ? "Último Aberto" : linkState === "opened" ? "Aberto" : "Abrir";
                  const linkButtonClass = linkState === "last"
                    ? "border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 shadow-[0_0_12px_color-mix(in_oklab,var(--color-amber-500)_16%,transparent)]"
                    : linkState === "opened"
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/18"
                      : "border-amber-600/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20";
                  const isSuspiciousSoulWar = isQuestSuspicious(detail, "soulwarCompleted");
                  const isSuspiciousSanguine = isQuestSuspicious(detail, "sanguineCompleted");
                  const isSuspiciousCrypt = isQuestSuspicious(detail, "cryptCompleted");
                  const hasSuspiciousQuest = isSuspiciousSoulWar || isSuspiciousSanguine || isSuspiciousCrypt;
                  // ── Precedência visual da LINHA (maior primeiro) ───────────────
                  // Quest suspeita > Prioridade para você > Prioridade Máxima > Prioridade.
                  // A linha usa apenas a cor do indicador de maior prioridade.
                  // Com a legenda OCULTA (showLegendEffects=false) os destaques
                  // de prioridade são neutralizados; o de Quest suspeita é
                  // PERMANENTE — nunca é neutralizado por essa preferência.
                  let rowHighlightClass = "border-[var(--th-line)]/30 hover:bg-amber-500/[0.03]";
                  let rowHighlightTitle = "";
                  if (hasSuspiciousQuest) {
                    rowHighlightClass = "bazaar-row-suspicious";
                    rowHighlightTitle = "Quest suspeita";
                  } else if (showLegendEffects && isUserPriorityServer) {
                    rowHighlightClass = "bazaar-row-user-priority";
                    rowHighlightTitle = "Prioridade para você";
                  } else if (showLegendEffects && isMaxPriorityPurchase) {
                    rowHighlightClass = "bazaar-row-max-priority";
                    rowHighlightTitle = "Prioridade Máxima";
                  } else if (showLegendEffects && isPriorityPurchase) {
                    rowHighlightClass = "bazaar-row-priority";
                    rowHighlightTitle = "Prioridade";
                  }
                  const inlinePurchaseDraft = inlinePurchase?.auctionKey === auctionKey ? inlinePurchase : null;
                  const isInlinePurchaseOpen = !!inlinePurchaseDraft;
                  return (
                    <Fragment key={`${auctionKey}_${auction.name}`}>
                    <tr className={`h-12 border-b transition-colors ${rowHighlightClass}`} title={rowHighlightTitle || undefined}>
                      {/* Identificação da lista gerada — coluna mínima: apenas
                          o padding px-0.5 ao redor; fonte maior/mais evidente
                          sem ampliar a largura (largura = 1 identificador). */}
                      <td className="h-12 px-0.5 py-2 text-center align-middle">
                        {listNumber !== undefined && (
                          <span
                            className="inline-block font-mono text-[12px] font-black leading-none tabular-nums text-slate-400"
                            title={`#${listNumber} nesta lista gerada — a numeração reinicia somente quando uma nova lista é gerada`}
                          >
                            #{listNumber}
                          </span>
                        )}
                      </td>
                      {/* Selos: o de Quest suspeita é PERMANENTE (independe da legenda);
                          os de prioridade seguem o controle Mostrar/Ocultar Legenda. */}
                      <td className="h-12 px-1.5 py-2 align-middle font-bold text-white"><div className="flex items-center gap-1.5 min-w-0">{/* Clique DIREITO (81ª): copia a mini descrição + link do anúncio;
                          o menu de contexto padrão é suprimido SÓ aqui. Clique esquerdo
                          segue sem nenhuma ação (comportamento atual). O feedback ocupa
                          o próprio espaço do nome por 1,5s/2,5s — nada muda no layout. */}<span className={`truncate ${auctionDescFeedback?.key === auctionKey ? (auctionDescFeedback.ok ? "text-emerald-300" : "text-rose-300") : auctionDescSelectedKeys.has(auctionKey) ? "text-sky-300" : ""}`} title={auctionDescFeedback?.key === auctionKey ? auctionDescFeedback.message : auctionDescSelectedKeys.has(auctionKey) ? `${auction.name || ""} — na seleção (#${auctionDescSelection.findIndex(entry => entry.rowKey === auctionKey) + 1}). Clique direito copia só este; Ctrl + clique direito acumula vários.` : `${auction.name || ""} — clique direito copia a mini descrição + link do anúncio; Ctrl + clique direito acumula vários personagens num texto só`} onContextMenu={event => { event.preventDefault(); void copyAuctionDescription(auction, auctionKey, event.ctrlKey || event.metaKey); }}>{auctionDescFeedback?.key === auctionKey ? auctionDescFeedback.message : (auction.name || "—")}</span>{hasSuspiciousQuest && <span aria-label="Quest suspeita" title="Quest suspeita — contador de bosses muito próximo do total: alta chance de quest indisponível" className="bazaar-badge bazaar-badge-suspicious"><ShieldAlert size={12} strokeWidth={2.5} /></span>}{showLegendEffects && isMaxPriorityPurchase && <span aria-label="Prioridade Máxima" title="Prioridade Máxima — nenhum personagem desta vocação neste servidor" className="bazaar-badge bazaar-badge-max"><Flame size={12} strokeWidth={2.5} /></span>}{showLegendEffects && isPriorityPurchase && <span aria-label="Prioridade" title="Prioridade — menor quantidade desta vocação neste servidor" className="bazaar-badge bazaar-badge-priority"><Star size={11} strokeWidth={2.5} /></span>}{showLegendEffects && isUserPriorityServer && <span aria-label="Prioridade para você" title="Prioridade para você — você não possui personagem neste servidor" className="bazaar-badge bazaar-badge-you"><Star size={11} strokeWidth={2.5} /></span>}</div></td>
                      {/* Comprado — fluxo de inclusão do personagem comprado
                          (mesma ação/botão, agora posicionado após Personagem). */}
                      <td className="h-12 px-1 py-2 text-center align-middle">
                        <button
                          type="button"
                          onClick={() => {
                            if (isAlreadyAddedToPersonalList) return;
                            if (isInlinePurchaseOpen) closeInlinePurchase();
                            else openInlinePurchase(auctionKey);
                          }}
                          disabled={isAlreadyAddedToPersonalList}
                          aria-expanded={isInlinePurchaseOpen}
                          title={isAlreadyAddedToPersonalList
                            ? "Personagem já adicionado à minha lista"
                            : isInlinePurchaseOpen
                              ? "Fechar formulário de inclusão"
                              : "Adicionar personagem comprado à minha lista"}
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors shadow-[0_0_10px_rgba(16,185,129,0.08)] ${
                            isAlreadyAddedToPersonalList
                              ? "border-emerald-400/45 bg-emerald-500/18 text-emerald-200 cursor-default"
                              : isInlinePurchaseOpen
                                ? "border-amber-400/55 bg-amber-500/18 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200 hover:border-emerald-400/55 cursor-pointer"
                          }`}
                        >
                          {isAlreadyAddedToPersonalList ? <Check size={14} strokeWidth={3} /> : isInlinePurchaseOpen ? <X size={14} strokeWidth={3} /> : <Plus size={14} strokeWidth={3} />}
                        </button>
                      </td>
                      <td className="h-12 px-1 py-2 text-center align-middle">
                        <span className="inline-flex items-center justify-center gap-0.5">
                          <span className={`inline-flex items-center justify-center min-w-7 px-1.5 py-0.5 rounded-md border text-[10px] font-black ${getVocationBadgeClass(auction.vocation)}`}>{getVocationAbbreviation(auction.vocation)}</span>
                          {auctionVocCode && (
                            <span
                              className={`inline-flex items-baseline gap-[1px] rounded-md border px-1 py-0.5 text-[10px] font-black tabular-nums leading-none ${sameVocOnServer === 0 ? "bg-white/[0.03] border-white/10 text-slate-500" : getVocationCountClass(auction.vocation)}`}
                              title={`${sameVocOnServer} ${getVocationAbbreviation(auction.vocation)} em ${auction.server} com os filtros atuais do Resumo de Amigos`}
                            >
                              <span className="text-[8px] font-bold opacity-60">x</span>
                              {sameVocOnServer}
                            </span>
                          )}
                          {showLegendEffects && isUserPriorityVocation && (
                            <span aria-label="Melhor vocação para você" title="Melhor vocação para você neste servidor (grupo dos amigos com menos desta vocação)" className="bazaar-badge bazaar-badge-bestvoc"><Target size={11} strokeWidth={2.5} /></span>
                          )}
                        </span>
                      </td>
                      <td className="h-12 px-1 py-2 text-center align-middle font-mono text-amber-300">{auction.level || 0}</td>
                      <td className="h-12 px-1 py-2 text-center align-middle"><ServerNameBadge server={auction.server} className="justify-center" /></td>
                      <td className="h-12 px-1 py-2 text-center align-middle font-mono text-emerald-300">{auction.bid?.toLocaleString("de-DE") || 0} coins</td>
                      <td className="h-12 px-1 py-2 text-center align-middle font-mono">
                        {/* FONTE ÚNICA (87ª): mesmo badge importado pela guia
                            "Personagens com Itens" — markup idêntico ao que
                            vivia inline aqui. */}
                        <AuctionEndBadge auctionEndTs={auction.auctionEndTs} nowUnixTs={currentUnixTs} timezoneOffsetMinutes={timezoneOffsetMinutes} />
                      </td>
                      <td className="h-12 px-1 py-2 text-center align-middle">
                        {/* VALOR ITENS (KK) — DUAS fontes, mesma exibição:
                            1) LOCAL (dispositivo do Boss): última consulta da
                               guia Itens (inclui correção manual, prioritária
                               pela MESMA função effectiveTotalKk);
                            2) EMBUTIDA (todos os usuários): campos `items*`
                               gravados dentro do personagem da lista oficial
                               pela publicação da consulta de Itens.
                            Cruzamento pelo id do leilão nas duas. "Ver" abre
                            o modal SOMENTE INFORMATIVO (Item encontrado |
                            Tier | QTD | Total). Sem itens => "—". */}
                        {(() => {
                          const localResult = itemsResultByAuctionKey.get(auctionKey);
                          const itemsView = localResult ? itemsViewFromLocalResult(localResult) : itemsViewFromAuction(auction);
                          if (!itemsView) {
                            return (
                              <span
                                className="font-mono text-[10px] font-bold text-slate-600"
                                title="Personagem sem itens monitorados e sem Ouro relevante (acima de 1kk) na última consulta da guia Itens (ou consulta de itens ainda não realizada)."
                              >
                                —
                              </span>
                            );
                          }
                          // SINCRONIA COM O MODAL "VER": total com a
                          // personalização LOCAL salva (quando houver) —
                          // mesma regra de recálculo do modal; cotação do RC
                          // também espelha o modal (override local > cotação
                          // do servidor). Sem cotação → só o kk (sem
                          // parênteses), nunca inventa conversão.
                          const viewOverride = questsViewOverrides[questsOverrideKeyFor(itemsView, auctionKey)];
                          const { kk: displayKk, adjusted } = questsViewAdjustedTotalKk(itemsView, viewOverride);
                          const rowCoinRate = typeof viewOverride?.coinRateKk === "number" && viewOverride.coinRateKk > 0
                            ? viewOverride.coinRateKk
                            : getServerCoinRate(questsTableCoinRates, itemsView.server);
                          return (
                            <div className="flex flex-col items-center gap-0.5">
                              <span
                                className="font-mono text-[11px] font-black text-amber-200"
                                title={adjusted
                                  ? `Total recalculado com os seus valores locais do modal "Ver" (automático da consulta: ${formatItemsKk(itemsView.effectiveKk)})`
                                  : itemsView.isManual
                                    ? `Valor corrigido manualmente na guia Itens (calculado pela consulta: ${formatItemsKk(itemsView.calculatedKk)})`
                                    : "Valor total dos itens monitorados — mesma regra de cálculo/Tier da guia Itens (última consulta)"}
                              >
                                {formatItemsKk(displayKk)}
                                {adjusted ? (
                                  <span className="ml-0.5 align-middle rounded border border-fuchsia-500/40 bg-fuchsia-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-fuchsia-300" title={`Personalização local do modal "Ver" (só neste dispositivo). Automático da consulta: ${formatItemsKk(itemsView.effectiveKk)}.`}>local</span>
                                ) : itemsView.isManual && (
                                  <span className="ml-0.5 align-middle rounded border border-fuchsia-500/40 bg-fuchsia-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-fuchsia-300">manual</span>
                                )}
                              </span>
                              {rowCoinRate > 0 && (
                                <span
                                  className="font-mono text-[9px] font-bold text-emerald-300"
                                  title={`Equivalente em RC pela cotação ${typeof viewOverride?.coinRateKk === "number" && viewOverride.coinRateKk > 0 ? "personalizada no modal \"Ver\"" : `de ${itemsView.server}`} (${String(rowCoinRate).replace(".", ",")}k por 1000 RC) — mesma conversão do restante do aplicativo: floor(kk ÷ cotação × 1000)`}
                                >
                                  ({questsViewRcText(rowCoinRate, displayKk)})
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => setQuestsItemsDetailResult({ ...itemsView, auctionKey })}
                                title="Ver os itens e o Ouro encontrados para este personagem — com conversão para RC e personalização de valores só sua (ao fechar, o TOTAL é salvo na sua conta para o alerta do Telegram)"
                                className="inline-flex items-center gap-1 rounded border border-fuchsia-500/30 bg-fuchsia-500/10 px-1.5 py-0.5 text-[9px] font-black text-fuchsia-300 hover:bg-fuchsia-500/20 transition-colors cursor-pointer"
                              >
                                Ver
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                      <td className={`h-12 px-1 py-2 text-center align-middle text-[10px] ${isSuspiciousSoulWar ? "bg-rose-500/10 ring-1 ring-inset ring-rose-400/35" : ""} ${detail?.soulwarCompleted === true ? "text-rose-300" : detail?.soulwarCompleted === false ? "text-emerald-300" : "text-slate-500"}`} title={isSuspiciousSoulWar ? "Soul War suspeita: 3/6 bosses encontrados indica alta chance de quest indisponível." : (detail && detail.soulwarCompleted == null ? "Sem dado conclusivo para a Soul War nesta consulta — o app não presume disponível nem indisponível." : undefined)}><div className="font-bold"><QuestStatusIndicator detail={detail} field="soulwarCompleted" needsQuestDetails={needsQuestDetails} /></div><QuestBossCounter detail={detail} field="soulwarCompleted" /></td>
                      <td className={`h-12 px-1 py-2 text-center align-middle text-[10px] ${isSuspiciousSanguine ? "bg-rose-500/10 ring-1 ring-inset ring-rose-400/35" : ""} ${detail?.sanguineCompleted === true ? "text-rose-300" : detail?.sanguineCompleted === false ? "text-emerald-300" : "text-slate-500"}`} title={isSuspiciousSanguine ? "Sanguine suspeita: 2/5 bosses encontrados indica alta chance de quest indisponível." : (detail && detail.sanguineCompleted == null ? "Sem dado conclusivo para a Sanguine nesta consulta — o app não presume disponível nem indisponível." : undefined)}><div className="font-bold"><QuestStatusIndicator detail={detail} field="sanguineCompleted" needsQuestDetails={needsQuestDetails} /></div><QuestBossCounter detail={detail} field="sanguineCompleted" /></td>
                      <td className={`h-12 px-1 py-2 text-center align-middle text-[10px] ${isSuspiciousCrypt ? "bg-rose-500/10 ring-1 ring-inset ring-rose-400/35" : ""} ${detail?.cryptCompleted === true ? "text-rose-300" : detail?.cryptCompleted === false ? "text-emerald-300" : "text-slate-500"}`} title={isSuspiciousCrypt ? "Crypt suspeita: 2/5 bosses encontrados indica alta chance de quest indisponível." : (detail && detail.cryptCompleted == null ? "Sem dado conclusivo para a Crypt nesta consulta — o app não presume disponível nem indisponível." : undefined)}><div className="font-bold"><QuestStatusIndicator detail={detail} field="cryptCompleted" needsQuestDetails={needsQuestDetails} /></div><QuestBossCounter detail={detail} field="cryptCompleted" /></td>
                      <td className="h-10 px-1 py-1.5 text-center align-middle">
                        <div className="flex max-h-24 flex-col items-center justify-start gap-1 overflow-y-auto custom-scrollbar text-center">
                          {officialMetadata?.version && currentUser?.uid && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (demoMode) return; // demo: interesse fictício, sem gravação
                                const previous = bazaarInterests;
                                try {
                                  // Atualização otimista: a tela responde na hora.
                                  // A transação devolve o estado final autoritativo,
                                  // então NÃO é preciso reler a coleção depois.
                                  if (isCurrentUserInterested) {
                                    const next = { ...previous, [auctionKey]: interestUsers.filter(user => user.uid !== currentUser.uid) };
                                    setBazaarInterests(next);
                                    const confirmed = await removeBazaarInterest({ auctionId: auctionKey, uid: currentUser.uid, bazaarVersion: officialMetadata.version });
                                    setBazaarInterests(confirmed);
                                    setBazaarInterestsLoaded(true);
                                    syncBazaarEndingAlerts({ characters: autoBidCharacters, interestsByAuctionId: confirmed, currentUserUid: currentUser.uid, bazaarVersion: officialMetadata.version });
                                    // 121ª — "Últimos Bids": desmarcado = registro
                                    // removido do histórico local (só o deste
                                    // personagem; os demais ficam intactos).
                                    removeLastBidSnapshot(currentUser.uid, { origin: "quest", auctionKey, name: auction.name, server: auction.server });
                                  } else {
                                    const user = { uid: currentUser.uid, name: userProfile?.nome || "Usuário", auctionId: auctionKey, bazaarVersion: officialMetadata.version, createdAtMs: Date.now() };
                                    const next = { ...previous, [auctionKey]: sortInterestUsers([...interestUsers, user]) };
                                    setBazaarInterests(next);
                                    const confirmed = await setBazaarInterest({ auctionId: auctionKey, bazaarVersion: officialMetadata.version, uid: currentUser.uid, name: user.name });
                                    setBazaarInterests(confirmed);
                                    setBazaarInterestsLoaded(true);
                                    syncBazaarEndingAlerts({ characters: autoBidCharacters, interestsByAuctionId: confirmed, currentUserUid: currentUser.uid, bazaarVersion: officialMetadata.version });
                                    // 121ª — "Últimos Bids": marcação EXPLÍCITA e
                                    // CONFIRMADA = snapshot novo no histórico local
                                    // (data/hora de agora; remarcação substitui o
                                    // registro anterior do mesmo personagem).
                                    recordLastBidSnapshot(currentUser.uid, buildQuestLastBidSnapshot(auction, auctionKey));
                                  }
                                } catch (error: any) {
                                  setBazaarInterests(previous);
                                  setError(error?.message || "Erro ao atualizar interesse.");
                                }
                              }}
                              className="mb-0.5 inline-flex items-center justify-center rounded border border-cyan-500/25 bg-cyan-500/10 px-2 py-1 text-[9px] font-black text-cyan-300 hover:bg-cyan-500/20 hover:text-cyan-200 transition-colors cursor-pointer"
                            >
                              {isCurrentUserInterested ? "Remover" : "Tenho interesse"}
                            </button>
                          )}
                          {interestUsers.length === 0 ? (
                            <div className="text-[9px] text-slate-600">Sem interessados</div>
                          ) : (
                            <div className="w-full space-y-0.5 text-center">
                              {interestUsers.map((user, index) => (
                                <div key={`${auctionKey}_${user.uid}_${index}`} className={`mx-auto truncate text-center text-[9px] ${index === 0 ? "font-black text-amber-300" : "text-slate-500"}`} title={`${index + 1}º ${user.name} — ${formatDateTimeWithOffset(getInterestCreatedAtMs(user), timezoneOffsetMinutes)}`}>
                                  <span className={index === 0 ? "inline-flex rounded bg-amber-500/10 px-1 text-amber-300" : "font-mono text-slate-500"}>{index + 1}º</span> {user.name} — {formatDateTimeWithOffset(getInterestCreatedAtMs(user), timezoneOffsetMinutes)}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="h-12 px-1 py-1 text-center align-middle">
                        <div className="flex w-full flex-col items-stretch gap-0.5">
                          <div className="flex w-full min-w-0 items-center gap-0.5">
                            <button type="button" onClick={() => openAuctionLink(auction)} onContextMenu={event => handleAuctionLinkContextMenu(event, `link_${auctionKey}`, auction.url)} title={`${linkState === "last" ? "Último personagem aberto" : linkState === "opened" ? "Este link já foi aberto neste dispositivo" : "Abrir personagem no Bazaar"}. Clique direito: copiar a URL do personagem (não abre).`} className={`inline-flex h-7 max-w-full min-w-0 items-center justify-center gap-0.5 rounded-lg px-1.5 py-1 border text-[9px] font-black transition-colors cursor-pointer ${linkButtonClass}`}><ExternalLink size={11} className="flex-shrink-0" /> <span className={`truncate ${linkCopyFeedback?.key === `link_${auctionKey}` ? (linkCopyFeedback.ok ? "text-emerald-300" : "text-red-300") : ""}`}>{linkCopyFeedback?.key === `link_${auctionKey}` ? (linkCopyFeedback.ok ? "Copiado!" : "Falhou") : linkButtonLabel}</span></button>
                            <input
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              value={bidDraft}
                              onChange={event => setBidDraft(auctionKey, event.target.value)}
                              onKeyDown={event => { if (event.key === "Enter" && canOpenBidPage) openAuctionBidPage(auction); }}
                              placeholder={defaultBidActive ? "Padrão" : "Valor"}
                              aria-label={`Valor do lance para ${auction.name}`}
                              title={defaultBidActive
                                ? `Bid individual — tem prioridade sobre o Bid Padrão (${defaultBid.amount}); vazio, o botão Bid usa o padrão`
                                : "Valor do lance (apenas números). O lance NÃO é enviado automaticamente."}
                              className="h-7 w-[46%] min-w-0 flex-shrink-0 rounded-lg border border-[var(--th-line)]/60 bg-[var(--th-bg)]/60 px-1 text-center text-[10px] font-black text-[var(--th-text)] outline-none transition-colors placeholder:font-bold placeholder:text-slate-500 focus:border-amber-500/60"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => openAuctionBidPage(auction)}
                            disabled={!canOpenBidPage}
                            title={canOpenBidPage
                              ? bidResolution.source === "individual"
                                ? `Abrir a página oficial de lance com o valor individual (${bidResolution.amount})`
                                : `Abrir a página oficial de lance com o Bid Padrão (${bidResolution.amount}) — campo individual vazio`
                              : auctionBidId
                                ? bidResolution.invalidIndividual
                                  ? "Valor individual inválido — corrija ou limpe o campo para usar o Bid Padrão"
                                  : "Informe um valor numérico válido para habilitar o Bid"
                                : "Personagem sem ID de leilão disponível"}
                            className={`inline-flex h-6 max-w-full min-w-0 items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[9px] font-black transition-colors ${canOpenBidPage
                              ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/22 cursor-pointer"
                              : "border-[var(--th-line)]/40 bg-white/[0.03] text-slate-600 cursor-not-allowed"}`}
                          >
                            <FlagTriangleRight size={10} className="flex-shrink-0" /> <span className="truncate">Bid</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isInlinePurchaseOpen && !isAlreadyAddedToPersonalList && inlinePurchaseDraft && (
                      <tr className="border-b border-emerald-500/20 bg-emerald-500/[0.035]">
                        <td colSpan={14} className="px-2 py-2 sm:px-3">
                          {(() => {
                            // ── VALOR ITENS (RC) — 82ª ──────────────────────
                            // RC dos itens calculado com as MESMAS fontes e
                            // regras de sempre: snapshot efetivo (inclui as
                            // personalizações LOCAIS do modal "Ver" — valores
                            // editados prevalecem sobre a lista global) ×
                            // cotação OFICIAL do servidor (fonte única) pela
                            // conversão canônica (computeItemRC). O valor é
                            // REGISTRADO SEPARADO do custo (ganho potencial)
                            // — o valor pago nunca é reduzido. Sem itens com
                            // valor ou sem cotação ⇒ linha informativa com o
                            // motivo (nenhum valor inventado).
                            const itemsSnapshotPreview = buildPurchaseItemsSnapshot(itemsResultByAuctionKey.get(auctionKey), auction, questsViewOverrides[questsOverrideKeyFor(auction, auctionKey)]);
                            const itemsKk = itemsSnapshotPreview
                              ? (typeof itemsSnapshotPreview.manualTotalKk === "number" && itemsSnapshotPreview.manualTotalKk > 0 ? itemsSnapshotPreview.manualTotalKk : itemsSnapshotPreview.totalKk)
                              : 0;
                            const itemsRate = getServerCoinRate(readLocalCoinRates(), auction.server);
                            const itemsValueInfo = itemsKk <= 0
                              ? { rc: null, reason: "Personagem sem itens com valor nesta consulta." }
                              : itemsRate <= 0
                                ? { rc: null, reason: `Servidor ${auction.server || "—"} sem cotação de RC configurada — defina em "RC Servidores" para registrar o valor em RC.` }
                                : { rc: computeItemRC(itemsRate, itemsKk), detail: `${questsViewInputText(itemsKk)}kk a ${questsViewInputText(itemsRate)}k por 1000 RC` };
                            return (
                              <BazaarInlinePurchaseForm
                                formId={auctionKey}
                                characterName={auction.name || ""}
                                characterSummary={<><ServerNameBadge server={auction.server} /> · {getVocationAbbreviation(auction.vocation)} · Lv {auction.level || 0}</>}
                                accounts={availableInlineAccounts}
                                initialAccount={inlinePurchaseDraft.initialAccount}
                                itemsValue={itemsValueInfo}
                                onRememberAccount={rememberBazaarPurchaseAccount}
                                onConfirm={({ account, valorPago }) => {
                                  // ITENS DA CONSULTA: snapshot dos dados já
                                  // obtidos (fonte local da guia Itens > campos
                                  // embutidos na lista oficial) — persistido no
                                  // personagem para o "Ver" da coluna Itens de
                                  // Meus Personagens, sem nova consulta. As
                                  // personalizações LOCAIS do modal "Ver" deste
                                  // leilão (valores de item/Ouro) são importadas
                                  // junto — o que o usuário vê no "Ver" é o que
                                  // chega a Meus Personagens.
                                  const purchaseItems = buildPurchaseItemsSnapshot(itemsResultByAuctionKey.get(auctionKey), auction, questsViewOverrides[questsOverrideKeyFor(auction, auctionKey)]);
                                  const response = onAddCharacterFromBazaar?.({
                                    name: auction.name || "",
                                    level: auction.level || 0,
                                    server: auction.server || "",
                                    vocation: auction.vocation || "",
                                    account,
                                    valorPago,
                                    // QUESTS (128ª): estados REAIS da MESMA fonte
                                    // que as colunas SW/SG/Crypt desta linha
                                    // exibem (`detail` — cache de detalhes >
                                    // embutido na lista oficial). "Concl." ⇒
                                    // importa indisponível; "Disp." ⇒ disponível;
                                    // "?" (null) ⇒ padrão "disponível" preservado
                                    // (o app nunca presume). Antes a guia Quests
                                    // não enviava nada e TODA quest chegava como
                                    // disponível, divergindo do exibido.
                                    soulwarCompleted: detail?.soulwarCompleted ?? null,
                                    sanguineCompleted: detail?.sanguineCompleted ?? null,
                                    cryptCompleted: detail?.cryptCompleted ?? null,
                                    ...(purchaseItems ? { items: purchaseItems } : {}),
                                    // VALOR ITENS (82ª): registrado SEPARADO do
                                    // custo, como ganho potencial (0 = sem
                                    // cotação no momento; o dinâmico assume
                                    // quando ela existir). Só com snapshot.
                                    ...(purchaseItems ? { itemsValueRc: itemsValueInfo.rc ?? 0 } : {}),
                                  });
                                  if (!response?.ok) {
                                    return { ok: false, error: response?.error || "Não foi possível adicionar este personagem." };
                                  }
                                  rememberBazaarPurchaseAccount(account);
                                  closeInlinePurchase();
                                  return { ok: true };
                                }}
                                onCancel={closeInlinePurchase}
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
        </>
        )}
      </div>

      <BazaarUsedFiltersModal
        isOpen={isUsedFiltersOpen}
        onClose={() => setIsUsedFiltersOpen(false)}
        filters={officialMetadata?.filters || null}
      />

      {/* ── MODAL "VER" (coluna "Valor Itens (kk)") ─────────────────────────
          MESMA estrutura de exibição/cálculo (Item encontrado | Tier | QTD |
          Total — dados da última consulta da guia Itens, local no Boss ou
          embutida na lista oficial; NENHUMA consulta nova por personagem),
          agora com conversão para RC e PERSONALIZAÇÃO LOCAL de valores:
          Valor do Coin da conversão, valor de cada item e valor do Ouro.
          Conversão kk → RC pela função canônica do app (computeItemRC, a
          mesma da guia Itens: floor(kk ÷ cotação × 1000); cotação = quantos
          k equivalem a 1000 RC). As personalizações são exclusivamente
          locais (localStorage por usuário): nada é gravado no Firestore nem
          muda a visualização de outros usuários; são mantidas enquanto o
          personagem continuar na lista atual e descartadas quando ele sai. */}
      {questsItemsDetailResult && (() => {
        const view = questsItemsDetailResult;
        // 132ª: a personalização é indexada pela IDENTIDADE do personagem
        // (nome|servidor) — sobrevive a novas consultas e repostagens.
        const viewKey = questsOverrideKeyFor(view, view.auctionKey || "");
        const coinParsed = parseQuestsViewNumber(questsViewInputs.coin);
        const viewCoinRate = coinParsed !== null && coinParsed > 0 ? coinParsed : 0;
        const autoGoldKk = Number(view.goldKk || 0);
        const effItemKk = (index: number, match: { foundName: string; totalKk: number }): number => {
          const parsed = parseQuestsViewNumber(questsViewInputs.items[questsViewItemKey(index, match.foundName)] ?? "");
          return parsed !== null ? parsed : Number(match.totalKk || 0);
        };
        const goldParsed = parseQuestsViewNumber(questsViewInputs.gold);
        const effGoldKk = goldParsed !== null ? goldParsed : autoGoldKk;
        const hasValueOverride =
          view.matches.some((m, i) => Math.abs(effItemKk(i, m) - Number(m.totalKk || 0)) > 0.0001)
          || Math.abs(effGoldKk - autoGoldKk) > 0.0001;
        const itemsSumKk = view.matches.reduce((acc, m, i) => acc + effItemKk(i, m), 0);
        // Com qualquer valor personalizado o total é RECALCULADO (itens +
        // Ouro); sem personalização, mantém o efetivo original (inclusive a
        // correção manual da guia Itens, quando houver).
        const effTotalKk = hasValueOverride ? Math.round((itemsSumKk + effGoldKk) * 10) / 10 : view.effectiveKk;
        const showGoldRow = autoGoldKk > 0 || goldParsed !== null;
        const hasStoredCustomization = !!viewKey && !!questsViewOverrides[viewKey];
        const setItemValue = (index: number, match: { foundName: string; totalKk: number }, text: string) => {
          const key = questsViewItemKey(index, match.foundName);
          setQuestsViewInputs(prev => ({ ...prev, items: { ...prev.items, [key]: text } }));
          if (!viewKey) return;
          const parsed = parseQuestsViewNumber(text);
          const differs = parsed !== null && Math.abs(parsed - Number(match.totalKk || 0)) > 0.0001;
          updateQuestsViewOverride(viewKey, prev => {
            const items = { ...(prev.items || {}) };
            if (differs) items[key] = parsed as number;
            else delete items[key];
            return { ...prev, items };
          });
        };
        return (
        <div
          className="app-modal-overlay fixed inset-0 z-[1200] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onMouseDown={event => { if (event.target === event.currentTarget) closeQuestsItemsDetail(); }}
        >
          {/* LARGURA (77ª): `.app-modal-frame` dimensiona pelo
              `.app-modal-size-*` (o max-w-* do Tailwind é ignorado) — sem a
              classe, o modal ficava nos 36rem padrão e a tabela (Item/Tier/
              QTD/Total/RC, + "Atualizar" para o Boss) rolava na horizontal.
              `lg` exibe as 5 colunas; o Boss ganha `xl` para acomodar os
              botões Todos/Servidor sem rolagem. Em telas estreitas o frame
              vira 100% e a rolagem segue como último recurso. */}
          <div className={`app-modal-frame ${isBossUser ? "app-modal-size-xl" : "app-modal-size-lg"} w-full max-h-[88vh] flex flex-col rounded-xl border border-fuchsia-500/30 bg-[var(--th-bg-raised)] shadow-2xl shadow-black/60 overflow-hidden`}>
            <div className="flex-shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--th-line)]/40">
              <div className="flex items-center gap-2 min-w-0">
                <Package size={16} className="text-fuchsia-400 flex-shrink-0" />
                <span className="text-sm font-bold text-fuchsia-300 truncate">{view.name || "Personagem"}</span>
                {view.server && (
                  <span className="inline-flex items-center gap-1 rounded border border-fuchsia-500/30 bg-fuchsia-500/10 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide flex-shrink-0" title="Os valores vêm da Lista de Itens deste servidor (última consulta da guia Itens)">
                    <ServerNameBadge server={view.server} />
                  </span>
                )}
                <span className="inline-flex items-center rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[9px] font-bold text-slate-400 flex-shrink-0" title="Os ajustes feitos aqui (Coin, itens e Ouro) valem só para você e nunca mudam a visualização de outros usuários. Ao fechar, apenas o TOTAL é salvo na sua conta (uma única gravação) para o alerta do Telegram usar o SEU valor. Os ajustes acompanham o PERSONAGEM (nome + servidor): continuam valendo em novas consultas e quando ele sai e volta à lista.">
                  Edição local
                </span>
              </div>
              <button type="button" onClick={closeQuestsItemsDetail} className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer flex-shrink-0" title="Fechar">
                <X size={15} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-auto custom-scrollbar px-4 py-3 space-y-2">
              {/* ── VALOR DO COIN — define a conversão kk → RC de TODO o modal.
                  Pré-preenchido com a cotação persistida DO SERVIDOR deste
                  personagem (mesma configuração da Lista de Itens; servidor
                  sem cotação = campo vazio); o valor digitado aqui é uma
                  personalização local deste personagem. */}
              <div className="rounded-lg border border-[var(--th-line)]/50 bg-black/25 px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                <label className="inline-flex items-center gap-1.5" title="Cotação do Rubini Coin no Market: quantos k equivalem a 1000 RC. Mesma regra de conversão usada no restante do aplicativo — floor(kk ÷ cotação × 1000).">
                  <span className="font-bold text-slate-300">Valor do Coin:</span>
                  <input
                    value={questsViewInputs.coin}
                    onChange={event => {
                      const text = event.target.value;
                      setQuestsViewInputs(prev => ({ ...prev, coin: text }));
                      if (!viewKey) return;
                      const parsed = parseQuestsViewNumber(text);
                      updateQuestsViewOverride(viewKey, prev => ({
                        ...prev,
                        coinRateKk: parsed !== null && parsed > 0 && Math.abs(parsed - questsViewDefaultCoinRate) > 0.0001 ? parsed : undefined,
                      }));
                    }}
                    placeholder="ex: 2,5"
                    inputMode="decimal"
                    className="w-16 rounded border border-[var(--th-line)]/60 bg-black/40 px-1.5 py-0.5 text-[10px] font-mono text-amber-200 outline-none focus:border-fuchsia-500/50"
                  />
                  <span className="text-slate-500">k = 1000 RC</span>
                </label>
                {viewCoinRate > 0 ? (
                  <span className="text-slate-400" title="Valor efetivamente utilizado na conversão de TODOS os valores em RC deste modal.">
                    Conversão usando <span className="font-mono font-bold text-amber-200">{questsViewInputText(viewCoinRate)}k</span> por 1000 RC
                  </span>
                ) : (
                  <span className="text-amber-300 font-bold">Informe o Valor do Coin para converter em RC</span>
                )}
                {/* RC GLOBAL DO SERVIDOR (69ª — EXCLUSIVO DO BOSS): promove o
                    valor digitado acima à cotação OFICIAL do servidor deste
                    personagem (appSettings/global.serverCoinRates — a MESMA
                    fonte do modal "RC Servidores"/Lista de Itens): todos os
                    cálculos do app passam a usá-la, em tempo real. Demais
                    usuários: bloco inalterado (o campo segue sendo apenas a
                    personalização local deles). */}
                {isBossUser && (
                  <span className="inline-flex items-center gap-1.5">
                    {questsViewRateFeedback ? (
                      <span className={`inline-flex items-center gap-1 text-[8px] font-black uppercase tracking-wide ${questsViewRateFeedback.ok ? "text-emerald-300" : "text-rose-300"}`} title={questsViewRateFeedback.message}>
                        {questsViewRateFeedback.ok ? <Check size={10} className="flex-shrink-0" /> : <AlertTriangle size={10} className="flex-shrink-0" />}
                        <span className="max-w-[220px] truncate">{questsViewRateFeedback.message}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={questsViewRateSaving}
                        onClick={() => { void saveQuestsViewOfficialRate(); }}
                        className={`rounded border px-1.5 py-0.5 inline-flex items-center gap-1 text-[8px] font-black uppercase tracking-wide transition-colors cursor-pointer border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed`}
                        title={`Salvar o valor digitado como a cotação OFICIAL de ${view.server || "este servidor"} (a mesma do modal "RC Servidores") — vale para TODO o aplicativo e todos os usuários, em tempo real. Somente a cotação deste servidor é alterada.`}
                      >
                        {questsViewRateSaving
                          ? <><RefreshCw size={9} className="animate-spin flex-shrink-0" /> Salvando…</>
                          : <><Globe size={9} className="flex-shrink-0" /> Salvar p/ {view.server ? <ServerNameBadge server={view.server} /> : "servidor"}</>}
                      </button>
                    )}
                  </span>
                )}
                {hasStoredCustomization && (
                  <button
                    type="button"
                    onClick={() => {
                      if (viewKey) {
                        const next = { ...questsViewOverrides };
                        delete next[viewKey];
                        persistQuestsViewOverrides(next);
                      }
                      const items: Record<string, string> = {};
                      view.matches.forEach((match, index) => { items[questsViewItemKey(index, match.foundName)] = questsViewInputText(Number(match.totalKk || 0)); });
                      setQuestsViewInputs({
                        coin: questsViewDefaultCoinRate > 0 ? questsViewInputText(questsViewDefaultCoinRate) : "",
                        gold: questsViewInputText(autoGoldKk),
                        items,
                      });
                    }}
                    className="ml-auto inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[9px] font-bold text-slate-300 hover:bg-white/10 transition-colors cursor-pointer"
                    title="Remove TODAS as personalizações locais deste personagem (Coin, itens e Ouro) e volta aos valores automáticos da consulta."
                  >
                    <RotateCcw size={10} /> Restaurar automáticos
                  </button>
                )}
              </div>

              <table className="w-full text-[10px]">
                <thead>
                  <tr className="text-[8px] uppercase tracking-wider text-slate-400 border-b border-[var(--th-line)]/40">
                    {/* Mesmas colunas de antes + RC (conversão pelo Valor do
                        Coin acima). O Total (kk) é EDITÁVEL localmente. */}
                    <th className="px-1.5 py-1.5 text-left">Item encontrado</th>
                    <th className="px-1.5 py-1.5 text-center">Tier</th>
                    <th className="px-1.5 py-1.5 text-center">QTD</th>
                    {/* VALOR BASE (120ª — EXCLUSIVO DO BOSS): valor GLOBAL
                        do item na Lista de Itens do SERVIDOR do personagem
                        (espelho vivo + edição oficial). Mecanismo SEPARADO
                        do Total (kk), que segue sendo a personalização
                        LOCAL por personagem. Demais usuários: coluna
                        inexistente (modal inalterado). */}
                    {isBossUser && (
                      <th className="px-1.5 py-1.5 text-right w-[92px] min-w-[92px]" title={`Valor Base GLOBAL do item na Lista de Itens de ${view.server} (Painel Bazaar) — editar e salvar aqui atualiza a lista oficial e todos os módulos que a usam. NÃO altera o Total (kk) personalizado deste personagem.`}>
                        Valor Base
                      </th>
                    )}
                    <th className="px-1.5 py-1.5 text-right">Total (kk)</th>
                    <th className="px-1.5 py-1.5 text-right">RC</th>
                    {/* ATUALIZAR (66ª — EXCLUSIVO DO BOSS): grava o valor
                        BASE do item na Lista de Itens oficial (guia
                        Personagens com Itens) — todos os servidores ou só o
                        do personagem. Demais usuários: modal inalterado. */}
                    {/* Largura reservada (78ª): o feedback substitui os botões
                        Todos/Servidor por 2,5s — a reserva evita que a troca
                        redistribua as demais colunas (efeito de "zoom"). */}
                    {/* EM LOTE (88ª): os MESMOS dois escopos dos botões
                        individuais, na MESMA ordem/estilo (Todos | Servidor),
                        integrados ao CABEÇALHO da própria coluna — aplicam a
                        TODOS os itens deste personagem. 1º clique NUNCA
                        executa (confirmação em linha no topo da tabela);
                        feedback agregado substitui os botões por 5s. */}
                    {isBossUser && (
                      <th className="px-1.5 py-1.5 text-center w-[130px] min-w-[130px]">
                        {(() => {
                          const bulkEligible = view.matches.filter((_, bulkIndex) => questsViewUpdateBaseKk(view, bulkIndex) >= 0.1).length;
                          return (
                            <span className="flex flex-col items-center gap-1">
                              <span>Atualizar</span>
                              {view.matches.length > 0 && (questsViewBulkDone ? (
                                <span className={`inline-flex items-center gap-1 text-[8px] font-black tracking-wide ${questsViewBulkDone.ok ? "text-emerald-300" : "text-rose-300"}`} title={questsViewBulkDone.message}>
                                  {questsViewBulkDone.ok ? <Check size={10} className="flex-shrink-0" /> : <AlertTriangle size={10} className="flex-shrink-0" />}
                                  <span className="max-w-[104px] truncate">{questsViewBulkDone.message}</span>
                                </span>
                              ) : (
                                <span className="flex flex-wrap items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    disabled={bulkEligible === 0 || questsViewUpdateBusy}
                                    onClick={() => { setQuestsViewUpdateConfirm(null); setQuestsViewBulkConfirm(prev => (prev === "all" ? null : "all")); }}
                                    className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors cursor-pointer ${questsViewBulkConfirm === "all" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                                    title={bulkEligible > 0 ? `EM LOTE — atualizar em todos os servidores: gravar o valor base dos ${bulkEligible} item(ns) deste personagem na Lista de Itens de TODOS os servidores. Itens de outros personagens não são alterados. Valores editados nas linhas são respeitados.` : "Nenhum item com valor base válido — nada a atualizar."}
                                  >
                                    <Globe size={9} className="flex-shrink-0" /> Todos
                                  </button>
                                  <button
                                    type="button"
                                    disabled={bulkEligible === 0 || questsViewUpdateBusy}
                                    onClick={() => { setQuestsViewUpdateConfirm(null); setQuestsViewBulkConfirm(prev => (prev === "server" ? null : "server")); }}
                                    className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors cursor-pointer ${questsViewBulkConfirm === "server" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                                    title={bulkEligible > 0 ? `EM LOTE — atualizar neste servidor: gravar o valor base dos ${bulkEligible} item(ns) deste personagem SOMENTE na Lista de Itens de ${view.server} — demais servidores e itens de outros personagens não são alterados. Valores editados nas linhas são respeitados.` : "Nenhum item com valor base válido — nada a atualizar."}
                                  >
                                    <RefreshCw size={9} className="flex-shrink-0" /> Servidor
                                  </button>
                                </span>
                              ))}
                            </span>
                          );
                        })()}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {/* Confirmação do LOTE (88ª) — mesmo padrão visual das
                      confirmações individuais (linha âmbar inline): o 1º
                      clique nos botões do cabeçalho NUNCA executa. */}
                  {isBossUser && questsViewBulkConfirm && !questsViewBulkDone && (() => {
                    const bulkEligible = view.matches.filter((_, bulkIndex) => questsViewUpdateBaseKk(view, bulkIndex) >= 0.1).length;
                    const bulkSkipped = view.matches.length - bulkEligible;
                    return (
                      <tr className="border-b border-[var(--th-line)]/25 bg-amber-500/5">
                        <td colSpan={7} className="px-1.5 py-1.5">
                          <span className="inline-flex flex-wrap items-center gap-1.5 text-[9px] text-amber-200">
                            <AlertTriangle size={10} className="flex-shrink-0 text-amber-300" />
                            <span>
                              Gravar o valor base de <span className="font-bold">{bulkEligible} item(ns)</span> encontrados em <span className="font-bold">“{view.name}”</span> {questsViewBulkConfirm === "all" ? "na Lista de Itens de TODOS os servidores" : <>SOMENTE na lista de <ServerNameBadge server={view.server} nameClassName="font-bold" className="align-middle" /> (demais servidores intactos)</>}?
                              {bulkSkipped > 0 && <> <span className="text-slate-400">({bulkSkipped} sem valor base será(ão) ignorado(s).)</span></>}
                              {" "}Somente os itens deste personagem são alterados.
                            </span>
                            <button
                              type="button"
                              disabled={questsViewUpdateBusy}
                              onClick={confirmQuestsViewBulkUpdate}
                              className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {questsViewUpdateBusy ? <RefreshCw size={9} className="animate-spin flex-shrink-0" /> : <Check size={9} className="flex-shrink-0" />} {questsViewUpdateBusy ? "Atualizando…" : "Confirmar"}
                            </button>
                            <button
                              type="button"
                              disabled={questsViewUpdateBusy}
                              onClick={() => setQuestsViewBulkConfirm(null)}
                              className="rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-slate-300 hover:bg-slate-500/20 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <X size={9} className="flex-shrink-0" /> Cancelar
                            </button>
                          </span>
                        </td>
                      </tr>
                    );
                  })()}
                  {view.matches.length === 0 && (
                    <tr>
                      {/* Personagem só com Ouro relevante (> 1kk): sem itens
                          monitorados — o total vem exclusivamente do Ouro,
                          detalhado logo abaixo. */}
                      <td colSpan={isBossUser ? 7 : 5} className="px-1.5 py-2.5 text-center italic text-slate-500">
                        Nenhum item monitorado encontrado — o valor deste personagem vem apenas do Ouro.
                      </td>
                    </tr>
                  )}
                  {view.matches.map((match, index) => {
                    const key = questsViewItemKey(index, match.foundName);
                    const itemKk = effItemKk(index, match);
                    const overridden = Math.abs(itemKk - Number(match.totalKk || 0)) > 0.0001;
                    // Coluna "Atualizar" (Boss): valor BASE que será gravado
                    // na Lista de Itens — FONTE ÚNICA questsViewUpdateBaseKk
                    // (72ª): com o Total da linha EDITADO, o base é derivado
                    // do valor digitado (total ÷ QTD ÷ (1 + 0,3 × tier));
                    // sem edição, o base da consulta (comportamento antigo).
                    // Sem base válida, os botões ficam desabilitados.
                    const rowBaseKk = questsViewUpdateBaseKk(view, index);
                    const rowCanUpdate = rowBaseKk >= 0.1;
                    const rowItemLabel = match.watchedName || parseTieredItemName(match.foundName).baseName;
                    const rowConfirm = questsViewUpdateConfirm?.index === index ? questsViewUpdateConfirm : null;
                    const rowDone = questsViewUpdateDone?.index === index ? questsViewUpdateDone : null;
                    return (
                    <Fragment key={`${match.foundName}-${index}`}>
                    <tr className={`border-b border-[var(--th-line)]/25 ${rowConfirm ? "!border-b-0 bg-amber-500/5" : ""}`}>
                      <td className="px-1.5 py-1.5 text-left">
                        {/* Nome do item = botão de copiar (mesmo padrão do
                            nome de personagem): copia SOMENTE o nome. */}
                        <button
                          type="button"
                          onClick={() => copyQuestsViewItemName(match.foundName, key)}
                          className="max-w-full rounded px-0.5 py-0.5 inline-flex items-center gap-1 min-w-0 cursor-pointer hover:bg-white/5 transition-colors text-left"
                          title="Clique para copiar o nome do item"
                        >
                          <span className="font-bold text-slate-100 truncate">{match.foundName}</span>
                          {copiedQuestsViewItemKey === key && <Check size={12} className="text-emerald-400 flex-shrink-0" />}
                        </button>
                      </td>
                      <td className="px-1.5 py-1.5 text-center font-mono">
                        {match.tier > 0
                          ? <span className="text-fuchsia-300 font-bold" title={`+${match.tier * 30}% sobre o valor base`}>{match.tier}</span>
                          : <span className="text-slate-600">—</span>}
                      </td>
                      <td className="px-1.5 py-1.5 text-center font-mono text-slate-200">{match.amount}</td>
                      {/* VALOR BASE (120ª — Boss): campo espelha o valor
                          OFICIAL vivo da Lista de Itens de <ServerNameBadge server={view.server} className="align-middle" />;
                          salvar grava pelo mecanismo único oficial (escopo
                          servidor). Item fora da lista = campo vazio
                          (salvar cadastra). NUNCA altera o Total ao lado. */}
                      {isBossUser && (() => {
                        const listedItem = findServerWatchedItem(questsViewWatchedByServer, view.server, rowItemLabel);
                        const liveBaseText = listedItem ? questsViewInputText(listedItem.valueKk) : "";
                        const baseDraft = questsViewBaseInputs[key];
                        const baseValue = baseDraft ?? liveBaseText;
                        const baseDirty = baseDraft !== undefined && baseDraft !== liveBaseText;
                        const baseDone = questsViewBaseDone?.index === index ? questsViewBaseDone : null;
                        return (
                          <td className="px-1.5 py-1.5 text-right">
                            {baseDone ? (
                              <span className={`inline-flex items-center gap-1 text-[8px] font-black uppercase tracking-wide ${baseDone.ok ? "text-emerald-300" : "text-rose-300"}`} title={baseDone.message}>
                                {baseDone.ok ? <Check size={10} className="flex-shrink-0" /> : <AlertTriangle size={10} className="flex-shrink-0" />}
                                <span className="max-w-[72px] truncate">{baseDone.message}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 justify-end">
                                <input
                                  value={baseValue}
                                  onChange={event => setQuestsViewBaseInputs(prev => ({ ...prev, [key]: sanitizeDecimalKkText(event.target.value) }))}
                                  inputMode="decimal"
                                  aria-label={`Valor Base de ${rowItemLabel} (kk)`}
                                  placeholder="—"
                                  title={listedItem ? `Valor Base de "${rowItemLabel}" na Lista de Itens de ${view.server}: ${formatItemsKk(listedItem.valueKk)}. Edite e salve para atualizar a lista oficial (somente este servidor).` : `"${rowItemLabel}" ainda não está na Lista de Itens de ${view.server} — informe um valor e salve para cadastrar.`}
                                  className={`w-14 rounded border bg-black/40 px-1.5 py-0.5 text-right text-[10px] font-mono font-bold text-sky-200 outline-none transition-colors ${baseDirty ? "border-amber-500/60 focus:border-amber-400/80" : "border-[var(--th-line)]/60 focus:border-sky-500/50"}`}
                                />
                                <button
                                  type="button"
                                  disabled={questsViewUpdateBusy || parseDecimalKkText(baseValue) === null || !baseDirty}
                                  onClick={() => saveQuestsViewBaseValue(view, index)}
                                  title={baseDirty ? `Salvar ${baseValue}kk como Valor Base de "${rowItemLabel}" na Lista de Itens de ${view.server} (somente este servidor).` : "Edite o valor para salvar."}
                                  className="rounded border border-sky-500/40 bg-sky-500/10 p-0.5 text-sky-300 hover:bg-sky-500/20 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Check size={10} className="flex-shrink-0" />
                                </button>
                              </span>
                            )}
                          </td>
                        );
                      })()}
                      <td className="px-1.5 py-1.5 text-right">
                        <span className="inline-flex items-center gap-1 justify-end">
                          {overridden && <span className="rounded border border-fuchsia-500/40 bg-fuchsia-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-fuchsia-300" title={`Valor personalizado localmente (calculado pela consulta: ${formatItemsKk(Number(match.totalKk || 0))})`}>local</span>}
                          <input
                            value={questsViewInputs.items[key] ?? ""}
                            onChange={event => setItemValue(index, match, event.target.value)}
                            inputMode="decimal"
                            title="Valor considerado para este item (kk) — personalização local: apague para voltar ao automático da consulta."
                            className="w-16 rounded border border-[var(--th-line)]/60 bg-black/40 px-1.5 py-0.5 text-right text-[10px] font-mono font-bold text-amber-200 outline-none focus:border-fuchsia-500/50"
                          />
                        </span>
                      </td>
                      <td className="px-1.5 py-1.5 text-right font-mono font-bold text-emerald-300" title="Conversão do Total (kk) deste item pelo Valor do Coin informado acima.">{questsViewRcText(viewCoinRate, itemKk)}</td>
                      {/* ATUALIZAR (66ª — Boss): grava o valor BASE deste
                          item na Lista de Itens oficial. 1º clique só abre a
                          confirmação; durante a operação os botões ficam
                          bloqueados; o feedback substitui os botões por
                          2,5s. */}
                      {isBossUser && (
                        <td className="px-1.5 py-1.5 text-center">
                          {rowDone ? (
                            <span className={`inline-flex items-center gap-1 text-[8px] font-black uppercase tracking-wide ${rowDone.ok ? "text-emerald-300" : "text-rose-300"}`} title={rowDone.message}>
                              {rowDone.ok ? <Check size={10} className="flex-shrink-0" /> : <AlertTriangle size={10} className="flex-shrink-0" />}
                              <span className="max-w-[90px] truncate">{rowDone.message}</span>
                            </span>
                          ) : (
                            /* flex-wrap (77ª): sem espaço, "Servidor" desce
                               para a linha de baixo em vez de alargar a
                               coluna e forçar rolagem horizontal. */
                            <span className="flex flex-wrap items-center justify-center gap-1">
                              <button
                                type="button"
                                disabled={!rowCanUpdate || questsViewUpdateBusy}
                                onClick={() => setQuestsViewUpdateConfirm(prev => (prev?.index === index && prev.scope === "all" ? null : { index, scope: "all" }))}
                                className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors ${rowConfirm?.scope === "all" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                                title={rowCanUpdate ? `Atualizar em todos os servidores: gravar ${formatItemsKk(rowBaseKk)} como valor base de "${rowItemLabel}" na Lista de Itens (guia Personagens com Itens) de TODOS os servidores.${overridden ? " Valor derivado do Total editado nesta linha (total ÷ QTD ÷ Tier)." : ""}` : "Valor base indisponível para este item — nada a atualizar."}
                              >
                                <Globe size={9} className="flex-shrink-0" /> Todos
                              </button>
                              <button
                                type="button"
                                disabled={!rowCanUpdate || questsViewUpdateBusy}
                                onClick={() => setQuestsViewUpdateConfirm(prev => (prev?.index === index && prev.scope === "server" ? null : { index, scope: "server" }))}
                                className={`rounded border px-1 py-0.5 inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wide transition-colors ${rowConfirm?.scope === "server" ? "border-amber-500/60 bg-amber-500/20 text-amber-200" : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"} disabled:opacity-40 disabled:cursor-not-allowed`}
                                title={rowCanUpdate ? `Atualizar neste servidor: gravar ${formatItemsKk(rowBaseKk)} como valor base de "${rowItemLabel}" SOMENTE na lista de ${view.server} — os demais servidores não são alterados.${overridden ? " Valor derivado do Total editado nesta linha (total ÷ QTD ÷ Tier)." : ""}` : "Valor base indisponível para este item — nada a atualizar."}
                              >
                                <RefreshCw size={9} className="flex-shrink-0" /> Servidor
                              </button>
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                    {/* Confirmação inline (mesmo padrão do "Atualizar" do
                        modal Detalhes da guia Itens): o 1º clique NUNCA
                        executa — só esta linha confirma. */}
                    {isBossUser && rowConfirm && !rowDone && (
                      <tr className="border-b border-[var(--th-line)]/25 bg-amber-500/5">
                        <td colSpan={7} className="px-1.5 pb-1.5 pt-0">
                          <span className="inline-flex flex-wrap items-center gap-1.5 text-[9px] text-amber-200">
                            <AlertTriangle size={10} className="flex-shrink-0 text-amber-300" />
                            <span>
                              Gravar <span className="font-mono font-bold">{formatItemsKk(rowBaseKk)}</span> como valor base de <span className="font-bold">“{rowItemLabel}”</span> {rowConfirm.scope === "all" ? "na Lista de Itens de TODOS os servidores" : <>SOMENTE na lista de <ServerNameBadge server={view.server} nameClassName="font-bold" className="align-middle" /> (demais servidores intactos)</>}?
                            </span>
                            <button
                              type="button"
                              disabled={questsViewUpdateBusy}
                              onClick={confirmQuestsViewOfficialUpdate}
                              className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-emerald-300 hover:bg-emerald-500/25 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {questsViewUpdateBusy ? <RefreshCw size={9} className="animate-spin flex-shrink-0" /> : <Check size={9} className="flex-shrink-0" />} {questsViewUpdateBusy ? "Atualizando…" : "Confirmar"}
                            </button>
                            <button
                              type="button"
                              disabled={questsViewUpdateBusy}
                              onClick={() => setQuestsViewUpdateConfirm(null)}
                              className="rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 inline-flex items-center gap-1 font-black uppercase tracking-wide text-slate-300 hover:bg-slate-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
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
                  {showGoldRow && (
                    <tr className="border-b border-[var(--th-line)]/25">
                      <td className="px-1.5 py-1.5 text-left font-bold text-yellow-300" title="Ouro lido na página do leilão, convertido para kk (1.000.000 gold = 1kk) e somado ao total — uma única vez.">Ouro</td>
                      <td className="px-1.5 py-1.5 text-center font-mono"><span className="text-slate-600">—</span></td>
                      <td className="px-1.5 py-1.5 text-center font-mono"><span className="text-slate-600">—</span></td>
                      {/* Ouro não é item da Lista de Itens — sem Valor Base. */}
                      {isBossUser && <td className="px-1.5 py-1.5 text-right"><span className="text-slate-600">—</span></td>}
                      <td className="px-1.5 py-1.5 text-right">
                        <span className="inline-flex items-center gap-1 justify-end">
                          {Math.abs(effGoldKk - autoGoldKk) > 0.0001 && <span className="rounded border border-fuchsia-500/40 bg-fuchsia-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-fuchsia-300" title={`Valor personalizado localmente (lido na consulta: ${formatItemsKk(autoGoldKk)})`}>local</span>}
                          <input
                            value={questsViewInputs.gold}
                            onChange={event => {
                              const text = event.target.value;
                              setQuestsViewInputs(prev => ({ ...prev, gold: text }));
                              if (!viewKey) return;
                              const parsed = parseQuestsViewNumber(text);
                              updateQuestsViewOverride(viewKey, prev => ({
                                ...prev,
                                goldKk: parsed !== null && Math.abs(parsed - autoGoldKk) > 0.0001 ? parsed : undefined,
                              }));
                            }}
                            inputMode="decimal"
                            title="Valor do Ouro (kk) considerado — personalização local: apague para voltar ao automático da consulta."
                            className="w-16 rounded border border-[var(--th-line)]/60 bg-black/40 px-1.5 py-0.5 text-right text-[10px] font-mono font-bold text-yellow-300 outline-none focus:border-fuchsia-500/50"
                          />
                        </span>
                      </td>
                      <td className="px-1.5 py-1.5 text-right font-mono font-bold text-emerald-300" title="Conversão do Ouro (kk) pelo Valor do Coin informado acima.">{questsViewRcText(viewCoinRate, effGoldKk)}</td>
                      {/* Ouro não é item da Lista de Itens — sem atualização. */}
                      {isBossUser && <td className="px-1.5 py-1.5 text-center"><span className="text-slate-600">—</span></td>}
                    </tr>
                  )}
                </tbody>
              </table>

              <div className="rounded-lg border border-fuchsia-500/25 bg-fuchsia-500/5 px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                <span className="text-slate-300">
                  Total do personagem: <span className="font-mono font-bold text-amber-200">{formatItemsKk(effTotalKk)}</span>
                  {hasValueOverride ? (
                    <span className="ml-1 rounded border border-fuchsia-500/40 bg-fuchsia-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-fuchsia-300" title={`Total recalculado com os seus valores locais (automático da consulta: ${formatItemsKk(view.effectiveKk)})`}>
                      local
                    </span>
                  ) : view.isManual && (
                    <span className="ml-1 rounded border border-fuchsia-500/40 bg-fuchsia-500/15 px-1 py-px text-[7px] font-black uppercase tracking-wide text-fuchsia-300" title={`Correção manual feita na guia Itens (calculado: ${formatItemsKk(view.calculatedKk)})`}>
                      manual
                    </span>
                  )}
                </span>
                <span className="text-slate-300" title="Total do personagem convertido para RC pelo Valor do Coin informado acima — mesma função de conversão do restante do aplicativo.">
                  Total em RC: <span className="font-mono font-bold text-emerald-300">{questsViewRcText(viewCoinRate, effTotalKk)}</span>
                </span>
                <span className="text-[9px] text-slate-500 basis-full">
                  Dados da última consulta da guia Itens — nenhuma nova consulta. Tier: valor base × (1 + 0,3 × Tier) × quantidade. Conversão RC: floor(kk ÷ cotação × 1000). Personalizações: apenas locais, descartadas quando o personagem sai da lista.
                </span>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Confirmação do "Concluir agora". Cancelar não faz NADA: a consulta
          segue rodando exatamente como estava, sem nenhum efeito colateral —
          o pedido só é enviado ao processo principal em `confirmStopNow`. */}
      <ConfirmModal
        open={isStopConfirmOpen}
        title="Concluir a consulta agora"
        message={
          <>
            A consulta será <strong className="font-bold text-slate-100">encerrada imediatamente</strong>.
            Somente os personagens já analisados com sucesso até este momento
            serão salvos
            {activeTotal > 0 && (
              <> — <strong className="font-bold text-slate-100">{activeProcessed} de {activeTotal}</strong> processados até agora</>
            )}
            .
          </>
        }
        detail={
          "Personagens com falha, ainda em análise ou não verificados ficam de fora. "
          + "Os retries e navegadores pendentes não serão executados. "
          + "A lista resultante é marcada como incompleta e, por isso, exige sua confirmação antes de substituir a lista oficial."
        }
        confirmLabel="Concluir agora"
        cancelLabel="Continuar consultando"
        tone="neutral"
        onConfirm={confirmStopNow}
        onCancel={() => setIsStopConfirmOpen(false)}
      />

      {/* Seleção do navegador — exclusivo do Electron. Cancelar não inicia
          consulta alguma; confirmar dispara o fluxo normal com o mecanismo
          escolhido. */}
      <BazaarBrowserModal
        open={isBrowserModalOpen}
        allowForceQuery
        onCancel={() => setIsBrowserModalOpen(false)}
        onConfirm={(browserKey, browserOrder, cleanProfile, retryBrowsers, speedMode, retryCounts, method, questSource, forceQuery) => {
          setIsBrowserModalOpen(false);
          void handleFetchBazaar({ browserKey, browserOrder, cleanProfile, retryBrowsers, speedMode, retryCounts, method, questSource, forceQuery });
        }}
      />

      <FriendsSummaryModal
        isOpen={isFriendsSummaryOpen}
        onClose={() => setIsFriendsSummaryOpen(false)}
        characters={sharedCharacters}
        waitingList={waitingList}
        activeParties={activeParties}
        filters={effFriendsFilters}
        onOpenFilters={() => setIsFriendsSummaryFiltersOpen(true)}
      />

      {/* Auto Bid — somente Boss + Electron. Nenhum efeito na versão Web.
          Oculto no modo demonstrativo do tutorial: o tour mostra apenas a
          experiência do usuário comum. */}
      {isBossUser && isElectron && !demoMode && (
        <AutoBidModal
          open={isAutoBidOpen}
          onClose={() => setIsAutoBidOpen(false)}
          characters={autoBidCharacters.map(auction => ({
            id: String(auction.id || ""),
            name: auction.name || "",
            server: auction.server || "",
            vocation: auction.vocation || "",
            url: auction.url || "",
            auctionEndTs: auction.auctionEndTs ?? null,
          }))}
          interests={bazaarInterests}
          currentUserUid={currentUser?.uid || null}
          bazaarVersion={officialMetadata?.version || ""}
        />
      )}

      <OverviewFiltersModal
        open={isFriendsSummaryFiltersOpen}
        // Acima do FriendsSummaryModal (z-[9999]) para abrir SOBRE ele.
        // Fechar aqui não fecha o Resumo de Amigos.
        zIndexClassName="z-[10000]"
        onClose={() => setIsFriendsSummaryFiltersOpen(false)}
        questFilter={friendsSummaryQuestFilter}
        setQuestFilter={setFriendsSummaryQuestFilter}
        templateType={friendsSummaryTemplateType}
        setTemplateType={setFriendsSummaryTemplateType}
        minLevels={friendsSummaryMinLevels}
        setMinLevels={setFriendsSummaryMinLevels}
        useCharacters={friendsSummaryUseCharacters}
        setUseCharacters={setFriendsSummaryUseCharacters}
        useWaitingList={friendsSummaryUseWaitingList}
        setUseWaitingList={setFriendsSummaryUseWaitingList}
        onReset={resetFriendsSummaryFilters}
      />

      {/* Modal dedicado de seleção de usuários — botão "Filtrar Usuários" do
          quadro "Última consulta". Mesmo estado unificado da Visão Geral
          (useOverviewFilters); alterações refletem lá na hora. Acima do
          FriendsSummaryModal (z-[9999]) caso esteja aberto por trás. */}
      <UserFilterModal
        open={isUserFilterOpen}
        zIndexClassName="z-[10000]"
        onClose={() => setIsUserFilterOpen(false)}
      />

      <BazaarSearchFiltersModal
        isOpen={isFiltersModalOpen}
        onClose={() => setIsFiltersModalOpen(false)}
        vocations={VOCATIONS}
        vocationLevels={vocationLevels}
        onVocationLevelChange={setVocationLevel}
        serverOptions={serverOptions}
        serverSelectionMode={serverSelectionMode}
        selectedServers={selectedServers}
        onServerSelectionModeChange={setServerSelectionMode}
        onSelectedServersChange={setSelectedServers}
        maxValue={maxValue}
        onMaxValueChange={setMaxValue}
        soulwarFilter={soulwarFilter}
        onSoulwarFilterChange={setSoulwarFilter}
        sanguineFilter={sanguineFilter}
        onSanguineFilterChange={setSanguineFilter}
        cryptFilter={cryptFilter}
        onCryptFilterChange={setCryptFilter}
        endUntil={endUntil}
        onEndUntilChange={setEndUntil}
        endUntilMode={endUntilMode}
        onEndUntilModeChange={setEndUntilMode}
        endUntilAutoTime={endUntilAutoTime}
        onEndUntilAutoTimeChange={value => setEndUntilAutoTime(normalizeEndUntilAutoTime(value))}
        endUntilAutoDays={endUntilAutoDays}
        onEndUntilAutoDaysChange={value => setEndUntilAutoDays(normalizeEndUntilAutoDays(value))}
        autoEndUntilPreview={formatEndUntilForDisplay(computeAutoEndUntilFromTime(timezoneOffsetMinutes, endUntilAutoTime, endUntilAutoDays))}
      />
    </div>
  );
}

function BazarVipAccessPanel() {
  const benefits = [
    "Busca automática dos melhores personagens do Character Bazaar",
    "Filtros avançados por servidor, level, vocação, quests, valor e encerramento",
    "Consulta automática de Soul War, Sanguine e Graveborn via Bosstiary",
    "Resumo inteligente dos servidores e recomendação de compras",
    "Lista oficial compartilhada, interesses e alertas de encerramento",
  ];
  const upcoming = [
    "Compra automática de personagens",
    "Histórico de oportunidades",
    "Ranking das melhores ofertas",
    "Comparativo de preços",
    "Estatísticas de mercado",
  ];

  return (
    <div className="h-full w-full overflow-hidden relative bg-cover bg-center" style={{ backgroundImage: `url(${bazarBgUrl})` }}>
      <div className="absolute inset-0 bg-[var(--th-n-deep)]/90 pointer-events-none" />
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[8%] left-[12%] w-[35%] h-[35%] rounded-full bg-amber-500/10 blur-[110px]" />
        <div className="absolute bottom-[8%] right-[12%] w-[35%] h-[35%] rounded-full bg-purple-500/10 blur-[120px]" />
      </div>

      <div className="relative z-10 h-full flex items-center justify-center p-4">
        <div className="w-full max-w-4xl rounded-3xl border border-amber-500/25 bg-[var(--th-n-raised)]/92 backdrop-blur-md shadow-2xl shadow-black/60 overflow-hidden">
          <div className="px-6 py-6 border-b border-[var(--th-line)]/60 bg-gradient-to-r from-amber-950/20 via-[var(--th-bg-raised)] to-purple-950/20 text-center">
            <div className="mx-auto mb-3 w-16 h-16 rounded-2xl border border-amber-500/30 bg-amber-500/10 flex items-center justify-center shadow-[0_0_32px_color-mix(in_oklab,var(--color-amber-500)_14%,transparent)]">
              <Crown size={30} className="text-amber-300" />
            </div>
            <h2 className="text-2xl font-black bg-gradient-to-r from-amber-200 via-yellow-400 to-amber-500 bg-clip-text text-transparent tracking-tight">
              Painel Bazaar VIP
            </h2>
            <p className="mt-2 text-sm text-slate-400 max-w-2xl mx-auto leading-relaxed">
              Tenha acesso ao sistema inteligente de monitoramento do Character Bazaar e encontre oportunidades com filtros, quests, recomendações e alertas.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-5">
            <section className="rounded-2xl border border-[var(--th-line)]/60 bg-black/25 p-4 space-y-3">
              <div className="flex items-center gap-2 text-amber-300 font-black uppercase tracking-wide text-xs">
                <Sparkles size={15} /> Benefícios VIP
              </div>
              <div className="space-y-2">
                {benefits.map(item => (
                  <div key={item} className="flex items-start gap-2 text-xs text-slate-300 leading-relaxed">
                    <CheckCircle2 size={14} className="text-emerald-400 flex-shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-purple-500/20 bg-purple-500/[0.04] p-4 space-y-3">
              <div className="flex items-center gap-2 text-purple-300 font-black uppercase tracking-wide text-xs">
                <ShoppingBag size={15} /> Recursos futuros
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {upcoming.map(item => (
                  <div key={item} className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] text-slate-300">
                    {item}
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 leading-relaxed">
                O Painel Bazaar é uma ferramenta premium. Ative seu VIP para visualizar a lista oficial, interesses, alertas e recomendações de compra.
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BazarPanel(props: BazarPanelProps) {
  const { userProfile } = useAuth();
  // MODO DEMO (tutorial): o gate VIP é ignorado para que QUALQUER usuário
  // veja o painel por dentro com os dados fictícios — a permissão real do
  // usuário não muda em nada (fora do tutorial o gate segue idêntico).
  const hasAccess = !!props.demoBazaar || userProfile?.role === "Boss" || userProfile?.role === "VIP";
  if (!hasAccess) return <BazarVipAccessPanel />;
  return <BazarPanelContent {...props} />;
}