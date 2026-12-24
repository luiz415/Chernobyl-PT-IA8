# Plano de implementação — servidores dinâmicos

## Objetivo e regras aprovadas

O cadastro de personagem não será reescrito em massa. Leituras operacionais resolvem o nome original para o sucessor atual, enquanto históricos financeiros, dados de leilões e snapshots conservam a identidade da época. O merge cria ID novo; exige PvP e transferência; a cotação RC nasce sem compra/venda; o Boss escolhe explicitamente a Lista de Itens de origem para cópia independente. Não usar nome do personagem para associar leilões.

## Etapas e critérios de conclusão

1. **Identidade:** catálogo versionado com IDs permanentes, metadados, nomes/aliases reservados e sucessores. Validar colisões, cadeias, ciclos e nomes legados ambíguos. Expor resolução histórica e operacional distintas; não tratar Infernum 1/2/3 como destino conhecido. Inicialização idempotente, sem substituir catálogo existente.
2. **Catálogo e administração:** operação autenticada no backend verifica Boss aprovado no próprio banco, valida todas as entradas e executa create/rename/merge com revisão concorrente e evento de auditoria. As rules negam gravação direta. O merge só publica após copiar a lista escolhida numa transação/protocolo retomável, sem copiar cotações. Interface BossAdminPanel deve prever revisão/confirmar e erros de conflito.
3. **Lista por servidor:** armazenar por ID imutável e revisão, com validação de conteúdo, limite de tamanho e atualização condicional; somente backend autenticado Boss grava. Listener compartilhado reflete atualizações; não misturar interesses pessoais ou totais dos leilões. Importar o snapshot local somente após o Boss selecionar explicitamente dispositivo/origem e confirmar; não sobrescrever lista remota existente automaticamente. O preço base importado é distinto de venda personalizada e de cotação RC.
4. **Leituras no app:** substituir usos de conjuntos e arrays estáticos feitos na inicialização por seletores reativos. Identidade operacional em cadastros, filtros, PTs e seletores; identidade histórica em gráficos RC, compras, snapshots e listas históricas. Atualizar cálculos/rankings e UI de consulta histórica; não mapear valores de origens para o novo ID por alias.
5. **Backend e integrações:** Telegram, watchers, ranking e Electron devem consumir resolução compatível, incluindo caches, processos em separado e consultas oficiais do Bazaar. Não associar pelo nome do personagem e manter ID de leilão. A forma de receber o catálogo no formulário público precisa de regras explícitas próprias.
6. **Compatibilidade e corte:** clientes antigos seguem usando listas fixas e podem sobrescrever listas locais/dados de personagem. Preparar bloqueio de versões incompatíveis no backend e atualização coordenada de web/Electron/funções antes de publicar merges. Modo offline e cache desatualizado não devem permitir gravações administrativas perigosas. Nenhuma migração real ou deploy sem autorização separada.
7. **Testes:** testes puros de resolução/históricos, listas e conflitos; emuladores de Auth/Firestore/Functions para regras, acesso Boss, concorrência, transações, interrupção e retomada; simulações multiusuário e clientes antigos; testes reais web/Electron/Telegram quando disponíveis. Comparar contagens e snapshots de origem, garantindo que históricos e cotações não mudam.

## Estado nesta entrega

**Parcial:** foi criada uma base backend para listas por servidor com validação, permissão Boss, transação de revisão e regras locais que negam escrita direta. Ela exige um futuro catálogo `serverCatalog/{id}` contendo `id`, `active` e `successorId`, e não possui cliente conectado. Não há interface de administração, importação, merge, publicação de catálogo nem resolução dinâmica integrada; listas locais atuais permanecem a fonte da aplicação. Testes são simulados, não há deploy. Não ativar merge em produção antes de concluir as demais etapas e validar o corte.


## Progresso da etapa de catálogo

Foi implementada a Function preparatória `manageServerCatalog` para criar, editar/renomear e realizar merge em transação, condicionada à existência de metadados de catálogo com `writeEnabled: true`; o merge exige também `mergeEnabled: true`. Esses campos não são graváveis diretamente por clientes nas regras propostas e **nenhum documento foi criado ou ativado**. A transação confere Boss aprovado, revisão do catálogo, índice de nomes/aliases, ID e lista órfã, além de registrar ator e operação. No merge ela exige origens ativas e uma lista remota explicitamente escolhida com revisão confirmada; copia a lista para o ID novo, preserva a original e não escreve cotações ou históricos RC. Não converte personagens nem leilões.

