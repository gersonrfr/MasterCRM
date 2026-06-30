# MasterCRM

MasterCRM é um CRM omnichannel para operações comerciais e atendimento, com inbox,
pipeline de vendas, tarefas, automações, templates oficiais da Meta, broadcasts com
fila segura e integração com agentes de IA.

> Nota: alguns diretórios ainda mantêm o prefixo histórico `chat-bullq`, mas o
> produto, pacotes e comunicação do projeto usam o nome MasterCRM.

## Visão Geral

O monorepo é dividido em três aplicações principais:

| App | Diretório | Função |
| --- | --- | --- |
| API | `chat-bullq-api` | Backend NestJS, Prisma, workers BullMQ, webhooks e integrações |
| Web | `chat-bullq-web` | Interface Next.js do CRM |
| MCP | `chat-bullq-mcp` | Servidor MCP para tarefas, broadcasts, templates e relatórios |

Principais módulos:

- Inbox omnichannel com WhatsApp Evolution, WhatsApp Official, Zappfy e Instagram.
- Pipeline de vendas com cards/leads, produtos, atividades e histórico.
- Tarefas associadas ao lead, com responsável, vencimento, prioridade, calendário e lembretes.
- Templates Meta para criar, sincronizar, listar e remover templates oficiais.
- Broadcasts WhatsApp Official em fila, com intervalo aleatório entre leads para reduzir risco operacional.
- Automações com gatilhos, condições, simulador e ações.
- Relatórios comerciais com filtros e drill-down por pipeline, etapa e responsável.
- Agentes de IA com memória, RAG, ferramentas internas e painel de execuções.
- MCP para operar rotinas comerciais diretamente por ferramentas externas.

## Stack

- Node.js 20+
- NestJS 11
- Next.js 16
- React 19
- Prisma 6
- PostgreSQL
- Redis / BullMQ
- Docker
- Railway
- Model Context Protocol (MCP)

## Arquitetura

```text
chat-bullq-web  ->  chat-bullq-api  ->  PostgreSQL
      |                  |
      |                  +----------> Redis / BullMQ workers
      |                  |
      |                  +----------> Evolution, Meta WhatsApp, Zappfy, OpenAI, Anthropic
      |
chat-bullq-mcp  ->  Public API protegida por API Key
```

## Requisitos Locais

Antes de rodar o projeto localmente, tenha instalado:

- Node.js 20 ou superior.
- Yarn/Corepack para API e Web.
- npm para MCP.
- PostgreSQL.
- Redis.
- MinIO ou outro S3 compatível, se for testar anexos/mídia.
- Railway CLI, se for publicar em produção.

Habilite o Corepack:

```bash
corepack enable
```

## Configuração da API

Crie o arquivo de ambiente:

```bash
cd chat-bullq-api
cp .env.example .env
```

Variáveis principais:

| Variável | Uso |
| --- | --- |
| `DATABASE_URL` | Conexão PostgreSQL usada pelo Prisma |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | Redis para filas, idempotência, presença e memória curta |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Segredos de autenticação |
| `CORS_ORIGIN` | URL do frontend autorizado |
| `APP_URL` | URL pública da API para webhooks |
| `OPENAI_API_KEY` | Transcrição, embeddings e recursos OpenAI |
| `ANTHROPIC_API_KEY` | Agentes de IA Anthropic |
| `BROADCAST_SEND_DELAY_MIN_MS`, `BROADCAST_SEND_DELAY_MAX_MS` | Intervalo aleatório entre envios de broadcast |
| `TASK_REMINDER_MINUTES_BEFORE` | Antecedência padrão dos lembretes de tarefa |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Notificações web push |

Instale dependências, gere o client Prisma e rode as migrações:

```bash
yarn install
yarn prisma:generate
yarn prisma:migrate
```

Opcionalmente, rode o seed inicial:

```bash
yarn prisma:seed
```

O seed cria um usuário administrativo para ambiente local:

```text
Email: admin@bravy.com
Senha: Admin@123
```

