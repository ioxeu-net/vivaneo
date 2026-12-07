# VivaNeo — versão 0.3

Aplicação web/PWA para atendimento, cadastro, recebimentos e frente de caixa de estabelecimentos de comércio e prestadores de serviços. A configuração não inclui operação de alimentação/preparo de alimentos.

## Estado desta versão
- Base de interface e API em Cloudflare Workers + Pages Assets.
- Banco D1 com estrutura operacional e migrações 0001–0003.
- Cadastro/login com senha derivada via PBKDF2, sessão protegida por cookie HttpOnly e token CSRF.
- Isolamento operacional por `account_id` nas rotas já existentes.
- Conta Mercado Pago do VivaNeo não foi integrada; os recebimentos dos estabelecimentos serão conectados individualmente, por provedor oficial.

## Desenvolvimento
1. Instale Node.js LTS.
2. Execute `npm install`.
3. Configure `database_id` real do D1 no `wrangler.toml` para uso remoto; não substitua por valor inventado.
4. Para ambiente local, execute `npm run db:local` e depois `npm run dev`.
5. Abra o endereço local mostrado pelo Wrangler e crie uma conta de teste.

## Segurança
Leia `docs/AUTENTICACAO_E_SEGURANCA.md` antes de publicar. Ainda faltam confirmação de e-mail, recuperação de senha, MFA, usuários adicionais, testes de penetração, backup e configuração de produção. Não usar dados reais nem habilitar integrações financeiras antes dessas etapas.
