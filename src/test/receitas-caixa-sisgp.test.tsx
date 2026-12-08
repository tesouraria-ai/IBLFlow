import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

vi.mock('@/lib/store', () => ({
  useStore: (sel: (s: any) => any) => sel({ bancos: [
    { id: 1, nome: 'Dinheiro', empresaNome: 'RA', entraConciliacao: false },
    { id: 2, nome: 'Depósitos Sistema', empresaNome: 'RA', entraConciliacao: false },
  ] }),
}));

// Banco simulado: a busca do período não devolve nada (o arquivo traz tudo que é novo).
const sb = vi.hoisted(() => ({ inserts: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const q: any = {};
      for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order']) q[m] = () => q;
      q.range = () => q; q.limit = () => q; q.gt = () => q;
      q.then = (ok: any, ko?: any) => Promise.resolve({ data: [], error: null }).then(ok, ko);
      q.insert = async (linha: any) => { sb.inserts.push(...(Array.isArray(linha) ? linha : [linha])); return { error: null }; };
      return q;
    },
  },
}));

import { ReceitasCaixaSisgp } from '@/components/receitas-caixa-sisgp';

const CABECALHOS = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'usuário', 'observacoes', 'Forma de Pagamento', 'id'];
const linha = (p: Record<string, unknown>) => ({ data: '16/11/2026', Grupo: 'RA', filialMovimento: 'Açailândia', sangria: '', historico: 'VENDA', natureza: '', valor: 100, status: 'A', conta: 'CAIXA', tipoMovimento: 'C', usuário: 'LOJA', observacoes: '', 'Forma de Pagamento': 'DINHEIRO SISTEMA', id: '1', ...p });
const ABA = { nome: 'Receitas', cabecalhos: CABECALHOS, linhas: [
  linha({ id: '1', valor: 50 }),
  linha({ id: '2', Grupo: 'OLIVEIRA', filialMovimento: 'Castanhal', valor: 25 }),
  linha({ id: '3', Grupo: 'IBL NET', valor: 10 }),
  linha({ id: '4', status: 'X', valor: 5 }),
  linha({ id: '5', 'Forma de Pagamento': 'DEPOSITO SISTEMA', valor: 70 }),
] };

beforeEach(() => { sb.inserts = []; });

describe('tela de receitas do caixa SISGP', () => {
  it('mostra a prévia por empresa com cada linha fechando e o total', async () => {
    render(<ReceitasCaixaSisgp abas={[ABA as any]} />);
    await waitFor(() => expect(screen.getByText('Prévia das receitas do caixa SISGP')).toBeTruthy());
    const ra = document.querySelector('[data-receita-empresa="RA"]') as HTMLElement;
    expect(ra.getAttribute('data-fecha')).toBe('sim');
    expect(ra.textContent).toContain('fecha');
    expect(document.querySelector('[data-receita-empresa="IBL NET"]')).toBeTruthy();
    const totais = document.querySelector('[data-receita-totais]') as HTMLElement;
    expect(totais.textContent).toContain('fecha');
  });

  it('gravar exige confirmação e grava só as criadas (o desfazer aparece depois)', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ReceitasCaixaSisgp abas={[ABA as any]} />);
    const botao = await screen.findByRole('button', { name: /Gravar receitas \(3\)/ });
    fireEvent.click(botao);
    await waitFor(() => expect(sb.inserts.length).toBe(3));
    expect(sb.inserts.map(i => i.id).sort()).toEqual(['sisgp-rec-1', 'sisgp-rec-2', 'sisgp-rec-5']);
    expect(await screen.findByRole('button', { name: 'Desfazer lote' })).toBeTruthy();
  });
});
