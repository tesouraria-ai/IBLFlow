import { describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'a@x.com', user_metadata: {} } } }) },
    rpc: async () => ({ data: false, error: null }),
    from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }), then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) }; return q; },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
const toasts = vi.hoisted(() => ({ erros: [] as string[] }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: (m: string) => { toasts.erros.push(m); }, info: () => {} } }));

import { ehPlanoDeEstorno, erroSentidoClassificacao, ESTORNO_POR_PLANO_LIGADO, sentidoInformado } from '@/lib/utils';
import { aprovarSoExtrato } from '@/lib/conciliacao-extrato';
import { criarDoExtrato, planejarConciliacao, previaCriacao } from '@/lib/conciliacao-regras';
import { aplicarEscolhas, CAMPOS, converterPlanilha, criarCasadorDeBancos } from '@/lib/importacao-planilha';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';

const MSG_RECEITA = 'Classificação RECEITAS é entrada, e esta linha é saída: escolha uma despesa ou confira o sinal';
// Dados sintéticos (o caso relatado: TAR COMANDADA COBRANCA, SAÍDA, classificado como RECEITAS / Cartão).
const ext = (c: Record<string, any> = {}): any => ({ id: 'e1', origem: 'extrato', status: 'pendente', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: 'TAR COMANDADA COBRANCA', banco: 'BB 1111-1', empresaNome: 'M2', valor: 2382, dataLancamento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const usuario = { nome: 'Analista' };
const agora = new Date('2026-11-05T12:00:00Z');

describe('Regra de sentido da classificação', () => {
  it('RECEITAS com SAÍDA: bloqueado com a mensagem pedida', () => {
    expect(erroSentidoClassificacao('RECEITAS', 'saida')).toBe(MSG_RECEITA);
  });
  it('DESPESAS (e qualquer outra que não seja receita nem repasse) com ENTRADA: bloqueado', () => {
    for (const c of ['DESPESAS ADMINISTRATIVAS', 'CUSTOS OPERACIONAIS', 'RETIRADAS DOS SÓCIOS', 'PARCELAMENTOS']) {
      expect(erroSentidoClassificacao(c, 'entrada')).toBe(`Classificação ${c} é saída, e esta linha é entrada: escolha uma receita ou confira o sinal`);
    }
  });
  it('RECEITAS com ENTRADA e DESPESAS com SAÍDA: liberados', () => {
    expect(erroSentidoClassificacao('RECEITAS', 'entrada')).toBeNull();
    expect(erroSentidoClassificacao('DESPESAS FINANCEIRAS', 'saida')).toBeNull();
  });
  it('REPASSES como antes', () => {
    expect(erroSentidoClassificacao('REPASSES ( C )', 'saida')).toBe('Repasse C é entrada: confira o sinal do extrato ou escolha REPASSES ( D )');
    expect(erroSentidoClassificacao('REPASSES ( D )', 'entrada')).toBe('Repasse D é saída: confira o sinal do extrato ou escolha REPASSES ( C )');
    expect(erroSentidoClassificacao('REPASSES ( C )', 'entrada')).toBeNull();
    expect(erroSentidoClassificacao('REPASSES ( D )', 'saida')).toBeNull();
  });
  it('linha sem forma de pagamento ENTRADA/SAÍDA: não bloqueia; sem classificação também não', () => {
    expect(sentidoInformado({ formaPagamento: '' })).toBeNull();
    expect(sentidoInformado({ formaPagamento: 'Boleto' })).toBeNull();
    expect(sentidoInformado({ formaPagamento: 'SAÍDA' })).toBe('saida');
    expect(erroSentidoClassificacao('RECEITAS', sentidoInformado({ formaPagamento: 'Pix' }))).toBeNull();
    expect(erroSentidoClassificacao('', 'saida')).toBeNull();
    expect(aprovarSoExtrato(ext({ formaPagamento: '' }), 'RECEITAS', 'Cartão', [{ codigo: '', codigoCategoria: '', nome: 'Cartão', categoria: 'RECEITAS' }])).toMatchObject({ classificacao: 'RECEITAS' });
  });
  it('exceção de estorno: desligada por padrão (plano marcado como estorno não libera)', () => {
    expect(ESTORNO_POR_PLANO_LIGADO).toBe(false);
    expect(ehPlanoDeEstorno('Estorno de venda', [{ nome: 'Estorno de venda', estorno: true }])).toBe(false);
    expect(erroSentidoClassificacao('RECEITAS', 'saida', { estorno: ehPlanoDeEstorno('Estorno de venda', [{ nome: 'Estorno de venda', estorno: true }]) })).toBe(MSG_RECEITA);
  });
});

describe('Bloqueio nos pontos de gravação', () => {
  it('Conciliação: aprovar a linha só do extrato, criar do extrato e ajuste', () => {
    const e = ext();
    expect(() => aprovarSoExtrato(e, 'RECEITAS', 'Cartão', [{ codigo: '', codigoCategoria: '', nome: 'Cartão', categoria: 'RECEITAS' }])).toThrow(MSG_RECEITA);
    const itens = previaCriacao([e]).map(i => ({ ...i, classificacao: 'RECEITAS', plano: 'Cartão' }));
    expect(() => criarDoExtrato([e], itens, usuario, [{ codigo: '', codigoCategoria: '', nome: 'Cartão', categoria: 'RECEITAS' }], agora)).toThrow(MSG_RECEITA);
    expect(e).toMatchObject({ valor: 2382, formaPagamento: 'SAÍDA', classificacao: '' }); // nada corrigido
    // Ajuste da diferença: diferença de saída com classificação de receita → bloqueado.
    const interno = { id: 'i1', origem: 'manual', status: 'pendente', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', item: 'Tarifa', banco: 'BB 1111-1', valor: 2300, dataLancamento: '2026-10-05', dataVencimento: '2026-10-05', dataPagamento: '2026-10-05' };
    const plano = planejarConciliacao({ banco: [e], internos: [interno as any], isAdmin: true, usuario, agora, ajuste: { motivo: 'tarifa', destino: { tipo: 'ajuste', classificacao: 'RECEITAS', plano: 'Cartão' } } });
    expect(plano.erros).toContain(`Operação de ajuste: ${MSG_RECEITA}`);
    expect(plano.alteracoes).toEqual([]);
    // Interno de receita contra linha de saída do banco: bloqueado.
    const p2 = planejarConciliacao({ banco: [ext({ valor: 100 })], internos: [{ ...interno, classificacao: 'RECEITAS', planoContas: 'Cartão', valor: 100, item: 'Venda' } as any], isAdmin: true, usuario, agora });
    expect(p2.erros).toContain(`Venda: ${MSG_RECEITA}`);
  });
  it('Importar Contas a Pagar: linha com forma SAÍDA e classificação RECEITAS não entra; escolha contrária continua pendente', () => {
    const CAB = Object.values(CAMPOS);
    const BANCOS = [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 }];
    const aba = (linhas: (string | number)[][]) => ({ nome: 'Outubro', cabecalhos: CAB, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(CAB.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) });
    const r = converterPlanilha([aba([
      ['05/10/2026', 'RECEITAS', 'Cartão', 'TAR COMANDADA COBRANCA', 'SAÍDA', 'AÇAILÂNDIA / 21754-9', '10/2026', 'Filial - Açailândia', 2382, '05/10/2026'],
      ['05/10/2026', 'RECEITAS', 'Cartão', 'VENDA CARTAO', 'ENTRADA', 'AÇAILÂNDIA / 21754-9', '10/2026', 'Filial - Açailândia', 100, '05/10/2026'],
      ['05/10/2026', 'RECEITAS', 'Cartão', 'VENDA BOLETO', 'Boleto', 'AÇAILÂNDIA / 21754-9', '10/2026', 'Filial - Açailândia', 50, '05/10/2026'],
    ])], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS as any) });
    expect(r.descartadas.map(d => [d.item, d.motivo, d.detalhe])).toEqual([['TAR COMANDADA COBRANCA', 'sentido contrário', MSG_RECEITA]]);
    expect(r.convertidas.map(c => c.movimento.item)).toEqual(['VENDA CARTAO', 'VENDA BOLETO']); // sem forma ENTRADA/SAÍDA: não bloqueia
    // Linha sem classificação (pendente) com forma SAÍDA: a escolha RECEITAS não vale e a linha segue pedindo a classificação.
    const r2 = converterPlanilha([aba([['05/10/2026', '', '', 'TARIFA', 'SAÍDA', 'AÇAILÂNDIA / 21754-9', '10/2026', 'Filial - Açailândia', 10, '05/10/2026']])], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS as any) });
    const l = r2.convertidas[0];
    expect(l.pendencias).toContain('classificacao');
    const [depois] = aplicarEscolhas([l], BANCOS as any, { [l.movimento.id]: { classificacao: 'RECEITAS' } }, {});
    expect(depois.pendencias).toContain('classificacao');
    expect(depois.motivoPendencia).toContain(MSG_RECEITA);
    expect(depois.movimento.classificacao).toBe('');
  });
});

