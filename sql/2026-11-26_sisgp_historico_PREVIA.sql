-- PRÉVIA — NÃO APLICADA. Revisar antes de rodar no banco.
-- Função de leitura usada pela programação SISGP: devolve só o histórico dos códigos de fornecedor de uma planilha,
-- na janela de 7 meses (competência >= p_competencia OU data de pagamento >= p_data), com os campos que a prévia usa.
-- Sem a função, o app lê a mesma janela por consulta direta e filtra os códigos no navegador (mesmo resultado, mais lento).
-- O app pagina o resultado (range), então a função não tem limite de linhas.
-- Não altera dados: é uma função STABLE somente leitura.

create or replace function public.sisgp_lancamentos_do_historico(
  p_codigos text[],
  p_competencia text,   -- 'AAAA-MM' (mês inicial da janela)
  p_data text           -- 'AAAA-MM-DD' (primeiro dia da janela, para a data de pagamento)
)
returns table (
  id text,
  updated_at timestamptz,
  empresa_nome text,
  item text,
  plano_contas text,
  banco text,
  competencia text,
  data_vencimento text,
  data_pagamento text,
  valor numeric,
  filial text,
  status text,
  situacao_pagamento text
)
language sql
stable
security invoker
as $$
  select
    m.id,
    m.updated_at,
    m.dados->>'empresaNome',
    m.dados->>'item',
    m.dados->>'planoContas',
    m.dados->>'banco',
    m.dados->>'competencia',
    m.dados->>'dataVencimento',
    m.dados->>'dataPagamento',
    nullif(m.dados->>'valor', '')::numeric,
    m.dados->>'filial',
    m.dados->>'status',
    m.dados->>'situacaoPagamento'
  from public.movimentos m
  where (m.dados->>'competencia' >= p_competencia or m.dados->>'dataPagamento' >= p_data)
    and substring(m.dados->>'item' from '^\s*(\d+)\s*-') = any(p_codigos)
$$;

-- Permissão: a mesma que a leitura de movimentos já tem para usuários autenticados.
-- grant execute on function public.sisgp_lancamentos_do_historico(text[], text, text) to authenticated;
