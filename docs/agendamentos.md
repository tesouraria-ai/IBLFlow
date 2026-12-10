# Agendamentos (pg_cron) do ConciliaFlow

Fotografia da tabela `cron.job` do banco em 02/12/2026: 11 jobs ativos, todos chamando endpoints do próprio app via `net.http_post`.

Horários do cron estão em **UTC**. Brasília = UTC−3 (sem horário de verão). Dias: `1-6` = segunda a sábado; `*` = todos os dias.

| Job (`cron.job.jobname`) | Cron (UTC) | Brasília | Dias | Endpoint | Rotina no painel |
|---|---|---|---|---|---|
| `ixc-completa-mlnet` | `0 9 * * *` | 06:00 | todos | `/api/ixc/sincronizar-agendado` (acesso `mlnet`, modo `completa`) | IXC ML NET (completa) |
| `ixc-completa-ibl` | `10 9 * * *` | 06:10 | todos | `/api/ixc/sincronizar-agendado` (acesso `ibl`, modo `completa`) | IXC IBL NET (completa) |
| `ixc-mes-mlnet` | `0 10,12,14,16,18,20,22 * * 1-6` | 07:00, 09:00, …, 19:00 | seg–sáb | `/api/ixc/sincronizar-agendado` (acesso `mlnet`, modo `mes`) | IXC ML NET (mês) |
| `ixc-mes-ibl` | `5 10,12,14,16,18,20,22 * * 1-6` | 07:05, 09:05, …, 19:05 | seg–sáb | `/api/ixc/sincronizar-agendado` (acesso `ibl`, modo `mes`) | IXC IBL NET (mês) |
| `sisgp-importacao` | `35 11,14 * * 1-6` | 08:35, 11:35 | seg–sáb | `/api/sheets/receitas-sisgp-agendado` | Receitas SISGP |
| `sheets-exportacao` | `20 10-22 * * 1-6` | 07:20 a 19:20, de hora em hora | seg–sáb | `/api/sheets/exportar-agendado` | Exportação Sheets |
| `programacao-sisgp` | `45 10 * * 1-6` | 07:45 | seg–sáb | `/api/sheets/programacao-sisgp-agendado` | Programação SISGP |
| `programacao-sisgp-meiodia` | `30 15 * * 1-6` | 12:30 | seg–sáb | `/api/sheets/programacao-sisgp-agendado` | Programação SISGP |
| `cobranca-baixas-ixc` | `25 10,12,14,16,18,20,22 * * 1-6` | 07:25, 09:25, …, 19:25 | seg–sáb | `/api/sheets/cobranca-baixas-agendado` | Cobrança de baixas |
| `cobranca-baixas-sisgp` | `55 10 * * 1-6` | 07:55 | seg–sáb | `/api/sheets/cobranca-baixas-agendado` | Cobrança de baixas |
| `cobranca-baixas-sisgp-meiodia` | `40 15 * * 1-6` | 12:40 | seg–sáb | `/api/sheets/cobranca-baixas-agendado` | Cobrança de baixas |

## Observações

- **Despesas SISGP não tem job no pg_cron.** A rotina aparece no painel sem próxima execução (`—`).
- **Cobrança de baixas** tem três jobs, mas uma única linha no painel: a rodada recalcula IXC e SISGP juntos, então os três horários pertencem à mesma rotina.
- **Programação SISGP** tem dois horários (manhã e meio-dia); o painel mostra a próxima execução entre os dois.
- Os registros de execução gravados pelo app (tabela `catalogos`):
  - IXC (`ixc_sync_execucao`): `inicio` e `fim` em UTC; registros novos também trazem `em` (Brasília, ISO -03:00). Registros anteriores a essa gravação não têm `em`.
  - Cobrança (`cobranca_execucao`): `em` em UTC.
- O espelho que o painel usa para calcular a próxima execução está em `src/lib/painel-agenda.ts`. Ao mudar um job no banco, atualize este arquivo e o teste `espelho da agenda = cron.job do banco` em `src/test/painel-status.test.ts`.
- Os arquivos `sql/*_pg_cron_PREVIA.sql` são de quando os jobs foram criados e usam nomes antigos (ex.: `ixc-agenda-mes-ibl`). Os nomes válidos hoje são os da tabela acima.

## Execução manual: "Atualizar agora" (IXC)

- Não é um job do pg_cron: é um botão do admin em Configurações → IXC (linha "Atualizar agora · IBL / NET PARA", "Atualizar agora · ML NET" e as versões "modo mês"), que roda a mesma rotina da sincronização automática (`executarSincronizacaoAutomatica`), sem a etapa de simulação.
- Respeita os interruptores de despesas e de recebimentos em dinheiro, a pausa do acesso e a data de início dos recebimentos por empresa. Sem nenhum interruptor ligado, não roda.
- Usa a mesma trava do acesso (`ixc_trava`). Com a trava ocupada, a tela mostra "Já existe uma sincronização em andamento" com a hora de início. Trava esquecida há mais de 15 min é substituída.
- Roda em segundo plano no servidor. A tela consulta o histórico a cada 5 s, por no máximo 10 min, e mostra o resumo do registro.
- O registro em `catalogos` (tipo `ixc_sync_execucao`) traz `origem: "manual (atualizar agora)"` e `iniciadoPor` (id do admin). Registros da agendada não têm `origem`.
- Não muda o painel de agendamentos (`src/lib/painel-agenda.ts`) nem os jobs acima.
