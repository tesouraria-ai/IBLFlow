-- ConciliaFlow · Plano de teste (rodar SÓ DEPOIS de aplicar as migrações 1 a 4, no editor SQL).
-- Tudo roda dentro de uma transação que termina em ROLLBACK: nada fica gravado.
-- Cada verificação imprime "OK ..." ou interrompe com "FALHOU ...".
-- Simula usuários pelo JWT (auth.uid() lê request.jwt.claims). Usa um id inventado para o usuário SEM papel e
-- usuários reais com papel 'user' e 'admin' (precisa existir pelo menos um de cada).

BEGIN;

-- Ids de teste guardados em parâmetros da transação (lidos com current_setting).
SELECT set_config('teste.sem_papel', '00000000-0000-4000-8000-0000000000aa', true),
       set_config('teste.so_user', coalesce((SELECT user_id::text FROM public.user_roles r WHERE role = 'user'
          AND NOT EXISTS (SELECT 1 FROM public.user_roles a WHERE a.user_id = r.user_id AND a.role = 'admin') LIMIT 1), ''), true),
       set_config('teste.admin', coalesce((SELECT user_id::text FROM public.user_roles WHERE role = 'admin' LIMIT 1), ''), true);

CREATE OR REPLACE FUNCTION pg_temp.como(uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'FALHOU: faltou um usuário com o papel necessário para o teste'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
END $$;

-- 1) Usuário autenticado SEM papel: não lê nada e não grava nada ---------------------------------------
SELECT pg_temp.como(current_setting('teste.sem_papel')::uuid);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.movimentos) <> 0 THEN RAISE EXCEPTION 'FALHOU: sem papel leu movimentos'; END IF;
  IF (SELECT count(*) FROM public.bancos) <> 0 THEN RAISE EXCEPTION 'FALHOU: sem papel leu bancos'; END IF;
  IF (SELECT count(*) FROM public.catalogos) <> 0 THEN RAISE EXCEPTION 'FALHOU: sem papel leu catálogos'; END IF;
  IF (SELECT count(*) FROM public.atividades) <> 0 THEN RAISE EXCEPTION 'FALHOU: sem papel leu atividades'; END IF;
  RAISE NOTICE 'OK sem papel: leitura bloqueada em movimentos, bancos, catálogos e atividades';
  BEGIN
    INSERT INTO public.movimentos (id, dados) VALUES ('TESTE-SEM-PAPEL', '{"valor": 1}');
    RAISE EXCEPTION 'FALHOU: sem papel inseriu movimento';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK sem papel: inclusão de movimento recusada';
  END;
  BEGIN
    INSERT INTO public.atividades (id, dados) VALUES ('TESTE-SEM-PAPEL', '{}');
    RAISE EXCEPTION 'FALHOU: sem papel inseriu atividade';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK sem papel: inclusão de atividade recusada';
  END;
END $$;
RESET ROLE;

