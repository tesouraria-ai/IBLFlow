import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MenuRecolhivel } from '@/components/menu-recolhivel';
import { listarProgramacaoSisgp, normalizarHistoricoProgramacao } from '@/lib/programacao-sisgp-run';

// Dados sintéticos. Uma seção com erro não derruba as outras; o histórico em andamento não tem listas.
function Quebra(): never { throw new Error('dado inesperado'); }

describe('limite de erro por seção (Configurações)', () => {
  it('uma seção que quebra mostra o aviso e as outras seções continuam', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<>
      <MenuRecolhivel titulo="Seção que quebra" chave="teste-quebra" padraoAberto><Quebra /></MenuRecolhivel>
      <MenuRecolhivel titulo="Seção sã" chave="teste-sa" padraoAberto><p>conteúdo da seção sã</p></MenuRecolhivel>
    </>);
    expect(screen.getByRole('alert').textContent).toContain('Esta seção não pôde ser exibida');
    expect(screen.getByText('conteúdo da seção sã')).toBeTruthy();
    expect(screen.queryByText('dado inesperado')).toBeNull();   // a mensagem técnica não vai para a tela
    vi.mocked(console.error).mockRestore();
  });

  it('"Tentar de novo" refaz a seção', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let quebrar = true;
    const Depende = () => { if (quebrar) throw new Error('falhou'); return <p>agora funciona</p>; };
    render(<MenuRecolhivel titulo="Seção" chave="teste-retry" padraoAberto><Depende /></MenuRecolhivel>);
    quebrar = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(screen.getByText('agora funciona')).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });
});

describe('histórico da Programação: registro em andamento sem listas', () => {
  it('normaliza os campos que a tela lê (ações e pendências viram listas vazias)', () => {
    const r = normalizarHistoricoProgramacao({ status: 'em_andamento', em: '2026-11-30T12:00:00Z', modo: 'ligada', execucaoId: 'x' });
    expect(r.acoes).toEqual([]);
    expect(r.pendencias).toEqual([]);
    expect(r.totalAcoes).toBe(0);
    expect(r.pendenciasPorMotivo).toEqual({});
    expect(r.escopo).toBe('completa');   // registro antigo: era a aba inteira
  });

  it('a lista do histórico é ordenada por data de criação, e cada registro chega normalizado', async () => {
    let ordem = '';
    const registros = [{ dados: { status: 'em_andamento', em: '2026-11-30T12:00:00Z', modo: 'ligada' } }];
    const q: any = {};
    q.select = () => q; q.eq = () => q; q.limit = () => q;
    q.order = (c: string) => { ordem = c; return q; };
    q.then = (ok: any, ko: any) => Promise.resolve({ data: registros, error: null }).then(ok, ko);
    const lista = await listarProgramacaoSisgp({ from: () => q }, 20, new Date('2026-11-30T12:01:00Z'));
    expect(ordem).toBe('created_at');
    expect(lista[0]!.acoes).toEqual([]);
    expect(lista[0]!.status).toBe('em_andamento');        // ainda dentro da janela
  });
});
