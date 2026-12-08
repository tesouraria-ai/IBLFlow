-- SUBSTITUÍDO por supabase/migrations/20261104090100_desempenho_indices_rpc.sql (não aplicar este arquivo; mantido só como histórico).
-- ConciliaFlow · Resumo de um mês no servidor (Calendário, Comparativo e Visão Geral) · REVISAR ANTES DE APLICAR.
-- Rode no editor SQL do Supabase/Lovable, de preferência DEPOIS dos índices de sql/2026-11-02_desempenho_indices.sql.
-- Pode rodar de novo (OR REPLACE). Não altera dados. SECURITY INVOKER: respeita as políticas (RLS) de quem chama.
--
-- Devolve em uma chamada (jsonb), para o mês e o critério pedidos:
--   dias:       totais por dia (data de referência) e conta/empresa/filial: receitas, despesas, quantidade e situação
--   classes:    totais do mês por classificação e plano de contas, por conta/empresa/filial
--   candidatos: repasses C/D com par possível (mesmo dia e valor), para separar transferências entre contas
--   abertas:    despesas sem pagamento e não conciliadas, por vencimento (alertas da Visão Geral)
-- Mesmas regras de src/lib/resumo-mes.ts (resumirMes): mês por competência (coluna Competencia; vazia → mês do
-- pagamento) ou pela data de referência; valor COM sinal; entrada = RECEITA ou REPASSES ( C ).
--   _criterio:   'pagamento' | 'lancamento' | 'competencia'   (como o lançamento cai no mês)
--   _referencia: 'pagamento' | 'lancamento'                   (em que dia ele aparece)

