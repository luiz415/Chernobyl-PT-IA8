// ============================================================================
// IDENTIDADE ESTÁVEL DE PERSONAGEM NO BAZAAR — `nome|servidor` (132ª)
// ============================================================================
//
// O ID de leilão morre a cada repostagem: o MESMO personagem que sai e volta
// à lista ganha um id novo, e qualquer personalização chaveada por id
// "desaparece" na consulta seguinte. A identidade estável é o par
// nome+servidor (um personagem só pode ter UM leilão ativo por vez), usado:
//   • pelos overrides locais do modal "Ver" da guia Quests;
//   • pelos ajustes de Total do modal Detalhes da guia Itens;
//   • pelas entradas de `bazaarItemValues/{uid}` no Firestore (o watcher do
//     Telegram busca por esta MESMA chave — espelho em telegramCore:
//     bazaarCharacterValueKey, mantido idêntico).
//
// Normalização: minúsculas, espaços internos colapsados, bordas aparadas.
// Sem nome OU sem servidor → "" (o chamador decide o fallback — em geral a
// chave legada por id de leilão).
// ============================================================================

export function bazaarCharacterKey(name?: string | null, server?: string | null): string {
  const normalizedName = String(name || "").replace(/\s+/g, " ").trim().toLowerCase();
  const normalizedServer = String(server || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalizedName || !normalizedServer) return "";
  return `${normalizedName}|${normalizedServer}`;
}
