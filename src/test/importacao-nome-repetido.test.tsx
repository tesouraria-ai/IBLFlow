import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { CAMPOS } from '@/lib/importacao-planilha';

// Tela Importar Contas a Pagar: arquivo "programacao.xlsx" cujo nome já foi importado com outro conteúdo.
const ACAI = 'AÇAILÂNDIA / 21754-9';
const linha = (item: string, valor: number, l: number) => ({
  'Data De Vencimento': '10/02/2026', 'Classificação': 'DESPESAS FINANCEIRAS', 'Plano de Contas': 'Tarifas', Item: item, 'Forma de Pagamento': '',
  Banco: ACAI, Competencia: '', Filial: 'Filial - Açailândia', Valor: valor, 'Data do Pagamento': '10/02/2026', __LINHA: l,
});
vi.mock('@/lib/xlsx-parser', async (orig) => ({
  ...(await orig<typeof import('@/lib/xlsx-parser')>()),
  lerXlsx: async () => [{ nome: 'Fev', cabecalhos: Object.values(CAMPOS), linhas: [linha('tarifa nova', 50, 2), linha('tarifa pix', 7, 3)] }],
}));
// No banco: 3 linhas de outro "programacao.xlsx" e o lançamento "tarifa pix" (mesma conta, data e valor) de outra importação.
const banco = vi.hoisted(() => ({ linhas: [] as { id: string; dados: any }[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => {
  let filtro: (r: { id: string; dados: any }) => boolean = () => true;
  const fim = async () => ({ data: banco.linhas.filter(filtro), error: null });
  const q: any = {
    select: () => q, eq: () => q, order: () => q, range: fim,
    in: (col: string, vals: string[]) => { filtro = r => vals.includes(col === 'id' ? r.id : String(r.dados[col.replace('dados->>', '')] ?? '')); return fim(); },
    like: (_c: string, p: string) => { const pre = p.replace(/\\(.)/g, '$1').replace(/%$/, ''); filtro = r => r.id.startsWith(pre); return q; },
    limit: fim,
  };
  return q;
} } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ apagarLancamentosDoMes: 'a', contarLancamentosDoMes: 'c' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({}) }));

import { useStore } from '@/lib/store';
import { ImportarPlanilha } from '@/components/pages/importar-planilha';
import type { Movimento } from '@/lib/types';
vi.mock('@/lib/exportacao-sheets.functions', () => ({ lerBloqueioProgramacaoSisgp: async () => ({ bloquearManualAnalistas: false }) }));
vi.mock('@/lib/sisgp-manual.functions', () => ({ gravarProgramacaoSisgpAgora: async () => ({ escolhas: { salvas: 0, falhas: [] }, resultado: {} }), desfazerLoteSisgpAgora: async () => ({ removidas: 0, falhas: [] }), confirmarSisgpAgora: async () => 'ok', trocarPlanoSisgpAgora: async () => undefined }));

const gravados: Movimento[] = [];
const mov = (id: string, item: string, valor: number, data: string) => ({ id, dados: { id, banco: ACAI, item, valor, dataPagamento: data, dataVencimento: data, origem: 'manual', status: 'pendente' } });
beforeEach(() => {
  cleanup(); gravados.length = 0;
  banco.linhas = [
    mov('PLAN-programacao-Jan-L2', 'aluguel', 900, '2026-01-05'), mov('PLAN-programacao-Jan-L3', 'energia', 300, '2026-01-06'), mov('PLAN-programacao-Jan-L4', 'agua', 80, '2026-01-07'),
    mov('IMPORT-CONTAS-PAGAR-1-9', 'Tarifa PIX', 7, '2026-02-10'),
  ];
  useStore.setState({
    empresas: [{ id: 4, nome: 'RA TELECOM', cnpj: '' }] as any, movimentos: [], planoDespesas: [], planoReceitas: [],
    bancos: [{ id: 13, nome: ACAI, empresaNome: 'RA', saldoInicial: 0 }] as any,
    gravarMovimentosLote: async (m: Movimento[]) => { gravados.push(...m); }, addAtividade: () => {}, removerMovimentosLocal: () => {},
  } as any);
});

async function abrir(nome: string) {
  const r = render(<ImportarPlanilha />);
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], nome)] } });
  await screen.findByText('Resumo antes de importar');
  return r;
}

describe('Importar Contas a Pagar: nome de arquivo repetido e "já importada" pelo conteúdo', () => {
  it('avisa antes de começar e só libera a importação com a confirmação; a linha de mesmo conteúdo não é gravada', async () => {
    const r = await abrir('programacao.xlsx');
    const aviso = await r.findByRole('alert', { name: 'Nome de arquivo repetido' });
    expect(aviso.textContent).toContain(`Já existe um arquivo com este nome importado em 3 linhas (conta ${ACAI}). Renomeie ou confirme que é outra planilha.`);
    const importar = await r.findByRole('button', { name: /^Importar 1 lançamento/ });
    expect((importar as HTMLButtonElement).disabled).toBe(true);
    expect(r.getByText(/^Já importada: lançamento existente na conta .* em 10\/02\/2026/)).toBeTruthy();
    fireEvent.click(r.getByLabelText('Confirmo que é outra planilha'));
    expect((importar as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(importar);
    await waitFor(() => expect(gravados).toHaveLength(1));
    expect(gravados[0]).toMatchObject({ item: 'tarifa nova', valor: 50 });
    expect(gravados[0].id).toMatch(/^PLAN-programacao-Fev-L2-[0-9a-z]{6}$/);
  });

  it('nome novo: sem aviso', async () => {
    const r = await abrir('programacao_fev.xlsx');
    await r.findByRole('button', { name: /^Importar 1 lançamento/ });
    expect(r.queryByRole('alert', { name: 'Nome de arquivo repetido' })).toBeNull();
  });
});