CREATE OR REPLACE FUNCTION public.resumo_mes_movimentos(_mes text, _criterio text DEFAULT 'pagamento', _referencia text DEFAULT 'pagamento')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH limites AS (
    SELECT _mes || '-01' AS ini, to_char((_mes || '-01')::date + interval '1 month', 'YYYY-MM-DD') AS fim
  ),
  -- Pré-filtro pelo campo do critério (usa os índices); quem não tem o campo cai no mês pela regra seguinte.
  bruto AS (
    SELECT m.id, m.dados FROM public.movimentos m, limites l
    WHERE CASE _criterio
      WHEN 'competencia' THEN (m.dados->>'competencia' = _mes OR coalesce(m.dados->>'competencia', '') = '')
      WHEN 'lancamento'  THEN ((m.dados->>'dataLancamento' >= l.ini AND m.dados->>'dataLancamento' < l.fim) OR coalesce(m.dados->>'dataLancamento', '') = '')
      ELSE ((m.dados->>'dataPagamento' >= l.ini AND m.dados->>'dataPagamento' < l.fim) OR coalesce(m.dados->>'dataPagamento', '') = '')
    END
  ),
  -- Cada linha do JSON é lida UMA vez (jsonb_to_record), em vez de extrair campo por campo.
  campos AS (
    SELECT b.id, r.* FROM bruto b,
      jsonb_to_record(b.dados) AS r("banco" text, "empresaNome" text, "empresa" text, "filial" text, "classificacao" text,
        "planoContas" text, "valor" text, "dataPagamento" text, "dataVencimento" text, "dataLancamento" text,
        "competencia" text, "status" text, "origem" text)
  ),
  base AS (
    SELECT
      id,
      coalesce("banco", '') AS banco,
      coalesce(nullif("empresaNome", ''), nullif("empresa", ''), '') AS empresa_nome,
      coalesce("filial", '') AS filial,
      coalesce("classificacao", '') AS cl,
      trim(coalesce("classificacao", '')) AS classificacao,
      trim(coalesce("planoContas", '')) AS plano,
      CASE WHEN "valor" ~ '^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$' THEN trim("valor")::numeric ELSE 0 END AS v,
      CASE WHEN "dataPagamento"  ~ '^\d{4}-\d{2}-\d{2}' THEN left("dataPagamento", 10) END AS pag,
      CASE WHEN "dataVencimento" ~ '^\d{4}-\d{2}-\d{2}' THEN left("dataVencimento", 10) END AS venc,
      CASE WHEN "dataLancamento" ~ '^\d{4}-\d{2}-\d{2}' THEN left("dataLancamento", 10) END AS lanc,
      CASE WHEN "competencia" ~ '^\d{4}-\d{2}$' THEN "competencia" END AS comp,
      coalesce("status", '') AS status,
      coalesce("origem", '') AS origem,
      coalesce("dataPagamento", '') AS pag_bruto,
      left(coalesce("dataVencimento", ''), 10) AS venc_bruto
    FROM campos
  ),
  mes AS (
    SELECT b.*,
      coalesce(b.comp, left(coalesce(b.pag, b.venc, b.lanc, ''), 7)) AS competencia_efetiva,
      CASE WHEN _referencia = 'lancamento' THEN coalesce(b.lanc, b.pag, b.venc, '') ELSE coalesce(b.pag, b.venc, b.lanc, '') END AS dia,
      (upper(b.cl) LIKE '%RECEITA%' OR upper(b.cl) LIKE '%REPASSES ( C )%') AS entrada,
      trim(regexp_replace(upper(b.cl), '[^A-Z]+', ' ', 'g')) AS cl_letras
    FROM base b
  ),
  doMes AS (
    SELECT *, (pag IS NOT NULL AND left(pag, 7) <> competencia_efetiva) AS outro_mes
    FROM mes
    WHERE CASE _criterio
      WHEN 'competencia' THEN competencia_efetiva = _mes
      WHEN 'lancamento'  THEN left(coalesce(lanc, pag, venc, ''), 7) = _mes
      ELSE left(coalesce(pag, venc, lanc, ''), 7) = _mes
    END
  ),
  dias AS (
    SELECT banco, empresa_nome, filial, dia,
      round(sum(CASE WHEN cl <> '' AND entrada THEN v ELSE 0 END), 2) AS receitas,
      round(sum(CASE WHEN cl <> '' AND NOT entrada THEN v ELSE 0 END), 2) AS despesas,
      count(*) AS qtd,
      count(*) FILTER (WHERE status = 'conciliado') AS conciliados,
      count(*) FILTER (WHERE status = 'divergente') AS divergentes,
      count(*) FILTER (WHERE status = 'pendente') AS pendentes,
      count(*) FILTER (WHERE outro_mes) AS outro_mes
    FROM doMes GROUP BY 1, 2, 3, 4
  ),
  classes AS (
    SELECT banco, empresa_nome, filial, entrada AS receita, classificacao, plano,
      round(sum(v), 2) AS total, count(*) AS qtd, count(*) FILTER (WHERE outro_mes) AS outro_mes
    FROM doMes WHERE cl <> '' GROUP BY 1, 2, 3, 4, 5, 6
  ),
  repasses AS (
    SELECT id, banco, empresa_nome, filial, dia, CASE cl_letras WHEN 'REPASSES C' THEN 'C' ELSE 'D' END AS sentido, v AS valor, classificacao, plano,
      round(abs(v) * 100) AS centavos
    FROM doMes WHERE cl_letras IN ('REPASSES C', 'REPASSES D') AND dia <> ''
  ),
  candidatos AS (
    SELECT * FROM (
      SELECT r.*, min(r.sentido) OVER w <> max(r.sentido) OVER w AS tem_par
      FROM repasses r WINDOW w AS (PARTITION BY r.dia, r.centavos)
    ) x WHERE tem_par
  ),
  abertas AS (
    SELECT banco, empresa_nome, filial, venc_bruto AS vencimento, round(sum(v), 2) AS total, count(*) AS qtd
    FROM doMes WHERE cl <> '' AND NOT entrada AND status <> 'conciliado' AND origem <> 'extrato' AND pag_bruto = ''
    GROUP BY 1, 2, 3, 4
  )
  SELECT jsonb_build_object(
    'dias',       coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM dias d), '[]'::jsonb),
    'classes',    coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM classes c), '[]'::jsonb),
    'candidatos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'banco', banco, 'empresa_nome', empresa_nome, 'filial', filial, 'dia', dia, 'sentido', sentido, 'valor', valor, 'classificacao', classificacao, 'plano', plano) ORDER BY id) FROM candidatos), '[]'::jsonb),
    'abertas',    coalesce((SELECT jsonb_agg(to_jsonb(a)) FROM abertas a), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.resumo_mes_movimentos(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resumo_mes_movimentos(text, text, text) TO authenticated, service_role;

-- Conferência: tamanho do resumo de janeiro (pagamento) — algumas centenas/milhares de linhas, não 16 mil lançamentos.
SELECT jsonb_array_length(r->'dias') AS dias, jsonb_array_length(r->'classes') AS classes,
       jsonb_array_length(r->'candidatos') AS candidatos, jsonb_array_length(r->'abertas') AS abertas
FROM (SELECT public.resumo_mes_movimentos('2026-01', 'pagamento', 'pagamento') AS r) x;
