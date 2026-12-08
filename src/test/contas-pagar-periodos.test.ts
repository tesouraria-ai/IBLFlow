import { describe, it, expect } from 'vitest';
import { intervaloVencimento, intervaloPagamento, chaveDeBusca, filtrarCompetencia, competenciasDaLista, podeVencimentoTudo, textoPeriodo } from '@/lib/contas-pagar-periodos';
import { filtrarPorPagamento } from '@/lib/filtro-pagamento';

describe('intervalos do Vencimento', () => {
  it('Mês atual, Ontem e Mês anterior pelo dia de Brasília (virada de ano)', () => {
    expect(intervaloVencimento('mes', {}, '2027-01-01')).toMatchObject({ ativo: true, tudo: false, de: '2027-01-01', ate: '2027-01-31' });
    expect(intervaloVencimento('ontem', {}, '2027-01-01')).toMatchObject({ de: '2026-12-31', ate: '2026-12-31' });
    expect(intervaloVencimento('mes_anterior', {}, '2027-01-15')).toMatchObject({ de: '2026-12-01', ate: '2026-12-31' });
  });
  it('Esta semana vai de segunda a domingo', () => {
    // 2026-12-02 é uma quarta-feira: semana de 30/11 (segunda) a 06/12 (domingo)
    expect(intervaloVencimento('semana', {}, '2026-12-02')).toMatchObject({ de: '2026-11-30', ate: '2026-12-06' });
  });
  it('Tudo não tem limite; Personalizado usa as datas escolhidas', () => {
    expect(intervaloVencimento('tudo', {}, '2026-12-02')).toEqual({ ativo: true, tudo: true });
    expect(intervaloVencimento('personalizado', { de: '2026-11-10', ate: '' }, '2026-12-02')).toMatchObject({ tudo: false, de: '2026-11-10', ate: undefined });
  });
});

describe('Data de pagamento (sem Tudo)', () => {
  it('Sem filtro não filtra; um período dá as datas', () => {
    expect(intervaloPagamento('', {}, '2026-12-02')).toEqual({ ativo: false, tudo: false });
    expect(intervaloPagamento('mes', {}, '2026-12-02')).toMatchObject({ ativo: true, tudo: false, de: '2026-12-01', ate: '2026-12-31' });
  });
  it('quem não tem data de pagamento fica de fora do período', () => {
    const lista = [{ id: 1, dataPagamento: '2026-10-03' }, { id: 2, dataPagamento: '' }, { id: 3, dataPagamento: null }];
    const { dentro, semData } = filtrarPorPagamento(lista, '2026-10-01', '2026-10-31');
    expect(dentro.map(x => x.id)).toEqual([1]);
    expect(semData.map(x => x.id)).toEqual([2, 3]);
  });
  it('sem filtro (e sem Tudo) devolve a lista como veio', () => {
    const lista = [{ id: 1, dataPagamento: '' }];
    expect(filtrarPorPagamento(lista).dentro).toBe(lista);
  });
});

describe('chave de busca no servidor', () => {
  const venc = intervaloVencimento('mes', {}, '2026-12-02');
  const semPag = intervaloPagamento('', {}, '2026-12-02');
  it('sem filtro de pagamento a base é o vencimento', () => {
    expect(chaveDeBusca(venc, semPag, 'Todos')).toEqual({ campo: 'dataVencimento', tudo: false, de: '2026-12-01', ate: '2026-12-31' });
  });
  it('com filtro de pagamento a base é a data de pagamento', () => {
    expect(chaveDeBusca(venc, intervaloPagamento('mes', {}, '2026-12-02'), 'Vencidos')).toEqual({ campo: 'dataPagamento', tudo: false, de: '2026-12-01', ate: '2026-12-31' });
  });
  it('Vencimento Tudo com Vencidos ou Em aberto leva só os não pagos ao servidor', () => {
    const tudo = intervaloVencimento('tudo', {}, '2026-12-02');
    expect(chaveDeBusca(tudo, semPag, 'Vencidos')).toEqual({ campo: 'dataVencimento', tudo: true, naoPagos: true });
    expect(chaveDeBusca(tudo, semPag, 'Em aberto')).toEqual({ campo: 'dataVencimento', tudo: true, naoPagos: true });
  });
  it('Tudo com outro status não leva o filtro de não pagos (a tela não oferece essa combinação)', () => {
    expect(chaveDeBusca(intervaloVencimento('tudo', {}, '2026-12-02'), semPag, 'Todos')).toEqual({ campo: 'dataVencimento', tudo: true });
  });
});

describe('Tudo no Vencimento depende do status', () => {
  it('só Vencidos e Em aberto liberam', () => {
    expect(podeVencimentoTudo('Vencidos')).toBe(true);
    expect(podeVencimentoTudo('Em aberto')).toBe(true);
    for (const outro of ['Todos', 'A vencer', 'Conciliado', 'Pagos não conciliados', '']) expect(podeVencimentoTudo(outro)).toBe(false);
  });
});

describe('competência e textos', () => {
  const lista = [{ competencia: '2026-11', dataVencimento: '2026-11-05' }, { competencia: '2026-12', dataVencimento: '2026-12-02' }];
  it('Todas mantém; um mês filtra pela competência', () => {
    expect(filtrarCompetencia(lista, 'todas')).toBe(lista);
    expect(filtrarCompetencia(lista, '2026-11').map(m => m.competencia)).toEqual(['2026-11']);
  });
  it('opções de competência em ordem decrescente, sem repetir', () => {
    expect(competenciasDaLista([...lista, { competencia: '2026-11' }])).toEqual(['2026-12', '2026-11']);
  });
  it('texto do período para o Excel', () => {
    expect(textoPeriodo('tudo', { tudo: true, ativo: true })).toBe('Tudo');
    expect(textoPeriodo('', { ativo: false, tudo: false })).toBe('Sem filtro');
    expect(textoPeriodo('mes', { ativo: true, tudo: false, de: '2026-12-01', ate: '2026-12-31' })).toBe('Mês atual (01/12/2026 a 31/12/2026)');
  });
});
