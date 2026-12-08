import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { alteracaoDoVencimento, motivoVencimentoBloqueado, MSG_VENCIMENTO_CONCILIADO, MSG_VENCIMENTO_INVALIDO, MSG_VENCIMENTO_PAGO } from '@/lib/vencimento-edicao';

// Lançamentos sintéticos.
const base = (x: Record<string, unknown> = {}) => ({
  id: 'r1', item: 'Venda teste', valor: 100, classificacao: 'RECEITAS', planoContas: 'Cartão', banco: 'CONTA TESTE / 99999-9', filial: 'Filial - Açailândia',
  empresaNome: 'RA', competencia: '2026-11', dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '', status: 'pendente',
  origem: 'manual', lote: 'IMPORT-PLANILHA-1', ...x,
}) as any;

describe('vencimento na edição: regra', () => {
  it('editável em lançamento importado ou manual, ainda não pago nem conciliado; grava só dataVencimento', () => {
    expect(motivoVencimentoBloqueado(base())).toBeNull();
    expect(alteracaoDoVencimento(base(), '2026-12-05')).toEqual({ campos: { dataVencimento: '2026-12-05' } });
    // manual com lançamento = vencimento: o lançamento acompanha (regra que já existia)
    expect(alteracaoDoVencimento(base({ lote: 'MANUAL-1' }), '2026-12-05')).toEqual({ campos: { dataVencimento: '2026-12-05', dataLancamento: '2026-12-05' } });
  });

  it('pago ou conciliado: bloqueado com o motivo e nada é gravado', () => {
    expect(motivoVencimentoBloqueado(base({ dataPagamento: '2026-11-12' }))).toBe(MSG_VENCIMENTO_PAGO);
    expect(motivoVencimentoBloqueado(base({ status: 'conciliado' }))).toBe(MSG_VENCIMENTO_CONCILIADO);
    expect(alteracaoDoVencimento(base({ dataPagamento: '2026-11-12' }), '2026-12-05')).toEqual({ campos: {} });
    expect(alteracaoDoVencimento(base({ status: 'conciliado' }), '2026-12-05')).toEqual({ campos: {} });
  });

  it('data inválida não grava; sem mudança não grava nada', () => {
    expect(alteracaoDoVencimento(base(), '05/12/2026')).toEqual({ erro: MSG_VENCIMENTO_INVALIDO, campos: {} });
    expect(alteracaoDoVencimento(base(), '2026-13-40').erro).toBe(MSG_VENCIMENTO_INVALIDO);
    expect(alteracaoDoVencimento(base(), '2026-11-10')).toEqual({ campos: {} });
    expect(alteracaoDoVencimento(base(), '')).toEqual({ campos: {} });
  });
});

// ---------------- Tela: edição de receita (diálogo) ----------------
const sb = vi.hoisted(() => ({ toasts: [] as string[] }));
vi.mock('@/lib/correcoes-pagamentos.functions', () => ({ moverEmpresa: vi.fn() }));
vi.mock('@tanstack/react-start', async importOriginal => ({ ...(await importOriginal<typeof import('@tanstack/react-start')>()), useServerFn: (f: unknown) => f }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ update: () => ({ eq: () => ({ then: () => {} }) }) }) } }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {}, warning: () => {} } }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';

function abrir(m: any) {
  const atualizados: [string, any][] = [];
  const mes = String(m.dataVencimento).slice(0, 7);
  useStore.setState({
    empresaSelecionada: 'Todas', empresas: [{ nome: 'RA' }], mesAno: mes, modoCompetencia: false, dataReferencia: 'pagamento', bancos: [],
    planoReceitas: [{ codigo: '1.1.1', nome: 'Cartão', categoria: 'RECEITAS', codigoCategoria: '1.1' }],
    periodos: { [`pagamento:${mes}`]: { status: 'ok', movimentos: [m] } },
    updateMovimento: (id: string, u: any) => atualizados.push([id, u]),
  } as any);
  render(<Receitas />);
  fireEvent.click(screen.getByTitle('Editar'));
  return { atualizados, dlg: screen.getByRole('dialog', { name: 'Editar lançamento' }) };
}

describe('vencimento na edição: tela', () => {
  beforeEach(() => { cleanup(); sb.toasts = []; });

  it('receita importada e pendente: campo editável; salva só dataVencimento (sem pagamento, status, valor ou conciliação)', () => {
    const { atualizados, dlg } = abrir(base());
    const campo = within(dlg).getByLabelText('Vencimento') as HTMLInputElement;
    expect(campo.disabled).toBe(false);
    expect(campo.value).toBe('2026-11-10');
    fireEvent.change(campo, { target: { value: '2026-11-25' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    expect(atualizados).toHaveLength(1);
    const [id, campos] = atualizados[0]!;
    expect(id).toBe('r1');
    expect(campos.dataVencimento).toBe('2026-11-25');
    for (const k of ['dataPagamento', 'status', 'valor', 'conciliadoCom', 'dataLancamento', 'competenciaManual']) expect(campos).not.toHaveProperty(k);
  });

  it('receita paga: campo bloqueado e motivo visível', () => {
    const { dlg } = abrir(base({ dataPagamento: '2026-11-12' }));
    expect((within(dlg).getByLabelText('Vencimento') as HTMLInputElement).disabled).toBe(true);
    expect(dlg.querySelector('[data-vencimento-bloqueado]')!.textContent).toBe(MSG_VENCIMENTO_PAGO);
  });

  it('receita conciliada: campo bloqueado e motivo visível', () => {
    const { dlg } = abrir(base({ status: 'conciliado', dataPagamento: '' }));
    expect((within(dlg).getByLabelText('Vencimento') as HTMLInputElement).disabled).toBe(true);
    expect(dlg.querySelector('[data-vencimento-bloqueado]')!.textContent).toBe(MSG_VENCIMENTO_CONCILIADO);
  });
});
