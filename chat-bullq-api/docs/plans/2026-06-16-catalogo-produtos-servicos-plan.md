# Catálogo de Produtos/Serviços — Plano de Implementação

> **Para workers agênticos:** use superpowers:executing-plans para executar tarefa a tarefa. Passos usam checkbox (`- [ ]`).

**Goal:** Reativar o catálogo local (produtos e serviços) como fonte de verdade, conectá-lo aos agentes de IA (`lookupOffering` in-process) e ao pipeline (carrinho de itens no card).

**Architecture:** Reativa `ProductsModule` + model `Product` (campos `type`, `priceAmount`, `currency`); nova tabela `CardItem` (carrinho com snapshot); `Card.value` derivado da soma com `valueOverride`. A tool de IA passa a ler o `ProductsService` direto (sem HTTP/Trivapp). Frontend: tela Settings → Catálogo + seção de itens no `card-dialog`.

**Tech Stack:** NestJS 11, Prisma 6 (Postgres), Next.js 16, TanStack Query, Zustand.

**Spec:** [docs/specs/2026-06-16-catalogo-produtos-servicos-design.md](../specs/2026-06-16-catalogo-produtos-servicos-design.md)

---

## Arquivos afetados

**Backend (`mastercrm-api`)**
- Modificar: `prisma/schema.prisma` (enum `ProductType`; campos em `Product`; model `CardItem`; `valueOverride` + relação em `Card`)
- Criar: `prisma/migrations/<ts>_catalog_products_services/migration.sql`
- Modificar: `src/app.module.ts` (religar `ProductsModule`)
- Modificar: `src/modules/products/dto/*` (campos novos)
- Modificar: `src/modules/products/products.module.ts` (exportar `ProductsService`)
- Modificar: `src/modules/ai-agents/tools/builtin/get-product-pitch.tool.ts` (in-process)
- Modificar: `src/modules/ai-agents/tools/tools.module.ts` (importar `ProductsModule`)
- Modificar: `src/modules/pipelines/pipelines.service.ts` + `pipelines.controller.ts` (CardItem + recálculo)
- Verificar: `src/modules/ai-agents/runner/prompt-builder.service.ts` (já usa `listForAiPrompt`?)

**Frontend (`mastercrm-web`)**
- Criar: `src/features/catalog/services/products.service.ts`, `components/products-list.tsx`, `components/product-dialog.tsx`
- Criar: `src/app/(dashboard)/settings/catalog/page.tsx`
- Modificar: `src/app/(dashboard)/settings/layout.tsx` (aba Catálogo)
- Modificar: `src/features/pipelines/components/card-dialog.tsx` (seção Itens)
- Modificar: `src/features/pipelines/services/pipelines.service.ts` (métodos de item)

---

## Task 1: Camada de dados (schema + migration)

**Files:** Modificar `prisma/schema.prisma`; Criar `prisma/migrations/<ts>_catalog_products_services/migration.sql`

- [ ] **1.1** Adicionar enum:
```prisma
enum ProductType {
  PRODUCT
  SERVICE
}
```
- [ ] **1.2** No model `Product`, adicionar:
```prisma
  type        ProductType @default(PRODUCT)
  priceAmount Decimal?    @db.Decimal(12, 2) @map("price_amount")
  currency    String      @default("BRL")
  cardItems   CardItem[]
```
- [ ] **1.3** No model `Card`, adicionar:
```prisma
  valueOverride Decimal?   @db.Decimal(12, 2) @map("value_override")
  items         CardItem[]
```
- [ ] **1.4** Criar model `CardItem`:
```prisma
model CardItem {
  id                 String   @id @default(cuid())
  cardId             String   @map("card_id")
  productId          String?  @map("product_id")
  nameSnapshot       String   @map("name_snapshot")
  unitAmountSnapshot Decimal  @db.Decimal(12, 2) @map("unit_amount_snapshot")
  currency           String   @default("BRL")
  quantity           Int      @default(1)
  createdAt          DateTime @default(now()) @map("created_at")

  card    Card     @relation(fields: [cardId], references: [id], onDelete: Cascade)
  product Product? @relation(fields: [productId], references: [id], onDelete: SetNull)

  @@index([cardId])
  @@map("card_items")
}
```
- [ ] **1.5** Escrever a migration SQL manualmente (não rodar `migrate dev` contra produção): `CREATE TYPE "ProductType"`, `ALTER TABLE products ADD COLUMN type/price_amount/currency`, `ALTER TABLE cards ADD COLUMN value_override`, `CREATE TABLE card_items` + FKs + índice.
- [ ] **1.6** `npx prisma generate` (gera o client com os tipos novos).

## Task 2: Reativar o módulo de produtos

**Files:** `src/app.module.ts`, `src/modules/products/dto/product.dto.ts`, `products.module.ts`

