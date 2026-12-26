# Inventário de arquivos — implementação de servidores

Lista comparada com `31ca2a1` (antes das mudanças de servidores), sem repetir as cópias integrais em `snapshot/`. Este inventário não indica que a funcionalidade esteja concluída.

- `docs/plano-servidores-dinamicos.md`
- `docs/servidores-arquitetura-e-merge.md`
- `firestore.rules`
- `functions/src/bazaarEndingWatch.ts`
- `functions/src/index.ts`
- `functions/src/serverCatalog.ts`
- `functions/src/serverCatalogCore.ts`
- `functions/src/serverCatalogInitialize.ts`
- `functions/src/serverCatalogSeed.ts`
- `functions/src/serverCharacterMigrationWorker.ts`
- `functions/src/serverDisplay.ts`
- `functions/src/serverDisplayCore.ts`
- `functions/src/serverItemList.ts`
- `functions/src/serverItemListCore.ts`
- `functions/src/serverMigrationStart.ts`
- `functions/src/telegramBot.ts`
- `src/components/BossAdminPanel.tsx`
- `src/components/ServerCatalogAdmin.tsx`
- `src/components/ServerCatalogOperations.tsx`
- `src/firebase/config.ts`
- `src/services/remoteServerLists.ts`
- `src/services/serverCatalogAdminService.ts`
- `src/utils/remoteServerListsCore.ts`
- `src/utils/serverCatalogCommands.ts`
- `src/utils/serverCatalogLocalImport.ts`
- `src/utils/serverCatalogProjection.ts`
- `src/utils/serverCharacterMigrationPlan.ts`
- `src/utils/serverMergePreview.ts`
- `src/utils/serverRegistryCore.ts`
- `tools/server-registry-tests/catalog-backend.test.cjs`
- `tools/server-registry-tests/catalog-commands.test.cjs`
- `tools/server-registry-tests/catalog-initialize.test.cjs`
- `tools/server-registry-tests/catalog-projection.test.cjs`
- `tools/server-registry-tests/character-document-plan.test.cjs`
- `tools/server-registry-tests/character-worker.test.cjs`
- `tools/server-registry-tests/core.test.cjs`
- `tools/server-registry-tests/item-list-backend.test.cjs`
- `tools/server-registry-tests/item-list-batch.test.cjs`
- `tools/server-registry-tests/local-import.test.cjs`
- `tools/server-registry-tests/merge-preview.test.cjs`
- `tools/server-registry-tests/migration-start.test.cjs`
- `tools/server-registry-tests/remote-list-reconcile.test.cjs`
- `tools/server-registry-tests/remote-list-service.test.cjs`
- `tools/server-registry-tests/telegram-display.test.cjs`
- `docs/inventario-implementacao-servidores.md`

- `functions/src/serverMigrationInventory.ts`
- `functions/src/serverMigrationInventoryCore.ts`
- `tools/server-registry-tests/migration-inventory.test.cjs`

- `functions/src/serverMigrationPhases.ts`
- `functions/src/serverMigrationVerify.ts`
- `functions/src/serverMigrationRescan.ts` — segunda varredura isolada das duas coleções de personagens; não substitui bloqueio global nem verificação das demais referências.
