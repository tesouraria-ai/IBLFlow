-- ConciliaFlow · Limpeza jan-mar e saldos de 31/08 · PENDENTE DE APROVAÇÃO
-- Revisado em leitura (02/11/2026): 53.113 lançamentos de jan–mar (= toda a tabela); 34 contas cadastradas casam
-- com as chaves; a conta IMPERATRIZ / 40983-9 (RA, ag. 2365, CNPJ 55.242.139/0001-33) NÃO existe no cadastro e é
-- incluída aqui com o saldo de 31/08. Saldo gravado como NÚMERO (hoje é número; texto quebraria as somas do app).
-- Qualquer contagem diferente do esperado desfaz tudo (RAISE EXCEPTION dentro da transação).
DO $$ BEGIN
  IF coalesce(current_setting('conciliaflow.aprovado', true), '') <> 'sim' THEN
    RAISE EXCEPTION 'Pendente de aprovação.';
  END IF;
END $$;

BEGIN;

-- 1. Cópia de segurança fora da API pública
CREATE SCHEMA IF NOT EXISTS backup;
CREATE TABLE backup.movimentos_jan_mar_2026 AS
SELECT * FROM public.movimentos
WHERE left(coalesce(nullif(dados->>'competencia',''), left(dados->>'dataPagamento',7)),7) IN ('2026-01','2026-02','2026-03');

-- 2. Apagar janeiro a março (aborta se não forem exatamente 53.113)
DO $$ DECLARE n bigint; BEGIN
  DELETE FROM public.movimentos
  WHERE left(coalesce(nullif(dados->>'competencia',''), left(dados->>'dataPagamento',7)),7) IN ('2026-01','2026-02','2026-03');
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 53113 OR (SELECT count(*) FROM backup.movimentos_jan_mar_2026) <> 53113 THEN
    RAISE EXCEPTION 'Esperado 53.113 apagados e copiados; apagados: %. Nada foi gravado.', n;
  END IF;
END $$;

-- 3. Cadastrar a conta IMPERATRIZ / 40983-9 da RA (não existe hoje), com o saldo de 31/08
DO $$ DECLARE novo_id integer; BEGIN
  IF EXISTS (SELECT 1 FROM public.bancos WHERE dados->>'nome' LIKE '%40983-9%') THEN
    RAISE EXCEPTION 'A conta 40983-9 já existe no cadastro: revise antes de rodar. Nada foi gravado.';
  END IF;
  SELECT coalesce(max(id), 0) + 1 INTO novo_id FROM public.bancos;
  INSERT INTO public.bancos (id, dados) VALUES (novo_id, jsonb_build_object(
    'id', novo_id, 'nome', 'IMPERATRIZ / 40983-9', 'empresaNome', 'RA', 'filial', 'Filial - Imperatriz',
    'tipo', 'banco', 'ativa', true, 'saldoInicial', 45693.33, 'saldoAtual', 0, 'depositos', 0));
END $$;

-- 4. Saldos de 31/08 das outras 34 contas, como NÚMERO (aborta se não forem exatamente 34)
DO $$ DECLARE n bigint; BEGIN
  UPDATE public.bancos b
  SET dados = jsonb_set(b.dados, '{saldoInicial}', to_jsonb(round(v.saldo, 2)))
  FROM (VALUES
    ('24863-0', 8160.44), ('21754-9', 88855.57), ('24865-7', 1389.17), ('38356-2', 0),
    ('28675-3', 5089.37), ('40382-2', 0), ('43814-6', 0), ('25660-9', 5377.84),
    ('301-8', 0), ('28463-7', 10709.78), ('26788-0', 4547.92),
    ('23280-7', 10837.70), ('28397-5', 50156.27), ('28672-9', 5246.35), ('28679-6', 94599.28),
    ('24278-0', 755.11),
    ('38827-0', 5983.50), ('37212-9', 6723.98), ('5153-5', 1705.45), ('101-5', 63.49),
    ('26517-9', 4413.38), ('14455-0', 54779.97), ('26497-0', 3269.26), ('24703-0', 1340.45),
    ('26809-7', 455.25), ('37238-2', 1110.42), ('38370-8', 7955.37), ('32441-8', 4658.44),
    ('39375-4', 7900.83), ('32334-9', 10115.67), ('29270-2', 1.00), ('29305-9', 3275.42),
    ('MODOBANK MLNET', 70269.30), ('MODOBANK IBL CONTEUDOS', 6949.65)
  ) AS v(chave, saldo)
  WHERE b.dados->>'nome' LIKE '%' || v.chave || '%';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 34 THEN
    RAISE EXCEPTION 'Esperado 34 contas atualizadas; atualizadas: %. Nada foi gravado.', n;
  END IF;
END $$;

-- Conferência
SELECT count(*) AS restantes_jan_mar FROM public.movimentos
WHERE left(coalesce(nullif(dados->>'competencia',''), left(dados->>'dataPagamento',7)),7) IN ('2026-01','2026-02','2026-03');  -- esperado: 0
SELECT count(*) AS copia FROM backup.movimentos_jan_mar_2026;  -- esperado: 53.113
SELECT count(*) AS contas_com_saldo_3108 FROM public.bancos WHERE dados->>'nome' ~ '(24863-0|21754-9|24865-7|38356-2|28675-3|40382-2|43814-6|25660-9|40983-9|301-8|28463-7|26788-0|23280-7|28397-5|28672-9|28679-6|24278-0|38827-0|37212-9|5153-5|101-5|26517-9|14455-0|26497-0|24703-0|26809-7|37238-2|38370-8|32441-8|39375-4|32334-9|29270-2|29305-9|MODOBANK MLNET|MODOBANK IBL CONTEUDOS)';  -- esperado: 35
SELECT count(*) FILTER (WHERE jsonb_typeof(dados->'saldoInicial') <> 'number') AS saldos_nao_numericos FROM public.bancos;  -- esperado: 0

COMMIT;
