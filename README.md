# VivaNeo

Plataforma enxuta de atendimento e operação de recebimentos para comércio e prestadores de serviços.

## Escopo
- Atendimento com IA e controle humano.
- Cadastro de clientes, produtos e serviços.
- Frente de caixa, vendas, recebimentos, fiados e contas a receber.
- Taxas configuráveis de cartão e comprovantes.
- Integrações financeiras próprias de cada estabelecimento.
- Marketing e relacionamento com consentimento e aprovação do proprietário.

Não inclui operação de alimentação/preparo de alimentos nem módulos genéricos de ERP.

## Stack
- PWA em HTML, CSS e JavaScript.
- Cloudflare Workers + Pages Assets.
- Cloudflare D1.
- Segredos de integrações fora do banco de dados.

## Desenvolvimento
1. Configure `database_id` em `wrangler.toml`.
2. Crie o D1 e aplique as migrações em ordem:
   - `npx wrangler d1 migrations apply vivaneo-db --local`
   - `npx wrangler d1 migrations apply vivaneo-db --remote`
3. `npm install`
4. `npm run dev`

Atenção: o worker ainda conserva rotas antigas que exigem substituição por autenticação real antes de exposição pública. A migração 0002 cria o núcleo de dados VivaNeo, mas não torna a aplicação pronta para produção.

Consulte `docs/ARQUITETURA_VIVANEO.md` para regras financeiras, segurança e etapas.
