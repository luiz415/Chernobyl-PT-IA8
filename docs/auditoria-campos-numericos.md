# Campos numéricos — auditoria e progresso

## Escopo efetivamente concluído

Foi feito um levantamento estático inicial dos inputs do projeto (222 ocorrências de `<input`/`<Input` ou `contentEditable` encontradas na busca inicial; não são necessariamente 222 campos numéricos distintos) e uma análise detalhada do modal RC Servidores. **A auditoria e a padronização do aplicativo inteiro ainda não estão concluídas.** As ocorrências em componentes dinâmicos, campos sem `inputMode` e entradas derivadas também precisam de revisão manual, assim como as rotas de persistência e regras de backend de cada domínio.

## Corrigido nesta entrega

- RC Servidores: compra, venda e Taxa Market rejeitam edições e colagens contendo letras, sinais, separadores repetidos ou mais casas decimais do que cada campo admite. A edição inválida é rejeitada inteira, o valor anterior é mantido e uma mensagem é exibida; tentamos manter o cursor próximo do ponto editado. Vazio, separador final e apagar/substituir continuam disponíveis como rascunhos. Ponto e vírgula são aceitos como separador decimal.
- A cotação de compra e venda continua validada ao salvar: somente número positivo com no máximo uma casa; apagar a cotação tem o significado existente de removê-la. Taxa deve ter de zero a 100 e até duas casas. Prévia ignora rascunhos inválidos. As funções de persistência já possuem verificações numéricas, mas isso não é prova de validação backend universal.
- `src/utils/numericDraft.ts` contém um validador reutilizável para rascunhos decimais não negativos e rejeição de edição; ele **não** foi aplicado automaticamente a outros campos porque podem permitir sinal, casas diferentes, percentuais, máscaras ou separadores de milhar.

## Levantamento e pendências prioritárias

| Área | Evidências do levantamento | Situação |
|---|---|---|
| RC Servidores | Compra/taxa aceitavam qualquer texto; venda removia caracteres mas permitia separadores múltiplos | Corrigido conforme acima; exige teste real com teclado, colagem e composição IME em navegador/Electron. |
| Conversor RC/KK/R$ (`CurrencyCalculator`) | Entradas decimais e parsers próprios (`parseFloat`) | Pendente verificar formato, rascunho, limites, colagem, precisão e persistência de cada caminho. |
| Rentabilidade (`ExpectedProfitModal`) | Entradas decimais de valores e preços | Pendente verificar formatos e limites específicos, cálculo e persistência. |
| Bazaar (`BazarPanel`, `BazaarItemsPanel`) | Inputs para lances, valores, totais e filtros numéricos; alguns já têm sanitização específica | Pendente auditar cada campo e a identidade de leilão/servidor; não confundir total individual com valor base global. |
| Personagens (`CharacterModal`, `CharTable`, `PartyPanel`) | Level, valores, contadores; há conversão imediata com `parseInt` em alguns pontos | Pendente validar inteiros, limites de domínio, seleção e exclusões; `parseInt` pode aceitar prefixo numérico de texto inválido. |
| Administração (`BossAdminPanel`) | `type=number`, sanitização por regex e `parseInt`, valores mínimos e temporizadores | Pendente examinar cada regra de persistência e atualização de valor durante edição. `type=number` não garante rejeição uniforme de `e`, sinais ou colagem entre navegadores. |
| Formulário público e configurações (`PublicServiceForm`, `ServiceFormConfigModal`) | Inputs de levels e preços | Pendente revisar também validação das funções/regras de backend e clientes não confiáveis. |
| Venda/itens (`ItemSoldModal`, `MyItemsForSaleModal`, `FoundItemsModal`, `CharacterBazaarItemsModal`) | Quantidade e preços decimais | Pendente revisar unidades, precisão, sinal e validação das gravações e cálculos financeiros. |
| Filtros e configurações (`FilterTypes`, `WaitingListPanel`, `OverviewFiltersModal`, `NotificationSettingsModal`) | Há campos já filtrados por dígitos e `type=number`; filtros podem ter regras próprias | Pendente revisar sinal, filtros opcionais, limites e consistência. Não converter campos textuais genéricos. |
| Outros: rotação, cooldown, estatísticas, doações, aquisição, bids e serviço | Campos numéricos encontrados em diversos modais | Pendente revisão manual por domínio e testes de persistência. |

## Próximos passos

Inventariar cada entrada, ligar cada uma ao parser, cálculo e gravação reais; definir gramática, limites e mensagem por domínio; aplicar o utilitário apenas onde a semântica corresponde; validar também em serviços, Cloud Functions e regras quando aplicável. Testar digitação no meio, seleção, substituição, exclusão, colagem, IME, móvel e Electron e verificar casos numéricos extremos. Uma correção puramente visual não é proteção contra clientes que gravem diretamente no Firestore. Não houve deploy.