- [ ] **2.1** Religar `ProductsModule` em `app.module.ts` (descomentar import + entrada em `imports`).
- [ ] **2.2** `CreateProductDto`/`UpdateProductDto`: adicionar `type` (enum, opcional, default PRODUCT), `priceAmount` (number, opcional), `currency` (string, opcional) com validações `class-validator`.
- [ ] **2.3** `products.module.ts`: garantir `exports: [ProductsService]`.
- [ ] **2.4** Verificar typecheck: `npx tsc --noEmit`.

## Task 3: Conectar à IA (lookupOffering in-process)

**Files:** `src/modules/ai-agents/tools/builtin/get-product-pitch.tool.ts`, `tools.module.ts`

- [ ] **3.1** Reescrever `execute()` para `productsService.findBySlug(ctx.organizationId, slug)` (try/catch → `{ ok:false }` se não achar). Remover `axios` e as envs `MEMBERS_TRIVAPP_*`. Manter o `name = 'lookupOffering'` e a description.
- [ ] **3.2** Injetar `ProductsService` no construtor; `tools.module.ts` importa `ProductsModule`.
- [ ] **3.3** Confirmar `prompt-builder.service.ts` usa `ProductsService.listForAiPrompt` (fonte local). Se ainda apontar para Trivapp, ajustar.
- [ ] **3.4** Typecheck.

## Task 4: Carrinho no pipeline (backend)

**Files:** `src/modules/pipelines/pipelines.service.ts`, `pipelines.controller.ts`

- [ ] **4.1** `recalcCardValue(cardId, tx)`: `value = valueOverride ?? Σ(unitAmountSnapshot × quantity)`.
- [ ] **4.2** `addCardItem(org, cardId, { productId, quantity })`: valida card+produto da org; cria `CardItem` com snapshot de `name`/`priceAmount`/`currency`; recalcula; emite `card:updated`.
- [ ] **4.3** `updateCardItem` (quantity) e `removeCardItem`: recalculam + emitem.
- [ ] **4.4** `setCardValueOverride(cardId, value|null)`: seta/limpa override; recalcula.
- [ ] **4.5** Controller: `POST/PATCH/DELETE /pipelines/cards/:cardId/items[/:itemId]` + `PATCH /pipelines/cards/:cardId` (override). Guards padrão (Jwt+Org+ChannelAccess conforme o controller atual).
- [ ] **4.6** Incluir `items` no retorno de card (board/detalhe).
- [ ] **4.7** Typecheck.

## Task 5: Frontend — tela Settings → Catálogo

**Files:** `src/features/catalog/services/products.service.ts`, `components/products-list.tsx`, `components/product-dialog.tsx`, `src/app/(dashboard)/settings/catalog/page.tsx`, `settings/layout.tsx`

- [ ] **5.1** `products.service.ts`: `list/create/update/remove/reorder` (envelope `data.data`), tipo `Product` com `type`, `priceAmount`, `currency`.
- [ ] **5.2** `product-dialog.tsx`: form (react-hook-form + zod) com seletor **Produto/Serviço**, nome, slug, categoria, shortLine, pitch, `price` (texto), `priceAmount` (número), paymentLink, público, diferenciais, ativo.
- [ ] **5.3** `products-list.tsx`: lista/tabela com badge de tipo, ativar/desativar, editar, excluir; TanStack Query (`['products', orgId]`).
- [ ] **5.4** Rota `settings/catalog/page.tsx` + aba "Catálogo" no `settings/layout.tsx`.

## Task 6: Frontend — carrinho no card

**Files:** `src/features/pipelines/components/card-dialog.tsx`, `src/features/pipelines/services/pipelines.service.ts`

- [ ] **6.1** `pipelines.service.ts`: `addCardItem`, `updateCardItem`, `removeCardItem`, `setCardValueOverride`.
- [ ] **6.2** `card-dialog.tsx`: seção **Itens** — busca produto do catálogo, quantidade, add/remover; subtotal por item + total; campo de valor com toggle "override manual". Invalida `['pipeline-board', id]` / `['card', id]`.

## Task 7: Verificação e deploy

- [ ] **7.1** `mastercrm-api`: `yarn install` + `npx tsc --noEmit` (typecheck verde).
- [ ] **7.2** `mastercrm-web`: `yarn install` + `yarn build` (build verde).
- [ ] **7.3** Aplicar a migration no Postgres do Railway (via `prisma migrate deploy` no deploy, que o Dockerfile já roda no boot).
- [ ] **7.4** `git add` + commit por camada (em branch, não no `main`); deploy via `railway up` dos serviços afetados.
- [ ] **7.5** Smoke test: criar produto na tela; rodar a IA citando a oferta; montar card com 2 itens e ver o total.

## Notas de verificação (ambiente)

- Não há `node_modules` instalado nos clones; o typecheck/build exigem `yarn install` (Task 7).
- A migration é **aditiva** (sem perda de dados). Aplicada via `migrate deploy` no boot do container (Dockerfile da API já faz isso).
