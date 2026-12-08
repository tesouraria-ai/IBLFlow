import { filiaisOficiais } from '@/lib/cadastro-empresa-filial';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { CAMPOS } from '@/lib/importacao-planilha';
import type { ContaBancaria } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';

const BANCOS = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 },
  { id: 60, nome: 'CAPANEMA / 7777-7', empresaNome: 'ML NET', filial: 'Filial - Capanema', saldoInicial: 0 },
  { id: 61, nome: 'PARAGOMINAS / 8888-8', empresaNome: 'IBL NET', filial: 'Filial - Paragominas (IBL)', saldoInicial: 0 },
  { id: 100, nome: 'Dinheiro', empresaNome: 'Todas', tipo: 'caixa', filial: '', saldoInicial: 0 },
  { id: 143, nome: 'Ficha Sócio', empresaNome: 'Todas', tipo: 'ficha', filial: '', saldoInicial: 0 },
] as ContaBancaria[];
const EMPRESAS = ['ATALAIA', 'H3', 'IBL NET', 'LA', 'M2', 'ML NET', 'NET PARA', 'OLIVEIRA', 'RA', 'VE'];
const CAB = Object.values(CAMPOS);
const reg = (banco: string, filial: string, item: string, l: number, cl = 'DESPESAS ADMINISTRATIVAS', plano = 'Aluguel') => ({
  [CAMPOS.vencimento]: '10/09/2026', [CAMPOS.classificacao]: cl, [CAMPOS.plano]: plano, [CAMPOS.item]: item, [CAMPOS.forma]: '',
  [CAMPOS.banco]: banco || 'BANCO SEM CADASTRO', [CAMPOS.competencia]: '', [CAMPOS.filial]: filial, [CAMPOS.valor]: 100, [CAMPOS.pagamento]: '10/09/2026', __LINHA: l,
});
const ABAS: XlsxSheetData[] = [{ nome: 'DEMAIS', cabecalhos: CAB, linhas: [
  reg('', 'Filial - Tracuateua', 'tracuateua sem banco', 2),
  reg('', 'Filial - Ourém', 'ourem sem banco', 3),
  reg('dinheiro', 'Filial - Viseu', 'dinheiro filial nova', 4),
  reg('', 'Filial - Viseu', 'viseu sem banco', 9),
  reg('', 'M2 - Bragança', 'braganca m2', 10),
  reg('', 'Filial - Paragominas (IBL)', 'paragominas ibl', 5),
  reg('FICHA SÓCIO', 'Filial - Capanema', 'ALUGUEL SALA (APENAS EXECUÇÃO)', 6),
  reg('FICHA SÓCIO', 'Filial - Capanema', 'REEMBOLSO DE CUSTAS CARTÓRIO', 7),
  reg('FICHA SÓCIO', 'Filial - Capanema', 'EDGAR RIBEIRO - ALUGUEL (VALOR VAI ENTRAR NA FICHA DO SÓCIO)', 8),
] }];

vi.mock('@/lib/xlsx-parser', async (orig) => ({ ...(await orig<typeof import('@/lib/xlsx-parser')>()), lerXlsx: async () => ABAS }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => { const q: any = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: [], error: null }), in: async () => ({ data: [], error: null }), like: () => q, limit: async () => ({ data: [], error: null }) }; return q; } } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ apagarLancamentosDoMes: 'a', contarLancamentosDoMes: 'c' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({}) }));

import { aplicarEscolhas, converterPlanilha, creditosDeFicha, criarCasadorDeBancos, NAO_EH_FICHA } from '@/lib/importacao-planilha';
import { useStore } from '@/lib/store';
import { ImportarPlanilha } from '@/components/pages/importar-planilha';
vi.mock('@/lib/exportacao-sheets.functions', () => ({ lerBloqueioProgramacaoSisgp: async () => ({ bloquearManualAnalistas: false }) }));
vi.mock('@/lib/sisgp-manual.functions', () => ({ gravarProgramacaoSisgpAgora: async () => ({ escolhas: { salvas: 0, falhas: [] }, resultado: {} }), desfazerLoteSisgpAgora: async () => ({ removidas: 0, falhas: [] }), confirmarSisgpAgora: async () => 'ok', trocarPlanoSisgpAgora: async () => undefined }));

