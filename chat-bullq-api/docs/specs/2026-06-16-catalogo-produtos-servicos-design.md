# Spec — Catálogo de Produtos/Serviços conectado à IA e ao Pipeline

- **Data:** 2026-06-16
- **Status:** Aprovado (design) — pendente plano de implementação
- **Repos afetados:** `mastercrm-api` (NestJS/Prisma), `mastercrm-web` (Next.js)
- **Origem:** sessão de brainstorming. Substitui a dependência externa do **Trivapp** por um catálogo local.

## 1. Contexto e problema

O sistema nasceu com um módulo de produtos local (`Product` + `ProductsService`), mas ele foi **desligado**: o `ProductsModule` está comentado no `app.module.ts` e a tabela `products` ficou órfã. Hoje os agentes de IA obtêm ofertas de um sistema **externo** (Trivapp, `api.trivapp.com.br`) através da tool `lookupOffering` ([get-product-pitch.tool.ts](../../src/modules/ai-agents/tools/builtin/get-product-pitch.tool.ts)), com **tenant fixo** ("Bravy") e um `TODO: per-org mapping`.

Isso cria duas falhas:
1. **Desconexão de fonte:** a lista compacta no system prompt pode sair do banco local (`listForAiPrompt`), mas o pitch/preço/link vêm do Trivapp — os `slugs` precisam bater entre dois sistemas.
2. **Não é multi-tenant** e não pertence à operação atual (Propulse), e sim à Bravy.

## 2. Objetivo

Reativar um **catálogo local** de itens vendáveis (produtos **ou** serviços), tornando o MasterCRM a fonte de verdade, e conectá-lo a dois pontos do ecossistema: os **agentes de IA** (recomendação/consulta) e o **pipeline/CRM** (carrinho de itens no card de negócio).

### Não-objetivos (fora do escopo desta entrega)

- Inbox do operador (inserir produto na conversa com 1 clique).
- Automações de oferta (ação "enviar produto X").
- Relatórios de pipeline por produto.
- Recorrência/MRR (assinaturas, intervalos de cobrança).
- Estoque, variações, múltiplos planos de preço.
- Integração com sistemas externos (Hotmart, Shopify, etc.).

## 3. Decisões de design

| # | Decisão | Escolha |
|---|---------|---------|
| 1 | Fonte de verdade | **Catálogo local** (reativar módulo); Trivapp aposentado |
| 2 | Pontos de conexão | **Agentes de IA + Pipeline** |
| 3 | Produto no card | **Vários itens por card** (carrinho); valor do card = soma |
| 4 | Tipo de item | Catálogo genérico: **Produto ou Serviço** (campo `type`) |
| 5 | Cobrança | **Valor único** para tudo (sem recorrência) |
| 6 | Acesso da IA ao catálogo | **In-process** (`ProductsService` injetado), sem HTTP |
| 7 | Valor do card | **Derivado** da soma dos itens, com **override manual** |
| 8 | Preço no item do card | **Snapshot** (congela nome + valor no momento da venda) |

## 4. Modelo de dados (`mastercrm-api`, Prisma — 1 migration)

### 4.1 Enum novo
```prisma
enum ProductType {
  PRODUCT
  SERVICE
}
```

### 4.2 `Product` — campos novos
Acrescentar ao model existente (`prisma/schema.prisma`):
- `type ProductType @default(PRODUCT)`
- `priceAmount Decimal? @db.Decimal(12, 2)` — valor numérico para cálculo no pipeline.
- `currency String @default("BRL")`
- Relação inversa: `cardItems CardItem[]`

O campo `price String?` (texto livre, ex.: "R$ 4.500 ou 6x R$ 750") **permanece** — é o que a IA usa para falar. `priceAmount` é só para somar no kanban.

