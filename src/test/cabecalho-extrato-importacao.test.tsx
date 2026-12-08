import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

// Extratos sintéticos (layout CSV do Bradesco). 26809-7 está no mapa da importação (AUGUSTO CORREA, LA,
// "Filial - Augusto Correa"); 99999-9 não está (conta não identificada).
const csv = (conta: string) => [`Extrato de: Agência: 1234 | Conta: ${conta}`, 'Data da operação: 04/11/2026', 'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  '02/11/2026;TARIFA BANCARIA CESTA;55;;10,00;', '03/11/2026;PIX RECEBIDO REM: CLIENTE A;77;100,00;;'].join('\n');
const TEXTOS: Record<string, string> = { 'mapa.csv': csv('26809-7'), 'fora.csv': csv('99999-9') };
vi.mock('@/lib/extrato-parser', async orig => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async (f: File) => TEXTOS[f.name] ?? '' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => { const q: any = { select: () => q, gte: () => q, lte: () => q, order: () => q, ilike: () => q, limit: async () => ({ data: [], error: null }), gt: () => q }; return q; } },
}));
vi.mock('@/lib/auditoria', async orig => ({ ...(await orig<typeof import('@/lib/auditoria')>()), registrarImportacao: () => {} }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));

import { useStore } from '@/lib/store';
import { ImportarExtratos } from '@/components/pages/importar-extratos';
import { definirEmpresasLiberadas } from '@/lib/utils';

const AUGUSTO = { id: 1, nome: 'AUGUSTO CORREA / 26809-7', empresaNome: 'LA', filial: 'Filial - Augusto Correa', saldoInicial: 0, tipo: 'banco', ativa: true };
const OUTRA = { id: 2, nome: 'OUTRA CONTA / 11111-1', empresaNome: 'LA', filial: 'Filial - Outra', saldoInicial: 0, tipo: 'banco', ativa: true };
const DE_RA = { id: 3, nome: 'CONTA RA / 22222-2', empresaNome: 'RA', filial: 'Filial - RA', saldoInicial: 0, tipo: 'banco', ativa: true };
let criados: any[] = [];
const preparar = (bancos: any[]) => useStore.setState({ empresas: [], bancos, planoDespesas: [], planoReceitas: [], addAtividade: () => {}, gravarExtrato: async (m: any[]) => { criados.push(...m); return { gravados: m, duplicadas: [] }; } } as any);
beforeEach(() => { cleanup(); criados = []; });
afterEach(() => definirEmpresasLiberadas(null));

const cartao = (nome: string) => document.querySelector(`[data-cabecalho-extrato] [data-cartao="${nome}"]`) as HTMLElement;
async function abrir(arquivo: string) {
  const r = render(<ImportarExtratos />);
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], arquivo)] } });
  fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
  await screen.findByRole('button', { name: 'Classificar' });
}

