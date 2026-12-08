-- SUBSTITUÍDO por supabase/migrations/20261104090100_desempenho_indices_rpc.sql (não aplicar este arquivo; mantido só como histórico).
-- ConciliaFlow · Desempenho: índices para a carga por período e resumo de saldos · REVISAR ANTES DE APLICAR.
-- Rode no editor SQL do Supabase/Lovable. Pode rodar de novo (IF NOT EXISTS / OR REPLACE). Não apaga nem altera dados.
-- O app já funciona sem este SQL (mais devagar): sem os índices o banco percorre a tabela inteira a cada mês
-- buscado; sem a função, o resumo de saldos é montado no navegador lendo só algumas colunas, em segundo plano.

BEGIN;

-- 1) Índices pelos campos usados nos filtros do servidor
--    dataPagamento: carga do mês pela data de pagamento (padrão)
--    competencia:   carga do mês na visão Competência e na Visão Geral
--    dataLancamento: carga do mês quando a data de referência é "Lançamento"
--    banco:          filtros e contagens por conta (Reimportar mês, conferências)
--    lote:           conferência "planilha x gravado" ao fim de cada importação
CREATE INDEX IF NOT EXISTS movimentos_data_pagamento_idx  ON public.movimentos ((dados->>'dataPagamento'));
CREATE INDEX IF NOT EXISTS movimentos_competencia_idx     ON public.movimentos ((dados->>'competencia'));
CREATE INDEX IF NOT EXISTS movimentos_data_lancamento_idx ON public.movimentos ((dados->>'dataLancamento'));
CREATE INDEX IF NOT EXISTS movimentos_banco_idx           ON public.movimentos ((dados->>'banco'));
CREATE INDEX IF NOT EXISTS movimentos_lote_idx            ON public.movimentos ((dados->>'lote'));

-- 2) Resumo de saldos de todo o histórico, por conta/empresa/filial/dia/situação (uma linha por grupo).
--    Usado para o saldo de abertura do Calendário/Comparativo/Relatório por conta e o saldo conciliado,
--    sem baixar os lançamentos. Mesmas regras do app (src/lib/periodo.ts → agregar):
--      data "pagamento"  = pagamento → vencimento → lançamento;  data "lançamento" = lançamento → pagamento → vencimento
--      entrada = classificação contém RECEITA ou REPASSES ( C ); sem classificação não conta (valor 0)
--      valor_saldo (saldo conciliado): sem classificação conta como saída
--    SECURITY INVOKER: respeita as políticas (RLS) de quem chama.
CREATE OR REPLACE FUNCTION public.resumo_saldos_movimentos()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH base AS (
    SELECT
      coalesce(dados->>'banco', '') AS banco,
      coalesce(nullif(dados->>'empresaNome', ''), nullif(dados->>'empresa', ''), '') AS empresa_nome,
      coalesce(dados->>'filial', '') AS filial,
      CASE WHEN dados->>'dataPagamento'  ~ '^\d{4}-\d{2}-\d{2}' THEN left(dados->>'dataPagamento', 10) END AS pag,
      CASE WHEN dados->>'dataVencimento' ~ '^\d{4}-\d{2}-\d{2}' THEN left(dados->>'dataVencimento', 10) END AS venc,
      CASE WHEN dados->>'dataLancamento' ~ '^\d{4}-\d{2}-\d{2}' THEN left(dados->>'dataLancamento', 10) END AS lanc,
      coalesce(dados->>'classificacao', '') AS cl,
      -- valor COM sinal (a planilha traz negativos de estorno/ajuste, ex.: -0,01): nunca abs()
      CASE
        WHEN jsonb_typeof(dados->'valor') = 'number' THEN (dados->>'valor')::numeric
        WHEN dados->>'valor' ~ '^\s*-?\d+(\.\d+)?\s*$' THEN trim(dados->>'valor')::numeric
        ELSE 0
      END AS v,
      coalesce(dados->>'status', '') = 'conciliado' AS conciliado,
      (coalesce(dados->>'status', '') = 'conciliado' OR coalesce(dados->>'origem', '') = 'extrato') AS conta_no_saldo
    FROM public.movimentos
  ),
  com_sinal AS (
    SELECT *,
      (upper(cl) LIKE '%RECEITA%' OR upper(cl) LIKE '%REPASSES ( C )%') AS entrada
    FROM base
  ),
  grupos AS (
    SELECT
      banco, empresa_nome, filial,
      coalesce(pag, venc, lanc, '') AS data_pagamento,
      coalesce(lanc, pag, venc, '') AS data_lancamento,
      conciliado, conta_no_saldo,
      sum(CASE WHEN cl = '' THEN 0 WHEN entrada THEN v ELSE -v END) AS valor,
      sum(CASE WHEN entrada THEN v ELSE -v END) AS valor_saldo,
      count(*) AS quantidade
    FROM com_sinal
    GROUP BY 1, 2, 3, 4, 5, 6, 7
  )
  SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) FROM grupos g;
$$;

REVOKE ALL ON FUNCTION public.resumo_saldos_movimentos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resumo_saldos_movimentos() TO authenticated, service_role;

-- Conferência
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'movimentos' ORDER BY 1;
SELECT jsonb_array_length(public.resumo_saldos_movimentos()) AS grupos_no_resumo;

COMMIT;  -- ou ROLLBACK;
