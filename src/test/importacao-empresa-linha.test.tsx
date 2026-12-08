import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { CAMPOS } from '@/lib/importacao-planilha';
import type { ContaBancaria } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';

// Cadastro: "Novo Repartimento" existe em H3 e em RA (filial ambígua); Castanhal só em OLIVEIRA; contas "Todas".
const BANCOS = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 },
  { id: 40, nome: 'NOVO REPARTIMENTO / 1111-1', empresaNome: 'RA', filial: 'Filial - Novo Repartimento', saldoInicial: 0 },
  { id: 41, nome: 'NOVO REPARTIMENTO / 2222-2', empresaNome: 'H3', filial: 'Filial - Novo Repartimento', saldoInicial: 0 },
  { id: 20, nome: 'DOM ELISEU / 29270-2', empresaNome: 'VE', filial: 'Filial - VE', saldoInicial: 0 },
  { id: 50, nome: 'CASTANHAL / 3333-3', empresaNome: 'OLIVEIRA', filial: 'Filial - Castanhal', saldoInicial: 0 },
  { id: 51, nome: 'ANTIGA / 4444-4', empresaNome: 'LA', filial: 'Filial - Castanhal', saldoInicial: 0, ativa: false }, // inativa: não conta
  { id: 100, nome: 'Dinheiro', empresaNome: 'Todas', tipo: 'caixa', filial: '', saldoInicial: 0 },
  { id: 144, nome: 'PagSeguro', empresaNome: 'Todas', tipo: 'caixa', filial: '', saldoInicial: 0 },
  { id: 145, nome: 'Indique e ganhe', empresaNome: 'Todas', tipo: 'caixa', filial: '', saldoInicial: 0, ativa: false },
] as ContaBancaria[];
const EMPRESAS = ['ATALAIA', 'H3', 'IBL NET', 'LA', 'M2', 'ML NET', 'NET PARA', 'OLIVEIRA', 'RA', 'VE'];

const CAB = Object.values(CAMPOS);
const reg = (banco: string, filial: string, item: string, l: number, grupo?: string) => ({
  [CAMPOS.vencimento]: '10/09/2026', [CAMPOS.classificacao]: 'DESPESAS FINANCEIRAS', [CAMPOS.plano]: 'Tarifas', [CAMPOS.item]: item, [CAMPOS.forma]: '',
  // Banco não cadastrado (pede a conta). Banco vazio com data de pagamento é recusado desde 05/11/2026.
  [CAMPOS.banco]: banco || 'BANCO SEM CADASTRO', [CAMPOS.competencia]: '', [CAMPOS.filial]: filial, [CAMPOS.valor]: 10, [CAMPOS.pagamento]: '10/09/2026', __LINHA: l,
  ...(grupo !== undefined ? { Grupo: grupo } : {}),
});
const ABAS: XlsxSheetData[] = [
  { nome: 'RA', cabecalhos: CAB, linhas: [reg('', 'Filial - Castanhal', 'ra sem banco', 2)] },
  { nome: 'DEMAIS', cabecalhos: [...CAB, 'Grupo'], linhas: [
    reg('', 'Filial - Açailândia', 'grupo ve filial ra', 2, 'VE'),
    reg('', '', 'grupo invalido', 3, 'XPTO'),
  ] },
  { nome: 'OUTRA', cabecalhos: CAB, linhas: [
    reg('DOM ELISEU / 29270-2', 'Filial - Açailândia', 'banco ve', 2),
    reg('', 'Filial - Castanhal', 'filial castanhal', 3),
    reg('', 'Filial - Novo Repartimento', 'nr 1', 4),
    reg('', 'Filial - Novo Repartimento', 'nr 2', 5),
    reg('CAIXA DINHEIRO', 'Filial - Castanhal', 'dinheiro castanhal', 6),
    reg('CAIXA DINHEIRO', 'Filial - Inexistente', 'dinheiro sem filial', 7),
  ] },
];

vi.mock('@/lib/xlsx-parser', async (orig) => ({ ...(await orig<typeof import('@/lib/xlsx-parser')>()), lerXlsx: async () => ABAS }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => { const q: any = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: [], error: null }), in: async () => ({ data: [], error: null }), like: () => q, limit: async () => ({ data: [], error: null }) }; return q; } } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ apagarLancamentosDoMes: 'a', contarLancamentosDoMes: 'c' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({}) }));

