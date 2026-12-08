import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

// Relatórios: Data de referência (Pagamento | Lançamento, sempre com data inicial/final) e Competência como uma caixa
// de seleção com busca (Todas, meses, Intervalo…). Os dois filtros combinam (E). Dados sintéticos; banco simulado.
const sb = vi.hoisted(() => ({ movimentos: [] as any[], competencia: [] as any[], blobs: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'in', 'order', 'limit', 'range', 'gte', 'lte', 'lt', 'is', 'or']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, auth: { getUser: async () => ({ data: { user: null } }) } } };
});
// Período de datas: devolve a lista do período (o filtro de datas é feito pelo relatório).
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
// Competência: só carrega quando há meses de competência; devolve a lista de competência.
vi.mock('@/lib/relatorio-competencia', () => ({
  useMovimentosDeCompetencia: (meses: string[]) => ({ movimentos: meses.length ? sb.competencia : [], carregando: false, erro: null }),
}));

import { useStore } from '@/lib/store';
import { Relatorios } from '@/components/pages/relatorios';

let n = 0;
const mov = (item: string, c: Record<string, any>): any => ({
  id: `r${++n}`, item, classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', banco: 'BB 1111-1', filial: 'Filial - Teste', empresaNome: 'RA',
  valor: 10, dataLancamento: '', dataVencimento: '', dataPagamento: '', status: 'pendente', origem: 'manual', ...c,
});
const linhas = () => [...document.querySelectorAll('[data-linha-relatorio]')] as HTMLElement[];
const itens = () => linhas().map(l => l.querySelectorAll('td')[2]!.textContent).sort();
const caixa = () => screen.getByRole('combobox', { name: 'Competência' }) as HTMLSelectElement;
const escolher = (valor: string) => fireEvent.change(caixa(), { target: { value: valor } });

function preparar() {
  // Pagamentos em outubro (com o mês anterior, setembro, e novembro atual): as opções da caixa vêm daqui.
  useStore.setState({ empresas: [{ id: 1, nome: 'RA', cnpj: '' }], bancos: [{ id: 1, nome: 'BB 1111-1', empresaNome: 'RA', saldoInicial: 0 }], planoDespesas: [], planoReceitas: [],
    mesAno: '2026-11', modoCompetencia: false, agregados: [{ dataPagamento: '2026-10-15', quantidade: 1 }] } as any);
  render(<Relatorios />);
}

beforeEach(() => {
  cleanup(); n = 0; sb.blobs = []; sb.movimentos = []; sb.competencia = [];
  (globalThis as any).URL.createObjectURL = vi.fn(() => 'blob:x'); (globalThis as any).URL.revokeObjectURL = vi.fn();
  const B = globalThis.Blob;
  vi.stubGlobal('Blob', class extends B { constructor(partes: any[], o?: any) { super(partes, o); sb.blobs.push(partes.join('')); } });
});
afterEach(() => { vi.unstubAllGlobals(); });

