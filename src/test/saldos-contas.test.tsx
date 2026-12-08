import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';

// Banco simulado: tabelas por nome; movimentos devolve os lançamentos (resumo do mês calculado aqui, sem a função do
// banco); saldo_diario_conta ausente (abertura pelos agregados, como no Calendário).
const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, upserts: [] as any[], erroLeitura: false, erroUpsert: false, competencia: [] as any[], pagamento: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-ana', email: 'ana@x.com' } } }) },
    rpc: async (f: string) => ({ data: null, error: f === 'saldo_diario_conta' ? { code: 'PGRST202', message: 'Could not find the function' } : { code: 'PGRST202', message: 'Could not find the function (sem função no banco simulado)' } }),
    from: (t: string) => {
      let de = 0; let ate = 999;
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: (c: string, v: any) => { q.filtros = { ...(q.filtros ?? {}), [c]: v }; return q; }, in: () => q, gte: () => q, lte: () => q, lt: () => q, or: () => q, not: () => q, is: () => q, filter: () => q, limit: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; },
        maybeSingle: async () => ({ data: null, error: null }),
        // Upsert de verdade na chave (empresa, conta, competencia): salvar de novo atualiza a mesma linha.
        upsert: async (linhas: any, opts: any) => {
          sb.upserts.push({ t, linhas, opts });
          if (sb.erroUpsert) return { error: { message: 'falha de rede' } };
          if (t === 'apuracao_saldos_contas') for (const l of [].concat(linhas)) {
            const lista = sb.tabelas[t] ?? (sb.tabelas[t] = []);
            const i = lista.findIndex((r: any) => r.empresa === (l as any).empresa && r.conta === (l as any).conta && r.competencia === (l as any).competencia);
            if (i >= 0) lista[i] = { ...lista[i], ...(l as any) }; else lista.push({ ...(l as any) });
          }
          return { error: null };
        },
        insert: async () => ({ error: null }),
        then: (ok: any) => Promise.resolve(t === 'apuracao_saldos_contas' && sb.erroLeitura
          ? { data: null, error: { message: 'tempo esgotado' } }
          : { data: (t === 'movimentos' ? sb.pagamento : (sb.tabelas[t] ?? [])).filter((r: any) => !q.filtros?.competencia || r.competencia === q.filtros.competencia).slice(de, ate + 1), error: null, count: 0 }).then(ok),
      };
      return q;
    },
  },
}));
const perfil = vi.hoisted(() => ({ admin: false }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => perfil.admin, useUserEmail: () => 'ana@x.com' })); // analista por padrão
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('@/hooks/use-periodo', async orig => ({ ...(await orig<typeof import('@/hooks/use-periodo')>()),
  useMovimentosDoPeriodo: (criterio: string) => ({ movimentos: criterio === 'competencia' ? sb.competencia : sb.pagamento, carregando: false }) }));

import { diferencaSaldo, lerValorDigitado, saldosPorEmpresa, textoAlteradoPor } from '@/lib/saldos-contas';
import { aberturaDaConta, saldoFinalDaConta } from '@/lib/saldo-final-conta';
import { calendarioDoResumo, resumirMes } from '@/lib/resumo-mes';
import { filtroConta } from '@/lib/calendar-utils';
import { limparCacheSaldoConta } from '@/lib/saldo-conta';
import { useStore } from '@/lib/store';
import { ApuracaoSaldos } from '@/components/pages/apuracao-saldos';