Troque esta senha antes de usar qualquer ambiente compartilhado.

Suba a API:

```bash
yarn start:dev
```

Por padrão:

- API: `http://localhost:3001/api/v1`
- Swagger: `http://localhost:3001/docs`

## Configuração da Web

Crie o arquivo `.env.local`:

```bash
cd chat-bullq-web
printf "NEXT_PUBLIC_API_URL=http://localhost:3001/api/v1\n" > .env.local
```

Instale dependências e rode:

```bash
yarn install
yarn dev
```

Por padrão:

- Web: `http://localhost:3000`

## Configuração do MCP

O MCP usa a Public API do MasterCRM e precisa de uma API Key criada dentro do
sistema em `Configurações > API Keys`.

Variáveis:

| Variável | Uso |
| --- | --- |
| `MASTERCRM_BASE_URL` | URL base da API, sem `/api/v1` no final |
| `MASTERCRM_API_KEY` | API Key do MasterCRM, normalmente iniciando com `pk_` |
| `PORT` | Porta HTTP do MCP, padrão `3110` |

Rodando em HTTP:

```bash
cd chat-bullq-mcp
npm ci
npm run build
MASTERCRM_BASE_URL=http://localhost:3001 MASTERCRM_API_KEY=pk_sua_chave npm start
```

Rodando em stdio:

```bash
MASTERCRM_BASE_URL=http://localhost:3001 MASTERCRM_API_KEY=pk_sua_chave npm run start:stdio
```

Ferramentas MCP principais:

- `mastercrm_tasks_*`: listar, criar, editar, concluir, cancelar e remover tarefas.
- `mastercrm_broadcasts_*`: criar, prever, iniciar, cancelar e reenfileirar broadcasts.
- `mastercrm_templates_*`: listar, sincronizar, criar e remover templates Meta.
- `mastercrm_dashboard_*`: relatórios, funil, saúde operacional e indicadores.
- `mastercrm_lookups_*`: buscar canais, membros, cards, pipelines, tags e templates.

## Fluxo Local Recomendado

Em terminais separados:

```bash
# 1. API
cd chat-bullq-api
yarn start:dev
```

```bash
# 2. Web
cd chat-bullq-web
yarn dev
```

```bash
# 3. MCP, opcional
cd chat-bullq-mcp
npm run build
npm start
```

## Comandos Úteis

API:

```bash
cd chat-bullq-api
yarn build
yarn typecheck
yarn test
yarn prisma:generate
yarn prisma:migrate
yarn prisma:studio
```

Web:

```bash
cd chat-bullq-web
yarn build
yarn lint
yarn start
```

MCP:

```bash
cd chat-bullq-mcp
npm run build
npm start
npm run start:stdio
```

## Canais e Webhooks

### WhatsApp Evolution

Crie um canal `WHATSAPP_EVOLUTION` na UI informando:

- Base URL da Evolution.
- Nome da instância.
- API key global.
- Token da instância, quando necessário.
- Webhook Secret.

Configure no painel da Evolution os eventos de mensagem, conexão, chats,
contatos, status e atualizações de mensagem. A API processa eventos recebidos em:

```text
/api/v1/webhooks/WHATSAPP_EVOLUTION
```

### WhatsApp Official

Use o canal `WHATSAPP_OFFICIAL` para:

- Receber mensagens da Cloud API da Meta.
- Criar e submeter templates.
- Sincronizar status de templates.
- Enviar templates aprovados em conversas e broadcasts.

Webhook:

```text
/api/v1/webhooks/WHATSAPP_OFFICIAL
```

### Zappfy

Webhook:

```text
/api/v1/webhooks/WHATSAPP_ZAPPFY
```

## Broadcasts

Broadcasts usam templates aprovados da Meta e são enfileirados por destinatário.
Não há envio simultâneo em lote: cada lead recebe uma entrega agendada com atraso
aleatório entre `BROADCAST_SEND_DELAY_MIN_MS` e `BROADCAST_SEND_DELAY_MAX_MS`.

Boas práticas:

