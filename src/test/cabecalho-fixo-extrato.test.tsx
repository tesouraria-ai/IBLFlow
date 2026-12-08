import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

// Extrato sintético com linhas suficientes para rolar a área da tabela.
const CSV = [
  'Extrato de: Agência: 1234 | Conta: 99999-9',
  'Data da operação: 04/11/2026',
  'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  ...Array.from({ length: 40 }, (_, i) => `03/11/2026;TARIFA TESTE ${i + 1};${1000 + i};;${i + 1},00;`),
].join('\n');

vi.mock('@/lib/extrato-parser', async (orig) => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async () => CSV }));
vi.mock('@/lib/classificador', async (orig) => ({
  ...(await orig<typeof import('@/lib/classificador')>()),
  classificarMovimento: () => ({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', centroCusto: '' }),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => { const q: any = { select: () => q, gte: () => q, lte: () => q, order: () => q, ilike: () => q, limit: async () => ({ data: [], error: null }), gt: () => q }; return q; } },
}));
vi.mock('@/lib/auditoria', () => ({ registrarImportacao: () => {} }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));

import { useStore } from '@/lib/store';
import { ImportarExtratos } from '@/components/pages/importar-extratos';

/** Conta 99999-9 não está no mapa da importação: "Não identificada"; escolhe a conta cadastrada (id 1) para continuar. */
const escolherConta = () => { const sel = screen.queryByLabelText('Conta do extrato'); if (sel) fireEvent.change(sel, { target: { value: '1' } }); };

/** Cabeçalho da tabela dentro da área de rolagem: fixo no topo, opaco e acima das linhas. */
function conferirCabecalho(regiao: string) {
  const area = screen.getByRole('region', { name: regiao });
  expect(area.className).toMatch(/overflow-x-auto/);
  expect(area.className).toMatch(/max-h-\[400px\]/);
  const thead = area.querySelector('table > thead') as HTMLElement;
  expect(thead).toBeTruthy();
  const classes = thead.className.split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(['sticky', 'top-0', 'z-10', 'bg-muted']));
  // fundo opaco: nada de transparência (bg-muted/50)
  expect(classes.some(c => /^bg-.*\/\d+$/.test(c))).toBe(false);
  // borda inferior discreta separando do conteúdo que rola
  expect(thead.className).toMatch(/shadow-\[0_1px_0_0_var\(--color-border\)\]/);
  // o cabeçalho é o primeiro elemento da tabela, antes das linhas
  expect(thead.nextElementSibling?.tagName).toBe('TBODY');
  return area;
}

describe('Importar Extratos · cabeçalho fixo e opaco ao rolar', () => {
  beforeEach(() => {
    cleanup();
    useStore.setState({ empresas: [], bancos: [{ id: 1, nome: 'CONTA TESTE / 99999-9', empresaNome: 'RA' }] as any, planoDespesas: [], planoReceitas: [],
      addMovimentos: () => {}, addAtividade: () => {} } as any);
  });

  it('etapa Conferir e etapa Classificar: thead sticky top-0 z-10 bg-muted com borda inferior', async () => {
    const r = render(<ImportarExtratos />);
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'extrato.csv')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
    await screen.findByRole('button', { name: 'Classificar' });
    const conferir = conferirCabecalho('Linhas do extrato');
    expect(conferir.querySelectorAll('tbody tr').length).toBe(40);

    escolherConta(); fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));
    await screen.findByRole('button', { name: /^Enviar \d+ para Validação$/ });
    const classificar = conferirCabecalho('Classificação do extrato');
    expect(classificar.querySelectorAll('tbody tr').length).toBe(40);
  });
});

describe('Barras de rolagem: regra global', () => {
  const css = readFileSync(resolve(__dirname, '../styles.css'), 'utf8');

  it('largas (12 px vertical, 14 px horizontal), alça escura com borda, hover na cor primária e canto como o trilho', () => {
    expect(css).toMatch(/(^|\n)::-webkit-scrollbar \{ width: 12px; height: 14px; \}/);
    expect(css).toMatch(/(^|\n)::-webkit-scrollbar-track \{ background: var\(--color-muted\); \}/);
    expect(css).toMatch(/(^|\n)::-webkit-scrollbar-thumb \{[^}]*background: var\(--color-muted-foreground\);[^}]*border: 3px solid var\(--color-muted\);/);
    expect(css).toMatch(/(^|\n)::-webkit-scrollbar-thumb:hover \{ background: var\(--color-primary\); \}/);
    expect(css).toMatch(/(^|\n)::-webkit-scrollbar-corner \{ background: var\(--color-muted\); \}/);
  });

  it('Firefox também (scrollbar-width e scrollbar-color globais); sem regra própria por tela', () => {
    expect(css).toMatch(/\* \{ scrollbar-width: auto; scrollbar-color: var\(--color-muted-foreground\) var\(--color-muted\); \}/);
    expect(css).not.toMatch(/\.extrato-scroll/);
    expect(css).not.toMatch(/width: 6px; height: 6px/);
  });
});