// Dados sintéticos: empresas ALFA e BETA; mês 11/2026.
const mov = (c: Record<string, any>): any => ({ id: Math.random().toString(36), origem: 'manual', status: 'pendente', banco: 'BB 1111-1', empresaNome: 'ALFA', competencia: '2026-11', valor: 0, dataPagamento: '', dataVencimento: '2026-11-10', dataLancamento: '2026-11-10', ...c });
const BANCOS: any[] = [
  { id: 1, nome: 'BB 1111-1', empresaNome: 'ALFA', saldoInicial: 1000, tipo: 'banco' },  // saldo inicial cadastrado em Contas Bancárias
  { id: 2, nome: 'SICREDI 2222-2', empresaNome: 'ALFA', saldoInicial: 200, tipo: 'banco' },
  { id: 3, nome: 'ITAU 3333-3', empresaNome: 'BETA', saldoInicial: 50, tipo: 'banco' },
  { id: 100, nome: 'Dinheiro', tipo: 'caixa', saldoInicial: 0, empresaNome: 'Todas' },
];
// Pagos em novembro (data de pagamento): BB recebe 300 e paga 100; um em aberto (fora do saldo, só pagos).
const PAGAMENTO = [
  mov({ classificacao: 'RECEITAS', planoContas: 'Pix', valor: 300, dataPagamento: '2026-11-05' }),
  mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 100, dataPagamento: '2026-11-20' }),
  mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 70 }),                         // sem data de pagamento: fora
  mov({ classificacao: 'RECEITAS', valor: 999, banco: 'ITAU 3333-3', empresaNome: 'BETA', dataPagamento: '2026-11-07' }),
];
// Agregados do histórico (abertura = tudo pago ANTES do mês): BB recebeu 500 em outubro. As linhas de novembro e
// dezembro não entram na abertura (o mês vem do resumo).
const ag = (dataLancamento: string, valor: number, contaNoSaldo = true) => ({ banco: 'BB 1111-1', empresaNome: 'ALFA', filial: '', dataPagamento: dataLancamento, dataLancamento, conciliado: contaNoSaldo, pago: true, contaNoSaldo, valor, valorSaldo: valor, quantidade: 1 });
const AGREGADOS = [ag('2026-10-15', 500), ag('2026-11-05', 300), ag('2026-11-20', -100), ag('2026-11-25', 999, false), ag('2026-12-02', 50)];
// Esperado ("Acum." do dia 30 no Calendário): 1000 + 500 + 300 − 100 = 1700; SICREDI: 200; ITAU: 50 + 999 = 1049.
const gravado = (conta: string, competencia: string, c: Record<string, any> = {}) => ({ empresa: 'ALFA', conta, competencia, saldoInformado: null, observacao: '', alteradoPor: null, alteradoEm: null, ...c });