const OUT_PAGO_NOS_DIAS = mov('Out, pago 03/11', { competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-03', valor: 1 });
const NOV_PAGO_NOS_DIAS = mov('Nov, pago 03/11', { competencia: '2026-11', dataVencimento: '2026-11-02', dataPagamento: '2026-11-03', valor: 2 });
const OUT_PAGO_DEPOIS = mov('Out, pago 20/11', { competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-20', valor: 3 });
const OUT_PAGO_EM_OUTUBRO = mov('Out, pago 15/10', { competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-10-15', valor: 4 });

describe('Relatórios · abertura e Data de referência', () => {
  it('abre em Pagamento (mesmo com o topo em Competência) e com a competência em "Todas"', () => {
    useStore.setState({ modoCompetencia: true } as any);
    preparar();
    const grupo = screen.getByRole('group', { name: 'Data de referência' });
    expect(within(grupo).getByRole('button', { name: 'Pagamento' }).className).toContain('bg-primary');
    expect(within(grupo).getByRole('button', { name: 'Lançamento' }).className).not.toContain('bg-primary');
    expect(caixa().value).toBe('');
    expect(caixa().options[0]!.textContent).toBe('Todas');
    expect(screen.queryByLabelText('Competência de')).toBeNull();
  });
});

describe('Relatórios · caixa Competência', () => {
  it('escolher 10/2026 filtra pela competência 2026-10 (com as datas vazias)', () => {
    sb.competencia = [OUT_PAGO_NOS_DIAS, NOV_PAGO_NOS_DIAS, OUT_PAGO_DEPOIS, OUT_PAGO_EM_OUTUBRO];
    preparar();
    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '' } });
    escolher('2026-10');
    expect(itens()).toEqual(['Out, pago 03/11', 'Out, pago 15/10', 'Out, pago 20/11']);
    expect(screen.getByText(/· Competência 10\/2026$/)).toBeTruthy();
  });

  it('competência 10/2026 + pagamento 01–05/11 traz só os de outubro pagos nesses dias', () => {
    sb.movimentos = [OUT_PAGO_NOS_DIAS, NOV_PAGO_NOS_DIAS, OUT_PAGO_DEPOIS, OUT_PAGO_EM_OUTUBRO];
    preparar();
    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '2026-11-05' } });
    escolher('2026-10');
    expect(itens()).toEqual(['Out, pago 03/11']);
    expect(screen.getByText(/Pagamento 01\/11\/2026 a 05\/11\/2026 · Competência 10\/2026/)).toBeTruthy();
  });

  it('"Intervalo…" mostra de / até e filtra o intervalo; voltar para "Todas" esconde os dois campos', () => {
    sb.competencia = [OUT_PAGO_NOS_DIAS, NOV_PAGO_NOS_DIAS, OUT_PAGO_EM_OUTUBRO];
    preparar();
    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '' } });
    escolher('intervalo');
    fireEvent.change(screen.getByLabelText('Competência de'), { target: { value: '2026-11' } });
    fireEvent.change(screen.getByLabelText('Competência até'), { target: { value: '2026-11' } });
    expect(itens()).toEqual(['Nov, pago 03/11']);
    escolher('');
    expect(screen.queryByLabelText('Competência de')).toBeNull();
    expect(screen.queryByLabelText('Competência até')).toBeNull();
    // Sem datas e com "Todas": nada é buscado (o relatório pede uma data ou uma competência).
    expect(itens()).toEqual([]);
  });

  it('a opção "Intervalo…" é a última; as meses vêm do mais recente para o mais antigo, com o mês atual', () => {
    preparar();
    const textos = [...caixa().options].map(o => o.textContent);
    expect(textos[0]).toBe('Todas');
    expect(textos.at(-1)).toBe('Intervalo…');
    const meses = textos.slice(1, -1);
    // mês atual pela data do sistema (não fixo): mesmo sem lançamentos ele aparece, antes do mês anterior
    const agora = new Date();
    const atual = `${String(agora.getMonth() + 1).padStart(2, '0')}/${agora.getFullYear()}`;
    expect(meses).toContain('10/2026');
    expect(meses).toContain(atual);
    expect(meses.indexOf(atual)).toBeLessThan(meses.indexOf('10/2026'));
  });

  it('busca por "10/2026" e por "out" encontra a opção de outubro', () => {
    preparar();
    for (const termo of ['10/2026', 'out']) {
      fireEvent.mouseDown(caixa());
      fireEvent.click(caixa());
      const busca = screen.getByRole('combobox', { name: 'Buscar em Competência' });
      fireEvent.change(busca, { target: { value: termo } });
      expect(within(screen.getByRole('listbox', { name: 'Opções de Competência' })).getByText('10/2026')).toBeTruthy();
      fireEvent.keyDown(busca, { key: 'Escape' });
    }
  });

  it('CSV: a coluna Competência continua e o bloco de totais por competência aparece com competência escolhida', async () => {
    sb.competencia = [OUT_PAGO_NOS_DIAS];
    preparar();
    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '' } });
    escolher('2026-10');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Exportar CSV/ })); });
    const csv = sb.blobs.at(-1)!;
    expect(csv.split('\n')[0]).toContain('Data;Competência;Vencimento');
    expect(csv).toContain('"10/2026"');
    expect(csv).toContain('Out, pago 03/11');
  });
});

describe('Relatórios · layout dos filtros', () => {
  it('Data de referência e Competência ficam na mesma linha que quebra (flex-wrap), fora da grade de Situação', () => {
    preparar();
    const linhaDatas = document.querySelector('[data-linha-datas]') as HTMLElement;
    expect(linhaDatas.className).toContain('flex-wrap');
    expect(linhaDatas.contains(screen.getByRole('group', { name: 'Data de referência' }))).toBe(true);
    expect(linhaDatas.contains(caixa())).toBe(true);
    const situacao = screen.getByText('Situação').closest('label') as HTMLElement;
    expect(linhaDatas.contains(situacao)).toBe(false);
  });
});
