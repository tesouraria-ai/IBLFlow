import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { CAMPOS } from '@/lib/importacao-planilha';

// Planilha: aba RA (sem coluna Grupo) e aba DEMAIS (coluna Grupo), todas com Banco vazio → linhas aguardando escolha.
const linha = (item: string, filial: string, l: number, grupo?: string) => ({
  'Data De Vencimento': '10/09/2026', 'Classificação': 'DESPESAS FINANCEIRAS', 'Plano de Contas': 'Tarifas', Item: item, 'Forma de Pagamento': '',
  Banco: 'BANCO SEM CADASTRO', Competencia: '', Filial: filial, Valor: 10, 'Data do Pagamento': '10/09/2026', __LINHA: l, ...(grupo !== undefined ? { Grupo: grupo } : {}),
});
vi.mock('@/lib/xlsx-parser', async (orig) => ({
  ...(await orig<typeof import('@/lib/xlsx-parser')>()),
  lerXlsx: async () => [
    { nome: 'RA', cabecalhos: Object.values(CAMPOS), linhas: [linha('ra 1', 'Filial - Açailândia', 2), linha('ra 2', '', 3)] },
    { nome: 'DEMAIS', cabecalhos: [...Object.values(CAMPOS), 'Grupo'], linhas: [linha('ve 1', 'Filial - VE', 2, 'VE'), linha('m2 1', '', 3, 'M2')] },
  ],
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => { const q: any = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: [], error: null }), in: async () => ({ data: [], error: null }), like: () => q, limit: async () => ({ data: [], error: null }) }; return q; } } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ apagarLancamentosDoMes: 'a', contarLancamentosDoMes: 'c' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({}) }));

import { useStore } from '@/lib/store';
import { ImportarPlanilha } from '@/components/pages/importar-planilha';
import { contasParaLinha, rotuloContaEscolha } from '@/lib/importacao-planilha';
vi.mock('@/lib/exportacao-sheets.functions', () => ({ lerBloqueioProgramacaoSisgp: async () => ({ bloquearManualAnalistas: false }) }));
vi.mock('@/lib/sisgp-manual.functions', () => ({ gravarProgramacaoSisgpAgora: async () => ({ escolhas: { salvas: 0, falhas: [] }, resultado: {} }), desfazerLoteSisgpAgora: async () => ({ removidas: 0, falhas: [] }), confirmarSisgpAgora: async () => 'ok', trocarPlanoSisgpAgora: async () => undefined }));

const BANCOS = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 },
  { id: 14, nome: 'MARABÁ / 28463-7', empresaNome: 'RA', filial: 'Filial - Marabá', saldoInicial: 0 },
  { id: 20, nome: 'DOM ELISEU / 29270-2', empresaNome: 'VE', filial: 'Filial - VE', saldoInicial: 0 },
  { id: 30, nome: 'IMPERATRIZ / 5153-5', empresaNome: 'IBL NET', filial: '', saldoInicial: 0 },
  { id: 100, nome: 'Dinheiro', empresaNome: 'Todas', tipo: 'caixa', filial: '', saldoInicial: 0 },
  { id: 99, nome: 'ANTIGA RA', empresaNome: 'RA', filial: '', saldoInicial: 0, ativa: false },
];
const navegou: string[] = [];
beforeEach(() => {
  cleanup(); navegou.length = 0;
  useStore.setState({
    empresas: [{ id: 4, nome: 'RA', cnpj: '' }, { id: 5, nome: 'VE', cnpj: '' }, { id: 6, nome: 'M2', cnpj: '' }] as any, movimentos: [], planoDespesas: [], planoReceitas: [], bancos: BANCOS as any,
    gravarMovimentosLote: async () => {}, addAtividade: () => {}, removerMovimentosLocal: () => {},
  } as any);
});

async function abrir() {
  const r = render(<ImportarPlanilha onNavigate={p => navegou.push(p)} />);
  fireEvent.change(r.getByLabelText('O que importar'), { target: { value: 'despesas' } });
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'set.xlsx')] } });
  await screen.findByText(/linha\(s\) aguardam escolha antes de importar/);
  return r;
}
const linhaDo = (item: string) => {
  const select = screen.getAllByRole('combobox').find(s => s.closest('tr')?.querySelector(`td[title="${item}"]`));
  return select!.closest('tr')!;
};
const opcoes = (tr: HTMLElement) => [...(within(tr).getByLabelText(/^Conta da linha/) as HTMLSelectElement).options].slice(1).map(o => o.textContent);

