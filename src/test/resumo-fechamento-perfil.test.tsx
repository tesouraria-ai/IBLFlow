import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// "Entra no resumo do fechamento?" por perfil: só admin e aprovador (mesmo acesso da tela Fechamento).
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'order', 'range', 'gte', 'lte', 'lt', 'in', 'or', 'is', 'eq', 'ilike']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, auth: { getUser: async () => ({ data: { user: null } }) } } };
});
const perfil = vi.hoisted(() => ({ pode: false }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => perfil.pode, consultarPodeAprovar: async () => perfil.pode, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => false, useUserEmail: () => 'x' }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, warning: () => {}, info: () => {} } }));
import { useStore } from '@/lib/store';
import { NovoLancamentoDialog } from '@/components/pages/novo-lancamento-dialog';

const CONTA = 'CONTA TESTE / 00000-0';
const PLANOS = [{ codigo: '1.3.1', nome: 'Repasse', categoria: 'REPASSES ( C )', codigoCategoria: '1.3' }];
const BANCOS = [{ id: 1, nome: CONTA, empresaNome: 'EMPRESA X', filial: 'Filial - Teste', saldoInicial: 0 }];

function novo(marcar: boolean) {
  const adicionados: Movimento[] = [];
  useStore.setState({ empresas: [{ id: 1, nome: 'EMPRESA X' }] as any, bancos: BANCOS as any, planoDespesas: [], planoReceitas: PLANOS as any, empresaSelecionada: 'EMPRESA X', addMovimentos: (m: Movimento[]) => adicionados.push(...m) } as any);
  render(<NovoLancamentoDialog tipo="receita" onClose={() => {}} />);
  const sel = (rotulo: RegExp, valor: string) => fireEvent.change(screen.getByText(rotulo).closest('label')!.querySelector('select,textarea,input')!, { target: { value: valor } });
  fireEvent.change(screen.getByLabelText('Vencimento'), { target: { value: '2026-11-20' } });
  sel(/Filial da despesa/, 'Filial - Teste'); sel(/Classificação · Plano \*/, 'REPASSES ( C )\u0001Repasse'); // campo único Classificação · Plano
  sel(/Descrição/, 'Repasse Coelho'); sel(/Forma de pagamento/, 'Pix'); sel(/Banco ou caixa/, CONTA);
  fireEvent.change(screen.getByLabelText('Valor'), { target: { value: '100,00' } });
  const caixa = screen.queryByLabelText('Entra no resumo do fechamento?');
  if (marcar && caixa) fireEvent.click(caixa);
  fireEvent.click(screen.getByRole('button', { name: 'Salvar lançamento' }));
  return { adicionados, caixa };
}

afterEach(() => { cleanup(); perfil.pode = false; });

describe('Novo lançamento: "Entra no resumo do fechamento?" por perfil', () => {
  it('analista: sem a caixa e sem o texto explicativo; grava sem a flag', () => {
    perfil.pode = false;
    const { adicionados, caixa } = novo(true);
    expect(caixa).toBeNull();
    expect(screen.queryByText(/só acrescenta o lançamento à guia Resumo saldos/)).toBeNull();
    expect(adicionados).toHaveLength(1);
    expect(adicionados[0]).not.toHaveProperty('entraResumoFechamento');
  });
  it('aprovador ou admin: vê a caixa e grava a flag', () => {
    perfil.pode = true;
    const { adicionados, caixa } = novo(true);
    expect(caixa).toBeTruthy();
    expect(adicionados[0]).toMatchObject({ entraResumoFechamento: true });
  });
});

describe('prévia do trigger no banco', () => {
  it('recusa alterar a flag por quem não é admin/aprovador/service_role; com trava de aprovação e cópia no schema backup', async () => {
    const { readFileSync } = await import('node:fs');
    const sql = readFileSync('supabase/migrations/20261123090000_proteger_resumo_fechamento.sql', 'utf8');
    expect(sql).toMatch(/PRÉVIA — PENDENTE DE APROVAÇÃO/);
    expect(sql).toMatch(/CREATE TABLE backup\.movimentos_resumo_fechamento_20261123/);
    expect(sql).toMatch(/auth\.role\(\) IS DISTINCT FROM 'service_role'/);
    expect(sql).toMatch(/has_role\(auth\.uid\(\), 'admin'::app_role\)/);
    expect(sql).toMatch(/has_role\(auth\.uid\(\), 'aprovador'::app_role\)/);
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE ON public\.movimentos/);
    // ausente = false: gravar sem mexer na flag não dispara o bloqueio
    expect(sql).toMatch(/COALESCE\(NEW\.dados->'entraResumoFechamento', 'false'::jsonb\)/);
  });
});
