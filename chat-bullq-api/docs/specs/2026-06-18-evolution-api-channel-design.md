# Spec — Evolution API como canal `WHATSAPP_EVOLUTION`

- **Data:** 2026-06-18
- **Status:** Aprovado (design) — pendente plano de implementação
- **Repos afetados:** `mastercrm-api` (NestJS/Prisma), `mastercrm-web` (Next.js), infra (Railway)
- **Origem:** sessão de brainstorming. Adiciona um provedor de WhatsApp não-oficial (Baileys) self-hosted, ao lado do Zappfy/Uazapi já existente.

## 1. Contexto e problema

O projeto suporta hoje 3 canais (`WHATSAPP_OFFICIAL` = Meta Cloud API, `WHATSAPP_ZAPPFY` = Uazapi, `INSTAGRAM`) via arquitetura Ports & Adapters (`channel-hub`): cada provedor implementa `InboundChannelPort`/`OutboundChannelPort`/`HistorySyncPort`, é registrado no `ChannelAdapterRegistry` e recebe webhooks por `POST /api/v1/webhooks/:channelType`.

A **Evolution API** (open-source, self-hosted) é tecnicamente da mesma família do Zappfy/Uazapi — ambos usam **Baileys** (WhatsApp Web não-oficial): instância + apikey, webhook com `messages.upsert`, mídia, `sendText`. Adicioná-la dá ao usuário um WhatsApp não-oficial **sem custo de serviço pago**, sob seu próprio controle.

## 2. Objetivo

Adicionar a Evolution API como um **canal novo** (`WHATSAPP_EVOLUTION`), sem alterar os canais existentes, com **paridade funcional com o Zappfy**: enviar/receber texto, mídia e áudio; indicador de digitando; apagar para todos; importação de histórico; enriquecimento de contato (nome/foto). A instância da Evolution roda no **Railway** (provisionada neste projeto).

### Não-objetivos (fase 2)
- **QR Code integrado** na UI do mastercrm (nesta entrega, a instância é criada/conectada no **painel da própria Evolution**).
- Criação automática de instância pelo mastercrm.
- Migração dos canais Zappfy existentes para Evolution.

## 3. Decisões de design

| # | Decisão | Escolha |
|---|---------|---------|
| 1 | Papel da Evolution | **Canal novo** `WHATSAPP_EVOLUTION` (convive com Zappfy; nada existente é tocado) |
| 2 | Hospedagem da Evolution | **Provisionada no Railway** (serviço Docker no projeto `mastercrm`) |
| 3 | Banco da Evolution | **Postgres + Redis dedicados** (isolados do banco do app) |
| 4 | Escopo do adapter | **Paridade total com o Zappfy** (inbound, outbound, mapper, http-client, sync, contact-enricher) |
| 5 | Estrutura do código | **Adapter dedicado** `adapters/evolution/` espelhando o Zappfy (aditivo, sem refatorar o Zappfy) |
| 6 | Conexão/QR | Pelo **painel da Evolution** nesta entrega |

## 4. Parte A — Infra (Railway, projeto `mastercrm`)

- **Serviço `evolution`**: imagem `evoapicloud/evolution-api` (v2). Builder = DOCKERFILE/imagem; domínio público (necessário para o painel/QR).
- **`evolution-postgres`** e **`evolution-redis`**: bancos dedicados da Evolution (referência via `${{evolution-postgres.DATABASE_URL}}` / `${{evolution-redis.REDIS_URL}}`).
- **Variáveis da Evolution** (principais): `AUTHENTICATION_API_KEY` (apikey global, gerada), `DATABASE_PROVIDER=postgresql` + `DATABASE_CONNECTION_URI`, `CACHE_REDIS_ENABLED=true` + `CACHE_REDIS_URI`, `SERVER_URL` (domínio público da Evolution). Webhook global pode ficar desligado (configuramos por instância).
- **Networking**: `mastercrm-api` → Evolution pela **rede interna** (`http://${{evolution.RAILWAY_PRIVATE_DOMAIN}}:8080`), evitando egress. Evolution → webhook do mastercrm pelo **domínio público** (`https://api-production-9220.up.railway.app/api/v1/webhooks/whatsapp_evolution`).

## 5. Parte B — Schema

- Adicionar `WHATSAPP_EVOLUTION` ao enum `ChannelType` (`prisma/schema.prisma`).
- Migration: `ALTER TYPE "ChannelType" ADD VALUE 'WHATSAPP_EVOLUTION';` (Postgres exige que `ADD VALUE` rode fora de transação — a migration deve conter só esse statement).

## 6. Parte C — Adapter (`src/modules/channel-hub/adapters/evolution/`)

Espelhando o Zappfy, 7 arquivos:
- `evolution.inbound-adapter.ts` (`InboundChannelPort`): `channelType = WHATSAPP_EVOLUTION`; `extractLocators` (lê `data.instance`/`body.instance`); `matchesChannel` (compara com `config.instanceName`); `validateWebhook` (confere header de auth contra `config.apikey`/`webhookSecret`); `parseWebhook` (`messages.upsert` → `NormalizedInboundMessage`; `messages.update`/`MESSAGES_DELETE` → status/revogação).
- `evolution.outbound-adapter.ts` (`OutboundChannelPort`): `sendMessage` (texto/mídia/áudio via mapper+http-client), `sendTypingIndicator`, `getMediaUrl`/`downloadMedia`, `resolveInboundMediaUrl`, `deleteMessage`, `getRateLimits` (1/s, 30/min como o Zappfy).
- `evolution.message-mapper.ts`: normaliza o payload do webhook → tipos internos, e denormaliza `NormalizedOutboundMessage` → endpoint+body da Evolution.
- `evolution.http-client.ts`: chamadas REST com header `apikey`, base `channel.config.baseUrl`; download/resolução de mídia.
- `evolution.sync-adapter.ts` (`HistorySyncPort`): `getSyncCapabilities`, `fetchMessages` (via `/chat/findMessages`).
- `evolution-contact-enricher.service.ts`: nome/foto via `/chat/fetchProfilePictureUrl` (+ pushName do webhook).
- `evolution.module.ts`: providers/exports dos itens acima.

