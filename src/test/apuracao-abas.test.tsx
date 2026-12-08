import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';

// Banco simulado (sem dados reais): resumo do mês calculado aqui (sem a função do banco) a partir de `pagamento`;
// saldo_diario_conta ausente (abertura pelos agregados, nas duas telas).
const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, competencia: [] as any[], pagamento: [] as any[], segurarResumo: null as Promise<void> | null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm' } } }) },
    rpc: async (f: string) => ({ data: null, error: f === 'saldo_diario_conta' ? { code: 'PGRST202', message: 'Could not find the function' } : { code: 'PGRST202', message: 'Could not find the function (sem função no banco simulado)' } }),
    from: (t: string) => {
      let de = 0; let ate = 999;
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: (c: string, v: any) => { q.filtros = { ...(q.filtros ?? {}), [c]: v }; return q; }, in: () => q, gte: () => q, lte: () => q, lt: () => q, or: () => q, not: () => q, is: () => q, filter: () => q, limit: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; },
        maybeSingle: async () => ({ data: null, error: null }),
        upsert: async () => ({ error: null }), insert: async () => ({ error: null }),
        // segurarResumo: o resumo do mês (lido de movimentos) só chega quando o teste liberar
        then: (ok: any) => (t === 'movimentos' && sb.segurarResumo ? sb.segurarResumo : Promise.resolve()).then(() => ({ data: (t === 'movimentos' ? sb.pagamento : (sb.tabelas[t] ?? [])).filter((r: any) => !q.filtros?.competencia || r.competencia === q.filtros.competencia).slice(de, ate + 1), error: null, count: 0 })).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('@/lib/acesso', async orig => ({ ...(await orig<typeof import('@/lib/acesso')>()), listarUsuariosAcesso: async () => [] }));
vi.mock('@/hooks/use-periodo', async orig => ({ ...(await orig<typeof import('@/hooks/use-periodo')>()),
  useMovimentosDoPeriodo: (criterio: string) => ({ movimentos: criterio === 'competencia' ? sb.competencia : sb.pagamento, carregando: false }) }));

