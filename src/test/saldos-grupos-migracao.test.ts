import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { agregadoDaLinhaSql } from '@/lib/periodo';

// Registro da mudança já aplicada no banco (saldos_grupos). resumo_saldos_movimentos() passou a ler a tabela;
// o retorno precisa ter as mesmas chaves da versão anterior (20261118090000_calendario_so_pagos.sql), que é o que
// agregadoDaLinhaSql (src/lib/periodo.ts) lê.
const sql = readFileSync('supabase/migrations/20261116090000_saldos_grupos.sql', 'utf8');
const antiga = readFileSync('supabase/migrations/20261118090000_calendario_so_pagos.sql', 'utf8');

/** Corpo da última definição de resumo_saldos_movimentos() no arquivo. */
function corpoResumo(texto: string): string {
  const partes = texto.split('CREATE OR REPLACE FUNCTION public.resumo_saldos_movimentos()');
  expect(partes.length, 'definição de resumo_saldos_movimentos()').toBeGreaterThan(1);
  return partes[partes.length - 1].split('$function$')[1];
}
/** Nome de saída de cada item de uma lista de SELECT ("expr AS nome" ou só "coluna"). */
function nomesDaLista(lista: string): string[] {
  const itens: string[] = []; let nivel = 0; let atual = '';
  for (const c of lista.replace(/--[^\n]*/g, '')) {
    if (c === '(') nivel++; if (c === ')') nivel--;
    if (c === ',' && nivel === 0) { itens.push(atual); atual = ''; } else atual += c;
  }
  itens.push(atual);
  return itens.map(i => i.trim()).filter(Boolean).map(i => (i.match(/\bAS\s+(\w+)\s*$/i)?.[1] ?? i.match(/(\w+)\s*$/)![1]));
}
const chavesNovas = () => nomesDaLista(corpoResumo(sql).match(/FROM \(SELECT ([\s\S]*?)\s+FROM public\.saldos_grupos/)![1]);
const chavesAntigas = () => nomesDaLista(corpoResumo(antiga).match(/grupos AS \(\s*SELECT([\s\S]*?)\s+FROM com_sinal\s+GROUP BY/)![1]);

describe('migração 20261116090000_saldos_grupos (registro do que já está no banco)', () => {
  it('resumo_saldos_movimentos() devolve as mesmas chaves de antes', () => {
    const antes = chavesAntigas();
    expect(antes).toEqual(['banco', 'empresa_nome', 'filial', 'data_pagamento', 'data_lancamento', 'conciliado', 'conta_no_saldo', 'pago', 'valor', 'valor_saldo', 'quantidade']);
    expect(chavesNovas()).toEqual(antes);
    expect(corpoResumo(sql)).toMatch(/SELECT coalesce\(jsonb_agg\(to_jsonb\(g\)\), '\[\]'::jsonb\)/);
    expect(corpoResumo(antiga)).toMatch(/SELECT coalesce\(jsonb_agg\(to_jsonb\(g\)\), '\[\]'::jsonb\) FROM grupos g/);
    expect(sql).toMatch(/resumo_saldos_movimentos\(\)\s+RETURNS jsonb/);
  });

  it('a tela lê todas as chaves do retorno', () => {
    const linha = Object.fromEntries(chavesNovas().map((k, i) => [k, k === 'conciliado' || k === 'conta_no_saldo' || k === 'pago' ? true : String(i + 1)]));
    expect(agregadoDaLinhaSql(linha)).toEqual({
      banco: '1', empresaNome: '2', filial: '3', dataPagamento: '4', dataLancamento: '5',
      conciliado: true, contaNoSaldo: true, pago: true, valor: 9, valorSaldo: 10, quantidade: 11,
    });
  });

  it('idempotente e não reaplica: IF NOT EXISTS / CREATE OR REPLACE; carga inicial só com a tabela vazia', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.saldos_grupos/);
    expect(sql).toMatch(/PRIMARY KEY \(banco, empresa_nome, filial, data_pagamento, data_lancamento, conciliado, conta_no_saldo, pago\)/);
    expect(sql).not.toMatch(/CREATE (TABLE|TRIGGER|POLICY|FUNCTION) (?!IF NOT EXISTS)(?!OR REPLACE)(?!saldos_grupos_atualiza)(?!saldos_grupos_select)/);
    expect(sql).toMatch(/IF NOT EXISTS \(SELECT 1 FROM pg_policies[^)]*policyname = 'saldos_grupos_select'\)/);
    expect(sql).toMatch(/IF NOT EXISTS \(SELECT 1 FROM pg_trigger[^)]*tgname = 'saldos_grupos_atualiza'/);
    expect(sql).toMatch(/IF NOT EXISTS \(SELECT 1 FROM public\.saldos_grupos\) THEN/);
    expect(sql).not.toMatch(/\bDROP\b(?![^\n]*IF EXISTS)/);
    for (const f of ['saldos_grupos_aplicar(d jsonb, sinal integer)', 'saldos_grupos_trigger()', 'resumo_saldos_movimentos()'])
      expect(sql).toContain(`CREATE OR REPLACE FUNCTION public.${f}`);
  });

  it('leitura igual à de movimentos; trigger AFTER INSERT/DELETE/UPDATE OF dados; função de soma fechada', () => {
    expect(sql).toMatch(/CREATE POLICY saldos_grupos_select ON public\.saldos_grupos FOR SELECT TO authenticated\s+USING \(\(SELECT tem_acesso\(auth\.uid\(\)\) AS tem_acesso\)\)/);
    expect(sql).toMatch(/CREATE TRIGGER saldos_grupos_atualiza AFTER INSERT OR DELETE OR UPDATE OF dados ON public\.movimentos\s+FOR EACH ROW EXECUTE FUNCTION saldos_grupos_trigger\(\)/);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.saldos_grupos_aplicar\(jsonb, integer\) FROM PUBLIC, anon, authenticated/);
  });

  it('mesmas regras de data, valor, sinal e "conta no saldo" da versão anterior', () => {
    for (const trecho of [
      "'^\\s*-?\\d+(\\.\\d+)?\\s*$'",
      "upper(cl) LIKE '%RECEITA%' OR upper(cl) LIKE '%REPASSES ( C )%'",
      "coalesce(d->>'status', '') = 'conciliado' OR coalesce(d->>'origem', '') = 'extrato'",
      "coalesce(pag, venc, lanc, ''), coalesce(lanc, pag, venc, '')",
      'CASE WHEN cl = \'\' THEN 0 WHEN entrada THEN v ELSE -v END',
    ]) expect(sql, trecho).toContain(trecho);
  });
});

