-- ConciliaFlow · Padronizar o nome do banco nos lançamentos (opcional) · revisar antes de aplicar.
-- NÃO está em drizzle/migrations. O app já casa as grafias pelo número da conta; isto só deixa os dados e
-- os relatórios exportados com o nome do cadastro. Pode rodar de novo.
-- Situação em 31/10/2026: "SANTA INES / 23280-7" (184 lançamentos) e "IGARAPE / 25660-9" (145).

BEGIN;

-- 1) Prévia: nome no lançamento x nome no cadastro (mesmo número de conta)
SELECT m.dados->>'banco' AS no_lancamento, b.dados->>'nome' AS no_cadastro, count(*) AS lancamentos
FROM public.movimentos m
JOIN public.bancos b
  ON substring(b.dados->>'nome' FROM '\d{2,8}-\d') = substring(m.dados->>'banco' FROM '\d{2,8}-\d')
WHERE m.dados->>'banco' <> b.dados->>'nome'
GROUP BY 1, 2 ORDER BY 1;

-- 2) Troca para o nome do cadastro (só quando o número da conta casa com UMA conta cadastrada)
UPDATE public.movimentos m
SET dados = jsonb_set(m.dados, '{banco}', to_jsonb(b.dados->>'nome')), updated_at = now()
FROM public.bancos b
WHERE substring(b.dados->>'nome' FROM '\d{2,8}-\d') = substring(m.dados->>'banco' FROM '\d{2,8}-\d')
  AND m.dados->>'banco' <> b.dados->>'nome'
  AND (SELECT count(*) FROM public.bancos b2
       WHERE substring(b2.dados->>'nome' FROM '\d{2,8}-\d') = substring(m.dados->>'banco' FROM '\d{2,8}-\d')) = 1;

-- 3) Conferência: deve voltar vazio
SELECT DISTINCT m.dados->>'banco' FROM public.movimentos m
WHERE m.dados->>'banco' ~ '\d{2,8}-\d'
  AND NOT EXISTS (SELECT 1 FROM public.bancos b WHERE b.dados->>'nome' = m.dados->>'banco');

COMMIT;  -- ou ROLLBACK;