import { useStore } from '@/lib/store';
import { limparCacheSaldoConta } from '@/lib/saldo-conta';
import { ApuracaoSaldos } from '@/components/pages/apuracao-saldos';
import { CalendarioConciliacao } from '@/components/pages/calendario';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const mov = (c: Record<string, any>): any => ({ id: Math.random().toString(36), origem: 'manual', status: 'pendente', banco: 'BB 1111-1', empresaNome: 'ALFA', competencia: '2026-11', valor: 0, dataPagamento: '', dataVencimento: '2026-11-10', dataLancamento: '2026-11-10', ...c });
const BANCOS: any[] = [
  { id: 1, nome: 'BB 1111-1', empresaNome: 'ALFA', saldoInicial: 1000, tipo: 'banco', filial: '' },
  { id: 2, nome: 'Indique e Ganhe', empresaNome: 'ALFA', saldoInicial: 77, tipo: 'banco', filial: '' },   // fora da apuração
  { id: 3, nome: 'ITAU 3333-3', empresaNome: 'BETA', saldoInicial: 50, tipo: 'banco', filial: '' },
  { id: 100, nome: 'Dinheiro', tipo: 'caixa', saldoInicial: 0, empresaNome: 'Todas' },
];
// Histórico antes do mês (agregados): BB recebeu 500 em outubro. "Acum." do dia 30 no Calendário (e o calculado da
// Apuração): 1000 (saldo inicial cadastrado) + 500 + 300 − 100 (pagos em novembro) = 1685. As duas linhas do extrato SEM classificação (SAÍDA 7 e 8) somam pelo sentido da coluna de fluxo (−15); antes ficavam de fora.
const ag = (dataLancamento: string, valor: number) => ({ banco: 'BB 1111-1', empresaNome: 'ALFA', filial: '', dataPagamento: dataLancamento, dataLancamento, conciliado: true, pago: true, contaNoSaldo: true, valor, valorSaldo: valor, quantidade: 1 });
const AGREGADOS = [ag('2026-10-15', 500)];
// Pagos em novembro: receita 300 NÃO conciliada (conta no Acum.; não muda o número) e despesa 100 conciliada.
// Linhas do extrato (pendências): dia 04 não conciliado.
const PAGAMENTO = [
  mov({ classificacao: 'RECEITAS', planoContas: 'Pix', item: 'Pix recebido', valor: 300, dataPagamento: '2026-11-05', dataLancamento: '2026-11-05' }),
  mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Energia', valor: 100, dataPagamento: '2026-11-20', dataLancamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'ext-x' }),
  mov({ origem: 'extrato', classificacao: '', formaPagamento: 'SAÍDA', valor: 7, dataPagamento: '2026-11-04', dataLancamento: '2026-11-04' }),
  mov({ origem: 'extrato', classificacao: '', formaPagamento: 'SAÍDA', valor: 8, dataPagamento: '2026-11-06', dataLancamento: '2026-11-06', status: 'conciliado' }),
];
// Competência de novembro: retorno pago em dezembro; receita paga em dezembro; despesas pagas em dezembro; em aberto e
// paga no próprio mês ficam fora.
const COMPETENCIA = [
  mov({ origem: 'extrato', item: 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL', classificacao: 'RECEITAS', planoContas: 'Retorno', valor: 900, dataPagamento: '2026-12-01', dataLancamento: '2026-12-01' }),
  mov({ classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Cartão de novembro', valor: 150, dataPagamento: '2026-12-03' }),
  mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Aluguel de novembro', valor: 400, dataPagamento: '2026-12-05' }),
  mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Internet de novembro', valor: 60, dataPagamento: '2026-12-02' }),
  mov({ classificacao: 'IMPOSTOS', item: 'ISS de novembro', valor: 120 }),                                                   // em aberto: fora
  mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Pago no próprio mês', valor: 70, dataPagamento: '2026-11-15' }),  // fora
];

beforeEach(() => {
  cleanup(); limparCacheSaldoConta(); sb.competencia = COMPETENCIA; sb.pagamento = PAGAMENTO; sb.segurarResumo = null;
  sb.tabelas = { fichas_socios: [], fichas_lancamentos: [], fichas_ajustes_mes: [], fichas_fechamentos: [], fichas_saldo_inicial: [], atividades: [],
    apuracao_saldos_manuais: [], apuracao_saldos_fechamentos: [],
    apuracao_saldos_contas: [{ empresa: 'ALFA', conta: 'BB 1111-1', competencia: '2026-11', saldo_informado: 1690, observacao: 'tarifa', alterado_por: 'u-bia', alterado_em: '2026-11-30T15:00:00Z' }] };
  useStore.setState({ mesAno: '2026-11', empresas: [{ id: 1, nome: 'ALFA', cnpj: '' }, { id: 2, nome: 'BETA', cnpj: '' }], bancos: BANCOS, resumos: {}, agregados: AGREGADOS, carregarAgregados: async () => {} } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
});
const linhasDaLista = (t: HTMLElement) => [...t.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)).filter(l => l.length);

describe('Apuração de Saldos · aba Resumo', () => {
  it('uma linha por empresa: entradas (saldo final + Dinheiro + receitas do mês seguinte), saídas e saldo do mês; indicador de pendência', async () => {
    render(<ApuracaoSaldos />);
    const resumo = await screen.findByRole('tabpanel', { name: 'Resumo por empresa' });
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Resumo', 'ALFA', 'BETA']);
    expect(within(resumo).getAllByRole('columnheader').map(th => th.textContent)).toEqual(['Empresa', 'Total de entradas', 'Total de saídas', 'Resultado do mês']);
    const alfa = resumo.querySelector('[data-resumo-empresa="ALFA"]')!;
    // ALFA: saldo final informado 1690 (não o calculado 1685) + Dinheiro 0 + retorno 900 + receita 150
    await waitFor(() => expect(alfa.querySelector('[data-total-entradas]')!.textContent).toMatch(/2\.740,00/));
    expect(alfa.querySelector('[data-total-saidas]')!.textContent).toMatch(/460,00/);                // 400 + 60 pagas em dezembro
    expect(alfa.querySelector('[data-saldo-mes]')).toBeNull();                                        // "Saldo em contas e caixa" saiu da tela
    // Resultado do mês = 2740 − 460 = 2280
    expect(alfa.querySelector('[data-resultado-mes]')!.textContent).toMatch(/2\.280,00/);
    expect(alfa.querySelector('[data-resultado-mes]')!.className).not.toContain('text-red-600');
    expect(alfa.querySelector('[data-indicador-pendencia]')!.textContent).toMatch(/1 dia\(s\) com pendência de conciliação/);
    // BETA: sem saldo informado, vale o calculado (saldo inicial 50, nada conciliado)
    const beta = resumo.querySelector('[data-resumo-empresa="BETA"]')!;
    expect(beta.querySelector('[data-total-entradas]')!.textContent).toMatch(/50,00/);
    expect(beta.querySelector('[data-resultado-mes]')!.textContent).toMatch(/50,00/);                // 50 − 0
    expect(beta.querySelector('[data-indicador-pendencia]')).toBeNull();
    // Linha final "Total do grupo": soma de cada coluna (ALFA + BETA), em negrito com borda superior
    const total = resumo.querySelector('[data-total-grupo]')!;
    expect(total.className).toMatch(/border-t-2.*font-bold/);
    expect(total.querySelector('td')!.textContent).toBe('Total do grupo');
    expect(total.querySelector('[data-total-grupo-entradas]')!.textContent).toMatch(/2\.790,00/);    // 2740 + 50
    expect(total.querySelector('[data-total-grupo-saidas]')!.textContent).toMatch(/460,00/);         // 460 + 0
    expect(total.querySelector('[data-total-grupo-resultado]')!.textContent).toMatch(/2\.330,00/);  // 2790 − 460
    expect(screen.queryByRole('region', { name: /Saldos|Apuração/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Fechar mês|Exportar/ })).toBeNull();
  });
});

describe('Apuração de Saldos · abre sem esperar o resumo do mês', () => {
  it('Resumo e aba abrem na hora; conta sem informado mostra "calculando…"; quando o resumo chega, os totais se completam', async () => {
    let liberar: () => void = () => {};
    sb.segurarResumo = new Promise<void>(r => { liberar = r; });
    render(<ApuracaoSaldos />);
    const resumo = await screen.findByRole('tabpanel', { name: 'Resumo por empresa' });
    // ALFA tem saldo informado (1690): já completa; BETA não tem (depende do Acum.): calculando…
    const alfa = resumo.querySelector('[data-resumo-empresa="ALFA"]')!;
    const beta = resumo.querySelector('[data-resumo-empresa="BETA"]')!;
    await waitFor(() => expect(alfa.querySelector('[data-resultado-mes]')!.textContent).not.toBe('calculando…'));
    expect(beta.querySelector('[data-resultado-mes]')!.textContent).toBe('calculando…');
    expect(resumo.querySelector('[data-total-grupo-resultado]')!.textContent).toBe('calculando…');      // o total espera a BETA
    expect(beta.querySelector('[data-total-entradas]')!.textContent).toBe('calculando…');
    expect(beta.querySelector('[data-total-saidas]')!.textContent).toMatch(/0,00/);                  // saídas não dependem do resumo
    // aba BETA também abre: a linha do saldo final mostra calculando…
    fireEvent.click(screen.getByRole('tab', { name: /^BETA/ }));
    const apuracao = await screen.findByRole('region', { name: 'Apuração BETA' });
    expect((within(apuracao).getByLabelText('Saldo final informado de ITAU 3333-3') as HTMLInputElement).value).toBe(''); // sem informado: só o campo
    expect(apuracao.querySelector('[data-conta="ITAU 3333-3"] [data-calculado]')!.textContent).toBe('calculando…');
    expect((within(apuracao).getByRole('button', { name: 'Confirmar saldo conciliado de ITAU 3333-3' }) as HTMLButtonElement).disabled).toBe(true);
    // o resumo chega: tudo se completa
    liberar();
    await waitFor(() => expect(apuracao.querySelector('[data-conta="ITAU 3333-3"] [data-calculado]')!.textContent).toBe('R$\u00a050,00'));
    expect(apuracao.querySelector('[data-resultado-mes]')!.textContent).toMatch(/50,00/);
    expect(apuracao.querySelector('[data-calculando]')).toBeNull();
  });
});

describe('Apuração de Saldos · aba da empresa', () => {
  it('entradas e saídas com a lista ao clicar; em aberto e pagas no mês fora; contas fora da apuração não aparecem', async () => {
    render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: /^ALFA/ }));
    const painel = await screen.findByRole('tabpanel', { name: 'Apuração ALFA' });
    // Texto explicativo: no ícone de informação ao lado do título (popover).
    fireEvent.click(within(painel).getByRole('button', { name: 'Como a apuração é calculada' }));
    const nota = await waitFor(() => { const n = document.querySelector('[data-nota-competencia]'); expect(n).toBeTruthy(); return n!; });
    expect(nota.textContent).toMatch(/Resultado do mês.*Total entradas − Total saídas.*Entradas.*saldo final das contas bancárias.*caixa Dinheiro.*Saídas/s);
    expect(nota.textContent).not.toContain('Saldo em contas e caixa');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(within(painel).getByRole('alert').querySelector('[data-pendencia-conta="BB 1111-1"]')!.textContent).toBe('BB 1111-1: 04/11/2026 (1) · extrato importado até 06/11/2026');
    const apuracao = within(painel).getByRole('region', { name: 'Apuração ALFA' });
    await waitFor(() => expect((within(apuracao).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement).value).toBe('1.690,00'));
    expect(apuracao.querySelector('[data-linha="saldo:2"]')).toBeNull();                      // Indique e Ganhe: fora
    // ENTRADAS: saldo final da conta, Dinheiro, retorno e outras receitas, nesta ordem; total = soma
    const entradas = within(apuracao).getByRole('table', { name: 'ENTRADAS ALFA' });
    expect([...entradas.querySelectorAll('tr[data-grupo]')].map(tr => tr.getAttribute('data-grupo'))).toEqual(['saldo_final', 'caixa', 'retorno', 'receitas_mes_seguinte']);
    expect(entradas.querySelector('[data-total="entrada"]')!.textContent).toMatch(/2\.740,00/);   // 1690 + 0 + 900 + 150
    // "Saldo em contas e caixa" saiu do cabeçalho (o saldo final das contas e o Dinheiro continuam nas ENTRADAS)
    expect(apuracao.querySelector('[data-saldo-mes]')).toBeNull();
    expect(apuracao.textContent).not.toContain('Saldo em contas e caixa');
    // Resultado do mês em destaque no cabeçalho e no rodapé = Total entradas − Total saídas
    const num = (t: string | null | undefined) => Number(String(t ?? '').replace(/[^\d,-]/g, '').replace(',', '.'));
    const totalE = num(apuracao.querySelector('[data-total="entrada"]')!.textContent);
    const totalS = num(apuracao.querySelector('[data-total="saida"]')!.textContent);
    const saldoES = Math.round((totalE - totalS) * 100) / 100;
    expect(num(apuracao.querySelector('[data-resultado-mes]')!.textContent)).toBe(saldoES);
    expect(num(apuracao.querySelector('[data-resultado-mes-rodape]')!.textContent)).toBe(saldoES);
    expect(apuracao.textContent).toContain('Resultado do mês:');
    const cor = apuracao.querySelector('[data-resultado-mes]')!.className.includes('text-red-600');
    expect(cor).toBe(saldoES < 0);
    expect(apuracao.querySelector('[data-explica-saldo-mes]')).toBeNull();
    // Retorno e receita de competência 11 pagos em dezembro: total e lista
    fireEvent.click(apuracao.querySelector('[data-abrir-grupo="retorno"]') as HTMLButtonElement);
    expect(linhasDaLista(within(apuracao).getByRole('table', { name: /^Lançamentos: Retorno/ }))).toEqual([['01/12/2026', 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL', 'R$ 900,00']]);
    fireEvent.click(apuracao.querySelector('[data-abrir-grupo="receitas_mes_seguinte"]') as HTMLButtonElement);
    expect(linhasDaLista(within(apuracao).getByRole('table', { name: 'Lançamentos: Receitas de competência do mês pagas no mês seguinte' }))).toEqual([['03/12/2026', 'Cartão de novembro', 'R$ 150,00']]);
    // Despesas pagas em dezembro
    const grupo = apuracao.querySelector('[data-abrir-grupo="pagas_mes_seguinte"]') as HTMLButtonElement;
    expect(grupo.querySelector('[data-total-grupo]')!.textContent).toMatch(/460,00/);
    fireEvent.click(grupo);
    expect(linhasDaLista(within(apuracao).getByRole('table', { name: 'Lançamentos: Saídas de competência do mês pagas no mês seguinte' })))
      .toEqual([['02/12/2026', 'Internet de novembro', 'R$ 60,00'], ['05/12/2026', 'Aluguel de novembro', 'R$ 400,00']]);
    expect(apuracao.querySelector('[data-abrir-grupo="despesas_em_aberto"]')).toBeNull();
    expect(apuracao.querySelector('[data-grupo="despesas_em_aberto"]')).toBeNull();
    expect(apuracao.textContent).not.toMatch(/Despesas em aberto/);
    expect(apuracao.textContent).not.toMatch(/ISS de novembro|Pago no próprio mês/);
    expect(within(painel).getByRole('region', { name: 'Apuração GRUPO (fichas dos sócios)' })).toBeTruthy();
    expect(within(painel).getByRole('button', { name: /Fechar mês/ })).toBeTruthy();
    expect(within(painel).getByRole('button', { name: /Exportar \.xlsx/ })).toBeTruthy();
  });

  it('calculado = "Acum." do último dia no Calendário, mesmo com lançamento não conciliado (aviso aparece, número não muda)', async () => {
    useStore.setState({ bancoSelecionado: '1', filialSelecionada: 'Todas', empresaSelecionada: 'Todas', dataReferencia: 'pagamento' } as any);
    const cal = render(<CalendarioConciliacao />);
    await waitFor(() => expect([...document.querySelectorAll('div')].some(d => d.children.length === 0 && d.textContent === 'Acum.: R$\u00a01.685,00')).toBe(true));
    const dia30 = [...document.querySelectorAll('span')].find(x => x.textContent === '30' && x.className.includes('font-semibold'))!;
    fireEvent.click(dia30.closest('.cursor-pointer')!);
    const linhaAcumulado = await waitFor(() => { const l = [...document.querySelectorAll('div')].find(d => d.children.length === 2 && d.children[0].textContent === 'Acumulado'); expect(l).toBeTruthy(); return l!; });
    const acum = linhaAcumulado.children[1].textContent!;
    expect(acum).toBe('R$\u00a01.685,00');
    cal.unmount();
    render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: /^ALFA/ }));
    const apuracao = await screen.findByRole('region', { name: 'Apuração ALFA' });
    await waitFor(() => expect(apuracao.querySelector('[data-conta="BB 1111-1"] [data-calculado]')!.textContent).toBe(acum));
    expect(apuracao.querySelector('[data-conta="BB 1111-1"] [data-pendencia-saldo]')).toBeTruthy();       // aviso aparece
    const confirmar = within(apuracao).getByRole('button', { name: 'Confirmar saldo conciliado de BB 1111-1' });
    expect(confirmar.getAttribute('data-confirmado')).toBe('nao');                                       // informado 1690 ≠ Acum. 1685: cinza
    expect(confirmar.className).toContain('text-muted-foreground');
    fireEvent.click(confirmar);
    expect((within(apuracao).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement).value).toBe('1.685,00'); // copia o Acum. (campo em reais)
    expect(confirmar.getAttribute('data-confirmado')).toBe('sim');                                       // confirmado: verde
    expect(confirmar.className).toContain('text-green-600');
  });

  it('saldo final: informado gravado com "alterado por"; calculado ao lado; aviso de pendência na conta', async () => {
    render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: /^ALFA/ }));
    const saldos = await screen.findByRole('region', { name: 'Apuração ALFA' });
    await waitFor(() => expect(saldos.querySelector('[data-conta="BB 1111-1"] [data-calculado]')!.textContent).toBe('R$ 1.685,00'));
    expect((within(saldos).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement).value).toBe('1.690,00');
    expect(saldos.querySelector('[data-diferenca-conta="BB 1111-1"] [data-diferenca]')!.textContent).toMatch(/R\$\s*5,00/); // informado 1690 − calculado 1685 = +5
    expect(saldos.querySelector('[data-conta="BB 1111-1"] [data-alterado-por]')!.textContent).toMatch(/^alterado por usuário u-bia em 30\/11\/2026/);
    // "Alterado por": ícone de histórico com o texto completo no tooltip; sem o valor repetido acima do campo.
    expect(saldos.querySelector('[data-conta="BB 1111-1"] [data-alterado-por]')!.getAttribute('title')).toMatch(/^alterado por usuário u-bia em 30\/11\/2026/);
    expect(saldos.querySelector('[data-valor-usado]')).toBeNull();
    expect((within(saldos).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement).className).toMatch(/h-7.*w-\[110px\]/);
    expect(saldos.querySelector('[data-conta="BB 1111-1"] [data-pendencia-saldo]')!.textContent).toBe('conta com pendência de conciliação');
    expect(saldos.querySelector('[data-conta="Indique e Ganhe"]')).toBeNull();
  });

  it('exemplo na tela: retorno de 03/11 com competência 10/2026 aparece na aba de outubro, não na de novembro (05/11 e 06/11, competência 11, ficam em novembro: no saldo)', async () => {
    const ret = (data: string, competencia: string, valor: number) => mov({ origem: 'extrato', item: 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL', classificacao: 'RECEITAS', planoContas: 'Retorno', valor, competencia, dataPagamento: data, dataLancamento: data });
    sb.competencia = [ret('2026-11-03', '2026-10', 900), ret('2026-11-05', '2026-11', 50), ret('2026-11-06', '2026-11', 60)];
    sb.pagamento = [];
    useStore.setState({ mesAno: '2026-10' } as any);
    const { unmount } = render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: /^ALFA/ }));
    const outubro = await screen.findByRole('region', { name: 'Apuração ALFA' });
    fireEvent.click(outubro.querySelector('[data-abrir-grupo="retorno"]') as HTMLButtonElement);
    expect(linhasDaLista(within(outubro).getByRole('table', { name: /^Lançamentos: Retorno/ }))).toEqual([['03/11/2026', 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL', 'R$ 900,00']]);
    unmount();
    useStore.setState({ mesAno: '2026-11' } as any);
    render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: /^ALFA/ }));
    const novembro = await screen.findByRole('region', { name: 'Apuração ALFA' });
    expect(novembro.querySelector('[data-abrir-grupo="retorno"]')).toBeNull();
    expect(novembro.textContent).not.toContain('LIQUIDACAO');
  });

  it('exemplo na tela: despesa de competência de outubro paga em janeiro aparece na aba de outubro, com a data de janeiro; não na de novembro', async () => {
    sb.competencia = [mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Energia de outubro', valor: 250, competencia: '2026-10', dataPagamento: '2027-01-12' })];
    sb.pagamento = [];
    useStore.setState({ mesAno: '2026-10' } as any);
    const { unmount } = render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: /^ALFA/ }));
    const outubro = await screen.findByRole('region', { name: 'Apuração ALFA' });
    fireEvent.click(outubro.querySelector('[data-abrir-grupo="pagas_mes_seguinte"]') as HTMLButtonElement);
    expect(linhasDaLista(within(outubro).getByRole('table', { name: 'Lançamentos: Saídas de competência do mês pagas no mês seguinte' }))).toEqual([['12/01/2027', 'Energia de outubro', 'R$ 250,00']]);
    unmount();
    useStore.setState({ mesAno: '2026-11' } as any);
    render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: /^ALFA/ }));
    const novembro = await screen.findByRole('region', { name: 'Apuração ALFA' });
    expect(novembro.querySelector('[data-abrir-grupo="pagas_mes_seguinte"]')).toBeNull();
    expect(novembro.textContent).not.toContain('Energia de outubro');
  });
});