describe('Importar Extratos · de quem é o extrato', () => {
  it('conta identificada pelo número: conta (com agência), empresa, filial, período e corte, nas três etapas', async () => {
    preparar([AUGUSTO, OUTRA]);
    await abrir('mapa.csv');
    expect(cartao('linhas').textContent).toContain('2');
    expect(cartao('arquivo').textContent).toContain('mapa.csv');
    expect(cartao('conta').textContent).toBe('ContaAUGUSTO CORREA / 26809-7Agência 1234');
    expect(cartao('empresa').textContent).toBe('EmpresaLA');
    expect(cartao('filial').textContent).toBe('FilialFilial - Augusto Correa');
    expect(cartao('periodo').textContent).toBe('Período lido02/11/2026 a 03/11/2026');
    expect(cartao('corte').textContent).toBe('Data de corte03/11/2026');
    expect(document.querySelector('[data-conferir-conta]')).toBeNull();
    expect(document.querySelector('[data-escolha-conta]')).toBeNull();
    const classificar = screen.getByRole('button', { name: 'Classificar' }) as HTMLButtonElement;
    expect(classificar.disabled).toBe(false);
    fireEvent.click(classificar);
    // Classificar: o mesmo cabeçalho no topo.
    await waitFor(() => expect(cartao('conta').textContent).toContain('AUGUSTO CORREA / 26809-7'));
    expect(cartao('empresa').textContent).toBe('EmpresaLA');
    const enviar = await screen.findByRole('button', { name: /^Enviar \d+ para Validação$/ });
    await waitFor(() => expect((enviar as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(enviar);
    // Enviar para validação: o mesmo cabeçalho até o fim.
    await screen.findByText('Lote enviado para validação!');
    expect(cartao('filial').textContent).toBe('FilialFilial - Augusto Correa');
    expect(criados.every(m => m.banco === 'AUGUSTO CORREA / 26809-7' && m.empresaNome === 'LA' && m.filial === 'Filial - Augusto Correa')).toBe(true);
  });

  it('empresa/filial do arquivo diferente do cadastro: aviso "Conferir conta" com os dois valores (sem bloquear)', async () => {
    preparar([{ ...AUGUSTO, empresaNome: 'M2', filial: 'Filial - Bragança' }]);
    await abrir('mapa.csv');
    const aviso = document.querySelector('[data-conferir-conta]') as HTMLElement;
    expect(aviso.textContent).toContain('Conferir conta');
    expect(aviso.textContent).toContain('Arquivo: AUGUSTO CORREA / 26809-7 · LA · Filial - Augusto Correa');
    expect(aviso.textContent).toContain('Cadastro de contas: AUGUSTO CORREA / 26809-7 · M2 · Filial - Bragança');
    expect((screen.getByRole('button', { name: 'Classificar' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('conta não identificada: "Não identificada" em amarelo, Classificar bloqueado até escolher (só contas permitidas); empresa e filial da conta escolhida', async () => {
    definirEmpresasLiberadas(['LA']);
    preparar([AUGUSTO, OUTRA, DE_RA]);
    await abrir('fora.csv');
    for (const c of ['conta', 'empresa', 'filial']) {
      expect(cartao(c).textContent).toContain('Não identificada');
      expect(cartao(c).className).toContain('bg-amber-50');
    }
    expect(cartao('conta').textContent).toContain('Número lido: 99999-9');
    expect((screen.getByRole('button', { name: 'Classificar' }) as HTMLButtonElement).disabled).toBe(true);
    const sel = screen.getByLabelText('Conta do extrato') as HTMLSelectElement;
    expect([...sel.options].map(o => o.value).filter(Boolean).sort()).toEqual(['1', '2']); // a conta da RA (sem acesso) não aparece
    fireEvent.change(sel, { target: { value: '2' } });
    expect(cartao('conta').textContent).toContain('OUTRA CONTA / 11111-1');
    expect(cartao('empresa').textContent).toBe('EmpresaLA');
    expect(cartao('filial').textContent).toBe('FilialFilial - Outra');
    expect((screen.getByRole('button', { name: 'Classificar' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));
    const enviar = await screen.findByRole('button', { name: /^Enviar \d+ para Validação$/ });
    await waitFor(() => expect((enviar as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(enviar);
    await screen.findByText('Lote enviado para validação!');
    expect(criados.length).toBeGreaterThan(0);
    expect(criados.every(m => m.banco === 'OUTRA CONTA / 11111-1' && m.empresaNome === 'LA' && m.filial === 'Filial - Outra')).toBe(true);
  });

  it('lote: no cabeçalho de cada arquivo, a data de corte e "Não identificada" em destaque', async () => {
    preparar([AUGUSTO]);
    const r = render(<ImportarExtratos />);
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: ['mapa.csv', 'fora.csv'].map(n => new File(['x'], n)) } });
    fireEvent.click(screen.getByRole('button', { name: 'Processar 2 arquivos' }));
    const linha = (n: string) => document.querySelector(`tr[data-arquivo="${n}"]`) as HTMLElement;
    await waitFor(() => expect(linha('mapa.csv')?.getAttribute('data-situacao')).toBe('pronto'));
    await waitFor(() => expect(linha('fora.csv')?.getAttribute('data-situacao')).toBe('conferir_conta'));
    expect(within(linha('mapa.csv')).getByText('Corte: 03/11/2026')).toBeTruthy();
    expect(linha('mapa.csv').textContent).toContain('LA · Filial - Augusto Correa');
    expect(linha('fora.csv').querySelector('[data-nao-identificada]')!.textContent).toBe('Não identificada');
  });
});