import { aplicarEscolhas, chaveContaPorTexto, contasParaLinha, converterPlanilha, criarCasadorDeBancos } from '@/lib/importacao-planilha';
import { useStore } from '@/lib/store';
import { ImportarPlanilha } from '@/components/pages/importar-planilha';
vi.mock('@/lib/exportacao-sheets.functions', () => ({ lerBloqueioProgramacaoSisgp: async () => ({ bloquearManualAnalistas: false }) }));
vi.mock('@/lib/sisgp-manual.functions', () => ({ gravarProgramacaoSisgpAgora: async () => ({ escolhas: { salvas: 0, falhas: [] }, resultado: {} }), desfazerLoteSisgpAgora: async () => ({ removidas: 0, falhas: [] }), confirmarSisgpAgora: async () => 'ok', trocarPlanoSisgpAgora: async () => undefined }));

const conv = () => converterPlanilha(ABAS, { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS), empresas: EMPRESAS }).convertidas;
const por = (item: string, ls = conv()) => ls.find(l => l.movimento.item === item)!;

describe('empresa da linha: Grupo → (sem Grupo) Banco/Filial → escolha', () => {
  it('aba RA continua RA (origem Aba), mesmo com filial de outra empresa', () => {
    expect(por('ra sem banco')).toMatchObject({ empresaLinha: 'RA', origemEmpresa: 'aba' });
  });

  it('com coluna Grupo, o Grupo manda mesmo que a filial seja de outra empresa; Grupo fora da lista pede a empresa', () => {
    expect(por('grupo ve filial ra')).toMatchObject({ empresaLinha: 'VE', origemEmpresa: 'grupo' });
    expect(por('grupo ve filial ra').movimento.empresaNome).toBe('VE');
    const inv = por('grupo invalido');
    expect(inv.pendencias).toEqual(['empresa']);
    expect(inv.motivos?.empresa).toBe('Empresa/filial não cadastrada: Grupo "XPTO"');
  });

  it('sem Grupo: Banco com conta casada define a empresa (origem Conta), mesmo com filial de outra', () => {
    expect(por('banco ve')).toMatchObject({ empresaLinha: 'VE', origemEmpresa: 'conta', contaId: 20, pendencias: [] });
  });

  it('sem Grupo e sem Banco: filial com uma única empresa ativa define (origem Filial); inativas não contam', () => {
    expect(por('filial castanhal')).toMatchObject({ empresaLinha: 'OLIVEIRA', origemEmpresa: 'filial' }); // LA (inativa) não entra
    // Banco de conta "Todas" (Dinheiro) não define empresa: vai para a filial
    expect(por('dinheiro castanhal')).toMatchObject({ empresaLinha: 'OLIVEIRA', origemEmpresa: 'filial', contaId: 100, pendencias: [] });
    expect(por('dinheiro sem filial')).toMatchObject({ pendencias: ['empresa'], motivos: { empresa: 'Empresa/filial não cadastrada: filial Inexistente' }, contaId: 100 });
  });

  it('filial ambígua (Novo Repartimento em H3 e RA) pede a empresa; escolhida, a conta segue a empresa', () => {
    const nr = por('nr 1');
    expect(nr.empresaLinha).toBeUndefined();
    expect(nr.pendencias).toEqual(['empresa']);
    expect(nr.motivos?.empresa).toBe('Filial ambígua: Novo Repartimento existe em H3, RA');
    const ls = conv();
    const r = aplicarEscolhas(ls, BANCOS, { [nr.movimento.id]: { empresa: 'H3' } }, {});
    const h3 = r.find(l => l.movimento.id === nr.movimento.id)!;
    expect(h3).toMatchObject({ empresaLinha: 'H3', origemEmpresa: 'escolhida', pendencias: ['conta'] });
    expect(h3.movimento.empresaNome).toBe('H3');
    // conta de outra empresa não vale; da H3 vale
    const errada = aplicarEscolhas(ls, BANCOS, { [nr.movimento.id]: { empresa: 'H3', contaId: 40 } }, {}).find(l => l.movimento.id === nr.movimento.id)!;
    expect(errada.pendencias).toEqual(['conta']);
    const certa = aplicarEscolhas(ls, BANCOS, { [nr.movimento.id]: { empresa: 'H3', contaId: 41 } }, {}).find(l => l.movimento.id === nr.movimento.id)!;
    expect(certa).toMatchObject({ pendencias: [], movimento: { banco: 'NOVO REPARTIMENTO / 2222-2', empresaNome: 'H3' } });
  });

  it('seletor de conta: só contas da empresa definida e "Todas" ativas', () => {
    expect(contasParaLinha(BANCOS, 'H3').contas.map(c => c.id)).toEqual([41, 100, 144]); // ordem padrão: Dinheiro e PagBank no fim
    expect(contasParaLinha(BANCOS, 'OLIVEIRA').contas.map(c => c.id)).toEqual([50, 100, 144]); // sem LA inativa, sem Indique inativa
  });

  it('"Aplicar a todas" não cruza empresas (mesmo texto de Banco vazio)', () => {
    const ls = conv();
    const nr1 = por('nr 1', ls); const nr2 = por('nr 2', ls); const cast = por('filial castanhal', ls);
    // nr1 → H3, nr2 → RA; aplicar a conta da H3 a todas "(vazio)" da H3
    const escolhas = { [nr1.movimento.id]: { empresa: 'H3' }, [nr2.movimento.id]: { empresa: 'RA' } };
    const h3 = aplicarEscolhas(ls, BANCOS, escolhas, {}).find(l => l.movimento.id === nr1.movimento.id)!;
    const r = aplicarEscolhas(ls, BANCOS, escolhas, { [chaveContaPorTexto(h3)]: 41 });
    expect(r.find(l => l.movimento.id === nr1.movimento.id)!.movimento.banco).toBe('NOVO REPARTIMENTO / 2222-2');
    expect(r.find(l => l.movimento.id === nr2.movimento.id)!.pendencias).toEqual(['conta']); // RA: intacta
    expect(r.find(l => l.movimento.id === cast.movimento.id)!.pendencias).toEqual(['conta']); // OLIVEIRA: intacta
  });
});

