import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({
  movimentos: [] as any[], eventos: [] as any[], inseridos: [] as any[],
  user: { id: 'u-adm', phone: '5599981539438', email: 'smoke299@outlook.com', user_metadata: {} as Record<string, unknown> },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: sb.user } }) },
    rpc: async (fn: string, a: any) => ({ data: fn === 'has_role' && a._role === 'admin', error: null }),
    from: (t: string) => {
      const q: any = {
        select: () => q, eq: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }),
        in: (_c: string, ids: string[]) => { q.ids = ids; return q; },
        insert: async (linhas: any[]) => { sb.inseridos.push(...linhas); return { error: null }; },
        then: (ok: any) => Promise.resolve({ data: t === 'aprovacoes_pagamento' ? sb.eventos.filter(e => !q.ids || q.ids.includes(e.movimento_id)) : [], error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-31T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('@/lib/pagamento', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/pagamento')>();
  return { ...original, gravarPagamentoDoLote: async (alteracoes: { id: string; campos: any }[]) => alteracoes.map(a => {
    const m = sb.movimentos.find(x => String(x.id) === a.id);
    atualizacoes.push([a.id, a.campos]);
    return { ...m, ...a.campos };
  }) };
});
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { passaFiltroSituacao, situacaoDoFiltro } from '@/lib/situacao-pagamento';
import { alteracaoDeEnvio, passaFiltroStatus, FILTROS_STATUS_CONTAS_PAGAR, fotografia, gravarDecisoes, linhaDoTempo, montarLinhas, nomeParaRegistro, statusEfetivo, statusPrincipal } from '@/lib/aprovacoes';
const montarEventos = () => sb.eventos.map(e => ({ id: e.id, movimentoId: e.movimento_id, status: e.status, motivo: e.motivo, fotografia: e.fotografia, usuarioNome: e.usuario_nome, criadoEm: e.criado_em }));
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { formatCurrency } from '@/lib/utils';

let n = 0;
const mov = (x: Partial<Movimento> & Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-08', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1',
  marcadoPagamento: true, ...x,
} as Movimento);
const decisao = (m: Movimento, status: 'aprovado' | 'recusado', motivo?: string, id = sb.eventos.length + 1) =>
  ({ id, movimento_id: String(m.id), status, motivo: motivo ?? null, fotografia: fotografia(m), usuario_id: 'u-adm', usuario_nome: 'smoke299@outlook.com', criado_em: `2026-11-03T17:4${id}:00Z` });

const atualizacoes: [string, any][] = [];
function abrir(movimentos: Movimento[]) {
  sb.movimentos = movimentos;
  useStore.setState({ mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [],
    updateMovimento: (id: string, u: any) => { atualizacoes.push([id, u]); sb.movimentos = sb.movimentos.map(m => (m.id === id ? { ...m, ...u } : m)); } } as any);
  return render(<ContasPagar />);
}
const ev = (m: Movimento, status: 'aprovado' | 'recusado', criadoEm: string, motivo?: string) =>
  ({ movimentoId: String(m.id), status, motivo: motivo ?? null, fotografia: fotografia(m), usuarioNome: 'Muriell', criadoEm });
const linhaDe = (item: string) => screen.getByText(item).closest('tr')!;
const ROTULO_CARTAO: Record<string, string> = { 'Vencido sem pagamento': 'Vencidos', 'Pago (não conciliado)': 'Pagos não conciliados' };
const cartao = (rotulo: string) => rotulo === 'Lançamentos exibidos'
  ? document.querySelector('[data-qtd-lancamentos]')!.textContent
  : document.querySelector(`[data-cartao-pagamento="${ROTULO_CARTAO[rotulo] ?? rotulo}"] .font-mono`)!.textContent;