const conv = () => converterPlanilha(ABAS, { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS), empresas: EMPRESAS }).convertidas;
const por = (item: string, ls = conv()) => ls.find(l => l.movimento.item === item)!;

describe('revisão: filial → empresa, "dinheiro" e Ficha Sócio', () => {
  it('filial não cadastrada pede a empresa com o aviso; Tracuateua e Ourém → ML NET; M2 - Bragança → M2; Paragominas (IBL) → IBL NET pelo cadastro', () => {
    expect(por('viseu sem banco')).toMatchObject({ pendencias: ['empresa'], motivos: { empresa: 'Empresa/filial não cadastrada: filial Viseu' } });
    expect(por('tracuateua sem banco')).toMatchObject({ empresaLinha: 'ML NET', origemEmpresa: 'filial' });
    expect(por('ourem sem banco')).toMatchObject({ empresaLinha: 'ML NET', origemEmpresa: 'filial' });
    expect(por('braganca m2')).toMatchObject({ empresaLinha: 'M2', origemEmpresa: 'filial' });
    expect(por('paragominas ibl')).toMatchObject({ empresaLinha: 'IBL NET', origemEmpresa: 'filial' });
  });

  it('"dinheiro" casa com a conta Dinheiro ("Todas") mesmo sem empresa definida', () => {
    const l = por('dinheiro filial nova');
    expect(l).toMatchObject({ contaId: 100, pendencias: ['empresa'] });
    expect(l.movimento.banco).toBe('Dinheiro');
    // escolhida a empresa, a conta "Todas" já vale; a filial da planilha não existe na M2: falta escolher a filial
    const [r0] = aplicarEscolhas([l], BANCOS, { [l.movimento.id]: { empresa: 'M2' } }, {});
    expect(r0).toMatchObject({ pendencias: ['filial'], empresaLinha: 'M2', movimento: { banco: 'Dinheiro', empresaNome: 'M2', filial: '' } });
    const filialM2 = filiaisOficiais(BANCOS, 'M2')[0]!;
    const [r] = aplicarEscolhas([l], BANCOS, { [l.movimento.id]: { empresa: 'M2', filial: filialM2 } }, {});
    expect(r).toMatchObject({ pendencias: [], empresaLinha: 'M2', movimento: { banco: 'Dinheiro', empresaNome: 'M2', filial: filialM2 } });
  });

  it('Ficha Sócio: "APENAS EXECUÇÃO" é aviso (credita com o sócio); reembolso com sócio escolhido volta a creditar', () => {
    const ls = conv();
    const exec = por('ALUGUEL SALA (APENAS EXECUÇÃO)', ls); const reemb = por('REEMBOLSO DE CUSTAS CARTÓRIO', ls);
    expect(exec).toMatchObject({ pendencias: ['socio'], movimento: { banco: 'Ficha Sócio' } });
    expect(exec.semCredito).toBeUndefined();
    expect(reemb.semCredito).toBe('reembolso');
    const r = aplicarEscolhas(ls, BANCOS, { [exec.movimento.id]: { socio: 'Edgar Ribeiro' }, [reemb.movimento.id]: { socio: 'Edgar Ribeiro' } }, {});
    const creditos = creditosDeFicha(r.filter(l => l.movimento.id === exec.movimento.id || l.movimento.id === reemb.movimento.id)).creditos;
    expect(creditos.map(c => c.valor)).toEqual([100, 100]);
    // "Não é ficha de sócio" no reembolso: continua pedindo a conta destino, sem crédito
    const nao = aplicarEscolhas(ls, BANCOS, { [reemb.movimento.id]: { socio: NAO_EH_FICHA } }, {}).find(l => l.movimento.id === reemb.movimento.id)!;
    expect(nao.pendencias).toEqual(['conta']);
  });
});

