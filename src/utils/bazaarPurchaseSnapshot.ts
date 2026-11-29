// ============================================================================
// SNAPSHOT DE ITENS PARA A COMPRA — fonte ÚNICA (134ª).
// ============================================================================
//
// Função EXTRAÍDA do BazarPanel (corpo idêntico — mesma extração de padrão
// das 105ª/132ª): monta o `CharacterBazaarItemsSnapshot` persistido no
// personagem comprado a partir dos dados JÁ OBTIDOS — nenhuma nova consulta.
// Vive em utils porque agora TRÊS fluxos a usam:
//   • botão "+" da guia Quests (BazarPanel, como sempre);
//   • importação de compra via Telegram (telegramImportService → App), que
//     NÃO pode importar o BazarPanel (o painel é lazy no App);
//   • (a guia Itens mantém o builder próprio buildResultPurchaseItems, que
//     usa os ajustes locais do modal Detalhes — fluxo distinto, intacto.)
//
// DUAS fontes, mesma prioridade da coluna "Valor Itens (kk)":
//   1. LOCAL (dispositivo do Boss): última consulta da guia Itens, com os
//      matches COMPLETOS (item da lista, base, pós-Tier) e a correção manual;
//   2. EMBUTIDA (campos `items*` da lista oficial): matches resumidos
//      (foundName/tier/amount/totalKk); os campos ausentes são reconstruídos
//      pela MESMA fórmula oficial do Tier (unit = base × (1 + 0,3 × tier) ⇒
//      base = unit ÷ (1 + 0,3 × tier)) — nenhuma regra nova.
//
// PERSONALIZAÇÕES DO MODAL "VER" (QuestsViewOverride): valores efetivos
// importados; `manualTotalKk` zerado quando há override (precedência do
// modal — mesma regra `hasValueOverride`); `baseValueKk`/`unitValueKk`
// permanecem SEMPRE os oficiais. Sem itens em nenhuma fonte ⇒ `undefined`
// (personagem salvo sem `bazaarItems`; coluna Itens exibe "—").
// ============================================================================

import type { CharacterBazaarItemsSnapshot } from "../types";
import type { BazaarItemsCharacterResult } from "./bazaarWatchedItems";
import { hasRelevantLoot, questsViewItemKey, type QuestsViewOverride } from "./bazaarItemsDetailView";

/** Campos de itens EMBUTIDOS na lista oficial — forma mínima estrutural. */
export interface PurchaseEmbeddedItemsSource {
  server?: string;
  itemsTotalKk?: number;
  itemsGoldKk?: number;
  itemsMatches?: { foundName: string; tier: number; amount: number; totalKk: number }[];
}

export function buildPurchaseItemsSnapshot(
  localResult: BazaarItemsCharacterResult | undefined,
  auction: PurchaseEmbeddedItemsSource,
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