describe('tela de revisão', () => {
  beforeEach(() => {
    cleanup();
    useStore.setState({ empresas: EMPRESAS.map((nome, id) => ({ id, nome, cnpj: '' })) as any, movimentos: [], planoDespesas: [], planoReceitas: [], bancos: BANCOS as any,
      gravarMovimentosLote: async () => {}, addAtividade: () => {}, removerMovimentosLocal: () => {} } as any);
  });
  const linha = (item: string) => screen.getAllByRole('row').find(r => r.querySelector('[data-empresa-celula]') && r.querySelector(`td[title="${item}"]`))!;

  it('mostra Empresa e a origem; filial ambígua pede a empresa (com o motivo); conta liberada com as "Todas" e, escolhida a empresa, as dela', async () => {
    const r = render(<ImportarPlanilha />);
    fireEvent.change(r.getByLabelText('O que importar'), { target: { value: 'despesas' } });
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'set.xlsx')] } });
    await screen.findByText(/linha\(s\) aguardam escolha antes de importar/);
    const ra = linha('ra sem banco');
    expect([ra.querySelector('[data-empresa]')!.textContent, ra.querySelector('[data-origem-empresa]')!.textContent]).toEqual(['RA', 'Aba']);
    const grupo = linha('grupo ve filial ra');
    expect([grupo.querySelector('[data-empresa]')!.textContent, grupo.querySelector('[data-origem-empresa]')!.textContent]).toEqual(['VE', 'Grupo']);
    const fil = linha('filial castanhal');
    expect([fil.querySelector('[data-empresa]')!.textContent, fil.querySelector('[data-origem-empresa]')!.textContent]).toEqual(['OLIVEIRA', 'Filial']);
    const nr = linha('nr 1');
    expect(nr.querySelector('[data-motivo-empresa]')!.textContent).toBe('Filial ambígua: Novo Repartimento existe em H3, RA');
    // sem empresa, a conta espera: "Escolha a empresa primeiro"
    expect((within(nr).getByLabelText(/^Conta da linha/) as HTMLSelectElement).disabled).toBe(true);
    expect(nr.querySelector('[data-conta-bloqueada]')!.textContent).toBe('Escolha a empresa primeiro');
    fireEvent.change(within(nr).getByLabelText(/^Empresa da linha/), { target: { value: 'H3' } });
    await waitFor(() => expect(linha('nr 1').querySelector('[data-origem-empresa]')!.textContent).toBe('Escolhida'));
    const opcoes = [...(within(linha('nr 1')).getByLabelText(/^Conta da linha/) as HTMLSelectElement).options].slice(1).map(o => o.textContent);
    expect(opcoes).toEqual(['NOVO REPARTIMENTO / 2222-2 · Filial - Novo Repartimento', 'Dinheiro · Todas as empresas', 'PagSeguro · Todas as empresas']);
  });
});
