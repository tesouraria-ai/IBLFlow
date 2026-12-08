import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { abatimentosDoMes, abatimentosRetornoBoleto, ehDepositoBoleto, OBS_RETORNO_ABATIDO, totalAbatido } from '@/lib/abatimento-retorno';
import { abaterRetorno, resumoPorTipo, resumoVisivel, TIPOS_PADRAO } from '@/lib/tipos-receita';

// Receitas sintéticas (sem dados reais do banco).
const r = (id: number, campos: Record<string, any>) => ({ id: String(id), classificacao: 'RECEITAS', valor: 100, empresaNome: 'ALFA', banco: 'BB 1234', item: 'RECEBIMENTO', planoContas: 'Outras Receitas', dataPagamento: '2026-10-10', ...campos });
const RET_X_10 = r(1, { planoContas: 'Retorno', valor: 500 });
const RET_X_11 = r(2, { planoContas: 'Retorno', valor: 300, dataPagamento: '2026-10-11' });
const RET_Y_10 = r(3, { planoContas: 'Retorno', valor: 200, empresaNome: 'BETA' });
const PIX_X_10 = r(4, { item: 'PIX RECEBIDO', valor: 40 });
const DEP_BOLETO = r(5, { planoContas: 'Depósitos', item: 'DEP DINHEIRO BOLETO 123', valor: 120 });

const sb = vi.hoisted(() => ({ movs: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('@/hooks/use-base-abatimento', () => ({ useBaseAbatimento: () => [] }));
vi.mock('@/lib/tipos-receita', async (orig) => ({ ...(await orig<typeof import('@/lib/tipos-receita')>()), carregarTiposReceita: async () => ({ tipos: (await orig<typeof import('@/lib/tipos-receita')>()).TIPOS_PADRAO, padrao: true }) }));

import { useStore } from '@/lib/store';
import { ResumoPorTipo } from '@/components/resumo-por-tipo';

const resumo = (movs: any[], empresa = 'Todas') =>
  resumoVisivel(abaterRetorno(resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', 'caixa', empresa), abatimentosDoMes(movs, { mes: '2026-10', modo: 'caixa' }), '2026-10', empresa));
const parse = (t: string | null) => (t === '—' ? 0 : Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.')));

beforeEach(() => { cleanup(); useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, empresas: [] } as any); });

describe('Regra do depósito via boleto', () => {
  it('plano Depósitos + RECEITAS + "BOLETO" na descrição, com pagamento; minúsculas também', () => {
    expect(ehDepositoBoleto(DEP_BOLETO)).toBe(true);
    expect(ehDepositoBoleto({ ...DEP_BOLETO, item: 'pagamento via boleto' })).toBe(true);
    expect(ehDepositoBoleto({ ...DEP_BOLETO, item: 'DEP DINHEIRO' })).toBe(false);
    expect(ehDepositoBoleto({ ...DEP_BOLETO, planoContas: 'Retorno' })).toBe(false);
    expect(ehDepositoBoleto({ ...DEP_BOLETO, classificacao: 'REPASSES ( C )' })).toBe(false);
    expect(ehDepositoBoleto({ ...DEP_BOLETO, dataPagamento: '' })).toBe(false);
    expect(ehDepositoBoleto({ ...DEP_BOLETO, origem: 'extrato', vinculadoA: 'x' })).toBe(false);
  });
  it('abatimento por dia e empresa (data de pagamento)', () => {
    expect(abatimentosRetornoBoleto([DEP_BOLETO, { ...DEP_BOLETO, id: '9', item: 'boleto', valor: 30, empresaNome: 'BETA', dataPagamento: '2026-10-12' }], { mes: '2026-10' })
      .map(a => [a.dia, a.empresa, a.valor])).toEqual([['2026-10-10', 'ALFA', 120], ['2026-10-12', 'BETA', 30]]);
    expect(abatimentosRetornoBoleto([DEP_BOLETO], { mes: '2026-11' })).toEqual([]);
  });
});

describe('Receitas · Resumo por tipo com Retorno abatido', () => {
  it('depósito com BOLETO no dia 10 da empresa X reduz só o Retorno de 10/10 da X', () => {
    const sem = resumo([RET_X_10, RET_X_11, RET_Y_10, PIX_X_10]);
    const com = resumo([RET_X_10, RET_X_11, RET_Y_10, PIX_X_10, DEP_BOLETO]);
    const dia = (res: any, d: string) => res.dias.find((x: any) => x.data === d);
    expect(dia(com, '2026-10-10').valores.Retorno).toBe(700 - 120);
    expect(dia(com, '2026-10-10').valores.PIX).toBe(40);
    expect(dia(com, '2026-10-11').valores).toEqual(dia(sem, '2026-10-11').valores);
    const emp = (res: any, e: string) => res.empresas.find((x: any) => x.empresa === e);
    expect(emp(com, 'ALFA').valores.Retorno).toBe(800 - 120);
    expect(emp(com, 'BETA').valores).toEqual(emp(sem, 'BETA').valores);
    expect(com.total).toBe(sem.total - 120);
    // filtro por empresa: só a X é abatida
    expect(resumo([RET_X_10, RET_Y_10, DEP_BOLETO], 'BETA').dias[0].valores.Retorno).toBe(200);
  });

  it('depósito sem BOLETO não altera o Retorno; "boleto" em minúsculas é reconhecido', () => {
    const base = [RET_X_10, PIX_X_10];
    expect(resumo([...base, { ...DEP_BOLETO, item: 'DEP DINHEIRO ATM' }])).toEqual(resumo(base));
    expect(resumo([...base, { ...DEP_BOLETO, item: 'dep via boleto' }]).dias[0].valores.Retorno).toBe(380);
  });

  it('tela: depósito maior que o Retorno do dia abate até zerar (nunca negativo); o restante, sem Retorno em 5 dias, vai para a conferência', async () => {
    sb.movs = [r(1, { planoContas: 'Retorno', valor: 50 }), r(5, { planoContas: 'Depósitos', item: 'BOLETO 9', valor: 80.37 }), r(6, { item: 'PIX RECEBIDO', valor: 10, dataPagamento: '2026-10-11' })];
    render(<ResumoPorTipo />);
    const porDia = await screen.findByRole('table', { name: 'Receitas por dia e tipo' });
    // 10/10: Retorno 50 − 50 = 0, com o original riscado (o dia fica no quadro por causa do desconto); 11/10: PIX 10.
    const d10 = within(porDia).getAllByRole('row').find(l => l.textContent?.startsWith('10/10'))!;
    expect(d10.querySelector('[data-retorno-original]')!.textContent).toMatch(/50,00/);
    const rodape = within(porDia).getAllByRole('row').at(-1)!;
    expect(parse([...rodape.querySelectorAll('td')].at(-1)!.textContent)).toBe(10);
    const conferir = document.querySelector('[data-sem-retorno]') as HTMLElement;
    expect(conferir.textContent).toContain('Depósitos via boleto sem Retorno no dia');
    expect(conferir.querySelectorAll('[data-deposito-sem-retorno]')).toHaveLength(1);
    expect(conferir.textContent).toMatch(/10\/10.*ALFA.*30,37 de R\$\s?80,37.*sem Retorno em 5 dias/);
    expect(totalAbatido(abatimentosRetornoBoleto(sb.movs, { mes: '2026-10' }))).toBe(80.37);
  });
});