describe('revisão da importação: empresa, filial e contas da empresa da linha', () => {
  it('aba RA mostra empresa RA; aba DEMAIS mostra a coluna Grupo; filial da planilha ou "—"', async () => {
    await abrir();
    const ra1 = linhaDo('ra 1'); const ra2 = linhaDo('ra 2'); const ve = linhaDo('ve 1'); const m2 = linhaDo('m2 1');
    expect(ra1.querySelector('[data-empresa]')!.textContent).toBe('RA');
    expect(ra1.querySelector('[data-filial]')!.textContent).toBe('Filial - Açailândia');
    expect(ra2.querySelector('[data-filial]')!.textContent).toBe('—'); // vazio: não inventa
    expect(ve.querySelector('[data-empresa]')!.textContent).toBe('VE');
    expect(m2.querySelector('[data-empresa]')!.textContent).toBe('M2');
    // motivo: o banco da planilha não casa com conta da empresa (Banco vazio com data de pagamento é recusado desde 05/11/2026)
    expect(ra1.textContent).toContain('"BANCO SEM CADASTRO" não casa com nenhuma conta cadastrada da empresa RA');
    expect(ve.textContent).toContain('"BANCO SEM CADASTRO" não casa com nenhuma conta cadastrada da empresa VE');
  });

  it('seletor de conta: só as contas da empresa da linha e as "Todas", com a filial; sem conta da empresa → aviso com link', async () => {
    await abrir();
    expect(opcoes(linhaDo('ra 1'))).toEqual(['AÇAILÂNDIA / 21754-9 · Filial - Açailândia', 'MARABÁ / 28463-7 · Filial - Marabá', 'Dinheiro · Todas as empresas']);
    expect(opcoes(linhaDo('ve 1'))).toEqual(['DOM ELISEU / 29270-2 · Filial - VE', 'Dinheiro · Todas as empresas']);
    expect(linhaDo('ve 1').textContent).not.toMatch(/AÇAILÂNDIA|IMPERATRIZ/);
    const m2 = linhaDo('m2 1');
    expect(opcoes(m2)).toEqual(['Dinheiro · Todas as empresas']);
    expect(m2.textContent).toContain('Nenhuma conta cadastrada para esta empresa.');
    fireEvent.click(within(m2).getByRole('button', { name: 'Contas Bancárias' }));
    expect(navegou).toEqual(['contas-bancarias']);
    expect(linhaDo('ra 1').textContent).not.toContain('Nenhuma conta cadastrada');
  });

  it('"Aplicar a todas as linhas com o mesmo Banco" vale só para a mesma empresa', async () => {
    await abrir();
    const ra1 = linhaDo('ra 1');
    fireEvent.change(within(ra1).getByLabelText(/^Conta da linha/), { target: { value: '14' } });
    fireEvent.click(within(ra1).getByRole('button', { name: /Aplicar a todas as linhas com "BANCO SEM CADASTRO" \(RA\)/ }));
    await waitFor(() => expect((within(linhaDo('ra 2')).getByLabelText(/^Conta da linha/) as HTMLSelectElement).value).toBe('14'));
    expect((within(linhaDo('ve 1')).getByLabelText(/^Conta da linha/) as HTMLSelectElement).value).toBe(''); // outra empresa: intacta
    expect((within(linhaDo('m2 1')).getByLabelText(/^Conta da linha/) as HTMLSelectElement).value).toBe('');
  });

  it('funções: contasParaLinha sem inativas nem outras empresas; rótulo com filial', () => {
    const { contas, semContaDaEmpresa } = contasParaLinha(BANCOS as any, 'RA');
    expect(contas.map(c => c.id)).toEqual([13, 14, 100]); // ordem padrão: Dinheiro no fim
    expect(semContaDaEmpresa).toBe(false);
    expect(contasParaLinha(BANCOS as any, 'LA')).toMatchObject({ semContaDaEmpresa: true });
    expect(rotuloContaEscolha(BANCOS[2] as any)).toBe('DOM ELISEU / 29270-2 · Filial - VE');
    expect(rotuloContaEscolha(BANCOS[3] as any)).toBe('IMPERATRIZ / 5153-5 · IBL NET'); // sem filial: a empresa
  });
});