// Pagamento agora são cartões (role=tab): clicar no cartão equivale ao antigo select.
const clicarPagamento = (valor: string) => fireEvent.click(screen.getByRole('tab', { name: new RegExp('^' + valor) }));
const tabSelecionada = () => document.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-cartao-pagamento');
const opcoesPagamento = () => [...document.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-cartao-pagamento'));

beforeEach(() => {
  cleanup(); n = 0; sb.eventos = []; sb.inseridos = []; atualizacoes.length = 0;
  sb.user = { id: 'u-adm', phone: '5599981539438', email: 'smoke299@outlook.com', user_metadata: {} };
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('Contas a Pagar · decisão de aprovação', () => {
  it('status único na coluna Status, com prioridade; recusado com motivo no tooltip e ainda em "Em aberto"', async () => {
    const recusado = mov({ valor: 500 }); const aprovado = mov({ valor: 200 }); const pendente = mov({ valor: 50 });
    const pago = mov({ valor: 30, dataPagamento: '2026-08-20' }); const naoEnviado = mov({ valor: 7, marcadoPagamento: false });
    const conciliado = mov({ valor: 11, dataPagamento: '2026-08-20', status: 'conciliado', conciliadoCom: 'EXT-1' } as any);
    const extrato = mov({ valor: 4, dataPagamento: '2026-08-20', origem: 'extrato', marcadoPagamento: false });
    sb.eventos = [decisao(recusado, 'recusado', 'sem dados'), decisao(aprovado, 'aprovado')];
    abrir([recusado, aprovado, pendente, pago, naoEnviado, conciliado, extrato]);
    const st = (m: Movimento) => linhaDe(m.item).querySelector('[data-coluna="status"] [data-status], td [data-status]') as HTMLElement;
    await waitFor(() => expect(st(recusado).getAttribute('data-status')).toBe('recusado'));
    expect(st(recusado).textContent).toBe('Recusado');
    expect(st(recusado).getAttribute('title')).toBe('Recusado por smoke299@outlook.com: sem dados');
    expect(st(aprovado).textContent).toBe('Aprovado');
    expect([st(pendente).textContent, st(pendente).getAttribute('title')]).toEqual(['Enviado ao banco', 'Pendente de aprovação']);
    expect(st(pago).textContent).toBe('Pago (não conciliado)'); // só data de pagamento, sem vínculo com o banco
    expect(st(conciliado).textContent).toBe('Conciliado');
    expect(st(extrato).textContent).toBe('Extrato pendente de conciliação');
    expect(st(naoEnviado).getAttribute('data-status')).toBe('vencido'); // 20/08/2026 já passou e não foi enviado
    // um status por linha; nada de badge de aprovação na coluna Pagamento
    for (const m of [recusado, aprovado, pendente, pago, naoEnviado, conciliado, extrato]) expect(linhaDe(m.item).querySelectorAll('[data-status]')).toHaveLength(1);
    expect(document.querySelector('[data-aprovacao]')).toBeNull();
    expect(screen.queryByText('Pendente de aprovação')).toBeNull();
    // Totais: recusado continua em aberto; só pago/conciliado sai
    expect(cartao('Em aberto')).toBe(formatCurrency(500 + 200 + 50 + 7));
    expect(cartao('Conciliado')).toBe(formatCurrency(11));
    expect(cartao('Pago (não conciliado)')).toBe(formatCurrency(30 + 4));
  });

  it('prioridade: Conciliado > Extrato pendente > Pago (não conciliado) > Recusado > Aprovado > Enviado ao banco > Vencido/A vencer', () => {
    const hoje = '2026-08-15';
    const base = mov({ dataVencimento: '2026-08-20', historicoEnvio: [{ tipo: 'enviado', em: '2026-08-10T10:00:00Z', por: 'Ana' }] });
    const e = (m: Movimento, st: 'aprovado' | 'recusado', em: string, motivo?: string) => ({ movimentoId: String(m.id), status: st, motivo: motivo ?? null, fotografia: fotografia(m), usuarioNome: 'M', criadoEm: em });
    const rec = e(base, 'recusado', '2026-08-11T10:00:00Z', 'x'); const apr = e(base, 'aprovado', '2026-08-12T10:00:00Z');
    expect(statusPrincipal({ ...base, dataPagamento: '2026-08-14' }, [rec], hoje).status).toBe('pago'); // pago (sem vínculo) vence recusa
    expect(statusPrincipal({ ...base, dataPagamento: '2026-08-14', status: 'conciliado', conciliadoCom: 'EXT-9' } as Movimento, [rec], hoje).status).toBe('conciliado');
    expect(statusPrincipal({ ...base, status: 'conciliado', conciliadoCom: 'MANUAL-CAIXA-1' } as Movimento, [apr], hoje).status).toBe('conciliado');
    expect(statusPrincipal({ ...base, status: 'conciliado', dataPagamento: '2026-08-14' } as Movimento, [apr], hoje).status).toBe('pago'); // status sem vínculo: não conciliado
    expect(statusPrincipal({ ...base, origem: 'extrato', dataPagamento: '2026-08-14' } as Movimento, [], hoje).status).toBe('extrato_pendente');
    expect(statusPrincipal({ ...base, origem: 'extrato', status: 'conciliado' } as Movimento, [], hoje).status).toBe('conciliado'); // linha do extrato aprovada sozinha
    expect(statusPrincipal(base, [rec], hoje).status).toBe('recusado');
    expect(statusPrincipal(base, [rec, apr], hoje).status).toBe('aprovado'); // última decisão
    expect(statusPrincipal(base, [apr, { ...rec, criadoEm: '2026-08-13T10:00:00Z' }], hoje).status).toBe('recusado');
    expect(statusPrincipal(base, [], hoje)).toEqual({ status: 'enviado', titulo: 'Pendente de aprovação' });
    const reenviado = { ...base, historicoEnvio: [...(base as any).historicoEnvio, { tipo: 'retirado', em: '2026-08-12T11:00:00Z', por: 'Ana' }, { tipo: 'enviado', em: '2026-08-12T12:00:00Z', por: 'Ana' }] } as Movimento;
    expect(statusPrincipal(reenviado, [rec], hoje)).toEqual({ status: 'enviado', titulo: 'Pendente de aprovação: reenviado ao banco' });
    const naoEnviado = { ...base, marcadoPagamento: false, historicoEnvio: [] } as Movimento;
    expect(statusPrincipal(naoEnviado, [], hoje).status).toBe('a_vencer');
    expect(statusPrincipal(naoEnviado, [rec], '2026-08-21').status).toBe('vencido'); // retirado do envio: decisão não vale
    const retirado = { ...reenviado, marcadoPagamento: false, historicoEnvio: [...(reenviado as any).historicoEnvio, { tipo: 'retirado', em: '2026-08-13T00:00:00Z', por: 'Ana' }] } as Movimento;
    expect(statusPrincipal(retirado, [rec, apr], hoje).status).toBe('a_vencer');
  });

  it('editar só a descrição não muda a aprovação; mudar conta/vencimento volta para Enviado ao banco e registra no histórico', async () => {
    sb.user.user_metadata = { nome: 'Jhonatan' };
    const m = mov({ valor: 500, lote: 'MANUAL-1', historicoEnvio: [{ tipo: 'enviado', em: '2026-11-03T10:00:00Z', por: 'Ana' }] });
    sb.eventos = [{ ...decisao(m, 'aprovado'), criado_em: '2026-11-03T11:00:00Z' }];
    abrir([m]);
    const st = () => linhaDe(sb.movimentos[0].item).querySelector('[data-status]')!;
    await waitFor(() => expect(st().getAttribute('data-status')).toBe('aprovado'));
    // 1) descrição
    const linha = linhaDe(m.item);
    fireEvent.click(within(linha).getByRole('button', { name: 'Editar' }));
    const desc = await screen.findByLabelText('Descrição');
    fireEvent.change(desc, { target: { value: `${m.item} (revisado)` } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(atualizacoes).toHaveLength(1));
    expect(atualizacoes[0][1].item).toBe(`${m.item} (revisado)`);
    expect(atualizacoes[0][1].historicoEnvio).toBeUndefined(); // nenhum evento
    expect(statusPrincipal(sb.movimentos[0], montarEventos(), '2026-08-01').status).toBe('aprovado');
    // 2) conta (um dos 4 campos) → evento "alterado" e volta para Enviado ao banco
    const { alteracaoDeEdicao } = await import('@/lib/aprovacoes');
    const antes = sb.movimentos[0];
    const depois = { ...antes, banco: 'MARABÁ / 28463-7' };
    const ev = alteracaoDeEdicao(antes, depois, 'Jhonatan', new Date('2026-11-03T12:00:00Z'));
    expect(ev.historicoEnvio!.at(-1)).toEqual({ tipo: 'alterado', em: '2026-11-03T12:00:00.000Z', por: 'Jhonatan', campos: ['conta'] });
    const editado = { ...depois, ...ev } as Movimento;
    expect(statusPrincipal(editado, montarEventos(), '2026-08-01')).toEqual({ status: 'enviado', titulo: 'Pendente de aprovação: alterado depois da decisão (conta)' });
    expect(linhaDoTempo(editado, montarEventos()).map(e => e.tipo)).toEqual(['enviado', 'aprovado', 'alterado']);
    // valor também; descrição, classificação e observação não
    expect(alteracaoDeEdicao(antes, { ...antes, valor: 600 }, 'J').historicoEnvio!.at(-1)!.campos).toEqual(['valor']);
    expect(alteracaoDeEdicao(antes, { ...antes, classificacao: 'OUTRA', observacao: 'x' } as any, 'J')).toEqual({});
  });

  it('histórico do lançamento mostra a decisão e o motivo da recusa', async () => {
    const m = mov({ valor: 500 });
    sb.eventos = [decisao(m, 'recusado', 'sem dados')];
    abrir([m]);
    fireEvent.click(within(linhaDe(m.item)).getByRole('button', { name: `Histórico do lançamento ${m.item}` }));
    const dlg = await screen.findByRole('dialog', { name: 'Histórico do lançamento' });
    await waitFor(() => expect(within(dlg).getByRole('list', { name: 'Eventos de envio e aprovação' }).textContent).toMatch(/Recusado por smoke299@outlook\.com em .*Motivo: sem dados/));
    expect(dlg.textContent).toContain('Envio e aprovação: Recusado');
  });

  it('nome gravado na decisão é o do perfil; sem nome, o e-mail; nunca o telefone', async () => {
    expect(nomeParaRegistro({ user_metadata: { nome: ' Muriell ' }, email: 'a@b.c', phone: '5599' } as any)).toBe('Muriell');
    expect(nomeParaRegistro({ user_metadata: {}, email: 'smoke299@outlook.com', phone: '5599981539438' } as any)).toBe('smoke299@outlook.com');
    expect(nomeParaRegistro({ user_metadata: {}, email: '', phone: '5599981539438' } as any)).toBeNull();
    const linhas = montarLinhas([mov({ valor: 500 })], []);
    await gravarDecisoes(linhas, 'recusado', 'sem dados', true);
    expect(sb.inseridos[0].usuario_nome).toBe('smoke299@outlook.com');
    sb.user.user_metadata = { nome: 'Muriell' };
    await gravarDecisoes(linhas, 'aprovado', undefined, true);
    expect(sb.inseridos[1].usuario_nome).toBe('Muriell');
    expect(sb.inseridos.some(r => r.usuario_nome === '5599981539438')).toBe(false);
  });
});

describe('eventos de envio: enviado, retirado, reenviado', () => {
  it('desmarcar e marcar de novo registra dois eventos, sem apagar os anteriores; nome do perfil (nunca telefone)', async () => {
    sb.user.user_metadata = { nome: 'Jhonatan' };
    // marcado antes desta regra; Válida (o "Pagar" só vale para Válida ou Selecionada)
    const m = mov({ marcadoPagamentoPor: 'Ana', marcadoPagamentoEm: '2026-11-01T10:00:00Z', situacaoPagamento: 'valida' });
    const r = abrir([m]);
    useStore.setState({ bancos: [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', tipo: 'banco', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 }] as any });
    // Pela barra da seleção: "Retirar do envio" e depois "Pagar selecionados": conta pré-selecionada, volta para a aprovação
    fireEvent.click(within(linhaDe(m.item)).getByLabelText(`Selecionar ${m.item}`));
    const barra = () => screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
    fireEvent.click(within(barra()).getByRole('button', { name: /Retirar do envio/ }));
    await waitFor(() => expect(atualizacoes).toHaveLength(1));
    r.rerender(<ContasPagar />);
    fireEvent.click(within(barra()).getByRole('button', { name: 'Pagar selecionados' }));
    const dlg = await screen.findByRole('dialog', { name: 'Pagar' });
    expect((within(dlg).getByLabelText(`Conta bancária de ${m.item}`) as HTMLSelectElement).value).toBe('13');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Pagar' }));
    await waitFor(() => expect(atualizacoes).toHaveLength(2));
    expect(atualizacoes[1][1].banco).toBe('AÇAILÂNDIA / 21754-9');
    const hist = atualizacoes[1][1].historicoEnvio;
    expect(hist.map((e: any) => [e.tipo, e.por])).toEqual([['enviado', 'Ana'], ['retirado', 'Jhonatan'], ['enviado', 'Jhonatan']]);
    expect(hist.every((e: any) => /^\d{4}-\d{2}-\d{2}T/.test(e.em))).toBe(true);
    expect(atualizacoes[0][1]).toMatchObject({ marcadoPagamento: false, marcadoPagamentoPor: null });
    expect(atualizacoes[1][1]).toMatchObject({ marcadoPagamento: true, marcadoPagamentoPor: 'Jhonatan' });
    expect(JSON.stringify(atualizacoes)).not.toContain('5599981539438');
  });

  it('reenvio depois de recusa: volta para pendente e reaparece na aprovação; retirado sai da lista', () => {
    const base = mov({ historicoEnvio: [{ tipo: 'enviado', em: '2026-11-03T10:00:00Z', por: 'Jhonatan' }] });
    const recusa = ev(base, 'recusado', '2026-11-03T11:00:00Z', 'boleto vencido');
    expect(montarLinhas([base], [recusa])[0].statusAprovacao).toBe('recusado');
    const retirado = { ...base, ...alteracaoDeEnvio(base, false, 'Jhonatan', new Date('2026-11-03T12:00:00Z')) } as Movimento;
    expect(montarLinhas([retirado], [recusa])).toEqual([]); // fora da aprovação
    const reenviado = { ...retirado, ...alteracaoDeEnvio(retirado, true, 'Jhonatan', new Date('2026-11-03T13:00:00Z')) } as Movimento;
    const [linha] = montarLinhas([reenviado], [recusa]);
    expect(linha.statusAprovacao).toBe('pendente');
    expect(statusEfetivo(reenviado, [recusa]).ultimo).toBeUndefined();
    // depois aprovado → aprovado; alterar valor depois → pendente (regra existente)
    const aprov = ev(reenviado, 'aprovado', '2026-11-03T14:00:00Z');
    expect(montarLinhas([reenviado], [recusa, aprov])[0].statusAprovacao).toBe('aprovado');
    expect(montarLinhas([{ ...reenviado, valor: 999 } as Movimento], [recusa, aprov])[0].statusAprovacao).toBe('pendente');
  });

  it('histórico mostra todos os eventos em ordem cronológica: enviado, recusado (motivo), retirado, reenviado', async () => {
    const m = mov({ valor: 500, historicoEnvio: [
      { tipo: 'enviado', em: '2026-11-03T10:00:00Z', por: 'Jhonatan' },
      { tipo: 'retirado', em: '2026-11-03T12:00:00Z', por: 'Jhonatan' },
      { tipo: 'enviado', em: '2026-11-03T13:00:00Z', por: 'Jhonatan' },
    ] });
    sb.eventos = [{ id: 1, movimento_id: String(m.id), status: 'recusado', motivo: 'sem dados', fotografia: fotografia(m), usuario_id: 'u', usuario_nome: 'smoke299@outlook.com', criado_em: '2026-11-03T11:00:00+00:00' }];
    expect(linhaDoTempo(m, []).map(e => e.tipo)).toEqual(['enviado', 'retirado', 'reenviado']);
    abrir([m]);
    await waitFor(() => expect(linhaDe(m.item).querySelector('[data-status]')!.getAttribute('data-status')).toBe('enviado'));
    fireEvent.click(within(linhaDe(m.item)).getByRole('button', { name: `Histórico do lançamento ${m.item}` }));
    const dlg = await screen.findByRole('dialog', { name: 'Histórico do lançamento' });
    const lista = await within(dlg).findByRole('list', { name: 'Eventos de envio e aprovação' });
    await waitFor(() => expect([...lista.querySelectorAll('li')].map(li => li.getAttribute('data-evento'))).toEqual(['enviado', 'recusado', 'retirado', 'reenviado']));
    const textos = [...lista.querySelectorAll('li')].map(li => li.textContent);
    expect(textos[0]).toMatch(/^Enviado ao banco por Jhonatan em /);
    expect(textos[1]).toMatch(/^Recusado por smoke299@outlook\.com em .*Motivo: sem dados/);
    expect(textos[2]).toMatch(/^Retirado do envio por Jhonatan em /);
    expect(textos[3]).toMatch(/^Reenviado ao banco por Jhonatan em /);
    expect(dlg.textContent).not.toMatch(/migração de auditoria/);
  });
});

describe('Contas a Pagar · valor na edição', () => {
  it('lançamento enviado ao banco: grava o valor novo e o evento "alterado" (volta para aprovação)', async () => {
    const m = mov({ valor: 100 });
    sb.eventos = [decisao(m, 'aprovado')];
    abrir([m]);
    await waitFor(() => expect(linhaDe(m.item).querySelector('[data-status]')!.getAttribute('data-status')).toBe('aprovado'));
    fireEvent.click(within(linhaDe(m.item)).getByRole('button', { name: 'Editar' }));
    const campo = await screen.findByLabelText('Valor') as HTMLInputElement;
    expect(campo.value).toBe('100,00');
    fireEvent.change(campo, { target: { value: '1.234,56' } }); // acima de R$ 500: sem limite aqui
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(atualizacoes).toHaveLength(1));
    expect(atualizacoes[0][1].valor).toBe(1234.56);
    expect(atualizacoes[0][1].historicoEnvio.at(-1)).toMatchObject({ tipo: 'alterado', campos: ['valor'] });
    expect(linhaDe(m.item).querySelector('[data-status]')!.getAttribute('data-status')).toBe('enviado');
  });
  it('lançamento não enviado: grava o valor sem histórico; valor inválido não salva; valor igual não é regravado', async () => {
    const m = mov({ valor: 80, marcadoPagamento: false });
    abrir([m]);
    fireEvent.click(within(await waitFor(() => linhaDe(m.item))).getByRole('button', { name: 'Editar' }));
    const campo = await screen.findByLabelText('Valor');
    fireEvent.change(campo, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(atualizacoes).toHaveLength(0);
    fireEvent.change(campo, { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(atualizacoes).toHaveLength(1));
    expect('valor' in atualizacoes[0][1]).toBe(false);
    fireEvent.click(within(linhaDe(m.item)).getByRole('button', { name: 'Editar' }));
    fireEvent.change(await screen.findByLabelText('Valor'), { target: { value: '750.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(atualizacoes).toHaveLength(2));
    expect(atualizacoes[1][1].valor).toBe(750.5);
    expect(atualizacoes[1][1].historicoEnvio).toBeUndefined();
  });
});

describe('Contas a Pagar · filtro Pagamento (antes Status)', () => {
  // Um lançamento de cada status. "Hoje" = 15/08/2026.
  const montar = () => {
    const vencido = mov({ item: 'F vencido', valor: 1, dataVencimento: '2026-08-10', dataLancamento: '2026-08-10', marcadoPagamento: false });
    const aVencer = mov({ item: 'F a vencer', valor: 2, marcadoPagamento: false });
    const enviado = mov({ item: 'F enviado', valor: 4 });
    const aprovado = mov({ item: 'F aprovado', valor: 8 });
    const recusado = mov({ item: 'F recusado', valor: 16 });
    const conciliado = mov({ item: 'F conciliado', valor: 32, dataPagamento: '2026-08-12', status: 'conciliado', conciliadoCom: 'EXT-1', marcadoPagamento: false } as any);
    const pago = mov({ item: 'F pago', valor: 64, dataPagamento: '2026-08-12', marcadoPagamento: false });
    const extrato = mov({ item: 'F extrato', valor: 128, dataPagamento: '2026-08-12', origem: 'extrato', marcadoPagamento: false });
    sb.eventos = [decisao(aprovado, 'aprovado'), decisao(recusado, 'recusado', 'x')];
    return { vencido, aVencer, enviado, aprovado, recusado, conciliado, pago, extrato };
  };
  const ESPERADO: Record<string, string[]> = {
    Todos: ['F vencido', 'F a vencer', 'F enviado', 'F aprovado', 'F recusado', 'F conciliado', 'F pago', 'F extrato'],
    Vencidos: ['F vencido'],
    'A vencer': ['F a vencer', 'F enviado', 'F aprovado', 'F recusado'],
    Conciliado: ['F conciliado'],
    'Pagos não conciliados': ['F pago', 'F extrato'],
    'Em aberto': ['F vencido', 'F a vencer', 'F enviado', 'F aprovado', 'F recusado'],
  };

  it('regra pura: cada opção com o lançamento certo', () => {
    const l = montar();
    const eventos = montarEventos();
    for (const [filtro, itens] of Object.entries(ESPERADO)) {
      expect(Object.values(l).filter(m => passaFiltroStatus(m, filtro, eventos, '2026-08-15')).map(m => m.item)).toEqual(itens);
    }
    // só data de pagamento não é Conciliado; status conciliado sem vínculo também não
    expect(passaFiltroStatus({ ...l.pago, status: 'conciliado' } as Movimento, 'Conciliado', eventos, '2026-08-15')).toBe(false);
  });

  it('tela: opções na ordem, lista, coluna Status com o mesmo rótulo, cards e contador seguem o filtro', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-15T12:00:00'));
    try {
      const l = montar();
      abrir(Object.values(l));
      expect(opcoesPagamento()).toEqual([...FILTROS_STATUS_CONTAS_PAGAR]);
      expect([...FILTROS_STATUS_CONTAS_PAGAR]).toEqual(['Todos', 'Em aberto', 'Vencidos', 'A vencer', 'Conciliado', 'Pagos não conciliados', 'Baixada no IXC — falta conciliar']);
      await waitFor(() => expect(linhaDe('F aprovado').querySelector('[data-status]')!.getAttribute('data-status')).toBe('aprovado'));
      const itens = () => [...document.querySelectorAll('tbody [data-descricao]')].map(b => b.textContent).sort();
      const valorDe = (item: string) => Object.values(l).find(m => m.item === item)!.valor;
      for (const [filtro, esperados] of Object.entries(ESPERADO)) {
        clicarPagamento(filtro);
        await waitFor(() => expect(itens()).toEqual([...esperados].sort()));
        expect(cartao('Lançamentos exibidos')).toBe(String(esperados.length));
        // Cada cartão ignora o próprio filtro: o escolhido mostra o total da lista.
        const total = esperados.reduce((t, i) => t + valorDe(i), 0);
        expect(document.querySelector(`[data-cartao-pagamento="${filtro}"] .font-mono`)!.textContent).toBe(formatCurrency(total));
        if (filtro === 'Conciliado') for (const i of esperados) expect(linhaDe(i).querySelector('[data-status]')!.textContent).toBe('Conciliado');
      }
      clicarPagamento('Todos');
    } finally { vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });; }
  });

  // Situação (vem do fluxo de Aprovação de pagamentos): Enviado ao banco = pendente de aprovação ou aprovado, ainda não
  // pago; Recusada = recusado na aprovação. Pagos e conciliados só em "Todas".
  const SITUACAO: Record<string, string[]> = {
    enviado: ['F enviado', 'F aprovado'],
    recusada: ['F recusado'],
    pendente: ['F vencido', 'F a vencer'],
  };
  it('Situação: Enviado ao banco (pendente e aprovado) e Recusada pela Aprovação de pagamentos; pagos só em Todas', () => {
    const l = montar();
    const eventos = montarEventos();
    for (const [filtro, itens] of Object.entries(SITUACAO)) {
      expect(Object.values(l).filter(m => passaFiltroSituacao(m, filtro, eventos, '2026-08-15')).map(m => m.item)).toEqual(itens);
    }
    for (const pago of [l.conciliado, l.pago, l.extrato]) {
      expect(situacaoDoFiltro(pago, eventos, '2026-08-15')).toBeNull();
      expect(passaFiltroSituacao(pago, 'todas', eventos, '2026-08-15')).toBe(true);
    }
  });

  it('tela: Situação Enviado ao banco e Recusada combinam com o Pagamento', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-15T12:00:00'));
    try {
      abrir(Object.values(montar()));
      await waitFor(() => expect(linhaDe('F aprovado').querySelector('[data-status]')!.getAttribute('data-status')).toBe('aprovado'));
      const itens = () => [...document.querySelectorAll('tbody [data-descricao]')].map(b => b.textContent).sort();
      const situacao = screen.getByLabelText('Situação');
      fireEvent.change(situacao, { target: { value: 'enviado' } });
      await waitFor(() => expect(itens()).toEqual(['F aprovado', 'F enviado']));
      fireEvent.change(situacao, { target: { value: 'recusada' } });
      await waitFor(() => expect(itens()).toEqual(['F recusado']));
      // combina com o Pagamento: Recusada + Conciliado = nada
      clicarPagamento('Conciliado');
      await waitFor(() => expect(itens()).toEqual([]));
    } finally { vi.useRealTimers(); }
  });
});
