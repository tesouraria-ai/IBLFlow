import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// Dados sintéticos. Banco simulado: orcamento_mensal devolve sb.linhas e registra upsert/delete; has_role responde
// pelos papéis de sb.papeis (admin, aprovador ou nenhum).
const sb = vi.hoisted(() => ({ upserts: [] as any[], deletes: 0, linhas: [] as any[], papeis: [] as string[], porMes: {} as Record<string, any[]> }));
vi.mock('@/integrations/supabase/client', () => {
  const from = (tabela: string) => {
    const q: any = {
      select: () => q, eq: () => q, order: () => q,
      upsert: async (linha: any, opcoes: any) => { sb.upserts.push({ tabela, linha, opcoes }); return { error: null }; },
      delete: () => { sb.deletes++; return q; },
      then: (r: any) => Promise.resolve({ data: tabela === 'orcamento_mensal' ? sb.linhas : [], error: null }).then(r),
    };
    return q;
  };
  return { supabase: { from, rpc: async (_f: string, a: any) => ({ data: sb.papeis.includes(a?._role), error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.papeis.includes('admin'), useNomeUsuario: () => 'Teste', useUserEmail: () => null }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: (_c: string, meses: string[]) => ({ movimentos: meses.flatMap(m => sb.porMes[m] ?? []), carregando: false }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import { linhasMontarOrcamento, linhasParaSalvar, mesSeguinte, tresMesesAnteriores, type LinhaMontar } from '@/lib/montar-orcamento';
import { salvarOrcado, type LinhaOrcamento } from '@/lib/orcamento';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';
import { useStore } from '@/lib/store';
import { Orcamento } from '@/components/pages/orcamento';
import { pedirAbaOrcamento } from '@/lib/orcamento';

const SAL = 'Salarios a Pagar';
const ENERGIA = 'Energia';
// Despesa da competência `comp`; sem `pago` fica em aberto (sem data de pagamento).
const desp = (id: string, comp: string, valor: number, extra: Record<string, any> = {}) => ({
  id, classificacao: 'CUSTOS TRABALHISTAS', planoContas: SAL, item: id, empresaNome: 'M2', valor, competencia: comp,
  dataVencimento: `${comp}-15`, dataLancamento: `${comp}-01`, dataPagamento: `${comp}-10`, ...extra,
});
const aberta = (id: string, comp: string, valor: number, extra: Record<string, any> = {}) => desp(id, comp, valor, { dataPagamento: '', ...extra });
const orcado = (comp: string, linha: string, valor: number, empresa = 'Todas'): LinhaOrcamento => ({ competencia: comp, tipo: 'despesa', linha, empresa, grupo: null, valor });

const MES = '2026-10';
const dados = () => ({
  [MES]: [
    desp('p1', MES, 100),
    desp('p2', MES, 20, { empresaNome: 'ML NET' }), // outra empresa: a aba é do grupo inteiro
    aberta('a1', MES, 40),
    aberta('c1', MES, 999, { situacaoPagamento: 'cancelada' }), // cancelada: fora
    desp('c2', MES, 555, { situacaoPagamento: 'cancelada' }), // cancelada mesmo paga: fora
    desp('r1', MES, 700, { classificacao: 'RECEITAS', planoContas: 'Cartão' }), // receita: fora
    desp('t1', MES, 300, { classificacao: 'REPASSES ( D )', planoContas: 'Repasse' }), // transferência do grupo: fora
    desp('e1', MES, 60, { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: ENERGIA }),
  ],
  '2026-09': [desp('s1', '2026-09', 90)],
  '2026-08': [desp('g1', '2026-08', 60)],
  '2026-07': [desp('j1', '2026-07', 30), aberta('j2', '2026-07', 1000)], // a em aberto NÃO entra na média
  '2026-11': [desp('n1', '2026-11', 10), aberta('n2', '2026-11', 20), aberta('n3', '2026-11', 5, { situacaoPagamento: 'cancelada' })],
});
const montar = (orcadoSeguinte: LinhaOrcamento[] = []) => {
  const d = dados();
  return linhasMontarOrcamento({ mes: MES, movimentosMes: d[MES], movimentosAnteriores: [...d['2026-09'], ...d['2026-08'], ...d['2026-07']], movimentosSeguinte: d['2026-11'], orcadoSeguinte, tipos: TIPOS_PADRAO });
};
const linha = (grupos: ReturnType<typeof montar>, plano: string): LinhaMontar => grupos.flatMap(g => g.planos).find(p => p.plano === plano)!;

beforeEach(() => {
  sb.upserts = []; sb.deletes = 0; sb.linhas = []; sb.papeis = ['admin']; sb.porMes = dados();
  useStore.setState({ mesAno: MES, empresaSelecionada: 'Todas', empresas: [], planoDespesas: [], modoCompetencia: true } as any);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Montar orçamento · cálculo (M = 10/2026, orçamento de 11/2026)', () => {
  it('meses: seguinte e os 3 anteriores', () => {
    expect(mesSeguinte(MES)).toBe('2026-11');
    expect(mesSeguinte('2026-12')).toBe('2027-01');
    expect(tresMesesAnteriores(MES)).toEqual(['2026-09', '2026-08', '2026-07']);
  });

  it('cada coluna, com as exclusões do Executado e sem canceladas; o grupo inteiro (todas as empresas)', () => {
    const s = linha(montar(), SAL);
    expect(s).toMatchObject({ grupo: 'CUSTOS TRABALHISTAS', pago: 120, aPagar: 40, projecao: 160, lancadoSeguinte: 30, sugestao: 160 });
    expect(linha(montar(), ENERGIA)).toMatchObject({ grupo: 'DESPESAS C/ IMÓVEIS', pago: 60, aPagar: 0, projecao: 60, sugestao: 60 });
    // receita, transferência e retirada não viram linha
    const planos = montar().flatMap(g => g.planos).map(p => p.plano);
    expect(planos).not.toContain('Cartão');
    expect(planos).not.toContain('Repasse');
  });

  it('média dos 3 meses anteriores: SOMENTE o que foi pago, dividido por 3', () => {
    // pagos: 90 (09) + 60 (08) + 30 (07) = 180 / 3 = 60; os 1000 em aberto de 07 não entram
    expect(linha(montar(), SAL).media).toBe(60);
    // mês sem nada pago continua dividindo por 3
    expect(linha(montar(), ENERGIA).media).toBe(0);
  });

  it('valor inicial: o já gravado em M+1 quando houver; senão a sugestão', () => {
    const g = montar([orcado('2026-11', SAL, 250), orcado('2026-10', ENERGIA, 999)]);
    expect(linha(g, SAL)).toMatchObject({ gravado: 250, inicial: 250, origemInicial: 'gravado', sugestao: 160 });
    // orçado de outro mês (M) não conta como gravado em M+1
    expect(linha(g, ENERGIA)).toMatchObject({ gravado: undefined, inicial: 60, origemInicial: 'sugestao' });
  });

  it('linhas a salvar: M+1, empresa Todas; zero ou vazio não é gravado', () => {
    const g = montar([orcado('2026-11', SAL, 250)]);
    const r = linhasParaSalvar(g, MES, { [SAL]: 0, [ENERGIA]: 75 });
    expect(r).toEqual([{ competencia: '2026-11', tipo: 'despesa', linha: ENERGIA, grupo: 'DESPESAS C/ IMÓVEIS', empresa: 'Todas', valor: 75 }]);
    expect(linhasParaSalvar(g, MES, { [SAL]: '', [ENERGIA]: '' })).toEqual([]);
    // sem digitar: usa o valor inicial de cada plano
    expect(linhasParaSalvar(g, MES, {}).map(l => [l.linha, l.valor])).toEqual([[SAL, 250], [ENERGIA, 60]]);
  });

  it('salvarOrcado: aprovador (podeGravar) grava; quem não pode é recusado', async () => {
    await salvarOrcado(true, orcado('2026-11', SAL, 10));
    expect(sb.upserts).toHaveLength(1);
    await expect(salvarOrcado(false, orcado('2026-11', SAL, 10))).rejects.toThrow(/administrador ou o aprovador/);
    expect(sb.upserts).toHaveLength(1);
  });
});

const abrirAba = async () => {
  pedirAbaOrcamento('montar');
  render(<Orcamento />);
  return screen.findByRole('table', { name: 'Montar orçamento por plano' });
};
const txt = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s/g, ' ');
const linhaTela = (tabela: HTMLElement, plano: string) => tabela.querySelector(`tr[data-plano="${plano}"]`) as HTMLElement;

describe('Montar orçamento · tela', () => {
  it('aba com as colunas pedidas e o aviso de que é sempre o grupo inteiro', async () => {
    const t = await abrirAba();
    expect(screen.getByRole('tab', { name: 'Montar orçamento' }).getAttribute('aria-selected')).toBe('true');
    const cab = [...t.querySelectorAll('thead th')].map(th => th.textContent);
    expect(cab).toEqual(['Plano de contas', 'Pago no mês', 'A pagar no mês', 'Projeção do mês', 'Média dos 3 meses anteriores', 'Já lançado em 11/2026', 'Sugestão', 'Orçamento 11/2026']);
    expect(document.querySelector('[data-aviso-grupo]')!.textContent).toMatch(/sempre o grupo inteiro.*filtro de empresa do topo não se aplica/);
    const sal = linhaTela(t, SAL);
    expect([...sal.querySelectorAll('td')].slice(1, 7).map(txt)).toEqual(['R$ 120,00', 'R$ 40,00', 'R$ 160,00', 'R$ 60,00', 'R$ 30,00', 'R$ 160,00']);
  });

  it('com empresa filtrada no topo continua mostrando o grupo inteiro', async () => {
    useStore.setState({ empresaSelecionada: 'M2' } as any);
    const t = await abrirAba();
    expect(txt(linhaTela(t, SAL).querySelectorAll('td')[1])).toBe('R$ 120,00'); // M2 (100) + ML NET (20)
  });

  it('campo Orçamento começa com o valor já gravado em M+1 e mostra a origem', async () => {
    sb.linhas = [orcado('2026-11', SAL, 250)];
    const t = await abrirAba();
    await waitFor(() => expect((within(linhaTela(t, SAL)).getByLabelText(`Orçamento de ${SAL}`) as HTMLInputElement).value).toBe('250,00'));
    expect(txt(linhaTela(t, SAL).querySelector('[data-origem-gravado]'))).toBe('já gravado: R$ 250,00');
    expect((within(linhaTela(t, ENERGIA)).getByLabelText(`Orçamento de ${ENERGIA}`) as HTMLInputElement).value).toBe('60,00');
    expect(linhaTela(t, ENERGIA).querySelector('[data-origem-gravado]')).toBeNull();
  });

  it('aprovador salva: confirmação avisa o orçado existente; grava em M+1 (Todas); zero não apaga o gravado', async () => {
    sb.papeis = ['aprovador'];
    sb.linhas = [orcado('2026-11', SAL, 250)];
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const t = await abrirAba();
    const botao = await screen.findByRole('button', { name: /Salvar orçamento de 11\/2026/ });
    fireEvent.change(within(linhaTela(t, SAL)).getByLabelText(`Orçamento de ${SAL}`), { target: { value: '0' } });
    fireEvent.change(within(linhaTela(t, ENERGIA)).getByLabelText(`Orçamento de ${ENERGIA}`), { target: { value: '80' } });
    await act(async () => { fireEvent.click(botao); });
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(confirmar.mock.calls[0][0]).toMatch(/Gravar o orçamento de 11\/2026 \(todas as empresas\) para 1 plano/);
    expect(confirmar.mock.calls[0][0]).toMatch(/já tem orçado gravado/);
    await waitFor(() => expect(sb.upserts).toHaveLength(1));
    expect(sb.upserts[0]).toMatchObject({ tabela: 'orcamento_mensal', linha: { competencia: '2026-11', tipo: 'despesa', linha: ENERGIA, empresa: 'Todas', valor: 80 }, opcoes: { onConflict: 'competencia,tipo,linha,empresa' } });
    expect(sb.deletes).toBe(0); // o zero de Salários não apagou os 250 gravados
  });

  it('cancelar a confirmação não grava nada', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await abrirAba();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Salvar orçamento/ })); });
    expect(sb.upserts).toHaveLength(0);
  });

  it('usuário comum só visualiza: sem botão Salvar e campos desabilitados', async () => {
    sb.papeis = [];
    const t = await abrirAba();
    await waitFor(() => expect(document.querySelector('[data-somente-leitura]')!.textContent).toBe('Somente o administrador ou o aprovador salva o orçamento.'));
    expect(screen.queryByRole('button', { name: /Salvar orçamento/ })).toBeNull();
    expect((within(linhaTela(t, SAL)).getByLabelText(`Orçamento de ${SAL}`) as HTMLInputElement).disabled).toBe(true);
  });
});
