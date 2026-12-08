import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { abatimentosDoMes, distribuirAbatimentos, retornosDoDia, abatimentosRetornoBoleto } from '@/lib/abatimento-retorno';
import { resumoReceitasCompleto, resumoVisivel, TIPOS_PADRAO } from '@/lib/tipos-receita';

// Dados sintéticos (valores dos casos relatados, sem dados reais do banco). Novembro/2026: 07/11 é sábado, 09/11 segunda.
let seq = 0;
const ret = (dia: string, valor: number, empresa = 'ATALAIA', banco = 'ATALAIA / 38827-0') => ({ id: `r${++seq}`, classificacao: 'RECEITAS', planoContas: 'Retorno', item: 'LIQUIDACAO DE COBRANCA', valor, empresaNome: empresa, banco, filial: 'Filial - Salinopolis', dataPagamento: dia, competencia: dia.slice(0, 7) });
const bol = (dia: string, valor: number, empresa = 'ATALAIA', banco = 'ATALAIA / 38827-0') => ({ id: `b${++seq}`, classificacao: 'RECEITAS', planoContas: 'Depósitos', item: 'DEPOSITO VIA BOLETO', valor, empresaNome: empresa, banco, filial: 'Filial - Salinopolis', dataPagamento: dia, competencia: dia.slice(0, 7) });
const completo = (movs: any[], mes = '2026-11', extras?: any[]) => resumoReceitasCompleto(movs, TIPOS_PADRAO, mes, 'caixa', 'Todas', null, extras);
const cent2 = (v: number) => Math.round(v * 100) / 100;
const retornoDe = (r: ReturnType<typeof completo>, dia: string) => r.dias.find(d => d.data === dia)?.valores.Retorno;