describe('saldo final da conta = "Acum." do último dia no Calendário (sem saldo inicial do mês)', () => {
  const resumo = resumirMes(PAGAMENTO, '2026-11', 'pagamento', 'pagamento');
  it('abertura: saldo inicial cadastrado + tudo pago antes do mês (agregados); com a função do banco, a abertura dela', () => {
    expect(aberturaDaConta(BANCOS[0], '2026-11', 'ALFA', null, AGREGADOS as any)).toBe(1500);
    expect(aberturaDaConta(BANCOS[0], '2026-11', 'ALFA', { dias: [], saldoAbertura: 1234.5 }, AGREGADOS as any)).toBe(1234.5);
  });
  it('saldo final = acumulado do último dia, igual ao calendarioDoResumo do Calendário (conta escolhida, só pagos)', () => {
    const final = saldoFinalDaConta(BANCOS[0], '2026-11', 'ALFA', resumo, 1500);
    const calendario = calendarioDoResumo(resumo, 2026, 11, { filtro: filtroConta('BB 1111-1', 'Todas', 'Todas'), saldoAbertura: 1500, soPagos: true });
    expect(final).toBe(1700);
    expect(final).toBe(calendario.at(-1)!.saldoAcumulado);
    expect(calendario.at(-1)!.data).toBe('2026-11-30');
  });
  it('diferença só quando informado ≠ calculado; leitura do valor digitado', () => {
    expect(diferencaSaldo(100, null)).toBeNull();
    expect(diferencaSaldo(100, 100)).toBeNull();
    expect(diferencaSaldo(100, 90)).toBe(-10);
    expect(lerValorDigitado('1.234,56')).toBe(1234.56);
    expect(lerValorDigitado('')).toBeNull();
  });
  it('por empresa: calculado de cada conta (null enquanto carrega), informado, diferença, caixa Dinheiro e alterado por', () => {
    const finais: Record<string, number | null> = { 'BB 1111-1': 1700, 'SICREDI 2222-2': null };
    const r = saldosPorEmpresa({
      empresas: ['ALFA'], bancos: BANCOS, mes: '2026-11', saldoFinalDe: c => finais[c.nome] ?? null,
      informados: [gravado('BB 1111-1', '2026-11', { saldoInformado: 1690, observacao: 'tarifa', alteradoPor: 'u-ana', alteradoEm: '2026-11-30T15:00:00Z' }), gravado('Dinheiro', '2026-11', { saldoInformado: 40 })],
    })[0];
    expect(r.contas.map(c => [c.conta, c.calculado, c.informado, c.diferenca, c.alteradoPor])).toEqual([['BB 1111-1', 1700, 1690, -10, 'u-ana'], ['SICREDI 2222-2', null, null, null, null]]);
    expect(r.caixas).toEqual([{ contaId: 100, conta: 'Dinheiro', valor: 40, alteradoPor: null, alteradoEm: null }]);
    expect([r.totalCalculado, r.totalInformado]).toEqual([1700 + 40, 1690 + 40]);
  });
  it('"alterado por <nome> em <data>": você / nome (administrador) / início do id; sem data, nada', () => {
    const em = '2026-11-30T15:00:00Z';
    const quando = new Date(em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    expect(textoAlteradoPor('u-ana', em, { usuarioAtual: 'u-ana' })).toBe(`alterado por você em ${quando}`);
    expect(textoAlteradoPor('u-bia', em, { usuarioAtual: 'u-ana', nomes: { 'u-bia': 'Bia Souza' } })).toBe(`alterado por Bia Souza em ${quando}`);
    expect(textoAlteradoPor('0123456789abcdef', em)).toBe(`alterado por usuário 01234567 em ${quando}`);
    expect(textoAlteradoPor('u-ana', null)).toBeNull();
  });
});

const abrirAba = async (empresa: string) => {
  fireEvent.click(await screen.findByRole('tab', { name: empresa }));
  return screen.findByRole('region', { name: `Apuração ${empresa}` });
};
// Espera o saldo calculado (resumo do mês + abertura) aparecer.
const carregado = () => waitFor(() => expect(document.querySelector('[data-conta="BB 1111-1"] [data-calculado]')!.textContent).toContain('1.700,00'), { timeout: 3000 });

describe('tela Apuração de Saldos · saldo final por conta (aba da empresa)', () => {
  beforeEach(() => {
    cleanup(); limparCacheSaldoConta(); sb.upserts = []; sb.erroLeitura = false; sb.erroUpsert = false; sb.competencia = []; sb.pagamento = PAGAMENTO; perfil.admin = false;
    sb.tabelas = { fichas_socios: [], fichas_lancamentos: [], fichas_ajustes_mes: [], fichas_fechamentos: [], fichas_saldo_inicial: [], atividades: [],
      apuracao_saldos_manuais: [], apuracao_saldos_fechamentos: [],
      apuracao_saldos_contas: [{ empresa: 'ALFA', conta: 'SICREDI 2222-2', competencia: '2026-11', saldo_inicial: 999, saldo_informado: 210, observacao: 'tarifa', alterado_por: 'u-ana', alterado_em: '2026-11-30T15:00:00Z' }] };
    useStore.setState({ mesAno: '2026-11', empresas: [{ id: 1, nome: 'ALFA', cnpj: '' }, { id: 2, nome: 'BETA', cnpj: '' }], bancos: BANCOS, resumos: {}, agregados: AGREGADOS, carregarAgregados: async () => {} } as any);
  });

  it('a aba Resumo não tem saldos por conta; na aba da empresa: saldo final de cada conta nas ENTRADAS, informado ao lado do calculado, sem saldo inicial', async () => {
    render(<ApuracaoSaldos />);
    await screen.findByRole('tabpanel', { name: 'Resumo por empresa' });
    expect(screen.queryByRole('region', { name: 'Apuração ALFA' })).toBeNull();
    expect(screen.queryByLabelText(/Saldo inicial/)).toBeNull();
    const alfa = await abrirAba('ALFA');
    await carregado();
    expect(alfa.querySelector('[data-conta="SICREDI 2222-2"] [data-calculado]')!.textContent).toContain('200,00');   // cadastro 200, nada pago
    expect(within(alfa).queryByLabelText(/Saldo inicial/)).toBeNull();
    // as linhas de saldo final ficam na tabela ENTRADAS (não há bloco separado "Saldo final das contas")
    const entradas = within(alfa).getByRole('table', { name: 'ENTRADAS ALFA' });
    expect(entradas.querySelector('[data-conta="BB 1111-1"]')).toBeTruthy();
    expect(entradas.querySelector('[data-caixa="Dinheiro"]')).toBeTruthy();
    expect(screen.queryByText(/Saldo final das contas ·/)).toBeNull();
    // Sem o texto "informado"/"calculado" na tela: a origem fica no atributo da linha (e no tooltip do nome da conta).
    expect(alfa.querySelector('[data-conta="BB 1111-1"]')!.getAttribute('data-origem-saldo')).toBe('calculado');
    expect(alfa.querySelector('[data-conta="SICREDI 2222-2"]')!.getAttribute('data-origem-saldo')).toBe('informado');
    expect(alfa.querySelector('[data-conta="BB 1111-1"]')!.textContent).not.toMatch(/informado|calculado \(Acum/);
    // gravado: alterado por (usuário logado = "você") e a diferença 210 − 200
    const sicredi = alfa.querySelector('[data-conta="SICREDI 2222-2"]')!;
    expect(sicredi.querySelector('[data-alterado-por]')!.textContent).toMatch(/^alterado por você em 30\/11\/2026/);
    expect(alfa.querySelector('[data-diferenca-conta="SICREDI 2222-2"] [data-diferenca]')!.textContent).toMatch(/10,00/);
  });

  it('saldo informado não é preenchido sem clique; "Confirmar saldo conciliado" copia o calculado; também dá para digitar outro', async () => {
    render(<ApuracaoSaldos />);
    const alfa = await abrirAba('ALFA');
    await carregado();
    const campo = within(alfa).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement;
    expect(campo.value).toBe('');                                                            // nada automático
    expect(alfa.querySelector('[data-diferenca-conta="BB 1111-1"] [data-diferenca]')).toBeNull();
    fireEvent.click(within(alfa).getByRole('button', { name: 'Confirmar saldo conciliado de BB 1111-1' }));
    expect(campo.value).toBe('1.700,00');
    expect(sb.upserts).toEqual([]);                                                          // só grava ao Salvar
    fireEvent.change(campo, { target: { value: '1.650,00' } });                              // o analista digita outro valor
    expect(alfa.querySelector('[data-diferenca-conta="BB 1111-1"] [data-diferenca]')!.textContent).toMatch(/-\s*R\$\s*50,00/);
    fireEvent.click(within(alfa).getByRole('button', { name: 'Confirmar saldo conciliado de BB 1111-1' }));
    expect(campo.value).toBe('1.700,00');
    fireEvent.click(within(alfa).getByRole('button', { name: 'Salvar saldos de ALFA' }));
    await waitFor(() => expect(sb.upserts).toHaveLength(1));
    expect(sb.upserts[0].linhas).toEqual([expect.objectContaining({ conta: 'BB 1111-1', saldo_calculado: 1700, saldo_informado: 1700, diferenca: 0, alterado_por: 'u-ana', alterado_em: expect.any(String) })]);
  });

  it('diferença e observação só quando informado ≠ calculado; salvar grava sem saldo_inicial e com alterado_por/alterado_em', async () => {
    render(<ApuracaoSaldos />);
    const alfa = await abrirAba('ALFA');
    await carregado();
    const campo = within(alfa).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement;
    expect(campo.disabled).toBe(false);
    fireEvent.change(campo, { target: { value: '1700' } });                                  // igual ao calculado
    expect(within(alfa).queryByLabelText('Observação de BB 1111-1')).toBeNull();
    fireEvent.change(campo, { target: { value: '1.650,00' } });
    expect(alfa.querySelector('[data-diferenca-conta="BB 1111-1"] [data-diferenca]')!.textContent).toMatch(/-\s*R\$\s*50,00/);
    const salvar = within(alfa).getByRole('button', { name: 'Salvar saldos de ALFA' }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true); // falta a observação
    expect(sb.upserts).toEqual([]);
    fireEvent.change(within(alfa).getByLabelText('Observação de BB 1111-1'), { target: { value: 'tarifa do dia 30' } });
    fireEvent.click(salvar);
    await waitFor(() => expect(sb.upserts.filter(u => u.t === 'apuracao_saldos_contas')).toHaveLength(1));
    const u = sb.upserts.find(x => x.t === 'apuracao_saldos_contas');
    expect(u.opts).toEqual({ onConflict: 'empresa,conta,competencia' });
    expect(u.linhas).toEqual([{ empresa: 'ALFA', conta: 'BB 1111-1', competencia: '2026-11', saldo_calculado: 1700, saldo_informado: 1650, diferenca: -50, observacao: 'tarifa do dia 30',
      alterado_em: expect.any(String), alterado_por: 'u-ana' }]);
    expect(u.linhas[0]).not.toHaveProperty('saldo_inicial');                                  // o antigo gravado fica como está
    await waitFor(() => expect(screen.getByText('Saldos de ALFA salvos.')).toBeTruthy());
    // relido: a mesma linha, sem mexer no saldo_inicial antigo da outra conta
    expect(sb.tabelas.apuracao_saldos_contas.find((r: any) => r.conta === 'SICREDI 2222-2').saldo_inicial).toBe(999);
  });

  it('analista edita o caixa Dinheiro (campo manual) na aba da empresa e salva na tabela de saldos', async () => {
    render(<ApuracaoSaldos />);
    const beta = await abrirAba('BETA');
    const dinheiro = within(beta).getByLabelText('Valor de Dinheiro') as HTMLInputElement;
    expect(dinheiro.disabled).toBe(false);
    fireEvent.change(dinheiro, { target: { value: '40' } });
    fireEvent.click(within(beta).getByRole('button', { name: 'Salvar saldos de BETA' }));
    await waitFor(() => expect(sb.upserts).toHaveLength(1));
    expect(sb.upserts[0]).toMatchObject({ t: 'apuracao_saldos_contas' });
    expect(sb.upserts[0].linhas).toEqual([expect.objectContaining({ empresa: 'BETA', conta: 'Dinheiro', saldo_informado: 40, saldo_calculado: 40 })]);
  });

  it('falha ao salvar: mostra o erro e mantém o que foi digitado', async () => {
    sb.erroUpsert = true;
    render(<ApuracaoSaldos />);
    const alfa = await abrirAba('ALFA');
    await carregado();
    fireEvent.change(within(alfa).getByLabelText('Saldo final informado de BB 1111-1'), { target: { value: '1700' } });
    fireEvent.click(within(alfa).getByRole('button', { name: 'Salvar saldos de ALFA' }));
    await waitFor(() => expect(screen.getByText(/Não foi possível salvar os saldos: falha de rede/)).toBeTruthy());
    expect((within(screen.getByRole('region', { name: 'Apuração ALFA' })).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement).value).toBe('1.700');
  });

  it('mudar de mês não traz valores (digitados ou gravados) de outro mês', async () => {
    render(<ApuracaoSaldos />);
    const alfa = await abrirAba('ALFA');
    await carregado();
    fireEvent.change(within(alfa).getByLabelText('Saldo final informado de BB 1111-1'), { target: { value: '999' } }); // digitado, não salvo
    fireEvent.click(screen.getByRole('button', { name: 'Próximo mês' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Apuração ALFA' }).querySelector('[data-conta="SICREDI 2222-2"] [data-alterado-por]')).toBeNull());
    const depois = screen.getByRole('region', { name: 'Apuração ALFA' });
    expect((within(depois).getByLabelText('Saldo final informado de BB 1111-1') as HTMLInputElement).value).toBe('');
    expect((within(depois).getByLabelText('Saldo final informado de SICREDI 2222-2') as HTMLInputElement).value).toBe('');
    expect(sb.upserts).toEqual([]);
  });

  it('erro ao ler os saldos gravados: mostra a mensagem (não fala de tabela inexistente)', async () => {
    sb.erroLeitura = true;
    render(<ApuracaoSaldos />);
    expect((await screen.findByText(/Não foi possível ler os saldos gravados: tempo esgotado/)).getAttribute('data-erro-saldos')).not.toBeNull();
    expect(screen.queryByText(/não existe no banco/)).toBeNull();
  });
});
