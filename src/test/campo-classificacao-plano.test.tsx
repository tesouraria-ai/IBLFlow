import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { CampoClassificacaoPlano, type ClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { aplicarEscolhas, CAMPOS, converterPlanilha, criarCasadorDeBancos } from '@/lib/importacao-planilha';
import type { PlanoContas } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
import { Relatorios } from '@/components/pages/relatorios';

const p = (categoria: string, nome: string, codigo: string): PlanoContas => ({ categoria, nome, codigo, codigoCategoria: '' });
const RECEITAS = [p('RECEITAS', 'Mensalidades', '1.1.1'), p('REPASSES ( C )', 'Repasse recebido', '1.3.1')];
const DESPESAS = [p('OUTRAS DESPESAS C/ IMÓVEIS', 'Energia', '2.6.3'), p('OUTRAS DESPESAS C/ IMÓVEIS', 'Aluguel', '2.6.1'), p('REPASSES ( D )', 'Repasse enviado', '2.10.1'), p('DESPESAS FINANCEIRAS', 'Tarifas Bancárias', '2.4.1')];

function Campo({ inicial = { classificacao: '', planoContas: '' }, sentido, onEscolha }: { inicial?: ClassificacaoPlano; sentido: 'entrada' | 'saida' | undefined; onEscolha?: (v: ClassificacaoPlano) => void }) {
  const [v, setV] = useState(inicial);
  return <CampoClassificacaoPlano classificacao={v.classificacao} planoContas={v.planoContas} sentido={sentido} planoReceitas={RECEITAS} planoDespesas={DESPESAS}
    onChange={x => { setV(x); onEscolha?.(x); }} />;
}
const sel = () => screen.getByLabelText('Classificação · Plano') as HTMLSelectElement;
const busca = () => screen.getByRole('combobox', { name: /^Buscar em / });
const opcoes = () => within(screen.getByRole('listbox')).queryAllByRole('option').map(o => o.textContent);

beforeEach(() => { cleanup(); localStorage.clear(); });

describe('CampoClassificacaoPlano', () => {
  it('despesa (saída) não mostra plano de receita, e vice-versa', () => {
    const { unmount } = render(<Campo sentido="saida" />);
    fireEvent.mouseDown(sel(), { button: 0 });
    expect(opcoes()).toEqual(['Escolha a classificação e o plano', 'DESPESAS FINANCEIRAS · Tarifas Bancárias', 'OUTRAS DESPESAS C/ IMÓVEIS · Aluguel', 'OUTRAS DESPESAS C/ IMÓVEIS · Energia', 'REPASSES ( D ) · Repasse enviado']);
    unmount();
    render(<Campo sentido="entrada" />);
    fireEvent.mouseDown(sel(), { button: 0 });
    expect(opcoes()).toEqual(['Escolha a classificação e o plano', 'RECEITAS · Mensalidades', 'REPASSES ( C ) · Repasse recebido']);
  });

  it('sem sentido: mostra tudo, agrupado em "Receitas" e "Despesas"', () => {
    render(<Campo sentido={undefined} />);
    expect([...sel().querySelectorAll('optgroup')].map(g => [g.label, g.children.length])).toEqual([['Receitas', 2], ['Despesas', 4]]);
    fireEvent.mouseDown(sel(), { button: 0 });
    expect(screen.getByText('Receitas')).toBeTruthy();
    expect(screen.getByText('Despesas')).toBeTruthy();
  });

  it('busca "energia" acha "OUTRAS DESPESAS C/ IMÓVEIS · Energia" (sem acento/maiúsculas; também "imoveis energ")', () => {
    render(<Campo sentido="saida" />);
    fireEvent.mouseDown(sel(), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'energia' } });
    expect(opcoes()).toEqual(['OUTRAS DESPESAS C/ IMÓVEIS · Energia']);
    fireEvent.change(busca(), { target: { value: 'imoveis energ' } });
    expect(opcoes()).toEqual(['OUTRAS DESPESAS C/ IMÓVEIS · Energia']);
  });

  it('escolher devolve os dois campos (classificação e plano), separados', () => {
    const escolhas: ClassificacaoPlano[] = [];
    render(<Campo sentido="saida" onEscolha={v => escolhas.push(v)} />);
    fireEvent.mouseDown(sel(), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'energia' } });
    fireEvent.keyDown(busca(), { key: 'Enter' });
    expect(escolhas).toEqual([{ classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }]);
  });

  it('valor atual fora do catálogo: continua visível com aviso; sair sem escolher não muda nada', () => {
    const escolhas: ClassificacaoPlano[] = [];
    render(<Campo sentido="saida" inicial={{ classificacao: 'DESPESAS ANTIGAS', planoContas: 'Plano Velho' }} onEscolha={v => escolhas.push(v)} />);
    expect(sel().selectedOptions[0]!.textContent).toBe('DESPESAS ANTIGAS · Plano Velho (fora da lista)');
    expect(document.querySelector('[data-classificacao-plano-fora]')!.textContent).toContain('fora do catálogo');
    fireEvent.mouseDown(sel(), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'xyz' } });
    fireEvent.keyDown(busca(), { key: 'Escape' });
    expect(escolhas).toEqual([]);
  });
});

describe('Importar Contas a Pagar · pendência de classificação: o plano escolhido junto é gravado', () => {
  it('escolha { classificacao, plano } resolve a pendência e grava os dois', () => {
    const CAB = Object.values(CAMPOS);
    const aba = { nome: 'RA', cabecalhos: CAB, linhas: [{ ...Object.fromEntries(CAB.map(c => [c, ''])), [CAB[0]]: '10/09/2026', [CAB[3]]: 'conta de luz', [CAB[5]]: 'AÇAILÂNDIA / 21754-9', [CAB[6]]: '09/2026', [CAB[7]]: 'Filial - Açailândia', [CAB[8]]: 50, [CAB[9]]: '10/09/2026', __LINHA: 2 }] };
    const bancos = [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 }] as any;
    const [l] = converterPlanilha([aba as any], { lote: 'IMPORT-T', casarBanco: criarCasadorDeBancos(bancos) }).convertidas;
    expect(l.pendencias).toContain('classificacao');
    const [r] = aplicarEscolhas([l], bancos, { [l.movimento.id]: { classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', plano: 'Energia' } }, {});
    expect(r.pendencias).not.toContain('classificacao');
    expect(r.movimento).toMatchObject({ classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Energia' });
  });
});

describe('Relatórios: filtros continuam separados', () => {
  it('"1. Classificação" e "2. Plano de contas" são filtros separados; sem o campo único', async () => {
    const { useStore } = await import('@/lib/store');
    useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: DESPESAS, planoReceitas: RECEITAS } as any);
    sb.movimentos = [];
    render(<Relatorios />);
    expect(screen.getByText('1. Classificação')).toBeTruthy();
    expect(screen.getByText('2. Plano de contas')).toBeTruthy();
    expect(screen.queryByLabelText('Classificação · Plano')).toBeNull();
  });
});
