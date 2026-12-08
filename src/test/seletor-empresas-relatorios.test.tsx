import { describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

import { resumoEmpresas, SeletorEmpresas } from '@/components/seletor-empresas';
import { useStore } from '@/lib/store';
import { Relatorios } from '@/components/pages/relatorios';

const OPCOES = ['ALFA', 'BETA', 'GAMA'];

/** Seletor controlado (como na tela): a lista marcada fica no estado do pai. */
function Harness({ onMudar }: { onMudar?: (l: string[]) => void }) {
  const [sel, setSel] = useState<string[]>([]);
  return <SeletorEmpresas opcoes={OPCOES} selecionadas={sel} onChange={l => { setSel(l); onMudar?.(l); }} />;
}
const gatilho = () => screen.getByRole('button', { name: 'Empresa' });
const abrir = () => fireEvent.click(gatilho());
const caixa = (nome: string) => within(document.body).getByRole('checkbox', { name: nome }) as HTMLInputElement;

describe('resumoEmpresas: texto do campo fechado', () => {
  it('nenhuma = Todas; uma = o nome; várias = N empresas', () => {
    expect(resumoEmpresas([])).toBe('Todas');
    expect(resumoEmpresas(['ALFA'])).toBe('ALFA');
    expect(resumoEmpresas(['ALFA', 'BETA'])).toBe('2 empresas');
  });
});

describe('SeletorEmpresas (Relatórios · Empresa)', () => {
  beforeEach(() => cleanup());

  it('fechado: mostra "Todas" e não lista as caixas', () => {
    render(<Harness />);
    expect(gatilho().textContent).toContain('Todas');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('abre o popover com busca, Marcar todas / Limpar e as caixas; a seleção vale na hora e o resumo muda', () => {
    const seen: string[][] = [];
    render(<Harness onMudar={l => seen.push(l)} />);
    abrir();
    expect(screen.getByRole('textbox', { name: 'Buscar em Empresa' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Marcar todas' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Limpar' })).toBeTruthy();
    expect(OPCOES.map(o => caixa(o).checked)).toEqual([false, false, false]);

    fireEvent.click(caixa('ALFA'));
    expect(seen.at(-1)).toEqual(['ALFA']);
    expect(gatilho().textContent).toContain('ALFA');

    fireEvent.click(caixa('BETA'));
    expect(gatilho().textContent).toContain('2 empresas');
    expect(gatilho().getAttribute('title')).toBe('ALFA, BETA');
  });

  it('Marcar todas marca as visíveis (com a busca, só as que aparecem); Limpar desmarca todas', () => {
    render(<Harness />);
    abrir();
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar em Empresa' }), { target: { value: 'a' } });
    expect(screen.queryByRole('checkbox', { name: 'GAMA' })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Marcar todas' }));
    expect(gatilho().textContent).toContain('3 empresas');
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(gatilho().textContent).toContain('Todas');
  });

  it('a busca filtra a lista', () => {
    render(<Harness />);
    abrir();
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar em Empresa' }), { target: { value: 'bet' } });
    expect(screen.queryByRole('checkbox', { name: 'BETA' })).not.toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'ALFA' })).toBeNull();
  });

  it('fecha ao clicar fora', async () => {
    render(<Harness />);
    abrir();
    expect(screen.queryByRole('checkbox', { name: 'ALFA' })).not.toBeNull();
    // o Radix registra o "clique fora" depois de um tick
    await new Promise(r => setTimeout(r, 20));
    fireEvent.pointerDown(document.body);
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'ALFA' })).toBeNull());
  });
});

describe('tela Relatórios: linha de filtros', () => {
  beforeEach(() => {
    cleanup();
    sb.movimentos = [];
    useStore.setState({ empresas: [{ id: 1, nome: 'RA', cnpj: '' }, { id: 2, nome: 'LA', cnpj: '' }], bancos: [{ id: 1, nome: 'BB 1111-1', empresaNome: 'RA', saldoInicial: 0 }], planoDespesas: [], planoReceitas: [],
      mesAno: '2026-10', modoCompetencia: false, dataReferencia: 'pagamento', agregados: [] } as any);
  });

  it('Data inicial e Data final ficam na linha de datas (flex-wrap); Empresa e Filial na grade abaixo', () => {
    render(<Relatorios />);
    const linhaDatas = document.querySelector('[data-linha-datas]') as HTMLElement;
    expect(linhaDatas.className).toContain('flex-wrap');
    expect(linhaDatas.contains(screen.getByLabelText('Data inicial'))).toBe(true);
    expect(linhaDatas.contains(screen.getByLabelText('Data final'))).toBe(true);
    const grade = screen.getByRole('button', { name: 'Empresa' }).closest('.grid') as HTMLElement;
    const campos = [...grade.children].map(c => c.textContent ?? '');
    expect(campos.slice(0, 2).map(t => t.replace(/(Todas|Todos|\d.*)$/, '').trim())).toEqual(['Empresa', 'Filial']);
  });

  it('Empresa: campo fechado com "Todas"; marcar RA pela lista da tela mostra RA', () => {
    render(<Relatorios />);
    const gat = screen.getByRole('button', { name: 'Empresa' });
    expect(gat.textContent).toContain('Todas');
    fireEvent.click(gat);
    fireEvent.click(screen.getByRole('checkbox', { name: 'RA' }));
    expect(screen.getByRole('button', { name: 'Empresa' }).textContent).toContain('RA');
  });
});
