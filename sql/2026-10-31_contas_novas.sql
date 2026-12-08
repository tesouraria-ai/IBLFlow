-- ConciliaFlow · Contas que faltam · revisar antes de aplicar.
-- NÃO está em drizzle/migrations: rode manualmente no editor SQL do Supabase/Lovable.
-- Só insere o que ainda não existe (mesmo nome + mesma empresa), então pode rodar de novo sem duplicar.
-- O id é o próximo número livre de public.bancos (hoje o maior é 139).

BEGIN;

WITH novas(nome, tipo, empresa, filial, saldo) AS (VALUES
  ('RONDON / 24278-0',        'banco', 'RA',      'Filial - Rondon', 127039.61),
  ('NORTE EDITORIAL / 356-5', 'banco', 'RA',      '',                4994.80),
  -- PagBank de RA (id 133) e IBL NET (id 109) JÁ EXISTEM no banco; estas duas linhas não inserem nada hoje.
  ('Pagbank',                 'caixa', 'RA',      '',                0),
  ('Pagbank',                 'caixa', 'IBL NET', '',                0)
  -- IBL: a conta 40983-9 (Filial - Imperatriz (IBL)) está no código mas não no banco.
  -- Descomente depois de confirmar nome e saldo inicial:
  -- , ('IMPERATRIZ (IBL) / 40983-9', 'banco', 'IBL NET', 'Filial - Imperatriz (IBL)', 0)
),
faltantes AS (
  SELECT n.* FROM novas n
  WHERE NOT EXISTS (
    SELECT 1 FROM public.bancos b
    WHERE upper(b.dados->>'nome') = upper(n.nome) AND b.dados->>'empresaNome' = n.empresa
  )
),
numeradas AS (
  SELECT f.*, (SELECT COALESCE(MAX(id), 0) FROM public.bancos) + ROW_NUMBER() OVER (ORDER BY f.empresa, f.nome) AS novo_id
  FROM faltantes f
)
INSERT INTO public.bancos (id, dados)
SELECT novo_id, jsonb_build_object(
  'id', novo_id, 'nome', nome, 'tipo', tipo, 'empresaNome', empresa,
  'filial', filial, 'saldoInicial', saldo, 'ativa', true)
FROM numeradas
RETURNING id, dados->>'nome' AS nome, dados->>'empresaNome' AS empresa, dados->>'saldoInicial' AS saldo_inicial;

COMMIT;  -- ou ROLLBACK;
