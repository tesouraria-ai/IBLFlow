-- ConciliaFlow · Agendamento da sincronização IXC (despesas) · PRÉVIA — NÃO EXECUTAR
-- Aprovação do dono antes de rodar. Nada aqui é aplicado pelo repositório.
--
-- Cada chamada é um acesso e um modo: POST https://<DOMINIO-DO-APP>/api/ixc/sincronizar-agendado
--   corpo {"acesso":"ibl"|"mlnet","modo":"mes"|"completa"} e o segredo no cabeçalho x-ixc-agenda-token
--   (mesmo valor da variável IXC_AGENDA_TOKEN do app).
--
-- Modos:
--   completa: 1 vez por dia, às 6h (Brasília), TODOS os dias (inclusive domingo). ML às 6h00, IBL às 6h10. É a única que cancela sumidos.
--   mes: de 2 em 2 horas, das 7h às 19h (Brasília), de segunda a sábado. ML às :00, IBL às :05. Não cancela nada.
--
-- Horários em UTC (Brasília = UTC-3, sem horário de verão):
--   6h BRT  = 9h UTC   |  7h BRT = 10h UTC ... 19h BRT = 22h UTC
--   completa ML 09:00 UTC · completa IBL 09:10 UTC
--   mes ML 10,12,14,16,18,20,22:00 UTC · mes IBL 10,12,14,16,18,20,22:05 UTC
-- Dias no cron (0 = domingo): completa = '*' (todos os dias); mês = 1-6 (segunda a sábado).
-- Timeout da chamada: 300000 ms (5 min). O 202 não entra agora: medir pelo histórico das primeiras execuções.
--
-- O segredo NÃO vai para este arquivo: fica no Vault do Supabase, criado à mão uma única vez, fora do repositório:
--   select vault.create_secret('<VALOR-DO-IXC_AGENDA_TOKEN>', 'ixc_agenda_token');

-- 1) Extensões (no painel do Supabase, em Database > Extensions, se ainda não estiverem ativas)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2) Agendamentos (nomes únicos; ainda não criados)
select cron.schedule('ixc-agenda-completa-mlnet', '0 9 * * *', $$
  select net.http_post(
    url := 'https://<DOMINIO-DO-APP>/api/ixc/sincronizar-agendado',
    body := '{"acesso":"mlnet","modo":"completa"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-ixc-agenda-token', (select decrypted_secret from vault.decrypted_secrets where name = 'ixc_agenda_token')),
    timeout_milliseconds := 300000);
$$);

select cron.schedule('ixc-agenda-completa-ibl', '10 9 * * *', $$
  select net.http_post(
    url := 'https://<DOMINIO-DO-APP>/api/ixc/sincronizar-agendado',
    body := '{"acesso":"ibl","modo":"completa"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-ixc-agenda-token', (select decrypted_secret from vault.decrypted_secrets where name = 'ixc_agenda_token')),
    timeout_milliseconds := 300000);
$$);

select cron.schedule('ixc-agenda-mes-mlnet', '0 10,12,14,16,18,20,22 * * 1-6', $$
  select net.http_post(
    url := 'https://<DOMINIO-DO-APP>/api/ixc/sincronizar-agendado',
    body := '{"acesso":"mlnet","modo":"mes"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-ixc-agenda-token', (select decrypted_secret from vault.decrypted_secrets where name = 'ixc_agenda_token')),
    timeout_milliseconds := 300000);
$$);

select cron.schedule('ixc-agenda-mes-ibl', '5 10,12,14,16,18,20,22 * * 1-6', $$
  select net.http_post(
    url := 'https://<DOMINIO-DO-APP>/api/ixc/sincronizar-agendado',
    body := '{"acesso":"ibl","modo":"mes"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-ixc-agenda-token', (select decrypted_secret from vault.decrypted_secrets where name = 'ixc_agenda_token')),
    timeout_milliseconds := 300000);
$$);

-- Para desligar (rollback):
--   select cron.unschedule('ixc-agenda-completa-mlnet');  select cron.unschedule('ixc-agenda-completa-ibl');
--   select cron.unschedule('ixc-agenda-mes-mlnet');       select cron.unschedule('ixc-agenda-mes-ibl');
-- Para ver as execuções do cron:
--   select * from cron.job_run_details order by start_time desc limit 20;
-- Para ver o resultado de cada chamada HTTP (pg_net):
--   select id, status_code, timed_out, error_msg, created from net._http_response order by created desc limit 20;
