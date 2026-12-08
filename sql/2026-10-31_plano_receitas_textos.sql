-- ConciliaFlow · Plano de receitas (catalogos, tipo plano_receitas) · revisar antes de aplicar.
-- NÃO está em drizzle/migrations: rode manualmente no editor SQL do Supabase/Lovable. Pode rodar de novo.
-- Situação conferida no banco em 31/10/2026: "CartÃ£o" (1.1.1), "DepÃ³sitos" (1.1.2), "EmprÃ©stimo" (1.3.2)
-- e as 11 linhas do grupo 1.1 com categoria vazia. O grupo 1.3 já está como "REPASSES ( C )".

BEGIN;

-- 1) Nomes com codificação quebrada (os três conhecidos)
UPDATE public.catalogos SET dados = jsonb_set(dados, '{nome}', '"Cartão"')
 WHERE tipo = 'plano_receitas' AND dados->>'codigo' = '1.1.1' AND dados->>'nome' = 'CartÃ£o';
UPDATE public.catalogos SET dados = jsonb_set(dados, '{nome}', '"Depósitos"')
 WHERE tipo = 'plano_receitas' AND dados->>'codigo' = '1.1.2' AND dados->>'nome' = 'DepÃ³sitos';
UPDATE public.catalogos SET dados = jsonb_set(dados, '{nome}', '"Empréstimo"')
 WHERE tipo = 'plano_receitas' AND dados->>'codigo' = '1.3.2' AND dados->>'nome' = 'EmprÃ©stimo';

-- 1b) Qualquer outro nome do plano de receitas que ainda tenha sequência quebrada (só troca pares quebrados)
UPDATE public.catalogos
SET dados = jsonb_set(dados, '{nome}', to_jsonb(
  replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
    dados->>'nome',
    'Ã£', 'ã'), 'Ã³', 'ó'), 'Ã©', 'é'), 'Ã§', 'ç'), 'Ã¡', 'á'), 'Ãª', 'ê'),
    'Ãµ', 'õ'), 'Ãº', 'ú'), 'Ã¢', 'â'), 'Ã‡', 'Ç'), 'Ãƒ', 'Ã'), 'Ã' || chr(173), 'í')))
WHERE tipo = 'plano_receitas' AND dados->>'nome' ~ 'Ã[£³©§¡ªµº¢‡ƒ­]';

-- 2) Grupo 1.1 → RECEITAS (estava vazio: aparecia "1.1 —")
UPDATE public.catalogos SET dados = jsonb_set(dados, '{categoria}', '"RECEITAS"')
 WHERE tipo = 'plano_receitas' AND dados->>'codigoCategoria' = '1.1'
   AND coalesce(dados->>'categoria', '') <> 'RECEITAS';

-- 3) Grupo 1.3 → REPASSES ( C ) (garante a grafia exata usada na planilha)
UPDATE public.catalogos SET dados = jsonb_set(dados, '{categoria}', '"REPASSES ( C )"')
 WHERE tipo = 'plano_receitas' AND dados->>'codigoCategoria' = '1.3'
   AND coalesce(dados->>'categoria', '') <> 'REPASSES ( C )';

-- Conferência: sem "Ã" e com categoria RECEITAS (1.1) / REPASSES ( C ) (1.3)
SELECT dados->>'codigo' AS codigo, dados->>'nome' AS nome, dados->>'categoria' AS categoria
FROM public.catalogos WHERE tipo = 'plano_receitas'
ORDER BY string_to_array(dados->>'codigo', '.')::int[];

COMMIT;  -- ou ROLLBACK;