describe('tela de revisão (seletores habilitados, sem rolagem horizontal)', () => {
  beforeEach(() => {
    cleanup();
    useStore.setState({ empresas: EMPRESAS.map((nome, id) => ({ id, nome, cnpj: '' })) as any, movimentos: [], planoDespesas: [], planoReceitas: [], bancos: BANCOS as any,
      gravarMovimentosLote: async () => {}, addAtividade: () => {}, removerMovimentosLocal: () => {} } as any);
  });
  const linha = (item: string) => screen.getAllByRole('row').find(r => r.querySelector('[data-empresa-celula]') && r.querySelector(`td[title="${item}"]`))!;
  async function abrir() {
    const r = render(<ImportarPlanilha />);
    fireEvent.change(r.getByLabelText('O que importar'), { target: { value: 'despesas' } });
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'set.xlsx')] } });
    await screen.findByText(/linha\(s\) aguardam escolha antes de importar/);
  }

  it('filial não cadastrada: seletor de Empresa habilitado com o aviso; conta desabilitada até escolher; depois, contas da empresa e "Todas"', async () => {
    await abrir();
    const tr = linha('viseu sem banco');
    const emp = within(tr).getByLabelText(/^Empresa da linha/) as HTMLSelectElement;
    expect(emp.disabled).toBe(false);
    expect(tr.querySelector('[data-motivo-empresa]')!.textContent).toBe('Empresa/filial não cadastrada: filial Viseu');
    const conta = within(tr).getByLabelText(/^Conta da linha/) as HTMLSelectElement;
    expect(conta.disabled).toBe(true);
    expect(conta.options[0].textContent).toBe('Escolha a empresa primeiro');
    fireEvent.change(emp, { target: { value: 'ML NET' } });
    await waitFor(() => expect((within(linha('viseu sem banco')).getByLabelText(/^Conta da linha/) as HTMLSelectElement).disabled).toBe(false));
    expect([...(within(linha('viseu sem banco')).getByLabelText(/^Conta da linha/) as HTMLSelectElement).options].slice(1).map(o => o.textContent))
      .toEqual(['CAPANEMA / 7777-7 · Filial - Capanema', 'Dinheiro · Todas as empresas', 'Ficha Sócio · Todas as empresas']);
  });

  it('"dinheiro" já vem na conta Dinheiro, sem exigir a empresa para a conta (conta "Todas" não fica bloqueada)', async () => {
    await abrir();
    const tr = linha('dinheiro filial nova');
    const conta = within(tr).getByLabelText(/^Conta da linha/) as HTMLSelectElement;
    expect([conta.value, conta.disabled]).toEqual(['100', false]);
    expect(tr.querySelector('[data-motivo-empresa]')!.textContent).toBe('Empresa/filial não cadastrada: filial Viseu');
  });

  it('linha "Ficha Sócio" sempre mostra o seletor de sócio habilitado (normal, APENAS EXECUÇÃO e reembolso), na tabela sem rolagem horizontal', async () => {
    await abrir();
    for (const item of ['ALUGUEL SALA (APENAS EXECUÇÃO)', 'REEMBOLSO DE CUSTAS CARTÓRIO', 'EDGAR RIBEIRO - ALUGUEL (VALOR VAI ENTRAR NA FICHA DO SÓCIO)']) {
      const sel = within(linha(item)).getByLabelText(/^Sócio da linha/) as HTMLSelectElement;
      expect(sel.disabled).toBe(false);
    }
    expect(linha('ALUGUEL SALA (APENAS EXECUÇÃO)').textContent).toContain('APENAS EXECUÇÃO (aviso)');
    const tabela = screen.getByRole('table', { name: 'Linhas para escolha' });
    expect(tabela.className).toContain('table-fixed');
    expect(tabela.className).not.toMatch(/min-w-\[/);
    expect(tabela.parentElement!.className).toContain('overflow-x-hidden');
    expect(tabela.querySelectorAll('thead th')).toHaveLength(6); // escolhas empilhadas numa coluna só
  });
});
