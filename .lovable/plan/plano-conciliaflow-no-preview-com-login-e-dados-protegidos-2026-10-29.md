# Plano: ConciliaFlow no preview, com login e dados protegidos

Objetivo: o app em `nextjs_space/` abre no preview igual ao original (mesmas telas, textos em pt-BR, R$, DD/MM/AAAA), exige login por email e senha, e os dados deixam de ficar abertos em `/seed/*.json`.

## Etapa 1 — Fazer o app abrir no preview (sem login ainda)

1. **Mover o código para dentro do projeto**: `components/`, `lib/`, `hooks/`, `types/` vão para `src/` mantendo os mesmos nomes. Assim o alias `@/` continua funcionando sem mudar nenhum import.
2. **Layout e página inicial**: `app/layout.tsx` vira o layout raiz do projeto (`__root.tsx`): título "ConciliaFlow - Conciliação Bancária", descrição, ícone, `lang="pt-BR"` e o `Toaster` do sonner. `app/page.tsx` vira a página `/`, que só abre o `AppShell`, como hoje.
3. **Fontes**: `next/font` não existe aqui. As fontes DM Sans, Plus Jakarta Sans e JetBrains Mono passam a ser carregadas pelo Google Fonts no layout raiz, mantendo as mesmas variáveis `--font-sans`, `--font-display`, `--font-mono`.
4. **Tailwind 3 → 4**: as cores, raios e fontes do `tailwind.config.ts` e o `globals.css` passam para `src/styles.css` no formato do Tailwind 4 (`@theme`). Classes próprias como `.field` continuam. `tailwindcss-animate` é trocado pelo equivalente já usado no projeto. Modo escuro (`darkMode: class`) fica igual.
5. **Bibliotecas faltantes**: instalar só o que as telas usam (ex.: zustand, chart.js/react-chartjs-2, xlsx, date-fns e os componentes Radix usados). Confirmo a lista exata lendo os imports na hora.
6. **Remover/não trazer**: Prisma (`prisma/`, `lib/db.ts`, `@prisma/client`), next-auth e `@auth/prisma-adapter`, AWS/Azure, bcrypt/jsonwebtoken, script do Abacus no `<head>`, `instrumentation-client.js`, `chunk-load-error-handler`, `components/viz/`, `public/abacus-viz/`, `scripts/`, `next.config.js` e configs ESLint do Next.
7. **Seed**: nesta etapa os JSON vão para `public/seed/` do projeto, para validar que tudo funciona igual antes de mexer nos dados.

Checagem: abrir cada tela no preview e comparar com o original.

## Etapa 2 — Login real (Lovable Cloud)

1. Ativar o Lovable Cloud e o login por email e senha.
2. **Tela `/auth`** em português: email, senha, "Esqueci minha senha". Sem botão de cadastro.
3. **Página `/reset-password`** para criar nova senha (usada também no primeiro acesso de convidados).
4. **Rotas protegidas**: o app inteiro passa a ficar atrás do login; quem não estiver logado vai para `/auth`.
5. **Sessão persistente**: a sessão fica guardada no navegador e renova sozinha; reabrir a aba mantém o usuário logado.
6. **Botão Sair** na barra superior (`top-bar`), mostrando o email logado.
7. **Cadastro só por convite**:
   - cadastro público desligado nas configurações de login;
   - tabela de papéis separada (`user_roles` com `admin` e `user`);
   - tela "Usuários" em Configurações, visível só para admin, com "Convidar por email". O convite é enviado pelo servidor, que confere se quem pede é admin;
   - o convidado recebe o email, define a senha e entra.
8. O primeiro admin é você (preciso do seu email).

## Etapa 3 — Dados no banco, só para logados

**Tabelas** (uma por arquivo de seed): `empresas`, `bancos`, `plano_despesas`, `plano_receitas`, `centros_custo`, `formas_pagamento`, `saldos_filiais`, `movimentos`, `atividades`, mais `filiais_extras` (hoje `conciliaflow_filiais`) e planos personalizados (hoje `conciliaflow_planos`).

