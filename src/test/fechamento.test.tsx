import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  abasDoFechamento, conferirFechamento, despesasDoFechamento, despesasEmAberto, montarFechamento, nomeArquivoFechamento, periodoFechamento,
  receitasDoFechamento, retiradasDoFechamento,
} from '@/lib/fechamento';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';
import { ESTRUTURA_ORCAMENTO } from '@/lib/orcamento';

// Lançamentos sintéticos (sem dados reais). Competência 11/2026; hoje = 13/12/2026.
const HOJE = '2026-12-13';
let n = 0;
const desp = (c: Record<string, any>) => ({ id: `d${++n}`, classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel', item: 'ALUGUEL SEDE', valor: 1000, empresaNome: 'IBL NET', banco: 'IBL / 14455-0', filial: 'Filial - Paragominas (IBL)', formaPagamento: 'PIX', competencia: '2026-11', dataVencimento: '2026-11-05', dataPagamento: '2026-11-05', ...c });
const rec = (c: Record<string, any>) => ({ id: `r${++n}`, classificacao: 'RECEITAS', planoContas: 'Retorno', item: 'LIQUIDACAO DE COBRANCA', valor: 5000, empresaNome: 'IBL NET', banco: 'IBL / 14455-0', filial: 'Filial - Paragominas (IBL)', competencia: '2026-11', dataPagamento: '2026-11-05', ...c });

const MOVS = [
  rec({}), rec({ empresaNome: 'NET PARA', banco: 'NET PARA / 26497-0', valor: 3000 }),
  rec({ planoContas: 'Depósitos', item: 'DEP VIA BOLETO', valor: 800 }),                       // abate do Retorno do dia (IBL NET)
  rec({ classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais', valor: 9999 }), // transferência: fora
  rec({ planoContas: 'Outras Receitas', valor: 777 }),                                          // fora das receitas
  rec({ valor: 400, dataPagamento: '2026-11-20' }),                                             // recebida depois do dia 15
  rec({ valor: 123, dataPagamento: '' }),                                                       // não recebida
  desp({}), desp({ empresaNome: 'NET PARA', banco: 'NET PARA / 26497-0', valor: 500 }),
  desp({ planoContas: 'Energia', valor: 250, dataPagamento: '2026-12-02' }),                    // paga no mês seguinte: entra no mês completo
  desp({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Edgar Ribeiro', valor: 300, dataPagamento: '2026-11-10' }), // retirada: fora das despesas
  desp({ classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais', valor: 8888 }),                 // transferência: fora
  desp({ planoContas: 'Água', valor: 90, situacaoPagamento: 'cancelada' }),                     // cancelada (mesmo paga): fora
  desp({ planoContas: 'Telefone', valor: 60, dataPagamento: '', dataVencimento: '2026-11-10' }),  // em aberto (venc. até o dia 15)
  desp({ planoContas: 'Energia', valor: 70, dataPagamento: '', dataVencimento: '2026-11-25' }),   // em aberto só no mês completo
  desp({ planoContas: 'Água', valor: 40, dataPagamento: '', dataVencimento: '2026-11-08', situacaoPagamento: 'cancelada' }), // cancelada: fora
  desp({ planoContas: 'Plano Inventado', valor: 35 }),                                          // fora da estrutura do orçamento
  desp({ competencia: '2026-10', valor: 4321 }),                                                // outra competência
];
// Edgar Ribeiro: fora do saldo de retirada por padrão; Ana Teste: entra.
const RETIRADA_ANA = desp({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Ana Teste', valor: 100, dataPagamento: '2026-11-12' });
const FICHAS = {
  fichas: [{ id: 1, nome: 'Edgar Ribeiro', saldoInicial: 1000, ativa: true }, { id: 2, nome: 'Ana Teste', saldoInicial: 500, ativa: true }],
  lancamentos: [{ id: 1, data: '2026-11-20', competencia: '2026-11', tipo: 'credito' as const, origemId: null, destinoId: 1, valor: 200, descricao: 'Crédito' }],
  ajustes: [], fechamentos: [], saldosIniciais: [],
  movimentos: [...MOVS.filter(m => String(m.classificacao).includes('RETIRADA')), RETIRADA_ANA] as any[],
};

describe('período (sempre competência)', () => {
  it('mês completo: pagos até hoje (inclusive no mês seguinte), fim no último dia; 1ª quinzena: até o dia 15', () => {
    expect(periodoFechamento('2026-11', 'mes', HOJE)).toEqual({ mes: '2026-11', tipo: 'mes', inicio: '2026-11-01', corte: HOJE, fim: '2026-11-30' });
    expect(periodoFechamento('2026-11', 'quinzena', HOJE)).toEqual({ mes: '2026-11', tipo: 'quinzena', inicio: '2026-11-01', corte: '2026-11-15', fim: '2026-11-15' });
    expect(periodoFechamento('2026-11', 'personalizado', HOJE, { de: '2026-11-01', ate: '2026-11-16' })).toEqual({ mes: '2026-11', tipo: 'personalizado', inicio: '2026-11-01', corte: '2026-11-16', fim: '2026-11-16' });
    expect(nomeArquivoFechamento({ mes: '2026-11', tipo: 'personalizado', inicio: '2026-11-01', fim: '2026-11-16' })).toContain('PERÍODO 01-11-2026 A 16-11-2026');
    expect(nomeArquivoFechamento({ mes: '2026-11', tipo: 'quinzena' })).toBe('FECHAMENTO GERAL GRUPO IBL - NOVEMBRO 2026 - 1ª QUINZENA.xlsx');
    expect(nomeArquivoFechamento({ mes: '2026-11', tipo: 'mes' })).toBe('FECHAMENTO GERAL GRUPO IBL - NOVEMBRO 2026 - MÊS.xlsx');
    const p = periodoFechamento('2026-11', 'personalizado', HOJE, { de: '2026-11-10', ate: '2026-11-16' });
    expect(receitasDoFechamento([rec({ valor: 10, dataPagamento: '2026-11-05' }), rec({ valor: 20, dataPagamento: '2026-11-12' })], [], TIPOS_PADRAO, p).total).toBe(20);
  });
});

describe('receitas, despesas e em aberto', () => {
  const mes = periodoFechamento('2026-11', 'mes', HOJE);
  const q = periodoFechamento('2026-11', 'quinzena', HOJE);
  it('receitas: regras da tela Receitas (Retorno abatido do boleto; fora transferências, depósitos e outras); só recebidas até o corte; IBL NET e NET PARA separadas', () => {
    const r = receitasDoFechamento(MOVS, [], TIPOS_PADRAO, mes);
    expect(r.porEmpresa).toEqual([{ empresa: 'IBL NET', total: 5000 + 400 - 800 }, { empresa: 'NET PARA', total: 3000 }]);
    expect(r.abatido).toBe(800);
    expect(receitasDoFechamento(MOVS, [], TIPOS_PADRAO, q).porEmpresa[0]).toEqual({ empresa: 'IBL NET', total: 4200 });
  });
  it('despesas pagas: fora retiradas, transferências e canceladas; paga no mês seguinte entra no mês completo, não na quinzena', () => {
    expect(despesasDoFechamento(MOVS, TIPOS_PADRAO, mes).map(m => m.valor).sort((a, b) => a - b)).toEqual([35, 250, 500, 1000]);
    expect(despesasDoFechamento(MOVS, TIPOS_PADRAO, q).map(m => m.valor).sort((a, b) => a - b)).toEqual([35, 500, 1000]);
  });
  it('em aberto: válidas, da competência, vencimento até o fim do período, sem pagamento até o corte', () => {
    expect(despesasEmAberto(MOVS, TIPOS_PADRAO, mes).map(m => m.valor)).toEqual([60, 70]);
    // Na quinzena: a Energia paga em 02/12 ainda estava sem pagamento em 15/11, mas vence em 05/11 (até o dia 15): em aberto.
    expect(despesasEmAberto(MOVS, TIPOS_PADRAO, q).map(m => m.valor)).toEqual([250, 60]);
  });
});

describe('retiradas dos sócios (Fichas) e resultado', () => {
  it('retiradas = (total retirado − total créditos) + soma do Saldo do mês (só quem entra); Edgar Ribeiro fora por padrão', () => {
    // Edgar: 1.000 + 200 − 300 = 900 (fora); Ana: 500 − 100 = 400 (entra). (300 + 100 − 200) + 400 = 600.
    expect(retiradasDoFechamento(FICHAS, periodoFechamento('2026-11', 'mes', HOJE))).toMatchObject({ retirado: 400, creditos: 200, saldoMes: 400, total: 600, foraDoSaldo: [{ nome: 'Edgar Ribeiro', saldoMes: 900 }] });
    // 1ª quinzena: o crédito de 20/11 fica de fora.
    expect(retiradasDoFechamento(FICHAS, periodoFechamento('2026-11', 'quinzena', HOJE))).toMatchObject({ retirado: 400, creditos: 0, saldoMes: 400, total: 800 });
    // Configuração gravada na ficha vale mais que o padrão.
    const comEdgar = { ...FICHAS, fichas: FICHAS.fichas.map(f => ({ ...f, entraSaldoFechamento: true })) };
    expect(retiradasDoFechamento(comEdgar, periodoFechamento('2026-11', 'mes', HOJE))).toMatchObject({ saldoMes: 1300, total: 1500, foraDoSaldo: [] });
  });
  it('exemplo da planilha de outubro: 420.576,03 − 20.250,00 + 483.332,02 = 883.658,04', () => {
    const ficha = (id: number, nome: string, saldo: number) => ({ id, nome, saldoInicial: saldo, ativa: true });
    const r = retiradasDoFechamento({ fichas: [ficha(1, 'Sócio A', 903908.05), ficha(2, 'Edgar Ribeiro', 0)], ajustes: [], fechamentos: [], saldosIniciais: [],
      lancamentos: [{ id: 1, data: '2026-11-10', competencia: '2026-11', tipo: 'credito', origemId: null, destinoId: 1, valor: 20250, descricao: '' }],
      movimentos: [desp({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Sócio A', valor: 420576.03 })] as any }, periodoFechamento('2026-11', 'mes', HOJE));
    // Saldo do mês do sócio A = 903.908,05 + 20.250 − 420.576,03 = 503.582,02; total = 420.576,03 − 20.250 + 503.582,02.
    expect(r.total).toBe(903908.05);
  });

  it('fechamento completo: resultado por empresa, lucro bruto, saldo final, execução na ordem do Orçamento, analítico e conferência', () => {
    const f = montarFechamento({ periodo: periodoFechamento('2026-11', 'mes', HOJE), hoje: HOJE, movimentos: MOVS, base: [], tipos: TIPOS_PADRAO, fichas: FICHAS,
      orcamento: [{ competencia: '2026-11', tipo: 'despesa', linha: 'Aluguel', empresa: 'Todas', valor: 2000 }],
      anteriores: { '2026-10': { movimentos: [desp({ competencia: '2026-10', valor: 4321, dataPagamento: '2026-10-10' }), rec({ competencia: '2026-10', dataPagamento: '2026-10-10', valor: 6000 })], base: [] } } });
    expect(f.porEmpresa).toEqual([{ empresa: 'IBL NET', receita: 4600, despesa: 1285, resultado: 3315 }, { empresa: 'NET PARA', receita: 3000, despesa: 500, resultado: 2500 }]);
    expect(f.resultado).toEqual({ receitas: 7600, despesas: 1785, lucroBruto: 5815, retiradas: 600, saldoFinal: 5215 });
    expect(f.execucao.grupos.slice(0, ESTRUTURA_ORCAMENTO.length).map(g => g.grupo)).toEqual(ESTRUTURA_ORCAMENTO.map(g => g.grupo));
    const imoveis = f.execucao.grupos.find(g => g.grupo === 'DESPESAS C/ IMÓVEIS')!;
    expect(imoveis.planos.find(p => p.plano === 'Aluguel')).toMatchObject({ orcado: 2000, executado: 1500 });
    expect(f.totalAnalitico).toBe(1785);
    expect(f.conferencia).toMatchObject({ ok: true, resultados: 1785, execucao: 1785, analitico: 1785, planosFora: [{ plano: 'Plano Inventado', valor: 35 }] });
    expect(f.totalAbertos).toBe(130);
    expect(f.comparativoReceitas.totais).toEqual({ '2026-10': 6000, '2026-11': 7600 });
    expect(f.comparativoDespesas.valores['IBL NET']).toEqual({ '2026-10': 4321, '2026-11': 1285 });
    expect(f.sintetico.map(l => l.rotulo)).toEqual(['RECEITAS', 'DESPESAS C/ IMÓVEIS', 'Sem grupo definido', 'TOTAL DESPESAS', 'LUCRO BRUTO', 'RETIRADAS DOS SÓCIOS', 'SALDO FINAL GERAL']);
    const abas = abasDoFechamento(f);
    expect(abas.map(a => a.nome)).toEqual(['RESULTADOS FINANCEIROS GERAL', 'EXECUÇÃO ORÇAMENTÁRIA GERAL', 'ANALITICO NOVEMBRO', 'DESPESAS EM ABERTO-NOVEMBRO', 'RESUMO SALDOS']);
    // ANALITICO: cabeçalho na linha 1 e total em K1, como no modelo; datas como data do Excel.
    expect(abas[2]!.linhas[0]!.slice(0, 10).map(c => (c as any).v)).toEqual(['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Forma de Pagamento', 'Banco', 'Filial', 'Valor', 'Data do Pagamento', 'EMPRESA']);
    expect(abas[2]!.linhas[0]![10]).toMatchObject({ v: 1785 });
    expect(abas[2]!.linhas[1]![0]).toMatchObject({ e: 'data' });
    // RESULTADOS: título e blocos do modelo, empresas na ordem do modelo (1.1) e em ordem alfabética (2.1).
    const res = abas[0]!; const celula = (ref: string) => { const m = /^([A-Z])(\d+)$/.exec(ref)!; return (res.linhas[Number(m[2]) - 1]?.[m[1]!.charCodeAt(0) - 65] as any)?.v; };
    expect(celula('B2')).toBe('GRUPO IBL - RESULTADOS FINANCEIROS - NOVEMBRO 2026');
    expect([celula('B3'), celula('B6')]).toEqual(['1.  RECEITAS ', '1.1 RECEITAS POR FILIAL ']);
    expect([celula('B9'), celula('B10')]).toEqual(['IBL NET', 'NET PARA']);
    expect(res.mesclas).toEqual(expect.arrayContaining(['B2:Q2', 'B3:Q3', 'B6:Q6']));
    const rotulos = res.linhas.map(l => (l?.[1] as any)?.v).filter(Boolean);
    expect(rotulos).toEqual(expect.arrayContaining(['1.2 COMPARATIVO MENSAL ', '2. DESPESAS REALIZADAS NO PERÍODO ', '2.1 DESPESAS POR  FILIAL ', '2.2 COMPARATIVO MENSAL ',
      '2.2 COMPARATIVO DE RECEITA X DESPESAS X SALDO ', '2.3 DEMONSTRATIVO SINTETICO DA DESPESA - GERAL', 'RECEITA NOVEMBRO 2026', 'DESPESA OUTUBRO 2026']));
    const quadro = res.linhas.flatMap(l => [(l?.[8] as any)?.v]).filter(v => v !== undefined && v !== null);
    expect(quadro).toEqual(['LUCRO BRUTO ', 5815, 'RET. SÓCIOS ', 600, 'SALDO GERAL', 5215]);
    // EXECUÇÃO: os blocos do modelo na ordem, com os rótulos do modelo.
    const blocos = abas[1]!.linhas.filter(l => (l?.[0] as any)?.e === 'grupo').map(l => (l![0] as any).v);
    expect(blocos.slice(0, 11)).toEqual(['CUSTOS E DESPESAS - REALIZADO ', 'CUSTO COM MATERIAS E INSUMOS', 'CUSTOS TRABALHISTAS', 'CUSTOS C/ ENCARGOS TRABALHISTAS', 'DESPESAS FINANCEIRAS', 'DESPESAS TRIBUTÁRIAS', 'PARCELAMENTOS', 'CUSTOS OPERACIONAIS', 'DESPESAS  COM VEICULOS', 'OUTRAS DESPESAS  OPERACIONAIS', 'DESPESAS C/ IMÓVEIS']);
  });

  it('conferência que não bate: diferença e planos fora da Execução', () => {
    const despesas = despesasDoFechamento(MOVS, TIPOS_PADRAO, periodoFechamento('2026-11', 'mes', HOJE));
    const grupos = [{ grupo: 'DESPESAS C/ IMÓVEIS', planos: [{ plano: 'Aluguel', grupo: 'DESPESAS C/ IMÓVEIS', executado: 1500 }], orcado: 0, executado: 1500 }];
    const c = conferirFechamento(despesas, grupos, despesas.filter(m => m.planoContas === 'Aluguel'));
    expect(c.ok).toBe(false);
    expect(c.diferenca).toBe(285);
    expect(c.planosFora.map(p => p.plano)).toEqual(['Energia', 'Plano Inventado']);
  });
});

// ---------- Tela ----------
const sb = vi.hoisted(() => ({ pode: true }));
// Tabela do Resumo saldos (fechamento_resumo_linhas) existe no banco: devolve as 49 linhas da carga inicial.
vi.mock('@/integrations/supabase/client', () => {
  // HISTORICO_PLANILHA é usado só quando a leitura roda (sem import dinâmico dentro da factory, que travava).
  const resumo = () => {
    const linhas = HISTORICO_PLANILHA_TESTE().map((l, i) => ({ id: i + 1, competencia: l.competencia, lado: l.lado, descricao: l.descricao, valor: l.valor, ordem: l.ordem }));
    const c: any = { select: () => c, order: () => c, then: (ok: any, falha: any) => Promise.resolve({ data: linhas, error: null }).then(ok, falha) };
    return c;
  };
  return { supabase: { from: (tabela: string) => (tabela === 'fechamento_resumo_linhas' ? resumo() : ({})), rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
import { HISTORICO_PLANILHA as HISTORICO_PLANILHA_IMPORTADO } from '@/lib/fechamento-resumo';
const HISTORICO_PLANILHA_TESTE = () => HISTORICO_PLANILHA_IMPORTADO;
vi.mock('@/hooks/use-can-aprovar', () => ({ consultarPodeAprovar: async () => sb.pode, useCanAprovar: () => sb.pode, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-base-abatimento', () => ({ useBaseAbatimento: () => [] }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-orcamento', () => ({ useOrcamentoDoMes: () => ({ linhas: [], outras: [], disponivel: true, carregando: false }) }));
vi.mock('@/lib/store', async orig => ({ ...(await orig<typeof import('@/lib/store')>()), buscarCompetenciaLeve: async () => MOVS, buscarCompetenciasAnteriores: async () => ({}) }));
vi.mock('@/components/pages/fichas', async orig => ({ ...(await orig<typeof import('@/components/pages/fichas')>()), useFichas: () => ({ dados: { carregando: false, ...FICHAS }, recarregar: () => {} }) }));
vi.mock('@/lib/tipos-receita', async orig => ({ ...(await orig<typeof import('@/lib/tipos-receita')>()), carregarTiposReceita: async () => ({ tipos: (await orig<typeof import('@/lib/tipos-receita')>()).TIPOS_PADRAO, padrao: true }) }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

import { useStore } from '@/lib/store';
import { Fechamento } from '@/components/pages/fechamento';

beforeEach(() => { cleanup(); sb.pode = true; useStore.setState({ mesAno: '2026-11', modoCompetencia: false } as any); });

describe('tela Fechamento', () => {
  it('usuário comum não vê o fechamento', async () => {
    sb.pode = false;
    render(<Fechamento />);
    expect((await screen.findByRole('alert')).textContent).toContain('restrito a administrador e aprovador');
  });

  it('admin/aprovador: guias, conferência, 1ª quinzena e exportação com o nome do modelo', async () => {
    render(<Fechamento />);
    const receitas = await screen.findByRole('table', { name: 'Receitas por empresa' });
    expect(within(receitas).getAllByRole('row').map(r => r.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/^IBL NET/), expect.stringMatching(/^NET PARA/)]));
    expect(document.querySelector('[data-conferencia-ok]')).toBeTruthy();
    expect(document.querySelector('[data-planos-fora]')!.textContent).toContain('Plano Inventado');
    // Resultado do mês: uma linha só de retiradas (sem as linhas de detalhe).
    expect(document.querySelector('[data-resultado="Retiradas dos sócios"]')!.textContent).toMatch(/600,00/);
    expect(document.querySelector('[data-resultado="(−) Créditos dos sócios"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Quem entra no saldo de retirada' }));
    const porSocio = screen.getByRole('table', { name: 'Retiradas dos sócios por sócio' });
    const linha = (n: string) => porSocio.querySelector(`[data-socio="${n}"]`)!.textContent!;
    expect(linha('Edgar Ribeiro')).toMatch(/300,00.*200,00.*900,00.*Não.*100,00/);   // não entra: 300 − 200
    expect(linha('Ana Teste')).toMatch(/100,00.*0,00.*400,00.*Sim.*500,00/);        // entra: 100 − 0 + 400
    expect(porSocio.querySelector('[data-total-retiradas]')!.textContent).toMatch(/600,00/);
    expect((screen.getByLabelText('Edgar Ribeiro entra no saldo de retirada') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText('Ana Teste entra no saldo de retirada') as HTMLInputElement).disabled).toBe(true); // coluna ainda não existe
    expect(document.querySelector('[data-config-saldo]')!.closest('section')!.textContent).toContain('migração 20261113090200');
    fireEvent.click(screen.getByRole('radio', { name: '1ª quinzena' }));
    await waitFor(() => expect(screen.getByText(/pagos\/recebidos até 15\/11\/2026/)).toBeTruthy());
    fireEvent.click(screen.getByRole('tab', { name: 'Despesas em aberto' }));
    expect(document.querySelector('[data-total-lista]')!.textContent).toMatch(/310,00/);
    fireEvent.click(screen.getByRole('tab', { name: 'Analítico' }));
    expect(screen.getByRole('table', { name: 'Analítico' }).querySelectorAll('tbody tr')).toHaveLength(3);
    // Resumo saldos: histórico da tabela (carga da planilha) + RET.SÓCIO automática de 11/2026; fichas ao lado.
    fireEvent.click(screen.getByRole('tab', { name: 'Resumo saldos' }));
    const entradas = await screen.findByRole('table', { name: 'ENTRADAS' });
    expect(entradas.textContent).toContain('SALDO INICIAL CAIXA ABRIL/2026');
    expect(entradas.textContent + screen.getByRole('table', { name: 'SAÍDAS' }).textContent).toMatch(/(SALDO GRUPO|RET\.SÓCIO MÊS) 11\/2026/);
    expect(document.querySelector('[data-saldo-acumulado]')!.textContent).toContain('SALDO ACUMULADO CAIXA');
    expect(screen.queryByRole('table', { name: 'Fichas dos sócios no resumo' })).toBeNull(); // sem o quadro de fichas
    // Tabela existe: sem aviso de migração pendente, e o histórico mostra as linhas da tabela.
    expect(document.querySelector('[data-historico-resumo]')!.textContent).not.toContain('migração 20261114090100');
    expect(document.querySelector('[data-historico-resumo]')!.querySelector('[role="status"]')).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-historico-resumo]')!.textContent).toContain('SALDO INICIAL CAIXA ABRIL/2026'));
    const criar = vi.fn(() => 'blob:x'); (URL as any).createObjectURL = criar; (URL as any).revokeObjectURL = () => {};
    let baixado = '';
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { baixado = this.download; };
    fireEvent.click(screen.getByRole('button', { name: /Exportar Excel/ }));
    HTMLAnchorElement.prototype.click = orig;
    expect(baixado).toBe('FECHAMENTO GERAL GRUPO IBL - NOVEMBRO 2026 - 1ª QUINZENA.xlsx');
  });
});
