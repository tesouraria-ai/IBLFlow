import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Extrato sintético: duas saídas (a classificação automática deixa a primeira em OUTRAS DESPESAS OPERACIONAIS / Telefonia).
const CSV = [
  'Extrato de: Agência: 1234 | Conta: 99999-9',
  'Data da operação: 04/11/2026',
  'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  '03/11/2026;PAGTO OPERADORA TELEFONE;;;120,00;',
  '03/11/2026;DEBITO AVULSO;;;30,00;',
  '03/11/2026;PIX RECEBIDO CLIENTE;;80,00;;',
].join('\n');

vi.mock('@/lib/extrato-parser', async (orig) => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async () => CSV }));
vi.mock('@/lib/classificador', async (orig) => ({
  ...(await orig<typeof import('@/lib/classificador')>()),
  classificarMovimento: (historico: string) => /TELEFONE/.test(historico)
    ? { classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Telefonia e Internet', centroCusto: '' }
    : { classificacao: '', planoContas: '', centroCusto: '' },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => { const q: any = { select: () => q, gte: () => q, lte: () => q, order: () => q, ilike: () => q, limit: async () => ({ data: [], error: null }), gt: () => q }; return q; } },
}));
vi.mock('@/lib/auditoria', () => ({ registrarImportacao: () => {} }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { useStore } from '@/lib/store';
import { ImportarExtratos } from '@/components/pages/importar-extratos';

const OUTRAS = 'OUTRAS DESPESAS OPERACIONAIS'; // código 2.7
const plano = (codigo: string, nome: string, categoria: string, codigoCategoria: string) => ({ codigo, nome, categoria, codigoCategoria });
const DESPESAS = [
  plano('2.7.01', 'Telefonia e Internet', OUTRAS, '2.7'), plano('2.7.02', 'Hotel e Hospedagem', OUTRAS, '2.7'), plano('2.7.03', 'Energia', OUTRAS, '2.7'),
  plano('2.4.01', 'Tarifas Bancárias', 'DESPESAS FINANCEIRAS', '2.4'), plano('2.10.01', 'Repasse enviado', 'REPASSES ( D )', '2.10'),
];
const RECEITAS = [plano('1.1.01', 'Pix', 'RECEITAS', '1.1'), plano('1.3.01', 'Repasse recebido', 'REPASSES ( C )', '1.3')];

const linhaDe = (texto: string) => [...document.querySelectorAll('tr[data-apos-corte]')].find(tr => tr.textContent!.includes(texto)) as HTMLElement;
// Campo único Classificação · Plano da linha (valor = classificação + plano, gravados separados).
const campo = (texto: string) => within(linhaDe(texto)).getByLabelText(/^Classificação · Plano de/) as HTMLSelectElement;
const valor = (classificacao: string, plano: string) => `${classificacao}\u0001${plano}`;
const busca = () => screen.getByRole('combobox', { name: /^Buscar em / });
const opcoes = () => within(screen.getByRole('listbox')).queryAllByRole('option').map(o => o.textContent);

const escolher = (sel: HTMLSelectElement, texto: string) => {
  fireEvent.mouseDown(sel, { button: 0 });
  fireEvent.change(busca(), { target: { value: texto } });
  fireEvent.keyDown(busca(), { key: 'Enter' });
};

async function abrir() {
  const r = render(<ImportarExtratos />);
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'extrato.csv')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
  await screen.findByRole('button', { name: 'Classificar' });
  const conta = screen.queryByLabelText('Conta do extrato'); if (conta) fireEvent.change(conta, { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));
  await screen.findByRole('button', { name: /^Enviar \d+ para Validação$/ });
}

describe('Importar Extratos · revisão: campo único Classificação · Plano (só da lista)', () => {
  beforeEach(() => {
    cleanup(); localStorage.clear();
    useStore.setState({ empresas: [], bancos: [{ id: 1, nome: 'CONTA TESTE / 99999-9', empresaNome: 'RA' }] as any, planoDespesas: DESPESAS, planoReceitas: RECEITAS,
      gravarExtrato: async (m: Movimento[]) => ({ gravados: m, duplicadas: [] }), addAtividade: () => {} } as any);
  });

  it('um campo só por linha, sem <input list>/<datalist>; a coluna é "Classificação · Plano"', async () => {
    await abrir();
    expect(document.querySelectorAll('input[list], datalist')).toHaveLength(0);
    expect(campo('OPERADORA').tagName).toBe('SELECT');
    expect(within(linhaDe('OPERADORA')).queryByLabelText(/^Plano de contas de/)).toBeNull();
    expect(within(linhaDe('OPERADORA')).queryByLabelText(/^Classificação de/)).toBeNull();
    expect([...document.querySelectorAll('th')].map(th => th.textContent)).toContain('Classificação · Plano');
  });

  it('linha de SAÍDA só mostra despesas; linha de ENTRADA só receitas', async () => {
    await abrir();
    const rotulos = (sel: HTMLSelectElement) => [...sel.options].map(o => String(o.textContent)).filter(r => !/^Escolha|fora d/.test(r));
    expect(rotulos(campo('DEBITO AVULSO')).every(r => !/^RECEITAS|^REPASSES \( C \)/.test(r))).toBe(true);
    expect(rotulos(campo('DEBITO AVULSO'))).toContain('REPASSES ( D ) · Repasse enviado');
    expect(rotulos(campo('PIX RECEBIDO'))).toEqual(['RECEITAS · Pix', 'REPASSES ( C ) · Repasse recebido']);
  });

  it('digitar "tel" filtra e Enter escolhe o destacado: grava classificação e plano (separados)', async () => {
    const criados: Movimento[] = [];
    useStore.setState({ gravarExtrato: async (m: Movimento[]) => { criados.push(...m); return { gravados: m, duplicadas: [] }; } } as any);
    await abrir();
    const sel = campo('DEBITO AVULSO');
    fireEvent.mouseDown(sel, { button: 0 });
    fireEvent.change(busca(), { target: { value: 'tel' } });
    expect(opcoes()).toEqual([`${OUTRAS} · Hotel e Hospedagem`, `${OUTRAS} · Telefonia e Internet`]);
    fireEvent.keyDown(busca(), { key: 'Enter' });
    expect(sel.value).toBe(valor(OUTRAS, 'Hotel e Hospedagem'));
    escolher(campo('PIX RECEBIDO'), 'pix'); // a outra linha nova também precisa de classificação para enviar
    fireEvent.click(screen.getByRole('button', { name: /^Enviar \d+ para Validação$/ }));
    await waitFor(() => expect(criados).toHaveLength(3));
    expect(criados.find(m => m.item.startsWith('DEBITO AVULSO'))).toMatchObject({ classificacao: OUTRAS, planoContas: 'Hotel e Hospedagem' });
  });

  it('texto digitado sem escolher não grava: continua o valor anterior', async () => {
    await abrir();
    const sel = campo('OPERADORA');
    expect(sel.value).toBe(valor(OUTRAS, 'Telefonia e Internet'));
    fireEvent.mouseDown(sel, { button: 0 });
    fireEvent.change(busca(), { target: { value: 'xyz' } });
    expect(opcoes()).toEqual([]);
    fireEvent.keyDown(busca(), { key: 'Escape' });
    expect(sel.value).toBe(valor(OUTRAS, 'Telefonia e Internet'));
  });

  it('"repa" mostra só os repasses do sentido da linha (SAÍDA: REPASSES ( D ); ENTRADA: REPASSES ( C )); "repa" não vira opção e nada é gravado sem escolher', async () => {
    await abrir();
    const sel = campo('DEBITO AVULSO');
    expect(sel.value).toBe('');
    fireEvent.mouseDown(sel, { button: 0 });
    fireEvent.change(busca(), { target: { value: 'repa' } });
    expect(opcoes()).toEqual(['REPASSES ( D ) · Repasse enviado']);
    fireEvent.keyDown(busca(), { key: 'Escape' });
    expect(sel.value).toBe('');
    expect([...sel.options].map(o => o.value)).not.toContain('repa');
    fireEvent.mouseDown(campo('PIX RECEBIDO'), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'repa' } });
    expect(opcoes()).toEqual(['REPASSES ( C ) · Repasse recebido']);
    fireEvent.keyDown(busca(), { key: 'Escape' });
    expect(linhaDe('DEBITO AVULSO').querySelector('input[list], datalist')).toBeNull();
  });

  it('linha nova sem classificação NÃO bloqueia o envio: vai como A CLASSIFICAR; escolhida a classificação · plano, o aviso some', async () => {
    const criados: Movimento[] = [];
    useStore.setState({ gravarExtrato: async (m: Movimento[]) => { criados.push(...m); return { gravados: m, duplicadas: [] }; } } as any);
    await abrir();
    const enviar = screen.getByRole('button', { name: /^Enviar 3 para Validação$/ }) as HTMLButtonElement;
    expect(enviar.disabled).toBe(false);
    expect(document.querySelector('[data-bloqueio-classificacao]')).toBeNull();
    expect(document.querySelector('[data-aviso-a-classificar]')!.textContent).toBe('2 linha(s) sem classificação serão enviadas como A CLASSIFICAR');
    fireEvent.click(enviar);
    await waitFor(() => expect(criados).toHaveLength(3));
    expect(criados.find(m => m.item.startsWith('DEBITO AVULSO'))!.classificacao).toBeFalsy();
    expect(criados.find(m => m.item.startsWith('PIX RECEBIDO'))!.classificacao).toBeFalsy();
  });
  it('ao escolher classificação · plano na revisão, a linha sai do aviso e vai classificada', async () => {
    const criados: Movimento[] = [];
    useStore.setState({ gravarExtrato: async (m: Movimento[]) => { criados.push(...m); return { gravados: m, duplicadas: [] }; } } as any);
    await abrir();
    escolher(campo('DEBITO AVULSO'), 'tarifas');
    escolher(campo('PIX RECEBIDO'), 'pix');
    expect(document.querySelector('[data-aviso-a-classificar]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Enviar 3 para Validação$/ }));
    await waitFor(() => expect(criados).toHaveLength(3));
    expect(criados.find(m => m.item.startsWith('DEBITO AVULSO'))).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' });
    expect(criados.find(m => m.item.startsWith('PIX RECEBIDO'))).toMatchObject({ classificacao: 'RECEITAS', planoContas: 'Pix' });
  });
});
