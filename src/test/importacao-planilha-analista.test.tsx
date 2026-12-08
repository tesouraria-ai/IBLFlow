import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { CAMPOS } from '@/lib/importacao-planilha';

// Planilha simulada: 2 despesas, 1 RECEITAS, 1 REPASSES ( C ), 1 RATEIOS (RECEITAS) e 1 linha sem valor (descartada).
const linha = (cl: string, plano: string, valor: unknown, l: number) => ({
  'Data De Vencimento': '10/02/2026', 'Classificação': cl, 'Plano de Contas': plano, Item: `item ${l}`, 'Forma de Pagamento': '',
  Banco: 'AÇAILÂNDIA / 21754-9', Competencia: '', Filial: 'Filial - Açailândia', Valor: valor, 'Data do Pagamento': '10/02/2026', __LINHA: l,
});
vi.mock('@/lib/cobranca-baixas.functions', () => ({ lerAcessoCobranca: async () => ({ podeVer: true }), lerCadastroCobranca: 'lerCadastroCobranca', salvarCadastroCobranca: 'salvarCadastroCobranca', definirLiberacaoCobranca: 'definirLiberacaoCobranca', lerCobranca: 'lerCobranca', atribuirCobranca: 'atribuirCobranca' }));
vi.mock('@/lib/xlsx-parser', async (orig) => ({
  ...(await orig<typeof import('@/lib/xlsx-parser')>()),
  lerXlsx: async () => [{ nome: 'Fev', cabecalhos: Object.values(CAMPOS), linhas: [
    linha('CUSTOS TRABALHISTAS', 'Salários', 100, 2), linha('DESPESAS FINANCEIRAS', 'Tarifas', 50, 3),
    linha('RECEITAS', 'Mensalidades', 1000, 4), linha('REPASSES ( C )', 'Repasse', 200, 5), linha('RATEIOS (RECEITAS)', 'Qualquer', 30, 6),
    linha('DESPESAS FINANCEIRAS', 'Tarifas', '', 7),
  ] }],
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => { const q: any = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: [], error: null }), in: async () => ({ data: [], error: null }), like: () => q, limit: async () => ({ data: [], error: null }) }; return q; } } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => false, useUserEmail: () => 'analista@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ apagarLancamentosDoMes: 'a', contarLancamentosDoMes: 'c' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({}) }));

import { useStore } from '@/lib/store';
import { ImportarPlanilha } from '@/components/pages/importar-planilha';
import { Sidebar } from '@/components/sidebar';
import type { Movimento } from '@/lib/types';
vi.mock('@/lib/exportacao-sheets.functions', () => ({ lerBloqueioProgramacaoSisgp: async () => ({ bloquearManualAnalistas: true }) }));
vi.mock('@/lib/sisgp-manual.functions', () => ({ gravarProgramacaoSisgpAgora: async () => ({ escolhas: { salvas: 0, falhas: [] }, resultado: {} }), desfazerLoteSisgpAgora: async () => ({ removidas: 0, falhas: [] }), confirmarSisgpAgora: async () => 'ok', trocarPlanoSisgpAgora: async () => undefined }));

const gravados: Movimento[] = [];
beforeEach(() => {
  cleanup(); gravados.length = 0;
  useStore.setState({
    empresas: [{ id: 4, nome: 'RA TELECOM', cnpj: '' }] as any, movimentos: [], planoDespesas: [], planoReceitas: [],
    bancos: [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 }] as any,
    gravarMovimentosLote: async (m: Movimento[]) => { gravados.push(...m); }, addAtividade: () => {}, removerMovimentosLocal: () => {},
  } as any);
});

async function abrir(escopo: string) {
  const r = render(<ImportarPlanilha />);
  fireEvent.change(r.getByLabelText('O que importar'), { target: { value: escopo } });
  const input = r.container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['x'], 'fev.xlsx')] } });
  await screen.findByText('Resumo antes de importar');
  return r;
}
const cartao = (r: ReturnType<typeof render>, titulo: string) => r.getByText(titulo).parentElement!.textContent!.replace(/\s/g, ' ');


// Planilha genérica não tem bloqueio: analista (sem papel admin) com a opção da Programação ligada importa a despesa da RA.
describe('analista com a opção da Programação ligada: planilha genérica segue liberada', () => {
  it('importa a despesa da RA normalmente', async () => {
    const r = await abrir('despesas');
    fireEvent.click(await r.findByRole('button', { name: /^Importar \d/ }));
    await waitFor(() => expect(gravados.length).toBeGreaterThan(0));
    expect(gravados.map(m => [m.empresaNome, m.classificacao, m.valor])).toContainEqual(['RA', 'CUSTOS TRABALHISTAS', 100]);
  });
});