describe('abatimento passa para o próximo dia com Retorno da mesma empresa (até 5 dias corridos)', () => {
  it('ATALAIA 03/11 R$ 4.200 sem Retorno no dia → abate em 04/11 (Retorno 27.229,84)', () => {
    const r = completo([bol('2026-11-03', 4200), ret('2026-11-04', 27229.84)]);
    expect(retornoDe(r, '2026-11-04')).toBe(23029.84);
    expect(r.semRetorno).toEqual([]);
    expect(r.abatidosPorDia['2026-11-04']!.map(a => [a.deposito.dia, a.valor])).toEqual([['2026-11-03', 4200]]);
  });

  it('ATALAIA sáb 07/11 R$ 5.000 → abate na seg 09/11 (Retorno 13.450,17); o desconto aparece em 09/11', () => {
    const r = completo([bol('2026-11-07', 5000), ret('2026-11-09', 13450.17)]);
    expect(retornoDe(r, '2026-11-09')).toBe(8450.17);
    expect(resumoVisivel(r).dias.map(d => d.data)).toEqual(['2026-11-09']); // 07/11 só tinha o depósito (coluna oculta)
    expect(r.semRetorno).toEqual([]);
  });

  it('depósito maior que o Retorno do dia: abate até zerar e o restante vai para o próximo dia com Retorno', () => {
    const r = completo([ret('2026-11-10', 1000), bol('2026-11-10', 3000), ret('2026-11-11', 5000)]);
    expect(retornoDe(r, '2026-11-10')).toBe(0);
    expect(retornoDe(r, '2026-11-11')).toBe(3000);
    expect(r.abatido).toBe(3000);
    expect(r.semRetorno).toEqual([]);
  });

  it('sem Retorno da mesma empresa em 5 dias corridos: continua na conferência (o Retorno do 6º dia e o de outra empresa não contam)', () => {
    const r = completo([bol('2026-11-12', 800), ret('2026-11-12', 9000, 'BETA', 'BETA / 1111-1'), ret('2026-11-18', 2000)]);
    expect(retornoDe(r, '2026-11-18')).toBe(2000);
    expect(retornoDe(r, '2026-11-12')).toBe(9000);
    expect(r.semRetorno.map(a => [a.dia, a.empresa, a.restante, a.seraAbatidoEm])).toEqual([['2026-11-12', 'ATALAIA', 800, undefined]]);
  });

  it('parte abatida e parte sem Retorno: a conferência mostra só o que sobrou', () => {
    const r = completo([bol('2026-11-12', 800), ret('2026-11-13', 300)]);
    expect(retornoDe(r, '2026-11-13')).toBe(0);
    expect(r.semRetorno.map(a => [a.restante, a.valor])).toEqual([[500, 800]]);
  });

  it('competência do depósito: Retorno do dia de outra competência é pulado; vale o próximo Retorno da competência do depósito (01/10 → 02/10)', () => {
    // ATALAIA e LA, 01/10: o Retorno de 01/10 é da competência 09/2026; o depósito (competência 10) desconta em 02/10.
    const movs = [{ ...ret('2026-10-01', 13426.04), competencia: '2026-09' }, bol('2026-10-01', 2500), ret('2026-10-02', 14046.16),
      { ...ret('2026-10-01', 11495.31, 'LA', 'AUGUSTO CORREA / 26809-7'), competencia: '2026-09' }, bol('2026-10-01', 1520, 'LA', 'AUGUSTO CORREA / 26809-7'), ret('2026-10-02', 8173.43, 'LA', 'AUGUSTO CORREA / 26809-7')];
    const r = resumoReceitasCompleto(movs, TIPOS_PADRAO, '2026-10', 'competencia', 'Todas', null, movs);
    expect(r.abatido).toBe(4020);
    expect(r.dias.find(d => d.data === '2026-10-02')!.valores.Retorno).toBe(cent2(14046.16 + 8173.43 - 4020));
    expect(r.abatidosPorEmpresa.ATALAIA!.map(a => [a.deposito.dia, a.dia, a.valor])).toEqual([['2026-10-01', '2026-10-02', 2500]]);
    expect(r.abatidosPorEmpresa.LA!.map(a => [a.deposito.dia, a.dia, a.valor])).toEqual([['2026-10-01', '2026-10-02', 1520]]);
    expect(r.semRetorno).toEqual([]);
  });

  it('próximo Retorno da mesma competência no mês seguinte: conferência com "será abatido em"; no mês seguinte, o desconto entra no dia dele', () => {
    const dep = bol('2026-11-28', 1200); const dez = { ...ret('2026-12-01', 7000), competencia: '2026-11' };
    const nov = completo([dep], '2026-11', [dep, dez]);
    expect(nov.semRetorno.map(a => [a.dia, a.restante, a.seraAbatidoEm])).toEqual([['2026-11-28', 1200, '2026-12-01']]);
    const dezembro = completo([dez], '2026-12', [dep, dez]);
    expect(retornoDe(dezembro, '2026-12-01')).toBe(5800);
    expect(dezembro.abatidosPorDia['2026-12-01']![0]!.deposito.dia).toBe('2026-11-28');
    expect(dezembro.semRetorno).toEqual([]);
  });

  it('semana da ATALAIA (03/11 a 12/11, mesmos valores do relato): cada depósito no dia ou no próximo dia com Retorno', () => {
    const movs = [ret('2026-11-03', 7746.61), bol('2026-11-03', 4200), ret('2026-11-04', 29229.84), bol('2026-11-04', 2000), ret('2026-11-05', 14519.95), bol('2026-11-05', 1600),
      ret('2026-11-06', 20027.22), bol('2026-11-07', 5000), ret('2026-11-09', 13450.17), ret('2026-11-10', 24151), bol('2026-11-10', 5000), ret('2026-11-11', 22409.41)];
    const r = completo(movs);
    expect(['03', '04', '05', '06', '09', '10', '11'].map(d => retornoDe(r, `2026-11-${d}`))).toEqual([3546.61, 27229.84, 12919.95, 20027.22, 8450.17, 19151, 22409.41]);
    expect(r.semRetorno).toEqual([]);
  });

  it('depósitos em ordem de data; nunca deixa o Retorno negativo', () => {
    const movs = [bol('2026-11-02', 600), bol('2026-11-03', 600), ret('2026-11-03', 1000), ret('2026-11-04', 100)];
    const { aplicados, pendentes } = distribuirAbatimentos(abatimentosRetornoBoleto(movs), retornosDoDia(movs));
    expect(aplicados.map(a => [a.deposito.dia, a.dia, a.valor])).toEqual([['2026-11-02', '2026-11-03', 600], ['2026-11-03', '2026-11-03', 400], ['2026-11-03', '2026-11-04', 100]]);
    expect(pendentes.map(p => p.restante)).toEqual([100]);
    expect(abatimentosDoMes(movs, { mes: '2026-11' }).semRetorno.map(a => a.restante)).toEqual([100]);
  });
});

