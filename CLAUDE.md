# AutoChat: contexto para o Claude

Ferramenta própria de automação de Instagram e WhatsApp, parecida com o ManyChat, para a **Terravo Origem** (@terravoorigem). Uso próprio, não é para vender. Converse com o dono em **português**.

## Onde está cada coisa

- **Painel em produção:** https://autochat.rafaelcbertin.workers.dev (senha no segredo `ADMIN_PASSWORD`)
- **Código:** este repositório (`rafaelcbertin-dev/auto-chat`), branch `main`
- **Hospedagem:** Cloudflare Workers, Worker `autochat`, e banco D1 `autochat` (o ID está no `wrangler.toml`)
- **App da Meta:** desde 09/12/2026 o AutoChat usa o app **Terravo Origem**, ID `1696390715455151` (o mesmo do Jarvis, para um App Review só), com o caso de uso "Gerenciar mensagens e conteúdo no Instagram" e o **login unificado** (config `4673422702980010`: token de usuário do sistema, sem expirar; ativos: Instagram e conta de anúncios; permissões `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, `instagram_content_publish`, `ads_management`, `ads_read`). O app antigo "Autochat" (`1084098101307628`, config `29640439518978612`) sai de uso depois que as contas forem reconectadas; até lá a chave dele fica em `IG_APP_SECRET`.
- **Conta conectada:** @terravoorigem (ID da conta profissional `17841477127210729`), ligada pelo botão "Conectar Instagram" do painel. O token fica no D1, na tabela `settings`, chave `instagram_connection`. Ele não expira.

## Segredos na Cloudflare (nunca no código nem no chat)

`ADMIN_PASSWORD`, `META_VERIFY_TOKEN` (token de verificação do webhook), `META_APP_SECRET` (chave secreta do app da Meta), `AUTOCHAT_API_KEY` (mínimo 32 caracteres; dá acesso só à `/api/*` pelo cabeçalho `Authorization: Bearer`, usado pela aba **AutoChat** do painel de Gestão da Revenda no projeto-churrasco, que guarda a mesma chave). WhatsApp ainda não configurado: faltam `WA_ACCESS_TOKEN` e `WA_PHONE_NUMBER_ID`.

Para publicar ou consultar a partir de uma sessão na nuvem: um token da API da Cloudflare (permissões Workers + D1 Edit) precisa estar salvo no ambiente para `api.cloudflare.com`. Com ele, use `CLOUDFLARE_API_TOKEN=proxy-injected` e `CLOUDFLARE_ACCOUNT_ID` da conta. No computador do dono, basta `npx wrangler login`.

## Comandos

```bash
npm install
npm test                 # vitest, 25 testes
npm run typecheck
npx wrangler deploy      # publica
npx wrangler d1 migrations apply autochat --remote   # migrações novas
```

Os logs do Worker estão ligados (`[observability]`): cada webhook recebido aparece como `webhook recebido` no painel da Cloudflare, em Workers › autochat › Observability.

## Estado atual (18/11/2026)

**Funcionando em produção, testado com a conta pessoal @bertin_rafa:**
- Comentário com palavra-chave → resposta pública + DM com botão que **abre link direto** (`web_url`). A automação 1, "Comentário → link", usa a palavra `Meet` e abre `https://app.terravoorigem.com.br/churrasco`, além de aplicar a tag `recebeu-link`.
- Contatos, tags, histórico e exportação CSV no painel.

**Atualização de 29/12/2026:** os avisos de **DM e de clique em botão já chegam** ao webhook na conta @terravoorigem (conferido no D1 de produção) e a resposta por Direct depois de um clique já foi enviada. Não está confirmado se isso vale para quem não tem função no app (acesso avançado). O parágrafo abaixo é histórico.

**Bloqueado pela Meta (histórico, 18/11/2026):** nenhum aviso de **DM nem de clique em botão de resposta (postback)** chega ao webhook. Só os de **comentário** chegam. A chave "Permitir acesso às mensagens" do Instagram está ligada. Conclusão: a Meta só entrega avisos de mensagem de quem não tem função no app depois do **acesso avançado** (análise do app) a `instagram_manage_messages`. Enquanto isso não acontece, ficam sem funcionar: DM com palavra-chave, perguntas (capturar e-mail etc.) e botões que levam a outro passo. Por isso, use botões com **link** nos fluxos de comentário.

## Próximos passos possíveis (o dono escolhe)

1. Criar mais automações por comentário (já funcionam).
2. **WhatsApp:** o código está pronto (`src/channels/meta.ts`). Para o número da própria empresa não precisa de análise. Falta um número livre, o produto WhatsApp no mesmo app e os segredos `WA_*`, além de webhook com o campo `messages`.
3. **Análise do app** só com `instagram_basic`, `instagram_manage_messages` e `instagram_manage_comments`. Antes, tirar as permissões extras (anúncios, insights, eventos, publicação, Human Agent) do pedido. Precisa de textos de uso e de um vídeo curto. Existe um rascunho de pedido parado na Meta com 8 permissões: não enviar como está.

## Conexão do Instagram pelo cliente (04/12/2026)

O painel da Terravo (projeto-churrasco, aba Conexões) deixa o administrador de cada empresa conectar o próprio Instagram, sem a senha deste painel: `POST /api/instagram/connect` (só com `AUTOCHAT_API_KEY`) devolve o link de login com um `state` assinado (`emp.…`) que leva a empresa e o retorno. O retorno `/?code&state=emp.…` é tratado antes do login do painel; a conta fica gravada com `empresa` e nunca toma conta sem marca (a da Terravo) nem de outra empresa. O retorno só vai para as origens de `RETURN_ORIGINS` (padrão: painel da Revenda). O isolamento por empresa (automações e contatos só da conta dela) é feito pelo painel da Terravo, que fala com esta API.

## Isolamento por empresa (09/12/2026)

Cada empresa cliente vê e mexe só no que é da própria conta do Instagram. Quem chama pela chave `AUTOCHAT_API_KEY` informa a empresa no cabeçalho `X-Empresa` (sem ele, ou com `terravo`, vale a Terravo: só contas sem marca e o que não tem conta). O login com senha do painel é o administrador e vê tudo. Regras, em `src/scope.ts`:

- Automação e contato de outra empresa respondem 404 (ler, mudar, mandar mensagem, tags, apagar). Lista, tags e números (`/api/stats`) saem filtrados.
- Empresa só cria/muda automação **com conta** e só em conta dela. Automação "para todas as contas" (sem conta) é da Terravo e **nunca dispara em conta de empresa** (`forAccount` com o conjunto `marked`).
- Contato é por pessoa **e por conta** (migração `0005`): a mesma pessoa falando com duas contas vira dois contatos, com tags, conversa e sessão separadas. A migração recria a tabela `contacts` e devolve as tabelas filhas (apagar a tabela antiga apaga em cascata).
- `GET/DELETE /api/instagram` só mostram e desconectam as contas visíveis ao escopo.
- Testes de isolamento: `test/escopo-*.test.ts` (usam o SQLite do Node, `test/helpers/d1.ts`, com as migrações reais).

**Ordem de publicação:** primeiro o projeto-churrasco passa a mandar `X-Empresa` (PR da Revenda); depois publicar este Worker. Sem o cabeçalho, a Revenda de uma empresa enxergaria só o escopo da Terravo. Aplicar a migração `0005` (`npm run db:migrate`) **antes** do deploy do código novo.

## Captação de revenda no CRM (09/12/2026)

Comentário "Revenda" na conta @terravoorigem (automação 4) vira evento em `crm_capture_events` (kind `comment`); a Revenda lê `GET /api/crm-capture` a cada 5 minutos. A **resposta do lead no Direct** (texto livre, até 1000 caracteres, até 5 por lead, só de quem comentou nos últimos 7 dias; clique de botão não conta) entra como kind `reply` com `text` (migração `0006`, aplicar **antes** do deploy). A Revenda anexa o texto às notas do contato do CRM e preenche o telefone se vier no texto.

## Arquitetura (resumo)

| Arquivo | Função |
|---|---|
| `src/index.ts` | Rotas: `/webhook`, `/login`, `/connect/instagram` + retorno OAuth em `/?code&state`, `/api/*`, `/privacidade`, `/exclusao-de-dados` |
| `src/oauth.ts` | Login unificado: troca o code pelo token em `graph.facebook.com/oauth/access_token`, busca `me/assigned_instagram_accounts` e faz `POST /<IG_ID>/subscribed_apps` |
| `src/channels/meta.ts` | Envio: `POST graph.facebook.com/<IG_ID>/messages` (resposta privada com `recipient.comment_id`), `/<comment>/replies`, WhatsApp Cloud API |
| `src/engine.ts` | Motor: gatilhos (comentário / palavra-chave), fluxo (mensagem, pergunta, tag), sessões, botões de link e de próximo passo |
| `src/webhook.ts` | Converte os webhooks da Meta (Instagram e WhatsApp) e valida `X-Hub-Signature-256` |
| `src/db.ts` | D1: contatos, tags, automações, sessões, mensagens, configurações |
| `src/scope.ts` | Escopo por empresa (X-Empresa): o que cada pedido pode ver |
| `src/admin/*` | API, login (cookie HMAC) e o painel (HTML e JS puros) |

Graph API `v26.0` (variável `GRAPH_API_VERSION`). Apps novos da Meta **não** têm mais o "Instagram API with Instagram Login" (`graph.instagram.com`), só o login unificado.

## Leads de empresas clientes no CRM (10/12/2026)
- A automação pode ser marcada `crmCapture` ("Enviar ao CRM"; só gatilho de comentário e conta definida). Se a conta é de uma empresa (≠ Terravo), o comentário que dispara essa automação vira evento em `crm_capture_events` com `empresa`; a resposta do lead no Direct (até 5, em 7 dias) também (`captureEmpresaComment` / `captureEmpresaReply`).
- `GET /api/crm-capture?after=` com o cabeçalho `x-empresa: <id>` devolve só os eventos dessa empresa (chave da API). Sem o cabeçalho: o piloto da Terravo, como antes (`empresa IS NULL`).
- Migração 0007 (colunas `crm_capture` e `empresa`): aplicar no D1 de produção ANTES de publicar.

## Receitas pelo Direct (29/12/2026)
- "RECEITA" (e variações exatas) no Direct da @terravoorigem consulta o Gestão pelo Service Binding `RECEITAS_TERRAVO` (entrada `ReceitasTerravo` do Worker `terravo-appmax-producao`), **antes** das automações por palavra-chave. Só vão a conta, o ID do Story e a escolha: nunca o texto nem o identificador do cliente.
- Sem receita elegível, ou com o Gestão fora do ar, a pessoa recebe `SEM_RECEITA` (`src/engine.ts`). O Gestão devolve `null` também com a regra desligada ou em pausa de emergência: nesses casos a resposta amigável também sai.
- Receita elegível: Story do Instagram nativo publicado pelo Gestão, com `RECEITA` no CTA e regra RECEITA ativa sem `automation_id`.
- **Merge na `main` publica em produção** (Workers Builds). O Worker do Gestão precisa já ter a entrada `ReceitasTerravo`.