-- 2) Usuário com papel 'user': lê, lança e edita movimentos; não altera bancos nem catálogos; não apaga --------
SELECT pg_temp.como(nullif(current_setting('teste.so_user'), '')::uuid);
SET LOCAL ROLE authenticated;
DO $$ DECLARE n int; BEGIN
  IF current_setting('teste.so_user') = '' THEN RAISE EXCEPTION 'FALHOU: não há usuário só com papel user para testar'; END IF;
  IF (SELECT count(*) FROM public.movimentos) = 0 THEN RAISE EXCEPTION 'FALHOU: user não leu movimentos'; END IF;
  IF (SELECT count(*) FROM public.bancos) = 0 THEN RAISE EXCEPTION 'FALHOU: user não leu bancos'; END IF;
  RAISE NOTICE 'OK user: lê movimentos e bancos';
  INSERT INTO public.movimentos (id, dados) VALUES ('TESTE-USER', '{"valor": 1, "competencia": "2099-01", "classificacao": "RECEITAS"}');
  UPDATE public.movimentos SET dados = dados || '{"valor": 2}' WHERE id = 'TESTE-USER';
  RAISE NOTICE 'OK user: inclui e altera movimento';
  WITH x AS (UPDATE public.bancos SET updated_at = now() RETURNING 1) SELECT count(*) INTO n FROM x;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU: user alterou bancos'; END IF;
  WITH x AS (DELETE FROM public.movimentos WHERE id = 'TESTE-USER' RETURNING 1) SELECT count(*) INTO n FROM x;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU: user apagou movimento'; END IF;
  RAISE NOTICE 'OK user: não altera bancos e não apaga movimentos';
  BEGIN
    INSERT INTO public.catalogos (tipo, posicao, dados) VALUES ('teste', 0, '{}');
    RAISE EXCEPTION 'FALHOU: user inseriu catálogo';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK user: inclusão em catálogos recusada';
  END;
  -- Auditoria (migração 3): a inclusão e a alteração acima ficaram registradas, com o usuário.
  IF to_regclass('public.auditoria') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.auditoria WHERE tabela = 'movimentos' AND registro_id = 'TESTE-USER' AND usuario_id = current_setting('teste.so_user')::uuid;
    IF n <> 2 THEN RAISE EXCEPTION 'FALHOU: auditoria registrou % linha(s) (esperado 2: INSERT e UPDATE)', n; END IF;
    RAISE NOTICE 'OK auditoria: INSERT e UPDATE registrados com o usuário';
    -- Lançamento de importação em lote: sem linha própria.
    INSERT INTO public.movimentos (id, dados) VALUES ('TESTE-LOTE', '{"valor": 1, "competencia": "2099-01", "classificacao": "RECEITAS", "lote": "IMPORT-PLANILHA-TESTE"}');
    SELECT count(*) INTO n FROM public.auditoria WHERE registro_id = 'TESTE-LOTE';
    IF n <> 0 THEN RAISE EXCEPTION 'FALHOU: lançamento de lote gerou % linha(s) de auditoria', n; END IF;
    RAISE NOTICE 'OK auditoria: lançamento importado em lote não gera linha própria';
    -- A importação inteira: uma linha, em nome do próprio usuário.
    INSERT INTO public.auditoria (tabela, registro_id, acao, usuario_id, antes, depois)
    VALUES ('importacoes', 'IMPORT-PLANILHA-TESTE', 'IMPORT', current_setting('teste.so_user')::uuid, NULL, '{"arquivo": "teste.xlsx", "mes": "2099-01", "total_linhas": 1}');
    RAISE NOTICE 'OK auditoria: resumo da importação gravado';
    BEGIN
      INSERT INTO public.auditoria (tabela, registro_id, acao, usuario_id, antes, depois)
      VALUES ('importacoes', 'IMPORT-OUTRO', 'IMPORT', '00000000-0000-4000-8000-0000000000bb', NULL, '{"arquivo": "x", "mes": "2099-01", "total_linhas": 1}');
      RAISE EXCEPTION 'FALHOU: gravou importação em nome de outro usuário';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK auditoria: não grava em nome de outro usuário';
    END;
    BEGIN
      INSERT INTO public.auditoria (tabela, registro_id, acao, usuario_id, antes, depois)
      VALUES ('movimentos', 'FALSO', 'UPDATE', current_setting('teste.so_user')::uuid, NULL, '{}');
      RAISE EXCEPTION 'FALHOU: app forjou registro de lançamento';
    EXCEPTION WHEN insufficient_privilege OR check_violation THEN RAISE NOTICE 'OK auditoria: app não forja registro de lançamento';
    END;
    BEGIN
      DELETE FROM public.auditoria WHERE registro_id = 'TESTE-USER';
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n <> 0 THEN RAISE EXCEPTION 'FALHOU: user apagou histórico'; END IF;
      RAISE NOTICE 'OK auditoria: histórico não pode ser apagado';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK auditoria: histórico não pode ser apagado';
    END;
  END IF;
END $$;
RESET ROLE;

-- 3) Mês fechado (migração 4): user não lança nem altera; admin pode; user não fecha nem reabre ------------
-- (exige a migração 4) Fecha a competência de teste 2099-01 como dono da sessão.
INSERT INTO public.meses_fechados (competencia) VALUES ('2099-01');
SELECT pg_temp.como(nullif(current_setting('teste.so_user'), '')::uuid);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    UPDATE public.movimentos SET dados = dados || '{"valor": 3}' WHERE id = 'TESTE-USER';
    RAISE EXCEPTION 'FALHOU: user alterou lançamento de competência fechada';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'OK bloqueio: user não altera competência fechada';
  END;
  BEGIN
    INSERT INTO public.movimentos (id, dados) VALUES ('TESTE-USER-2', '{"valor": 1, "competencia": "2099-01"}');
    RAISE EXCEPTION 'FALHOU: user lançou em competência fechada';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'OK bloqueio: user não lança em competência fechada';
  END;
  BEGIN
    INSERT INTO public.meses_fechados (competencia) VALUES ('2099-02');
    RAISE EXCEPTION 'FALHOU: user fechou mês';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK bloqueio: user não fecha mês';
  END;
END $$;
RESET ROLE;
SELECT pg_temp.como(nullif(current_setting('teste.admin'), '')::uuid);
SET LOCAL ROLE authenticated;
DO $$ DECLARE n int; BEGIN
  UPDATE public.movimentos SET dados = dados || '{"valor": 4}' WHERE id = 'TESTE-USER';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: admin não alterou competência fechada'; END IF;
  DELETE FROM public.meses_fechados WHERE competencia = '2099-01';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: admin não reabriu o mês'; END IF;
  RAISE NOTICE 'OK bloqueio: admin altera mês fechado e reabre';
END $$;
RESET ROLE;

-- 4) Funções de desempenho (migração 2) respondem para quem tem papel ---------------------------------------
SELECT pg_temp.como(nullif(current_setting('teste.so_user'), '')::uuid);
SET LOCAL ROLE authenticated;
SELECT dia, receitas, despesas, acumulado FROM public.saldo_diario_conta('2026-01', (SELECT min(id) FROM public.bancos), 'pagamento') LIMIT 3;
SELECT jsonb_array_length(public.resumo_mes_movimentos('2026-01', 'pagamento', 'pagamento')->'dias') AS grupos_por_dia;
RESET ROLE;

ROLLBACK;  -- desfaz tudo o que o teste gravou