// ---------- Tela: tooltip no Retorno e conferência ----------
const sb = vi.hoisted(() => ({ movs: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('@/hooks/use-base-abatimento', () => ({ useBaseAbatimento: () => sb.movs }));
vi.mock('@/lib/tipos-receita', async (orig) => ({ ...(await orig<typeof import('@/lib/tipos-receita')>()), carregarTiposReceita: async () => ({ tipos: (await orig<typeof import('@/lib/tipos-receita')>()).TIPOS_PADRAO, padrao: true }) }));

import { useStore } from '@/lib/store';
import { ResumoPorTipo } from '@/components/resumo-por-tipo';

beforeEach(() => { cleanup(); useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, empresas: [] } as any); });

describe('Resumo por tipo · tela (aviso compacto)', () => {
  const MOVS = () => [bol('2026-11-07', 5000), ret('2026-11-09', 13450.17), ret('2026-11-10', 24151), bol('2026-11-10', 5000),
    ret('2026-11-10', 4000, 'LA', 'AUGUSTO CORREA / 26809-7'), bol('2026-11-10', 1740, 'LA', 'AUGUSTO CORREA / 26809-7'), bol('2026-11-20', 300), ret('2026-11-11', 777)];
  const linhaDoDia = (tabela: HTMLElement, d: string) => within(tabela).getAllByRole('row').find(l => l.textContent?.startsWith(d))!;

  it('linha discreta por empresa, ícone e original riscado só nos dias com desconto, Total riscado; faixa só sem Retorno em 5 dias', async () => {
    sb.movs = MOVS();
    render(<ResumoPorTipo />);
    const tabela = await screen.findByRole('table', { name: 'Receitas por dia e tipo' });
    expect(document.querySelector('[data-resumo-abatimento]')!.textContent).toMatch(/^Retorno abatido de depósitos via boleto: ATALAIA R\$\s?10\.000,00 · LA R\$\s?1\.740,00 · Total R\$\s?11\.740,00$/);
    const d09 = linhaDoDia(tabela, '09/11');
    expect(d09.querySelector('[data-retorno-original]')!.textContent).toMatch(/13\.450,17/);
    expect(d09.querySelector('[data-abatido]')!.textContent).toMatch(/8\.450,17/);
    expect(d09.querySelector('[data-icone-abatimento]')).toBeTruthy();
    const d11 = linhaDoDia(tabela, '11/11');
    expect(d11.querySelector('[data-icone-abatimento]')).toBeNull();          // dia sem desconto: só o valor
    expect(d11.querySelector('[data-retorno-original]')).toBeNull();
    const total = tabela.querySelector('[data-total-coluna="Retorno"]')!;
    expect(total.querySelector('[data-retorno-original]')!.textContent).toMatch(/42\.378,17/); // 13.450,17 + 24.151 + 4.000 + 777
    expect(total.textContent).toMatch(/30\.638,17/);
    const faixa = document.querySelector('[data-sem-retorno]') as HTMLElement;
    expect(faixa.querySelectorAll('[data-deposito-sem-retorno]')).toHaveLength(1);
    expect(faixa.textContent).toMatch(/20\/11.*ATALAIA.*300,00.*sem Retorno em 5 dias/);
    expect(document.querySelector('[title*="Depósito de"]')).toBeNull();     // sem tooltip
  });

  it('clicar na linha (ou no ícone) abre o detalhe do dia logo abaixo; clicar de novo fecha; um dia por vez', async () => {
    sb.movs = MOVS();
    render(<ResumoPorTipo />);
    const tabela = await screen.findByRole('table', { name: 'Receitas por dia e tipo' });
    fireEvent.click(linhaDoDia(tabela, '09/11'));
    const det = tabela.querySelector('[data-detalhe-dia="2026-11-09"]') as HTMLElement;
    expect(det.previousElementSibling!.getAttribute('data-dia')).toBe('2026-11-09');
    expect(det.querySelector('[data-retorno-conta]')!.textContent).toMatch(/^Retorno original R\$\s?13\.450,17 − R\$\s?5\.000,00 = R\$\s?8\.450,17$/);
    const linhas = det.querySelectorAll('[data-deposito-abatido]');
    expect(linhas).toHaveLength(1);
    expect(linhas[0]!.textContent).toMatch(/ATALAIA.*07\/11.*levado.*5\.000,00.*13\.450,17 → .*8\.450,17/);
    // outro dia: fecha o 09/11 e abre o 10/11 (dois descontos, um de cada empresa; sem "levado")
    fireEvent.click(screen.getByRole('button', { name: 'Ver abatimento de 10/11' }));
    expect(tabela.querySelector('[data-detalhe-dia="2026-11-09"]')).toBeNull();
    const d10 = tabela.querySelector('[data-detalhe-dia="2026-11-10"]') as HTMLElement;
    expect(d10.querySelectorAll('[data-deposito-abatido]')).toHaveLength(2);
    expect(d10.querySelector('[data-levado]')).toBeNull();
    expect(d10.querySelector('[data-retorno-conta]')!.textContent).toMatch(/28\.151,00 − R\$\s?6\.740,00 = R\$\s?21\.411,00/);
    fireEvent.click(linhaDoDia(tabela, '10/11'));
    expect(tabela.querySelector('[data-detalhe-dia]')).toBeNull();
  });

  it('Resumo por empresa: ícone no Retorno da empresa e lista dos depósitos descontados; filtro de empresa respeitado', async () => {
    sb.movs = MOVS();
    useStore.setState({ empresas: [{ id: 1, nome: 'ATALAIA' }, { id: 2, nome: 'LA' }] } as any);
    render(<ResumoPorTipo />);
    const porEmpresa = await screen.findByRole('table', { name: 'Receitas por empresa e tipo' });
    fireEvent.click(within(porEmpresa).getByRole('button', { name: 'Ver abatimento de ATALAIA' }));
    const det = porEmpresa.querySelector('[data-detalhe-empresa="ATALAIA"]') as HTMLElement;
    expect([...det.querySelectorAll('[data-deposito-abatido]')].map(l => l.textContent)).toEqual([
      expect.stringMatching(/07\/11.*levado.*09\/11.*5\.000,00/), expect.stringMatching(/^10\/1110\/11.*5\.000,00/)]);
    expect(det.querySelector('[data-retorno-conta]')!.textContent).toMatch(/38\.378,17 − R\$\s?10\.000,00 = R\$\s?28\.378,17/);
    fireEvent.change(screen.getByLabelText('Empresa do resumo'), { target: { value: 'LA' } });
    expect(document.querySelector('[data-resumo-abatimento]')!.textContent).toMatch(/: LA R\$\s?1\.740,00 · Total R\$\s?1\.740,00$/);
  });
});