**Registro**: `ChannelHubModule` importa `EvolutionModule`, injeta os adapters e, no `onModuleInit`, chama `registry.register(evolutionInbound, evolutionOutbound)` e `registry.registerHistorySync(evolutionSync)`.

## 7. Config do canal

`channel.config` (JSON) para `WHATSAPP_EVOLUTION`:
```json
{ "baseUrl": "http://evolution.railway.internal:8080", "instanceName": "minha-instancia", "apikey": "<token-da-instancia>" }
```
- `webhookSecret` (coluna existente em `Channel`) guarda o token esperado no header do webhook de entrada, para o `validateWebhook`.

## 8. Mapeamento Evolution API ↔ ports (v2)

Autenticação: header **`apikey`** em toda request. (Endpoints confirmados contra [docs.evoapicloud.com](https://docs.evoapicloud.com) na implementação.)

| Operação | Endpoint Evolution v2 |
|---|---|
| Enviar texto | `POST /message/sendText/{instance}` — `{ number, text }` |
| Enviar mídia | `POST /message/sendMedia/{instance}` — `{ number, mediatype, media, mimetype, fileName, caption }` |
| Enviar áudio | `POST /message/sendWhatsAppAudio/{instance}` — `{ number, audio }` |
| Digitando | `POST /chat/sendPresence/{instance}` — `{ number, presence: "composing" }` |
| Apagar p/ todos | `POST /message/delete/{instance}` (ou `/chat/deleteMessageForEveryone`) |
| Histórico (sync) | `POST /chat/findMessages/{instance}` |
| Foto do contato | `POST /chat/fetchProfilePictureUrl/{instance}` — `{ number }` |
| Configurar webhook | `POST /webhook/set/{instance}` — `{ webhook: { url, enabled, events, headers } }` (suporta **headers customizados** → enviamos o token de auth) |

**Webhook de entrada** (`messages.upsert`):
```json
{ "event": "messages.upsert", "instance": "nome",
  "data": { "key": { "remoteJid": "55...@s.whatsapp.net", "fromMe": false, "id": "<msgid>" },
            "message": { "conversation": "..." }, "pushName": "Nome", "messageTimestamp": 1234567890 } }
```
- `externalId` = `data.key.id`; contato = `remoteJid` sem sufixo; `fromMe` distingue echo (OUTBOUND) de entrada (INBOUND). Mídia chega como objeto em `message.*` (imageMessage/audioMessage/documentMessage) — resolvida via http-client.

## 9. Frontend (`mastercrm-web`)

- Adicionar `WHATSAPP_EVOLUTION` como tipo nos dialogs de canal (`create-channel-dialog`, `edit-channel-dialog`) e nos rótulos/ícones de tipo de canal, com os campos de config `baseUrl`, `instanceName`, `apikey`.

## 10. Fluxo de conexão (operacional, nesta entrega)

1. No **painel da Evolution** (domínio público do serviço Railway): criar instância (Baileys), escanear o **QR Code** com o WhatsApp.
2. Configurar o webhook da instância apontando para `https://api-production-9220.up.railway.app/api/v1/webhooks/whatsapp_evolution`, eventos `MESSAGES_UPSERT`/`MESSAGES_UPDATE`, com header de auth.
3. No **mastercrm** (Settings → Canais): criar canal `WHATSAPP_EVOLUTION` com `baseUrl` (rede interna), `instanceName`, `apikey`.
4. Mensagens passam a fluir pelo pipeline existente (inbound processor → inbox → IA → carrinho).

## 11. Riscos e atenção

- **`ALTER TYPE ADD VALUE`** não roda em transação no Postgres — a migration precisa ser isolada (uma só instrução), senão o `migrate deploy` falha.
- **Validação do webhook**: depende de a Evolution enviar um header de auth (recurso `webhook.headers` da v2). Se indisponível na versão usada, cair para validação por `instanceName` + IP/segredo na URL.
- **Custo**: +1 app + Postgres + Redis dedicados no Railway.
- **Rede interna vs pública**: `baseUrl` interna (`.railway.internal`) só funciona dentro do Railway; o painel/QR usa o domínio público.
- Endpoints de `chat-controller` (presence/delete/findMessages/profile) confirmados contra a doc oficial e o Postman na implementação.

## 12. Critérios de sucesso

- Serviço Evolution no ar no Railway (painel acessível, instância conectada via QR).
- Criar canal `WHATSAPP_EVOLUTION` no mastercrm e **receber** uma mensagem de WhatsApp no inbox.
- **Responder** pelo inbox e a mensagem chegar no WhatsApp do contato (echo reconciliado, sem duplicar).
- Mídia (imagem/áudio) entra e sai; indicador de digitando funciona; apagar para todos funciona.
- Importação de histórico e foto/nome do contato populam ao conectar.
