import { describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], chamadas: 0 }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => { sb.chamadas++; return {}; }, auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: (_c: string, meses: string[]) => ({ movimentos: meses.length ? sb.movimentos : [], carregando: false }) }));

import { ConferenciaPlanilha } from '@/components/conferencia-planilha';
import type { ResumoDia } from '@/lib/calendar-utils';

// Dados sintéticos: conta fictícia, outubro/2026.
const CONTA = 'BB 1111-1';
const dias: ResumoDia[] = Array.from({ length: 31 }, (_, i) => {
  const data = `2026-10-${String(i + 1).padStart(2, '0')}`;
  const saidas = data === '2026-10-05' ? 100 : 0;
  return { data, entradas: 0, saidas, resultado: -saidas, acumulado: 0, movimentos: [], transferencias: 0 };
});
const CSV = ['Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)', '05/10/2026;PAGTO FORNECEDOR;1;;100,00;900,00', '12/10/2026;TARIFA PACOTE;2;;12,50;887,50', '03/11/2026;PIX RECEBIDO;3;9,00;;896,50'].join('\n');
const props = (conta?: string) => ({ dias, saldoAbertura: 1000, conta, ano: 2026, mes: 10, referencia: 'pagamento' as const, filtro: () => true, separarTransferencias: !conta, bancos: [], onVerDia: () => {} });

// jsdom não tem File.arrayBuffer (o navegador tem): lê pelo FileReader.
if (!(File.prototype as any).arrayBuffer) {
  (File.prototype as any).arrayBuffer = function (this: File) {
    return new Promise<ArrayBuffer>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.onerror = erro; r.readAsArrayBuffer(this); });
  };
}

beforeEach(() => {
  cleanup(); sb.chamadas = 0;
  sb.movimentos = [
    { id: 'a1', origem: 'manual', status: 'conciliado', conciliadoCom: 'X', banco: CONTA, classificacao: 'DESPESAS', planoContas: 'Material', item: 'Fornecedor', valor: 100, dataPagamento: '2026-10-05' },
    { id: 'b2', origem: 'manual', status: 'pendente', banco: CONTA, classificacao: 'DESPESAS', planoContas: 'Internet', item: 'Internet', valor: 80, dataPagamento: '2026-10-09' },
    { id: 'c3', origem: 'manual', status: 'pendente', banco: 'SICREDI 2222-2', classificacao: 'DESPESAS', planoContas: 'Luz', item: 'Outra conta', valor: 80, dataPagamento: '2026-10-09' },
  ];
});

describe('Conferência com extrato bancário (tela)', () => {
  it('exige a conta; a planilha continua sendo a opção padrão', () => {
    render(<ConferenciaPlanilha {...props()} />);
    expect(screen.getByText('Importar planilha')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Extrato bancário' }));
    expect(screen.getByText(/Escolha uma conta em "Conta para análise"/)).toBeTruthy();
  });
  it('lê o CSV, mostra os dias, as listas e avisa a linha de outro mês; não grava nada', async () => {
    render(<ConferenciaPlanilha {...props(CONTA)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Extrato bancário' }));
    const arquivo = new File([CSV], 'extrato.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('Arquivo do extrato'), { target: { files: [arquivo] } });
    const tabela = await screen.findByRole('table', { name: 'Conferência do extrato por dia' });
    expect(tabela.querySelector('[data-dia="2026-10-05"]')!.getAttribute('data-situacao')).toBe('Bate');
    expect(tabela.querySelector('[data-dia="2026-10-12"]')!.getAttribute('data-situacao')).toBe('Só no extrato');
    expect(screen.getByText(/1 linha\(s\) de outro mês ignorada/)).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Só no app' })).getAllByText('Internet').length).toBeGreaterThan(0));
    expect(within(screen.getByRole('table', { name: 'Só no app' })).queryByText('Outra conta')).toBeNull();
    expect(within(screen.getByRole('table', { name: 'Só no extrato' })).getByText('TARIFA PACOTE')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Exportar XLSX/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Extrato com situação no app/ })).toBeTruthy();
    // Detalhe do dia com diferença: as linhas do extrato do dia e a situação no app.
    fireEvent.click(screen.getByRole('button', { name: 'Ver linhas de 12/10/2026' }));
    const detalhe = screen.getByRole('table', { name: 'Extrato de 12/10/2026' });
    expect(detalhe.querySelector('[data-linha-extrato]')!.textContent).toContain('TARIFA PACOTE');
    expect(detalhe.querySelector('[data-linha-extrato]')!.getAttribute('data-encontrado')).toBe('nao');
    expect(screen.queryByRole('button', { name: 'Ver linhas de 05/10/2026' })).toBeNull(); // dia que bate não tem detalhe
    expect(sb.chamadas).toBe(0); // nenhuma consulta/gravação direta no banco
  });
});
