import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]> }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', email: 'adm@x.com' } } }) },
    from: (t: string) => {
      let de = 0; let ate = 999; const filtros: Record<string, any> = {};
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, in: () => q, gte: () => q, lte: () => q,
        eq: (c: string, v: any) => { filtros[c] = v; return q; },
        range: (a: number, b: number) => { de = a; ate = b; return q; }, limit: (n: number) => { de = 0; ate = n - 1; return q; }, gt: () => q,
        maybeSingle: async () => ({ data: (sb.tabelas[t] ?? []).find(r => Object.entries(filtros).every(([c, v]) => r[c] === v)) ?? null, error: null }),
        then: (ok: any) => Promise.resolve({ data: (sb.tabelas[t] ?? []).slice(de, ate + 1), error: null }).then(ok),
      };
      return q;
    },
  },
}));
const admin = vi.hoisted(() => ({ valor: false }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => admin.valor, useUserEmail: () => 'x@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { quadroDoMes, type Ficha, type LancamentoFicha, type AjusteMes } from '@/lib/fichas';
import { CABECALHO_PADRAO, htmlDaFicha, mesCurto, montarFichaImpressa, nomeArquivoFicha, xlsxDaFicha } from '@/lib/ficha-impressao';
import { lerXlsx } from '@/lib/xlsx-parser';
import { limparCacheRetiradas } from '@/lib/retiradas';
import { useStore } from '@/lib/store';
import { Fichas } from '@/components/pages/fichas';

// Dados sintéticos. Saldo de 31/08/2026 na ficha: Ana 1000, Bruno 500, Carla 200.
const FICHAS: Ficha[] = [
  { id: 1, nome: 'Ana Teste', saldoInicial: 1000, ativa: true },
  { id: 2, nome: 'Bruno Exemplo', saldoInicial: 500, ativa: true },
  { id: 3, nome: 'Carla Sem Movimento', saldoInicial: 200, ativa: true },
];
const lanc = (l: Partial<LancamentoFicha>): LancamentoFicha => ({ id: 1, data: '2026-10-10', competencia: '2026-10', tipo: 'credito', origemId: null, destinoId: 1, valor: 0, descricao: '', ...l });
const retirada = (socio: string, valor: number, pagamento: string | undefined, competencia: string, item = 'Retirada'): Movimento => ({
  id: `r-${socio}-${valor}-${competencia}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: `Retirada ${socio}`, valor, dataPagamento: pagamento,
  dataVencimento: pagamento ?? `${competencia}-20`, dataLancamento: pagamento ?? `${competencia}-20`, competencia, empresaNome: 'RA', banco: 'B', filial: '', item, formaPagamento: 'PIX', centroCusto: '', status: 'pendente',
} as Movimento);

// Set/2026: Ana +300 crédito, −100 retirada → saldo 1200. Out/2026: crédito 400, recebe 50 de Bruno, envia 80 a Bruno,
// retiradas 150 (paga 20/10) e 70 (paga 05/10), retirada sem pagamento (não entra), ajuste −10 → saldo 1340.
const L: LancamentoFicha[] = [
  lanc({ id: 1, valor: 300, competencia: '2026-09', data: '2026-09-10', descricao: 'Pró-labore set' }),
  lanc({ id: 2, valor: 400, data: '2026-10-12', descricao: 'Distribuição de lucro' }),
  lanc({ id: 3, tipo: 'transferencia', origemId: 2, destinoId: 1, valor: 50, data: '2026-10-08', descricao: 'acerto' }),
  lanc({ id: 4, tipo: 'transferencia', origemId: 1, destinoId: 2, valor: 80, data: '2026-10-25' }),
];
const M: Movimento[] = [
  retirada('Ana Teste', 100, '2026-09-15', '2026-09'),
  retirada('Ana Teste', 150, '2026-10-20', '2026-10', 'Retirada outubro'),
  retirada('Ana Teste', 70, '2026-10-05', '2026-10', 'Adiantamento'),
  retirada('Ana Teste', 999, undefined, '2026-10', 'Agendada sem pagamento'),
];
const A: AjusteMes[] = [{ fichaId: 1, competencia: '2026-10', ajuste: -10 }];
const base = { fichas: FICHAS, lancamentos: L, ajustes: A, movimentos: M };

describe('ficha impressa: regra igual à tela', () => {
  it('sem saldo gravado no mês: a 1ª linha usa o saldo do mês anterior', () => {
    const f = montarFichaImpressa({ ...base, ficha: FICHAS[0], mes: '2026-10' });
    expect(f.linhas[0]).toEqual({ data: '2026-10-01', descricao: 'RETIRADA MÊS 10/2026', provento: 1200 });
    expect(quadroDoMes([FICHAS[0]], L, A, M, '2026-09')[0].saldoMes).toBe(1200);
  });

  it('com saldo inicial gravado no mês: a 1ª linha usa o valor gravado', () => {
    const f = montarFichaImpressa({ ...base, ficha: FICHAS[0], mes: '2026-10', saldosIniciais: [{ socioId: 1, competencia: '2026-10', valor: 5000 }] });
    expect(f.linhas[0]).toMatchObject({ descricao: 'RETIRADA MÊS 10/2026', provento: 5000 });
    expect(f.liquido).toBe(quadroDoMes([FICHAS[0]], L, A, M, '2026-10', [], [{ socioId: 1, competencia: '2026-10', valor: 5000 }])[0].saldoMes);
  });

  it('proventos − descontos = saldo do mês da tela; linhas em ordem de data, com ajuste e transferências', () => {
    const f = montarFichaImpressa({ ...base, ficha: FICHAS[0], mes: '2026-10' });
    const tela = quadroDoMes([FICHAS[0]], L, A, M, '2026-10')[0];
    expect(tela.saldoMes).toBe(1340);
    expect(f.totalProventos).toBe(1200 + 400 + 50);
    expect(f.totalDescontos).toBe(150 + 70 + 80 + 10);
    expect(f.liquido).toBe(tela.saldoMes);
    expect(f.saldoDoMesNaTela).toBe(tela.saldoMes);
    expect(f.linhas.map(l => [l.data, l.descricao, l.provento ?? null, l.desconto ?? null])).toEqual([
      ['2026-10-01', 'RETIRADA MÊS 10/2026', 1200, null],
      ['2026-10-05', 'Adiantamento', null, 70],
      ['2026-10-08', 'Transferência recebida de Bruno Exemplo — acerto', 50, null],
      ['2026-10-12', 'Distribuição de lucro', 400, null],
      ['2026-10-20', 'Retirada outubro', null, 150],
      ['2026-10-25', 'Transferência enviada para Bruno Exemplo', null, 80],
      ['2026-10-31', 'Ajuste do mês', null, 10],
    ]);
    // Bruno: a mesma transferência aparece do outro lado, e o líquido também bate com a tela.
    const b = montarFichaImpressa({ ...base, ficha: FICHAS[1], mes: '2026-10' });
    expect(b.liquido).toBe(quadroDoMes([FICHAS[1]], L, A, M, '2026-10')[0].saldoMes);
    expect(b.linhas.map(l => l.descricao)).toContain('Transferência recebida de Ana Teste');
  });

  it('sócio sem movimento sai só com a primeira linha', () => {
    const f = montarFichaImpressa({ ...base, ficha: FICHAS[2], mes: '2026-10' });
    expect(f.linhas).toEqual([{ data: '2026-10-01', descricao: 'RETIRADA MÊS 10/2026', provento: 200 }]);
    expect(f).toMatchObject({ totalProventos: 200, totalDescontos: 0, liquido: 200 });
  });

  it('mês curto, nome do arquivo e valores com 2 casas', () => {
    expect(mesCurto('2026-10')).toBe('out-26');
    expect(mesCurto('2027-01')).toBe('jan-27');
    const f = montarFichaImpressa({ ...base, ficha: FICHAS[0], mes: '2026-10' });
    expect(nomeArquivoFicha(f)).toBe('Ficha_Ana_Teste_out-26.xlsx');
    const html = htmlDaFicha(f);
    expect(html).toContain('R$ 1.340,00');
  });
});

describe('ficha impressa: HTML e Excel', () => {
  it('HTML: A4 retrato, cabeçalho padrão sem logo, sócio, tabela, totais, líquido verde e OBSERVAÇÃO', () => {
    const f = montarFichaImpressa({ ...base, ficha: FICHAS[0], mes: '2026-10' });
    const html = htmlDaFicha(f, CABECALHO_PADRAO);
    expect(html).toContain('size:A4 portrait');
    expect(html).toContain('GRUPO IBL');
    expect(html).toContain('RUA CEL. MANOEL BANDEIRA, 1982, CENTRO, IMPERATRIZ');
    expect(html).not.toContain('<img');
    expect(html).toContain('out-26');
    expect(html).toContain('NOME DO SÓCIO');
    expect(html).toContain('Ana Teste');
    for (const t of ['Data', 'Descrição', 'Proventos', 'Descontos', 'Total dos Vencimentos', 'Total dos Descontos', 'Líquido a Receber', 'OBSERVAÇÃO']) expect(html).toContain(t);
    expect(html).toContain('#92d050');
    expect(html).not.toMatch(/<button|<nav|<aside|<script/);
  });

  it('HTML: com logo mostra a imagem; texto é escapado; logo que não é imagem é ignorado', () => {
    const f = montarFichaImpressa({ ...base, ficha: { ...FICHAS[2], nome: '<b>X</b>' }, mes: '2026-10' });
    expect(htmlDaFicha(f, { ...CABECALHO_PADRAO, logo: 'data:image/png;base64,AAAA' })).toContain('<img src="data:image/png;base64,AAAA"');
    expect(htmlDaFicha(f, { ...CABECALHO_PADRAO, logo: 'javascript:alert(1)' })).not.toContain('<img');
    expect(htmlDaFicha(f)).toContain('&lt;b&gt;X&lt;/b&gt;');
  });

  it('Excel: abre no leitor do app; tem bordas, moeda R$, verde do líquido, A4 retrato e os valores', async () => {
    const f = montarFichaImpressa({ ...base, ficha: FICHAS[0], mes: '2026-10' });
    const bytes = xlsxDaFicha(f);
    const abas = await lerXlsx({ name: 'f.xlsx', arrayBuffer: async () => bytes.buffer } as any);
    expect(abas.length).toBe(1);
    const xml = new TextDecoder().decode(bytes);
    expect(xml).toContain('92D050');
    expect(xml).toContain('formatCode="&quot;R$&quot;\\ #,##0.00');
    expect(xml).toContain('<left style="thin">');
    expect(xml).toContain('orientation="portrait"');
    expect(xml).toContain('paperSize="9"');
    for (const t of ['Nome: GRUPO IBL', 'NOME DO SÓCIO', 'Ana Teste', 'RETIRADA MÊS 10/2026', 'Total dos Vencimentos', 'Total dos Descontos', 'Líquido a Receber', 'OBSERVAÇÃO', 'out-26']) expect(xml).toContain(t);
    expect(xml).toContain('<v>1340</v>');
    expect(xml).toContain('<v>1650</v>');
    expect(xml).toContain('<v>310</v>');
  });
});

describe('tela Fichas: botões da ficha impressa', () => {
  beforeEach(() => {
    cleanup(); admin.valor = false; limparCacheRetiradas();
    sb.tabelas = {
      fichas_socios: FICHAS.map(f => ({ id: f.id, nome: f.nome, saldo_inicial: f.saldoInicial, ativa: true })),
      fichas_lancamentos: L.map(l => ({ id: l.id, data: l.data, competencia: l.competencia, tipo: l.tipo, ficha_origem_id: l.origemId, ficha_destino_id: l.destinoId, valor: l.valor, descricao: l.descricao })),
      fichas_ajustes_mes: A.map(a => ({ ficha_id: a.fichaId, competencia: a.competencia, ajuste: a.ajuste })),
      movimentos: M.map((d, i) => ({ id: i + 1, dados: d })), fichas_fechamentos: [], fichas_saldo_inicial: [], atividades: [],
      catalogos: [{ id: 'ficha-cabecalho', tipo: 'ficha_cabecalho', dados: { nome: 'GRUPO SINTÉTICO', endereco: 'RUA DE TESTE, 1' } }],
    };
    useStore.setState({ mesAno: '2026-10' });
  });

  const janelaFalsa = () => {
    let escrito = '';
    const w: any = { document: { open: () => { escrito = ''; }, write: (h: string) => { escrito += h; }, close: () => {}, readyState: 'complete' }, focus: vi.fn(), print: vi.fn(), addEventListener: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(w);
    return { open, w, html: () => escrito, limpar: () => { escrito = ''; } };
  };

  it('"Imprimir ficha" na linha abre a página só com a ficha do mês do topo (cabeçalho das Configurações)', async () => {
    const { open, html, limpar } = janelaFalsa();
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(within(tabela).getByText('Ana Teste').closest('tr')!.querySelector('[data-saldo]')!.textContent).toContain('1.340,00'));
    // repete o clique até o cabeçalho gravado (catalogos) ter chegado
    await waitFor(() => {
      limpar();
      fireEvent.click(screen.getByRole('button', { name: 'Imprimir ficha de Ana Teste' }));
      expect(html()).toContain('GRUPO SINTÉTICO');
    });
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(html()).toContain('RETIRADA MÊS 10/2026');
    expect(html()).toContain('GRUPO SINTÉTICO');
    expect(html()).toContain('R$ 1.340,00');
    open.mockRestore();
  });

  it('"Baixar Excel" gera Ficha_<sócio>_<mês>.xlsx; o detalhe (admin) também tem os dois botões', async () => {
    const criar = vi.fn(() => 'blob:x'); const revogar = vi.fn();
    (URL as any).createObjectURL = criar; (URL as any).revokeObjectURL = revogar;
    const nomes: string[] = [];
    const clique = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { nomes.push(this.download); });
    admin.valor = true;
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(within(tabela).getByText('Carla Sem Movimento')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Baixar Excel da ficha de Carla Sem Movimento' }));
    expect(nomes).toEqual(['Ficha_Carla_Sem_Movimento_out-26.xlsx']);
    fireEvent.click(screen.getByRole('button', { name: 'Editar ficha de Ana Teste' }));
    const detalhe = document.querySelector('[data-imprimir-detalhe]') as HTMLElement;
    expect(within(detalhe).getByRole('button', { name: 'Imprimir ficha de Ana Teste' })).toBeTruthy();
    expect(within(detalhe).getByRole('button', { name: 'Baixar Excel da ficha de Ana Teste' })).toBeTruthy();
    clique.mockRestore();
  });
});
