import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HISTORICO_PLANILHA, montarResumoSaldos, type LinhaResumo } from '@/lib/fechamento-resumo';

const SQL = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261114090100_fechamento_resumo_linhas.sql'), 'utf8');

/** As linhas da carga (VALUES) do arquivo de migração, lidas do próprio SQL. */
function linhasDaMigracao() {
  const bloco = SQL.slice(SQL.indexOf('FROM (VALUES'), SQL.indexOf(') AS v(competencia'));
  const re = /\('(\d{4}-\d{2})', '(entrada|saida)', '((?:[^']|'')*)', ([\d.]+), (\d+)\)/g;
  const out: { competencia: string; lado: string; descricao: string; valor: number; ordem: number }[] = [];
  for (const m of bloco.matchAll(re)) out.push({ competencia: m[1]!, lado: m[2]!, descricao: m[3]!.replace(/''/g, "'"), valor: Number(m[4]), ordem: Number(m[5]) });
  return out;
}
const soma = (ls: { lado: string; valor: number }[], lado: string) => Math.round(ls.filter(l => l.lado === lado).reduce((s, l) => s + l.valor, 0) * 100) / 100;

describe('migração 20261114090100 × histórico da tela (HISTORICO_PLANILHA)', () => {
  const doSql = linhasDaMigracao();

  it('a carga tem as 49 linhas da planilha', () => {
    expect(doSql).toHaveLength(49);
    expect(HISTORICO_PLANILHA).toHaveLength(49);
  });

  it('cada linha é idêntica à do histórico da tela: competência, lado, descrição (caractere a caractere), valor e ordem', () => {
    doSql.forEach((l, i) => {
      const t = HISTORICO_PLANILHA[i]!;
      expect({ competencia: t.competencia, lado: t.lado, descricao: t.descricao, valor: t.valor, ordem: t.ordem }, `linha ${i + 1}`)
        .toEqual({ competencia: l.competencia, lado: l.lado === 'saida' ? 'saida' : 'entrada', descricao: l.descricao, valor: l.valor, ordem: l.ordem });
    });
  });

  it('somas da carga: entradas R$ 4.150.507,05 (32 linhas) e saídas R$ 4.111.804,23 (17 linhas)', () => {
    expect(doSql.filter(l => l.lado === 'entrada')).toHaveLength(32);
    expect(doSql.filter(l => l.lado === 'saida')).toHaveLength(17);
    expect(soma(doSql, 'entrada')).toBe(4150507.05);
    expect(soma(doSql, 'saida')).toBe(4111804.23);
  });

  it('a chave de origem de cada linha é única (carga repetida não duplica)', () => {
    const chaves = doSql.map(l => `planilha:${l.competencia}:${l.lado}:${l.ordem}`);
    expect(new Set(chaves).size).toBe(49);
    expect(SQL).toContain('chave_origem text UNIQUE');
    expect(SQL).toContain('ON CONFLICT (chave_origem) DO NOTHING');
  });

  it('o SQL só cria objetos novos: sem ALTER/DROP de tabelas existentes e com IF NOT EXISTS', () => {
    expect(SQL).toMatch(/CREATE TABLE IF NOT EXISTS public\.fechamento_resumo_linhas/);
    expect(SQL).toMatch(/CREATE INDEX IF NOT EXISTS/);
    const codigo = SQL.split('\n').filter(l => !l.trimStart().startsWith('--')).join('\n'); // sem comentários
    expect(codigo).not.toMatch(/ALTER TABLE public\.(?!fechamento_resumo_linhas)/);
    expect(codigo).not.toMatch(/DROP TABLE/);
  });

  it('RLS: leitura para quem tem acesso e gravação só para o administrador', () => {
    expect(SQL).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(SQL).toMatch(/FOR SELECT TO authenticated\s+USING \(\(SELECT public\.tem_acesso\(auth\.uid\(\)\)\)\)/);
    expect(SQL).toMatch(/FOR ALL TO authenticated\s+USING \(\(SELECT public\.has_role\(auth\.uid\(\), 'admin'::app_role\)\)\)/);
    expect(SQL).toMatch(/REVOKE ALL ON public\.fechamento_resumo_linhas FROM anon/);
  });

  it('o resumo montado com as linhas do banco é igual ao montado com o histórico da tela (sem linhas automáticas nem marcados, só o histórico)', () => {
    const doBanco: LinhaResumo[] = doSql.map((l, i) => ({ id: i + 1, competencia: l.competencia, lado: l.lado === 'saida' ? 'saida' : 'entrada', descricao: l.descricao, valor: l.valor, ordem: l.ordem, origem: 'manual' }));
    const base = { mes: '2026-10', saldosFinais: {}, lancamentos: [], cortes: {} };
    const comBanco = montarResumoSaldos({ ...base, manuais: doBanco });
    const comTela = montarResumoSaldos({ ...base, manuais: HISTORICO_PLANILHA });
    expect(comBanco.entradas.map(l => [l.competencia, l.descricao, l.valor, l.origem])).toEqual(comTela.entradas.map(l => [l.competencia, l.descricao, l.valor, l.origem]));
    expect(comBanco.saidas.map(l => [l.competencia, l.descricao, l.valor, l.origem])).toEqual(comTela.saidas.map(l => [l.competencia, l.descricao, l.valor, l.origem]));
    expect(comBanco.totalSaidas).toBe(4111804.23);
    expect(comBanco.totalEntradas).toBe(4150507.05);
  });

  it('em 11/2026 o total de saídas é o histórico + a RET.SÓCIO automática (R$ 794.752,11) = R$ 4.906.556,34; automática e marcados não entram na tabela', () => {
    const doBanco: LinhaResumo[] = doSql.map((l, i) => ({ id: i + 1, competencia: l.competencia, lado: l.lado === 'saida' ? 'saida' : 'entrada', descricao: l.descricao, valor: l.valor, ordem: l.ordem, origem: 'manual' }));
    const r = montarResumoSaldos({ mes: '2026-11', manuais: doBanco, saldosFinais: { '2026-11': -794752.11 }, cortes: { '2026-11': '2026-11-30' }, lancamentos: [] });
    expect(r.totalSaidas).toBe(4906556.34);
    expect(r.saidas.find(l => l.origem === 'automatica')!.descricao).toBe('RET.SÓCIO MÊS 11/2026');
    expect(doBanco.some(l => l.origem !== 'manual')).toBe(false);
    expect(doBanco.some(l => /RET\.SÓCIO MÊS 11|SALDO GRUPO 11/.test(l.descricao))).toBe(false);
  });
});