describe('prévia 20261124090000_saldos_grupos_permissoes (não aplicada)', () => {
  const previa = readFileSync('supabase/migrations/20261124090000_saldos_grupos_permissoes.sql', 'utf8');
  it('pendente de aprovação, com cópia das permissões atuais no schema backup antes de mexer', () => {
    expect(previa).toMatch(/PRÉVIA — PENDENTE DE APROVAÇÃO/);
    const copia = previa.indexOf('CREATE TABLE backup.saldos_grupos_permissoes_20261124 AS');
    expect(copia).toBeGreaterThan(previa.indexOf("current_setting('conciliaflow.aprovado', true)"));
    expect(previa).toMatch(/FROM information_schema\.role_table_grants\s+WHERE table_schema = 'public' AND table_name = 'saldos_grupos'/);
    expect(copia).toBeLessThan(previa.search(/^REVOKE INSERT/m));
  });
  it('só SELECT para authenticated; nada para anon; service_role intocado', () => {
    expect(previa).toMatch(/^REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public\.saldos_grupos FROM PUBLIC, anon, authenticated;$/m);
    expect(previa).toMatch(/^REVOKE SELECT ON public\.saldos_grupos FROM PUBLIC, anon;$/m);
    expect(previa).toMatch(/^GRANT SELECT ON public\.saldos_grupos TO authenticated;$/m);
    expect(previa).not.toMatch(/^(REVOKE|GRANT)[^\n]*service_role/m);
  });
  it('não existe outra tabela de saldos com trigger em movimentos (saldos_diarios descartada)', () => {
    expect(readdirSync('supabase/migrations').filter(f => /saldos_diarios/.test(f))).toEqual([]);
  });
});
