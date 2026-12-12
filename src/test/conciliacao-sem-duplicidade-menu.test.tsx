import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], menu: null as any, erroMenu: null as any, gravados: [] as any[], isAdmin: true }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm' } } }) },
    from: (t: string) => {
      const q: any = {
        select: () => q, eq: () => q,
        maybeSingle: async () => (t === 'configuracao_menu' ? (sb.erroMenu ? { data: null, error: sb.erroMenu } : { data: sb.menu, error: null }) : { data: null, error: null }),
        upsert: async (linha: any) => { sb.gravados.push({ t, linha }); return { error: null }; },
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { aprovarSoExtrato, ehVinculoDeExtrato, paresSugeridos, vincularExtrato, type MovimentoExtrato } from '@/lib/conciliacao-extrato';
import { saldosDoMes, type Ficha } from '@/lib/fichas';
import { filtroConta, resumoDiario } from '@/lib/calendar-utils';
import { aplicarConfigMenu, MENU_PADRAO, menuEmGrupos, moverItem, mudarGrupo, salvarMenu } from '@/lib/menu';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { Sidebar } from '@/components/sidebar';
import { MenuLateralAdmin } from '@/components/menu-lateral-admin';

const CONTA = 'CASTANHAL / 32334-9';
let n = 0;
const base = (x: Partial<MovimentoExtrato> & Record<string, unknown>): MovimentoExtrato => ({
  id: `m${++n}`, banco: CONTA, empresaNome: 'OLIVEIRA', filial: 'Filial - Castanhal', classificacao: '', planoContas: '', item: '', formaPagamento: '',
  valor: 0, dataPagamento: '2026-09-14', dataVencimento: '2026-09-14', dataLancamento: '2026-09-14', competencia: '2026-09', status: 'pendente', origem: 'manual', centroCusto: '', ...x,
} as MovimentoExtrato);
const aplicar = (todos: MovimentoExtrato[], interno: MovimentoExtrato, extrato: MovimentoExtrato) => {
  const { alteracoesInterno, alteracoesExtrato } = vincularExtrato(interno, extrato);
  return todos.map(m => (m.id === interno.id ? { ...m, ...alteracoesInterno } : m.id === extrato.id ? { ...m, ...alteracoesExtrato } : m));
};
function contasPagar(movimentos: any[]) {
  sb.movimentos = movimentos;
  useStore.setState({ mesAno: '2026-09', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [] } as any);
  return render(<ContasPagar />);
}

beforeEach(() => { cleanup(); n = 0; sb.menu = null; sb.erroMenu = null; sb.gravados = []; sb.isAdmin = true; Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); try { localStorage.clear(); } catch { /* */ } });

describe('Parte 1 · par conciliado vira um registro só', () => {
  it('mantém o histórico do existente; do extrato só data validada, documento, historicoBanco e status', () => {
    const interno = base({ item: 'TEC WI - NF:58408', classificacao: 'CUSTOS DOS PRODUTOS E INSU.', planoContas: 'Material', formaPagamento: 'Boleto', competencia: '2026-08', valor: 11032, dataPagamento: '2026-09-14', observacoes: 'obs' });
    const extrato = base({ origem: 'extrato', item: 'PAGTO ELETRON COBRANCA 4100 TEC WI - NF - 58408 - SAÍDA', formaPagamento: 'SAÍDA', valor: 11032, classificacao: 'X', planoContas: 'Y', filial: 'Importado' });
    const { alteracoesInterno } = vincularExtrato(interno, extrato);
    // + a origem "Aprovação pela conciliação" (despesa sem aprovação no app); nada da descrição/classificação muda.
    expect(Object.keys(alteracoesInterno).sort()).toEqual(['conciliadoCom', 'dataPagamento', 'documentoBanco', 'historicoBanco', 'origemAprovacao', 'origemAprovacaoEm', 'status']);
    const depois = aplicar([interno, extrato], interno, extrato);
    const i = depois.find(m => m.id === interno.id)!;
    expect(i).toMatchObject({ id: interno.id, item: interno.item, classificacao: interno.classificacao, planoContas: 'Material', filial: 'Filial - Castanhal', competencia: '2026-08', formaPagamento: 'Boleto', observacoes: 'obs', status: 'conciliado', dataPagamento: '2026-09-14', historicoBanco: 'PAGTO ELETRON COBRANCA 4100 TEC WI - NF - 58408', documentoBanco: { nf: '58408', idTransacao: '4100' } });
    // Contas a Pagar: uma linha só (a do extrato vinculada fica oculta)
    contasPagar(depois);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' }).querySelector('tbody') as HTMLElement; // corpo (o rodapé tem o total)
    expect(within(tabela).getAllByText(/11\.032,00/)).toHaveLength(1);
    expect(within(tabela).queryByText(/PAGTO ELETRON/)).toBeNull();
  });

  it('casamento: um candidato → par único; mais de um → "possíveis pares" para escolher; retirada exige o nome do sócio', () => {
    const e1 = base({ origem: 'extrato', item: 'TARIFA X - SAÍDA', formaPagamento: 'SAÍDA', valor: 8.91 });
    const i1 = base({ item: 'Tarifa', classificacao: 'DESPESAS FINANCEIRAS', valor: 8.91 });
    const e2 = base({ origem: 'extrato', item: 'PIX REM: CLIENTE ANA - ENTRADA', formaPagamento: 'ENTRADA', valor: 99.9 });
    const a = base({ item: 'PIX REM: CLIENTE ANA', classificacao: 'RECEITAS', valor: 99.9 });
    const b = base({ item: 'PIX REM: CLIENTE BRUNO', classificacao: 'RECEITAS', valor: 99.9 });
    const eRet = base({ origem: 'extrato', item: 'PIX ENVIADO 1 DES: RODOLFO FIASCHI - SAÍDA', formaPagamento: 'SAÍDA', valor: 6583.5 });
    const retOutro = base({ item: 'RETIRADA OTAVIO', classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Otavio Socorro Alves Santa Rosa', valor: 6583.5 });
    const pares = paresSugeridos([e1, i1, e2, a, b, eRet, retOutro]);
    expect(pares.find(p => p.extratoId === e1.id)).toMatchObject({ internoId: i1.id, unico: true });
    const p2 = pares.find(p => p.extratoId === e2.id)!;
    expect([p2.unico, p2.internoId, p2.alternativas.map(x => x.id)]).toEqual([false, a.id, [a.id, b.id]]);
    expect(pares.find(p => p.extratoId === eRet.id)).toBeUndefined(); // retirada de outro sócio: não casa
  });
});

describe('Parte 1 · linha só do extrato', () => {
  it('exige classificação e plano; aprovada, ela mesma é o lançamento e aparece como Pago/conciliado', () => {
    const tarifa = base({ origem: 'extrato', item: 'TARIFA PACOTE - SAÍDA', formaPagamento: 'SAÍDA', valor: 45.5 });
    expect(() => aprovarSoExtrato(tarifa, '', '', [{ codigo: '', codigoCategoria: '', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS' }])).toThrow(/classificação e o plano/);
    expect(() => aprovarSoExtrato(tarifa, 'DESPESAS FINANCEIRAS', '', [{ codigo: '', codigoCategoria: '', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS' }])).toThrow(/classificação e o plano/);
    const alt = aprovarSoExtrato(tarifa, 'DESPESAS FINANCEIRAS', 'Tarifas Bancárias', [{ codigo: '', codigoCategoria: '', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS' }]);
    expect(alt).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', status: 'conciliado' });
    contasPagar([{ ...tarifa, ...alt }]);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' }).querySelector('tbody') as HTMLElement; // corpo (o rodapé tem o total)
    expect(within(tabela).getAllByRole('row')).toHaveLength(1); // 1 linha no corpo
    expect(tabela.querySelector('[data-status]')!.textContent).toBe('Conciliado'); // status único (antes: "Pago/conciliado")
    expect(tabela.querySelector('[data-situacao-pagamento]')!.textContent).toBe('Conciliado'); // coluna Pagamento
  });
});

describe('Parte 1 · retiradas', () => {
  it('aparecem em Contas a Pagar como RETIRADAS DOS SÓCIOS e a ficha é debitada uma vez só', () => {
    const ficha: Ficha[] = [{ id: 1, nome: 'Rodolfo Fiaschi Ricciardi', saldoInicial: 10000, ativa: true }];
    const ret = base({ item: 'RETIRADA RODOLFO', classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Rodolfo Fiaschi Ricciardi', valor: 6583.5, dataPagamento: '' });
    const ext = base({ origem: 'extrato', item: 'PIX ENVIADO 1718579 DES: RODOLFO FIASCHI RICCI 14/09 - SAÍDA', formaPagamento: 'SAÍDA', valor: 6583.5, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Rodolfo Fiaschi Ricciardi' });
    expect(saldosDoMes(ficha, [], [], [ret, { ...ext }], '2026-09')[0].saldo).toBe(10000 - 6583.5); // a do planejado sem data não debita; o extrato debita
    const depois = aplicar([ret, ext], ret, ext);
    expect(saldosDoMes(ficha, [], [], depois, '2026-09')[0].saldo).toBe(3416.5);                // depois do vínculo: um débito só
    contasPagar(depois);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' }).querySelector('tbody') as HTMLElement; // corpo (o rodapé tem o total)
    expect(within(tabela).getAllByText('RETIRADAS DOS SÓCIOS')).toHaveLength(1);
    expect(within(tabela).getAllByText(/6\.583,50/)).toHaveLength(1);
  });
});

describe('Parte 1 · calendário', () => {
  it('não conta a linha do extrato vinculada: o par é uma operação só (valor e lista do dia)', () => {
    const interno = base({ item: 'Tarifa', classificacao: 'DESPESAS FINANCEIRAS', valor: 8.91 });
    const extrato = base({ origem: 'extrato', item: 'TARIFA - SAÍDA', formaPagamento: 'SAÍDA', classificacao: 'DESPESAS FINANCEIRAS', valor: 8.91 });
    const antes = resumoDiario([interno, extrato], { dataInicial: '2026-09-14', dataFinal: '2026-09-14', saldoInicial: 0, referencia: 'pagamento', filtro: filtroConta(CONTA, 'Todas', 'Todas') }).dias[0];
    expect([antes.saidas, antes.movimentos.length]).toEqual([17.82, 2]);
    const depois = aplicar([interno, extrato], interno, extrato);
    const d = resumoDiario(depois, { dataInicial: '2026-09-14', dataFinal: '2026-09-14', saldoInicial: 0, referencia: 'pagamento', filtro: filtroConta(CONTA, 'Todas', 'Todas') }).dias[0];
    expect([d.saidas, d.movimentos.length, d.movimentos[0].id]).toEqual([8.91, 1, interno.id]);
    expect(depois.filter(m => !ehVinculoDeExtrato(m))).toHaveLength(1);
  });
});

describe('Parte 2 · menu lateral', () => {
  it('configuração vazia ou com falha → ordem padrão; configurada → ordem e grupos salvos (vale para todos)', async () => {
    expect(aplicarConfigMenu(null)).toEqual([...MENU_PADRAO]);
    expect(aplicarConfigMenu([])).toEqual([...MENU_PADRAO]);
    // Configuração gravada com os nomes antigos ('Operação'): vira 'Operar' (sem perder o item nem a ordem); grupo inválido → padrão.
    const cfg = [{ id: 'retiradas', grupo: 'Operação' }, { id: 'contas-pagar', grupo: 'Operação' }, { id: 'xxx', grupo: 'Operação' }, { id: 'fichas', grupo: 'Invalido' }];
    const itens = aplicarConfigMenu(cfg);
    expect(itens.slice(0, 3).map(i => [i.id, i.grupo])).toEqual([['retiradas', 'Operar'], ['contas-pagar', 'Operar'], ['fichas', 'Analisar']]);
    expect(itens).toHaveLength(MENU_PADRAO.length);                    // desconhecido ignorado; faltantes entram
    sb.menu = { ordem: cfg.map(c => c.id), grupos: Object.fromEntries(cfg.map(c => [c.id, c.grupo])) }; // formato da tabela
    render(<Sidebar page="visao-geral" setPage={() => {}} open setOpen={() => {}} />);
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Operar' })).getAllByRole('button')[0].textContent).toBe('Retiradas'));
    cleanup();
    sb.erroMenu = { code: '42P01', message: 'relation "configuracao_menu" does not exist' };
    render(<Sidebar page="visao-geral" setPage={() => {}} open setOpen={() => {}} />);
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Acompanhar' })).getAllByRole('button')[0].textContent).toBe('Visão Geral'));
    expect(within(screen.getByRole('group', { name: 'Analisar' })).getAllByRole('button').map(b => b.textContent)).toEqual(['Orçamento', 'Fichas', 'Comparativo', 'Apuração de Saldos', 'Relatórios']); // Fechamento: só quem aprova (regra da barra)
  });

  it('formato da tabela: linha vazia → padrão; só grupos → ordem padrão com os grupos; ida e volta', async () => {
    const { daTabela, paraTabela } = await import('@/lib/menu');
    expect(daTabela({ ordem: [], grupos: {} })).toEqual([]);
    expect(aplicarConfigMenu(daTabela({ ordem: [], grupos: { fichas: 'Analisar' } })).find(i => i.id === 'fichas')!.grupo).toBe('Analisar');
    expect(aplicarConfigMenu(daTabela({ ordem: [], grupos: { fichas: 'Relatórios' } })).find(i => i.id === 'fichas')!.grupo).toBe('Analisar'); // nome antigo
    const itens = mudarGrupo([...MENU_PADRAO], 'fichas', 'Cadastros');
    expect(aplicarConfigMenu(daTabela(paraTabela(itens)))).toEqual(itens);
  });

  it('subir/descer dentro do grupo e mover entre grupos', () => {
    let itens = [...MENU_PADRAO];
    itens = moverItem(itens, 'receitas', -1);                          // Operar: receitas sobe acima de Contas a Pagar
    expect(menuEmGrupos(itens).find(g => g.grupo === 'Operar')!.itens.slice(0, 3).map(i => i.id)).toEqual(['receitas', 'contas-pagar', 'conciliacao']);
    itens = moverItem(itens, 'visao-geral', -1);                       // já é o primeiro: não muda
    expect(menuEmGrupos(itens)[0].itens[0].id).toBe('visao-geral');
    itens = mudarGrupo(itens, 'fichas', 'Cadastros');                  // entra no fim do grupo de destino
    expect(menuEmGrupos(itens).find(g => g.grupo === 'Cadastros')!.itens.map(i => i.id)).toEqual(['contas-bancarias', 'plano-contas', 'fichas']);
  });

  it('só admin vê a seção e grava; usuário comum não grava', async () => {
    await expect(salvarMenu([...MENU_PADRAO], false)).rejects.toThrow(/Somente o administrador/);
    expect(sb.gravados).toEqual([]);
    const { container } = render(<MenuLateralAdmin isAdmin={false} />);
    expect(container.innerHTML).toBe('');
    cleanup();
    render(<MenuLateralAdmin isAdmin />);
    await screen.findByRole('button', { name: 'Subir Receitas' });
    fireEvent.click(screen.getByRole('button', { name: 'Subir Receitas' }));
    fireEvent.change(screen.getByLabelText('Grupo de Fichas'), { target: { value: 'Cadastros' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar menu' }));
    await waitFor(() => expect(sb.gravados).toHaveLength(1));
    const { linha } = sb.gravados[0];
    expect(linha.id).toBe('principal');
    expect(linha.ordem.slice(0, 5)).toEqual(['visao-geral', 'calendario', 'atividades', 'receitas', 'contas-pagar']);
    expect(linha.grupos.fichas).toBe('Cadastros');
  });
});