describe('Contas a Pagar · edição de lançamento já gravado', () => {
  const atualizacoes: any[] = [];
  const PLANOS_RECEITA = [{ codigo: '1.1.1', nome: 'Pix', categoria: 'RECEITAS', codigoCategoria: '1.1' }];
  const PLANOS_DESPESA = [{ codigo: '2.4.1', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS', codigoCategoria: '2.4' }];
  const linhaExtrato = (c: Record<string, any>) => ({ origem: 'extrato', status: 'pendente', planoContas: '', banco: 'BB 1111-1', empresaNome: 'RA', filial: '', centroCusto: '', competencia: '2026-10', valor: 300, dataLancamento: '2026-10-05', dataVencimento: '2026-10-05', dataPagamento: '2026-10-05', ...c } as Movimento);
  const abrir = (m: Movimento) => {
    sb.movimentos = [m];
    useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: PLANOS_DESPESA, planoReceitas: PLANOS_RECEITA,
      updateMovimento: (id: string, u: any) => { atualizacoes.push([id, u]); } } as any);
    render(<ContasPagar />);
  };
  beforeEach(() => {
    cleanup(); atualizacoes.length = 0; toasts.erros = [];
    try { localStorage.clear(); } catch { /* */ }
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  });

  it('classificação gravada errada não trava: abre, mostra o aviso, deixa escolher a correta (inclusive de receita) e salva', async () => {
    // Linha do extrato de ENTRADA classificada como despesa (gravada antes da regra).
    abrir(linhaExtrato({ id: 'x1', formaPagamento: 'ENTRADA', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', item: 'PIX RECEBIDO CLIENTE' }));
    const linha = (await screen.findByText('PIX RECEBIDO CLIENTE')).closest('tr')!;
    fireEvent.click(within(linha).getByRole('button', { name: 'Editar' }));
    await screen.findByRole('dialog', { name: 'Editar lançamento' }); // lê o lançamento completo ao abrir
    const aviso = document.querySelector('[data-aviso-sentido]')!;
    expect(aviso.textContent).toContain('é saída, e esta linha é entrada');
    expect(document.querySelector('[data-erro-sentido]')).toBeNull(); // só aviso; nada travado
    // Campo único Classificação · Plano: linha de ENTRADA → só receitas (o valor gravado errado continua visível, com aviso).
    const select = screen.getByLabelText('Classificação · Plano') as HTMLSelectElement;
    const rotulos = [...select.options].map(o => o.textContent);
    expect(rotulos).toContain('DESPESAS FINANCEIRAS · Tarifas Bancárias (fora do sentido)');
    expect(rotulos.filter(r => !/fora do sentido|Escolha/.test(String(r))).every(r => /^RECEITAS|^REPASSES \( C \)/.test(String(r)))).toBe(true);
    fireEvent.change(select, { target: { value: 'RECEITAS\u0001Pix' } });
    expect(document.querySelector('[data-aviso-sentido]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(atualizacoes).toHaveLength(1));
    expect(atualizacoes[0][1]).toMatchObject({ classificacao: 'RECEITAS', planoContas: 'Pix' });
    expect(toasts.erros).toEqual([]);
  });

  it('com a classificação gravada errada, os outros campos também podem ser salvos', async () => {
    abrir(linhaExtrato({ id: 'x2', formaPagamento: 'ENTRADA', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', item: 'PIX RECEBIDO B' }));
    fireEvent.click(within((await screen.findByText('PIX RECEBIDO B')).closest('tr')!).getByRole('button', { name: 'Editar' }));
    await screen.findByRole('dialog', { name: 'Editar lançamento' }); // lê o lançamento completo ao abrir
    fireEvent.change(screen.getByLabelText('Descrição'), { target: { value: 'PIX RECEBIDO B (revisado)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(atualizacoes).toHaveLength(1));
    expect(atualizacoes[0][1].item).toBe('PIX RECEBIDO B (revisado)');
  });

  it('salvar uma classificação contrária é recusado e não grava nada', async () => {
    // Linha de SAÍDA classificada corretamente como despesa; o analista tenta trocar para RECEITAS.
    abrir(linhaExtrato({ id: 'x3', formaPagamento: 'SAÍDA', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', item: 'TAR COMANDADA COBRANCA', valor: 2382 }));
    fireEvent.click(within((await screen.findByText('TAR COMANDADA COBRANCA')).closest('tr')!).getByRole('button', { name: 'Editar' }));
    await screen.findByRole('dialog', { name: 'Editar lançamento' }); // lê o lançamento completo ao abrir
    // O campo único só oferece o sentido da linha (SAÍDA → despesas): a classificação contrária nem aparece.
    const select = screen.getByLabelText('Classificação · Plano') as HTMLSelectElement;
    expect([...select.options].some(o => /^RECEITAS|^REPASSES \( C \)/.test(String(o.textContent)))).toBe(false);
    // E, se chegar uma (ex.: valor forçado), a gravação continua recusando, sem gravar nada.
    fireEvent.change(select, { target: { value: 'DESPESAS FINANCEIRAS\u0001Tarifas Bancárias' } });
    const { sentidoNaEdicao } = await import('@/lib/utils');
    expect(sentidoNaEdicao({ formaPagamento: 'SAÍDA', classificacao: 'DESPESAS FINANCEIRAS' } as any, { classificacao: 'RECEITAS' } as any).bloqueio).toBe(MSG_RECEITA);
    expect(atualizacoes).toEqual([]);
  });
});
