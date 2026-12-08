import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

// Extratos sintéticos (layout CSV do Bradesco). 26809-7 e 37238-2 estão no mapa da importação (LA).
const cab = (conta: string | null, op = '04/11/2026') => [conta ? `Extrato de: Agência: 1234 | Conta: ${conta}` : 'Extrato de: CONTA TESTE', `Data da operação: ${op}`, 'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)'];
const TEXTOS: Record<string, string> = {
  'a.csv': [...cab('26809-7'), '02/11/2026;TARIFA BANCARIA CESTA;55;;10,00;', '03/11/2026;PIX RECEBIDO REM: CLIENTE A;77;100,00;;', '04/11/2026;TARIFA BANCARIA NOVA;99;;3,00;'].join('\n'),
  'b.csv': [...cab('26809-7'), '03/11/2026;PIX RECEBIDO REM: CLIENTE A;77;100,00;;', '03/11/2026;TARIFA BANCARIA DOC;88;;5,00;'].join('\n'),
  'c.csv': [...cab(null), '02/11/2026;TARIFA BANCARIA CESTA;12;;7,00;'].join('\n'),
  'd.csv': 'arquivo sem extrato',
  'e.csv': [...cab('37238-2'), '02/11/2026;TARIFA BANCARIA CESTA;13;;8,00;'].join('\n'),
};
vi.mock('@/lib/extrato-parser', async orig => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async (f: File) => TEXTOS[f.name] ?? '' }));
const sb = vi.hoisted(() => ({ existentes: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => { let banco = ''; const q: any = { select: () => q, gte: () => q, lte: () => q, order: () => q, ilike: (_: string, v: string) => { banco = v; return q; },
    // ilike do PostgREST: % = qualquer texto; sem diferença de maiúsculas.
    limit: async () => ({ data: sb.existentes.filter(e => new RegExp(`^${banco.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i').test(e.banco)).map(e => ({ id: e.id, dados: e })), error: null }) }; return q; } },
}));
const aud = vi.hoisted(() => ({ importacoes: [] as any[] }));
vi.mock('@/lib/auditoria', async orig => ({ ...(await orig<typeof import('@/lib/auditoria')>()), registrarImportacao: (x: any) => aud.importacoes.push(x) }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));

import { useStore } from '@/lib/store';
import { ImportarExtratos } from '@/components/pages/importar-extratos';
import { definirEmpresasLiberadas } from '@/lib/utils';

const BANCOS = [
  { id: 1, nome: 'AUGUSTO CORREA / 26809-7', empresaNome: 'LA', filial: 'Filial - Augusto Correa', saldoInicial: 0, tipo: 'banco', ativa: true },
  { id: 2, nome: 'OUTRA CONTA / 11111-1', empresaNome: 'LA', filial: 'Filial - Outra', saldoInicial: 0, tipo: 'banco', ativa: true },
];
let gravados: any[][] = [];
beforeEach(() => {
  cleanup(); gravados = []; aud.importacoes = []; sb.existentes = [];
  useStore.setState({ bancos: BANCOS as any, empresas: [{ id: 1, nome: 'LA' }] as any, planoDespesas: [], planoReceitas: [], addAtividade: () => {},
    gravarExtrato: async (movs: any[]) => { if (movs.some(m => m.banco === 'OUTRA CONTA / 11111-1')) throw new Error('falha de rede (simulada)'); gravados.push(movs); return { gravados: movs, duplicadas: [] }; },
    addMovimentos: () => { throw new Error('o lote não usa addMovimentos'); } } as any);
});
afterEach(() => definirEmpresasLiberadas(null));

const linhaDo = (arquivo: string) => document.querySelector(`tr[data-arquivo="${arquivo}"]`) as HTMLElement;

async function abrirLote(nomes: string[]) {
  const r = render(<ImportarExtratos />);
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: nomes.map(n => new File(['x'], n)) } });
  expect(screen.getByText(`${nomes.length} arquivos selecionados (importação em lote)`)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: `Processar ${nomes.length} arquivos` }));
  await waitFor(() => expect(nomes.every(n => { const s = linhaDo(n)?.getAttribute('data-situacao'); return !!s && s !== 'carregando'; })).toBe(true), { timeout: 5000 });
}

describe('Importar Extratos em lote', () => {
  it('um arquivo só continua no fluxo de um arquivo', () => {
    const r = render(<ImportarExtratos />);
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'a.csv')] } });
    expect(screen.getByRole('button', { name: 'Processar Arquivo' })).toBeTruthy();
    expect(screen.queryByText(/importação em lote/)).toBeNull();
  });

  it('conferência por arquivo, escolha manual, só os prontos são gravados, falha de um não derruba os outros e resumo por arquivo', async () => {
    await abrirLote(['a.csv', 'b.csv', 'c.csv', 'd.csv', 'e.csv']);
    const sit = (n: string) => linhaDo(n).getAttribute('data-situacao');
    expect(sit('a.csv')).toBe('pronto');
    expect(sit('b.csv')).toBe('com_existentes');            // o PIX de 100,00 já vem do a.csv (mesmo lote)
    expect(sit('c.csv')).toBe('conferir_conta');            // sem conta no arquivo
    expect(sit('d.csv')).toBe('erro_leitura');
    expect(sit('e.csv')).toBe('conferir_conta');            // 37238-2 não está no cadastro
    expect(linhaDo('a.csv').textContent).toContain('Agência 1234 · Conta 26809-7');
    expect(linhaDo('a.csv').textContent).toContain('02/11/2026 a 04/11/2026');
    expect(linhaDo('e.csv').textContent).toContain('não está no cadastro');

    // Escolha manual (só contas permitidas) para o arquivo sem conta.
    fireEvent.change(within(linhaDo('c.csv')).getByLabelText('Conta de c.csv'), { target: { value: '2' } });
    await waitFor(() => expect(sit('c.csv')).toBe('pronto'));
    // Remover um arquivo do lote.
    fireEvent.click(screen.getByRole('button', { name: 'Remover e.csv do lote' }));
    await waitFor(() => expect(linhaDo('e.csv')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Importar 3 arquivo(s) pronto(s)' }));
    await waitFor(() => expect(document.querySelector('[data-resumo-lote]')).toBeTruthy(), { timeout: 5000 });

    // a.csv: 2 criados (o de 04/11 é depois do corte); b.csv: só a tarifa nova; c.csv falhou sem afetar os demais.
    expect(gravados.map(l => l.map(m => m.valor))).toEqual([[10, 100], [5]]);
    expect(gravados.flat().every(m => m.status === 'pendente' && m.origem === 'extrato' && m.empresaNome === 'LA' && m.filial === 'Filial - Augusto Correa' && m.banco === 'AUGUSTO CORREA / 26809-7')).toBe(true);
    const resumo = (n: string) => document.querySelector(`[data-resumo-arquivo="${n}"]`) as HTMLElement;
    expect(resumo('a.csv').querySelector('[data-resultado]')!.textContent).toBe('Importado');
    expect(resumo('a.csv').textContent).toContain('2 criado(s) · 0 já existiam · 0 conferir · 1 depois do corte');
    expect(resumo('a.csv').textContent).toContain('Depois do corte (não importadas) (1)');
    expect(resumo('a.csv').textContent).toMatch(/04\/11\/2026.*TARIFA BANCARIA NOVA.*R\$\s*3,00/);
    expect(resumo('a.csv').textContent).toContain('importe este arquivo sozinho');
    expect(resumo('b.csv').textContent).toContain('1 criado(s) · 1 já existiam');
    expect(resumo('c.csv').querySelector('[data-resultado]')!.textContent).toBe('Falhou');
    expect(resumo('c.csv').textContent).toContain('falha de rede (simulada)');
    expect(resumo('d.csv').querySelector('[data-resultado]')!.textContent).toBe('Não importado · Erro de leitura');
    expect(aud.importacoes.map(x => [x.arquivo, x.total])).toEqual([['a.csv', 2], ['b.csv', 1]]);
  });

  it('conta de grupo sem acesso: "Sem permissão" e não é importada', async () => {
    definirEmpresasLiberadas(['RA']);
    await abrirLote(['a.csv', 'd.csv']);
    expect(linhaDo('a.csv').getAttribute('data-situacao')).toBe('sem_permissao');
    expect(within(linhaDo('a.csv')).getByText('Sem permissão')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Importar 0 arquivo(s) pronto(s)' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lançamento já gravado no banco: reconhecido pelo Dcto. e não é gravado de novo', async () => {
    sb.existentes = [{ id: 'g1', banco: 'AUGUSTO CORREA / 26809-7', item: 'TARIFA BANCARIA CESTA - Tarifas', valor: 10, formaPagamento: 'SAÍDA', dataPagamento: '2026-11-02', origem: 'extrato', status: 'conciliado', documentoBanco: { documento: '55' } }];
    await abrirLote(['a.csv', 'd.csv']);
    expect(linhaDo('a.csv').getAttribute('data-situacao')).toBe('com_existentes');
    fireEvent.click(screen.getByRole('button', { name: 'Importar 1 arquivo(s) pronto(s)' }));
    await waitFor(() => expect(document.querySelector('[data-resumo-lote]')).toBeTruthy(), { timeout: 5000 });
    expect(gravados.map(l => l.map(m => m.valor))).toEqual([[100]]);
  });
});