- Teste com audiência pequena antes de ampliar.
- Use templates aprovados e claros.
- Evite intervalos agressivos.
- Monitore falhas, entregas e leituras no painel de broadcast.
- Cancele ou pause campanhas com comportamento anormal.

## Tarefas

Tarefas podem ser associadas a cards/leads do pipeline e possuem:

- Título e descrição.
- Data e hora de vencimento.
- Responsável.
- Prioridade.
- Status `OPEN`, `DONE` ou `CANCELED`.
- Listas de atrasadas, hoje e próximas.
- Calendário mensal/semanal na UI.
- Lembretes/notificações.

Também podem ser operadas via MCP.

## Deploy no Railway

O projeto em Railway deve ter um serviço para cada app:

| Serviço | Diretório de deploy | Porta |
| --- | --- | --- |
| `api` | `chat-bullq-api` | `3001` |
| `web` | `chat-bullq-web` | `3000` |
| `mcp` | `chat-bullq-mcp` | `3110` |

Também são necessários:

- PostgreSQL principal do MasterCRM.
- Redis principal do MasterCRM.
- PostgreSQL e Redis específicos da Evolution, se a Evolution estiver no mesmo projeto Railway.
- Serviço `evolution-api`, quando usado.

Deploy manual direcionado:

```bash
railway up --service api --environment production --detach -m "Deploy API"
railway up --service web --environment production --detach -m "Deploy Web"
railway up --service mcp --environment production --detach -m "Deploy MCP"
```

Verificações:

```bash
railway deployment list --service api --limit 5 --json
railway logs --service api --deployment --lines 120 --json
```

Healthchecks esperados:

- API: `/docs`
- Web: `/`
- MCP: `/health`

## Checklist Antes de Publicar

- `yarn build` na API.
- `yarn build` na Web.
- `npm run build` no MCP.
- Prisma migrations revisadas.
- Variáveis de ambiente conferidas no Railway.
- `NEXT_PUBLIC_API_URL` apontando para a API pública.
- `APP_URL` apontando para a API pública.
- Webhooks externos apontando para a API pública.
- API Keys do MCP com escopos suficientes e sem exposição em logs.

## Troubleshooting

### API não sobe

- Confira `DATABASE_URL`.
- Rode `yarn prisma:generate`.
- Verifique se as migrations foram aplicadas.
- Veja logs do Railway ou do terminal local.

### Web não conecta na API

- Confira `NEXT_PUBLIC_API_URL`.
- Confira `CORS_ORIGIN` na API.
- Verifique se a API responde em `/api/v1`.

### Mensagens não chegam no inbox

- Confira se o webhook do canal está apontando para a URL correta.
- Verifique o `webhookSecret`.
- Confirme se os eventos do provedor estão habilitados.
- Veja logs de webhook e processamento da API.

### Broadcast não dispara

- Confirme se o canal é `WHATSAPP_OFFICIAL`.
- Confirme se o template está `APPROVED`.
- Verifique se existem destinatários na audiência.
- Confira workers e fila de broadcasts.

### MCP não autentica

- Confirme `MASTERCRM_BASE_URL`.
- Confirme `MASTERCRM_API_KEY`.
- Confira se a API Key tem os escopos necessários.
- Para HTTP, use `Authorization: Bearer pk_sua_chave`.

## Segurança

- Nunca commite arquivos `.env`.
- Rotacione `JWT_SECRET`, `JWT_REFRESH_SECRET` e API Keys ao trocar de ambiente.
- Use API Keys com escopo mínimo necessário.
- Mantenha credenciais Meta, Evolution, Redis e Postgres apenas no Railway ou no gerenciador de segredos.
- Troque a senha do seed em qualquer ambiente que não seja estritamente local.

## Convenções do Projeto

- Produto: MasterCRM.
- API package: `mastercrm-api`.
- Web package: `mastercrm-web`.
- MCP package: `mastercrm-mcp`.
- Diretórios legados com `chat-bullq` devem ser tratados como detalhe interno até uma migração futura.