**Segurança (RLS)**: leitura só para usuários logados; nada liberado para visitantes. Escrita (importar extrato, conciliar, editar banco, cadastrar plano/filial) também só para logados. Proposta inicial: todos os usuários convidados enxergam os mesmos dados (uma equipe só); catálogos (empresas, planos) editáveis só por admin, se quiser.

**Carga inicial**: os dados dos JSON entram no banco uma única vez, pela migração. Depois disso a pasta `public/seed/` é apagada, e nada fica baixável.

**O que muda em `lib/store.ts`**:
- `loadSeedData` passa a buscar tudo do banco em vez de `fetch('/seed/...')`; a mesclagem com dados locais deixa de existir.
- `addMovimentos`, `updateMovimento`, `updateBanco`, `addAtividade` gravam no banco (e atualizam a tela na hora, como hoje).
- `clearData` vira só limpar a tela (ou uma ação de admin, se quiser apagar de verdade).
- `enriquecerBancos`, `deduplicarBancos` e toda a lógica de conciliação/classificação continuam iguais.
- O status aleatório dado aos movimentos no primeiro carregamento (`Math.random`) é fixado uma vez na carga inicial, para não mudar a cada usuário.

**localStorage**: deixa de guardar dados financeiros (`conciliaflow_data`, `conciliaflow_planos`, `conciliaflow_filiais`). Fica só a sessão de login e preferências de tela (tema, empresa/mês selecionados). Na saída, a tela é limpa. Dados já gravados no navegador de alguém não sobem automaticamente (veja riscos).

## Etapa 4 — Português, R$ e datas

Nenhum texto, formato de moeda ou data será reescrito; as funções de `lib/utils.ts` e `safe-format.tsx` são mantidas. Telas novas (login, convite, nova senha) seguem o mesmo tom. Datas no banco ficam em AAAA-MM-DD (como já estão nos JSON) e são exibidas em DD/MM/AAAA pelas funções atuais.

## Riscos

- **Acentos quebrados já no original**: `configuracoes.tsx` mostra "CÃ³digo", "ClassificaÃ§Ã£o"; também há ocorrências em `lib/utils.ts`, `lib/classificador.ts` e `lib/store.ts` (algumas usadas de propósito para detectar nomes com erro). Proponho corrigir só os textos visíveis da tela de Configurações; confirme.
- **Tailwind 4** pode mudar levemente espaçamentos/cores; vou comparar tela a tela.
- **movimentos.json tem ~1,1 MB**: carregar tudo de uma vez do banco funciona, mas pode ficar lento; se precisar, filtro por mês depois.
- **Dados locais existentes** de quem já usou o app no navegador não migram sozinhos.
- O repositório agora é `conciliaflow-financeiro`; vou trabalhar sobre o que está em `nextjs_space/` e não reimporto.

## O que preciso de você

1. Seu email para ser o primeiro administrador.
2. Todos os usuários veem os mesmos dados, ou cada usuário/empresa só vê a sua parte?
3. Catálogos (empresas, planos de contas, filiais) editáveis por todos ou só admin?
4. Posso corrigir os acentos quebrados da tela de Configurações?
5. Os dados dos JSON são reais? Se sim, confirmo que vão para o banco e saem do site público.

## Detalhes técnicos

- Rotas: `src/routes/index.tsx` vira página pública que redireciona para o app; app protegido em `src/routes/_authenticated/app.tsx` (gate gerenciado, `ssr: false`), `src/routes/auth.tsx`, `src/routes/reset-password.tsx`.
- `AppShell` e páginas usam `localStorage`/`window`: renderizar só no cliente (o projeto já tem `client-only.tsx`).
- Convite: `createServerFn` com `requireSupabaseAuth`, verifica `has_role(admin)` e só então usa o cliente admin (`inviteUserByEmail`, redirect para `/reset-password`).
- Migrações com `GRANT` para `authenticated`/`service_role`, RLS `to authenticated`, nenhum `anon`; INSERTs da carga inicial gerados a partir dos JSON.
- Pasta `nextjs_space/` removida ao final, depois de tudo conferido.