### 4.3 `CardItem` — tabela nova (o carrinho)
```prisma
model CardItem {
  id                 String   @id @default(cuid())
  cardId             String   @map("card_id")
  productId          String?  @map("product_id")   // SetNull preserva o snapshot se o produto sumir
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

### 4.4 `Card` — campos novos
- `valueOverride Decimal? @db.Decimal(12, 2) @map("value_override")` — se não-nulo, vence a soma (negociação/desconto).
- Relação inversa: `items CardItem[]`
- O campo `value` (já existente) passa a ser **recalculado**: `value = valueOverride ?? sum(items.unitAmountSnapshot * quantity)`.

### 4.5 Migration
Uma migration nova: cria o enum `ProductType`, adiciona colunas em `products`, cria `card_items`, adiciona `value_override` em `cards`. Sem backfill (catálogo começa vazio por org).

## 5. Backend — componentes

### 5.1 Reativar o módulo de produtos
- Descomentar/registrar `ProductsModule` em `app.module.ts`.
- Atualizar `CreateProductDto`/`UpdateProductDto` (`products/dto`) com `type`, `priceAmount`, `currency`.
- `ProductsService` já tem CRUD + `reorder` + `listForAiPrompt` — manter; só refletir os campos novos.

### 5.2 Conectar à IA (`lookupOffering`)
- Reescrever [get-product-pitch.tool.ts](../../src/modules/ai-agents/tools/builtin/get-product-pitch.tool.ts): trocar a chamada HTTP ao Trivapp por `ProductsService.findBySlug(ctx.organizationId, slug)`.
- Retorno da tool: `{ ok, product: { name, type, price, priceAmount, paymentLink, pitch, targetAudience, differentiators } }`.
- Remover dependência de `MEMBERS_TRIVAPP_URL` / `MEMBERS_ADMIN_KEY` / `MEMBERS_TENANT_BRAVY` e do `axios` nesta tool.
- `ToolsModule` passa a importar `ProductsModule` (ou `ProductsService` exportado).
- **Verificar durante a implementação:** confirmar que `PromptBuilderService` monta a seção "Soluções que oferecemos" via `ProductsService.listForAiPrompt(org)` (fonte local) e não via Trivapp.

### 5.3 Itens do card (pipeline)
- Em `pipelines` (controller + service), adicionar:
  - `POST   /pipelines/cards/:cardId/items` — `{ productId, quantity }` → cria `CardItem` com snapshot de `name`/`priceAmount`/`currency` do produto; recalcula `Card.value`.
  - `PATCH  /pipelines/cards/:cardId/items/:itemId` — `{ quantity }` → recalcula.
  - `DELETE /pipelines/cards/:cardId/items/:itemId` → recalcula.
  - `PATCH  /pipelines/cards/:cardId` — aceitar `valueOverride` (set/clear).
- Recalcular `Card.value` em cada mutação e emitir `card:updated` (gateway realtime já existe).
- Tudo escopado por organização (guards atuais) e respeitando o acesso a canais existente.

## 6. Frontend — componentes (`mastercrm-web`)

### 6.1 Tela Settings → Catálogo
- Nova aba "Catálogo" em `settings/layout.tsx`; rota `app/(dashboard)/settings/catalog/page.tsx`.
- Feature `features/catalog/` (ou `features/products/`): `services/products.service.ts` (CRUD via API) + componentes `products-list`, `product-dialog` (criar/editar, com seletor **Produto/Serviço**, campos preço texto + preço numérico, link, público, diferenciais, ativo, ordem).

### 6.2 Carrinho no card
- `features/pipelines/components/card-dialog.tsx`: seção **Itens** — busca no catálogo (por nome), define quantidade, adiciona/remove; mostra subtotal por item e **total**.
- Campo de valor do card: total automático (soma) com possibilidade de **override** manual.
- `features/pipelines/services/pipelines.service.ts`: métodos `addCardItem`, `updateCardItem`, `removeCardItem`, `setCardValueOverride`.
- `kanban-card.tsx`: opcional — exibir contagem de itens junto ao valor.

## 7. Fluxos principais

**IA recomenda uma oferta**
1. System prompt já lista as ofertas (slug + nome + categoria + shortLine) via `listForAiPrompt`.
2. Ao recomendar, o agente chama `lookupOffering(slug)`.
3. A tool lê o `Product` local da org → devolve preço/link/pitch oficiais. A IA responde sem inventar e sem rede externa.

**Operador monta um negócio no pipeline**
1. Abre o card → seção Itens → busca "Maestria" → adiciona (qty 1).
2. Backend cria `CardItem` com snapshot (`nameSnapshot`, `unitAmountSnapshot`) e recalcula `Card.value`.
3. Pode adicionar mais itens (combo) ou definir `valueOverride` (desconto).
4. `card:updated` propaga em tempo real ao board.

## 8. Riscos e pontos de atenção

- **`price` texto × `priceAmount` numérico**: dois campos com propósitos distintos. A UI deve deixar claro (texto = como a IA fala; número = cálculo). Item de catálogo sem `priceAmount` entra no card com valor 0 (operador ajusta via override).
- **Snapshot vs preço atual**: itens já adicionados não mudam se o produto for reprecificado — comportamento desejado para histórico de negócios.
- **Produto deletado**: `CardItem.productId` vira `null`, mas `nameSnapshot`/`unitAmountSnapshot` preservam o histórico do card.
- **Verificação do PromptBuilder** (ver 5.2) é pré-requisito para a IA de fato usar a fonte local — confirmar antes de remover o código do Trivapp.

## 9. Critérios de sucesso

- Cadastrar produto e serviço na tela de Catálogo, com tipo e os dois preços.
- Agente de IA recomenda e busca preço/link do catálogo local (sem Trivapp) — verificável via um run de IA.
- Adicionar múltiplos itens a um card; `Card.value` = soma; override manual funciona; mudança reflete em tempo real no board.
