# Servidores dinâmicos e merge — auditoria e proposta

## Situação desta entrega

**Ainda não há gerenciamento dinâmico ou merge operacional.** Foi criado apenas um núcleo experimental de regras de identidade e testes puros; ele não está ligado ao BossAdminPanel, ao Firestore, à interface, ao Electron nem às Cloud Functions. Não inicializa catálogo, não altera regras e não executa migrações. O modelo isolado não deve ser usado como autorização ou como formato final de persistência. A aplicação continua usando a lista antiga.

Foi escolhido não ativar um catálogo parcialmente integrado: isso faria alguns clientes aceitarem novos servidores enquanto outras partes os ignorariam ou usariam valores incorretos. Não houve deploy ou alteração de dados reais.

## Decisões explícitas para o merge

- O resultado deve ser uma **nova identidade**. As identidades de origem e seus históricos continuam preservados.
- O resultado começa **sem cotação de compra ou venda de RC e sem preços globais de itens**. O Boss os configura depois; não se escolhe, soma, copia ou faz média dos valores das origens.
- O acesso histórico deve distinguir a origem original do sucessor atual. Aliases não significam que dados financeiros de origens distintas possam ser somados ou que timestamps antigos tenham ocorrido no servidor resultante.
- Essas decisões não definem automaticamente o tratamento de cada dado pessoal/local, filtros, períodos de vigência de nome ou exceções históricas ambíguas; eles exigem desenho e testes antes do corte.

## Auditoria da arquitetura existente

1. `src/constants/servers.ts` define servidores, metadados e aliases em código. `serverKey` usa o nome normalizado em minúsculas como identidade; nomes desconhecidos retornam chave vazia. Existem aliases de merges anteriores e nomes aposentados sem sucessor automático. Por exemplo, a divisão antiga de Infernum não deve ser inferida. Alguns aliases já colapsam nomes antigos para o sucessor: isso impede reconstruir a identidade original quando a origem deixou de ser armazenada.
2. Ao menos 40 arquivos referenciam diretamente os símbolos da lista ou normalização central. Há estruturas criadas no carregamento do módulo, como `validServers` nas preferências de gráfico e `OFFICIAL_SERVER_KEYS` em `bazaarWatchedItems`. Substituir somente o array não atualiza essas cópias nem força renderização React. Há consumidores de `OFFICIAL_SERVERS`, `SERVER_META`, listas fixas e valores memorizados.
3. `appSettings/global` contém cotações RC de venda e compra e `expectedProfitItemValues`, indexadas por nome/chave. O histórico de RC usa documentos por chave de servidor em `coinRateHistoryByServer` e arquivos separados. Trocar chaves diretamente pode tornar histórico inacessível ou misturar séries. O autosave RC já compara valores em transação; a troca de identidade deve preservá-lo e continuar protegendo servidores independentes.
4. Personagens, PTs, filtros, configurações, itens e dados do Bazaar usam combinações de strings armazenadas, chaves derivadas e caches locais; backups e snapshots históricos também podem conter nomes originais. O fluxo de origem precisa ser auditado por coleção antes de qualquer migração. Não associar leilões diferentes pelo nome de personagem.
5. `functions/src/telegramCore.ts` possui normalização própria, e Telegram/Bazaar watchers leem cotações por chave derivada do nome. Ranking de backend também conserva nomes como chaves. O Admin SDK ignora regras Firestore; simplesmente atualizar a interface ou rules não implementa o controle nem a resolução no backend.
6. `firestore.rules` hoje autoriza o Boss a escrever em `appSettings`, mas não valida um catálogo dinâmico, unicidade global, cadeias de sucessores ou atomicidade de um merge. Esse acesso genérico não substitui uma operação de backend validada. O cliente não deve poder contornar validações por gravação direta.
7. Electron compartilha parte do cliente, mas scripts e processos separados também devem ser inspecionados e atualizados. Um navegador aberto com versão antiga continuará usando a lista estática mesmo que a nuvem mude. Não há como garantir compatibilidade de clientes antigos apenas com uma alteração de dados.

## Estratégia recomendada

- Cadastro durável com ID opaco imutável, nome de exibição, aliases reservados, metadados PvP/transferência, estado e `successorId`. Resolver **origem histórica** e **servidor atual** como operações separadas. Não reutilizar nomes/aliases históricos sem uma política explícita; rejeitar colisões normalizadas e ciclos.
- Publicar uma visão versionada e validada para leitura, aproveitando um listener compartilhado por cliente, com hidratação antes do uso e estados de erro explícitos. Componentes devem derivar seletores e conjuntos do catálogo observado em vez de manter cópias estáticas. Clientes não devem cair silenciosamente em catálogo antigo quando a operação puder gravar dados financeiros.
- Operações administrativas através de backend autenticado que confira cargo Boss e status atuais, valide entrada, confira revisão, IDs, aliases reservados, origens ativas e impedimento de ciclos. Atualizar catálogo, índice de nomes e registro de auditoria atomicamente ou por protocolo com estado de operação e retomada. As regras devem impedir gravação direta não validada; acesso de leitura deve respeitar o perfil de cada rota, inclusive formulário público, que exige análise própria. Arquivar eventos em documentos próprios, não num array crescente em um documento limitado a 1 MiB.
- A operação de merge deve registrar ator, horário do servidor, IDs de origem/resultado e versão da operação. Criar resultado vazio sem dados econômicos. Guardar linhagem e histórico sem converter automaticamente dados de outra entidade. A apresentação deve permitir consultar fontes antigas e compará-las sem atribuir preços antigos ao novo servidor.
- Migração compatível deve começar com mapeamento determinístico dos servidores conhecidos, aliases exatos e exceções aposentadas, revisão de dados ambíguos e execução idempotente com checkpoint, comparação de integridade e possibilidade de pausa. Dados sem origem inequívoca ficam marcados para revisão, não inventados. Não reescrever o histórico até provar que cada leitura distingue origem e sucessor; evitar alteração destrutiva.
- Renomeação mantém ID e reserva nome anterior como alias; não pode reescrever fatos históricos. Desativação precisa política independente para registros futuros e antigos. Desfazer merge só é seguro antes de referências/escritas subsequentes, mediante verificação transacional; depois exige operação compensatória planejada, nunca apagar histórico.
- Implantação em fases: testes de regras/emulador e migração em ambiente isolado; leitores novos compatíveis com dados antigos; compatibilidade de versão entre web/Electron/backend; backend e rules aprovados; verificação de clientes antigos e só então ativação administrativa. A publicação e qualquer migração real exigem autorização separada.

## Custos e limitações

Um listener compartilhado do catálogo pequeno evita um listener por servidor; ele implica leituras iniciais, por alteração e eventuais reconexões, além de download. Índice de nomes e eventos separados implicam leituras/escritas por operação administrativa, transações e retries. Documentos por servidor/alias permitem crescimento e regras de índice, mas podem exigir múltiplas leituras e limitações de transação; uma visão materializada exige manutenção e controle de tamanho. O custo real depende do formato, volume, reconexões e tarifas vigentes; não há medição de produção nesta análise.

## Núcleo experimental incluído

`src/utils/serverRegistryCore.ts` modela IDs, nomes, aliases, sucessores e eventos, com operações puras de criar, editar/renomear e merge e resolução separada da origem e do sucessor. Rejeita conflitos evidentes, origens repetidas/inativas e ciclos na resolução; não carrega nem valida o estado remoto, não garante unicidade concorrente no backend e não é uma migração. O arquivo de teste simula esses casos sem Firebase. Ele é apenas ponto de partida, não uma funcionalidade disponibilizada ao usuário.
