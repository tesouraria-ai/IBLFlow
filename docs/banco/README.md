# Objetos do banco aplicados fora das migrações do projeto

Estes objetos foram criados por SQL direto no banco de produção (Supabase do ConciliaFlow), não por migração do
projeto. A ferramenta de banco avisa que essas mudanças não estão registradas nas migrações da Lovable. Se uma
migração futura da Lovable falhar porque um destes objetos já existe, falar com o suporte da Lovable. Mudanças de
schema daqui para frente devem ser feitas pelo chat do agente da Lovable.

| Objeto | Data | Arquivo | Como desfazer |
|---|---|---|---|
| Tabela `public.fechamento_resumo_linhas` (com RLS, políticas, índice, carga de 49 linhas da planilha) | 2026-12-02 | `supabase/migrations/20261114090100_fechamento_resumo_linhas.sql` (aplicado por SQL direto) | `DROP TABLE public.fechamento_resumo_linhas;` (a carga está em `origem = 'planilha'`) |
| Função `public.bloquear_sisgp_manual_analista()` e trigger `movimentos_bloqueio_sisgp_manual` (BEFORE INSERT em `movimentos`) | 2026-12-03 | `docs/banco/2026-12-02_bloqueio_sisgp_analistas.sql` | `DROP TRIGGER movimentos_bloqueio_sisgp_manual ON public.movimentos;` e `DROP FUNCTION public.bloquear_sisgp_manual_analista();` |

## Backups (schema `backup`)

| Tabela | Conteúdo | Linhas |
|---|---|---|
| `backup.triggers_movimentos_20261202` | Triggers de `movimentos` antes do bloqueio (auditoria, mês fechado, proteção de empresa, saldos de grupo) | 4 |
| `backup.funcao_bloqueio_sisgp_20261202` | Definição da função antes da versão 1 (vazia: a função não existia) | 0 |
| `backup.funcao_bloqueio_sisgp_20261203` | Definição da versão 1 da função (ordenava por id; substituída por `created_at`) | 1 |

## Migrações do projeto já aplicadas

- Aba Atividades (tabelas `demandas`, `demandas_atribuicoes`, `feriados`, `notificacoes_lidas`, `atividades_perfis` e funções `atividades_*`): aplicada pela pasta `drizzle/migrations` (`0002_atividades`, commit `2f98c57`). A tabela `atividades` (log de auditoria) não é alterada.

## Prévias não aplicadas

- `sql/2026-12-02_duplicado_sisgp_ve_PREVIA.sql` (fora do repositório, não aplicada): cancelaria o título `sisgp-ve-464740`, duplicado de `sisgp-ve-440744`, sem apagar.
- `sql/2026-12-02_bloqueio_sisgp_analistas_PREVIA.sql` (fora do repositório): versão original do trigger, com `ORDER BY id`. Está superada pelo arquivo em `docs/banco/`.
