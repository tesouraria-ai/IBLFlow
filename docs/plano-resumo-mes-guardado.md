# Plano: resumo do mês guardado (não implementado)

Status: **plano**. Nada disto está aplicado. Antes de implementar, a migração passa pela trava de aprovação do projeto
(`SET conciliaflow.aprovado = 'sim'`).

## Situação atual (medida em 30/11/2026)

- `resumo_mes_movimentos(mes, criterio, referencia)` é recalculado a cada chamada: 604 chamadas, média de 5,0 s
  (`pg_stat_statements`). Um `EXPLAIN ANALYZE` de novembro deu 2,9 s.
- O custo é trabalho por linha sobre ~43 mil lançamentos do mês (regex, conversão numérica, `fluxo_extrato`,
  `jsonb_to_record`). Índices não resolvem isso.
- A regra existe em dois lugares: a função SQL e `src/lib/resumo-mes.ts` (cálculo local, usado enquanto a função não
  existe). Os dois precisam ficar iguais; o próprio arquivo diz isso.

## Modelo proposto

Tabela de resumo guardado, uma linha por mês, critério e referência:

```
resumo_mes_guardado (
  mes          text,      -- AAAA-MM
  criterio     text,      -- pagamento | lancamento | competencia
  referencia   text,      -- pagamento | lancamento
  dados        jsonb,     -- exatamente o que resumo_mes_movimentos devolve hoje
  calculado_em timestamptz,
  versao_regra int,       -- versão da regra de cálculo; muda → tudo é recalculado
  PRIMARY KEY (mes, criterio, referencia)
)
```

Pendências de recálculo (marcadas por trigger, consumidas em lote):

```
resumo_mes_pendente ( mes text, criterio text, marcado_em timestamptz, PRIMARY KEY (mes, criterio) )
```

## Atualização nas gravações

- **Trigger em `movimentos` (INSERT, UPDATE, DELETE):** NÃO recalcula. Só calcula quais meses o lançamento toca
  (antes e depois da alteração, pela competência, data de pagamento e data de lançamento) e marca essas linhas em
  `resumo_mes_pendente`. Custo por gravação: alguns milissegundos.
- **Recálculo em lote (pg_cron, já instalado no projeto):** a cada 2 a 5 minutos recalcula os meses pendentes, apaga a
  pendência e grava o resumo. Limite de meses por rodada para não estourar o tempo.
- **Leitura:** se o mês tem resumo guardado e não está pendente, devolve o guardado (com `calculado_em`). Se está
  pendente ou não existe, calcula na hora (como hoje) e grava.
- **Compromisso:** um lançamento gravado pode demorar até a próxima rodada para aparecer no resumo guardado. A tela
  mostra "calculado às HH:MM". Hoje o app já recalcula o resumo do mês logo após uma gravação; o guardado troca isso
  por um atraso de no máximo a periodicidade do cron, salvo quando a leitura encontra o mês pendente (aí calcula na hora).

## Como conferir que bate com o cálculo atual

1. **Função de conferência** `conferir_resumo_mes(mes, criterio, referencia)`: calcula a regra completa e compara com
   o guardado campo a campo. Devolve só as diferenças (vazio = bate).
2. **Modo sombra antes de trocar a leitura:** por 7 dias o app continua lendo a função atual e o guardado é só gravado
   e comparado em `resumo_mes_conferencia` (mês, critério, campo, valor atual, valor guardado). Só troca a leitura
   quando nenhum mês tiver diferença.
3. **Cobertura:** hoje há lançamentos com data de pagamento em 3 meses (set a nov/2026) e 4 competências distintas, medido
   em 30/11/2026. São poucos meses × 3 critérios × 2 referências, então o backfill é pequeno; o volume cresce com o histórico.
4. **Testes:** fixture com lançamentos de cada caso (cancelada, rejeitada, extrato, transferência entre filiais,
   retirada, depósito, data fora do mês, sem competência) e a comparação com `resumirMes` (TypeScript) e com a função SQL.
5. **Regra mudou?** Qualquer mudança em `resumo_mes_movimentos` ou `fluxo_extrato` aumenta `versao_regra` e invalida
   tudo. Sem isso, o guardado ficaria com a regra antiga.

## Reversão

- Uma chave de configuração `resumo_guardado_ativo` (tabela `configuracao`). Desligada, a leitura volta a chamar a
  função. Os dados guardados podem ficar: não atrapalham.

## Migração

- Arquivo com a trava de aprovação no topo (padrão do projeto), tabelas novas, trigger, função de conferência e o
  job do cron. As tabelas são novas, então não é preciso `CREATE INDEX CONCURRENTLY` para elas; os índices de chave
  (mes, criterio, referencia) já vêm com a chave primária.
- A ativação do cron é um passo separado e aprovado à parte.

## Pontos que precisam de decisão sua

- Aceitar o atraso de até alguns minutos no resumo (e a indicação "calculado às …")?
- Quantos meses ficam guardados? Sugestão: todos com movimento; os meses fechados não mudam, então podem ser
  recalculados só uma vez.