`projectServerCatalog` é uma projeção pura para distinguir IDs original e atual e validar aliases/sucessores. Ela não está ligada a listener nem aos componentes. O teste de backend usa simulação em memória, não o emulador Firestore e não prova regras nem concorrência real. A implementação ainda **não deve ser ativada**: faltam inicialização segura do catálogo e índice com TODOS os nomes/aliases legados, reconciliação de chaves financeiras por nome, clientes reativos, interface Boss, importação de listas locais, Telegram, compatibilidade de versões e testes em emulador. Um destino cujo nome coincida com uma chave financeira órfã pode parecer herdar valores nos leitores legados; isso deve ser detectado antes da ativação. `writeEnabled` e `mergeEnabled` não devem ser ligados apenas porque a Function existe.


## Progresso — inicialização e cópia assistida

O código agora contém inicializador transacional do catálogo legado e uma seção preparatória no BossAdminPanel que consulta/inicializa e permite copiar explicitamente uma lista local para um servidor. A cópia é sempre revisão zero e não substitui uma lista remota já existente. Persistem as etapas de leitura/escrita remota do Bazaar, gestão/merge na interface, resolução reativa em todos os consumidores, Telegram e testes com emuladores reais. A inicialização mantém as duas travas desligadas; não houve deploy ou migração.

## Progresso — interface e exibição no Telegram

A seção preparatória tem formulários de cadastro, edição/renomeação e merge, com seleção explícita de PVP, transferência, origens, lista remota e confirmação. O merge consulta a lista e sua revisão antes de enviar o comando; o backend verifica a revisão novamente na transação. Nesta etapa, **a execução da interface é restrita ao modo de desenvolvimento com emuladores**, e ainda depende das travas backend `writeEnabled`/`mergeEnabled`; inicialização não abre essas travas. Não há mecanismo de ativação em produção nesta entrega.

O Telegram possui preparação para resolver **somente o rótulo exibido** no `/bids` e nos avisos de encerramento. O ID do leilão e a consulta de RC continuam usando a referência original. O caminho dinâmico está desligado por padrão e exige `SERVER_CATALOG_TELEGRAM_ENABLED=true` no ambiente do backend e `telegramDisplayEnabled=true` nos metadados protegidos; sem a primeira trava não há leitura adicional. Não ativar antes do corte de todos os clientes e validação das referências históricas. Outras interações do Telegram ainda não estão integradas.

Os testes desta etapa usam mocks e testes puros; não são testes de emulador, interface visual ou dispositivos reais. Java, Firebase CLI e emuladores não estavam disponíveis neste ambiente. Permanecem pendentes a resolução dinâmica nos consumidores web/Electron, fontes de preços por servidor e sincronização efetiva das listas, compatibilidade de versões antigas e testes reais em emulador antes de qualquer ativação.

## Progresso — infraestrutura experimental de listas em lote

Foi acrescentado um serviço ainda **não conectado aos consumidores** para compartilhar um listener de listas por processo, distinguir cache de leitura confirmada, validar documentos completos e preparar alterações por revisão. Ausência de lista exige confirmação explícita para importação; conflito impede o envio de todo o lote. A gravação em lote verifica Boss aprovado, servidor ativo e revisões em uma transação; preserva metadados existentes e não escreve cotações RC. O serviço cliente permanece restrito ao ambiente de desenvolvimento configurado para emuladores. Testes locais usam mocks e não demonstram comportamento do Firestore real.

**Não concluído:** o Bazaar continua usando listas locais; não existe sincronização operacional nem integração dos demais consumidores. Não existe controle de versão verificável que impeça clientes já distribuídos de realizar operações legadas. Regras e código novos não foram implantados. O bloqueio efetivo depende de redesenhar e proteger todos os caminhos de escrita e acesso relevantes no backend, inclusive acessos legados; um campo de versão enviado pelo cliente ou um aviso na interface não é uma garantia. Manter as travas de catálogo e merge fechadas até implementar e testar esse corte, a integração e a reconciliação financeira, inclusive com emuladores e clientes antigos. Nenhum dado real foi migrado.

## Revisão — atualização persistida de personagens (requisito posterior)

O requisito mais recente substitui a opção anterior de preservar o campo de servidor dos personagens apenas resolvendo na leitura: será necessária migração persistida, separando identidade histórica e financeira. `docs/servidores-arquitetura-e-merge.md` registra os pontos de gravação identificados e as condições necessárias. Foi adicionada uma prévia isolada limitada aos arrays privados/compartilhados e uma trava incondicional no backend preparatório contra a publicação do merge incompleto, mesmo com flags abertas. Não há executor, inventário completo, corte de clientes antigos ou migração real/teste no Firebase. Não ativar.
