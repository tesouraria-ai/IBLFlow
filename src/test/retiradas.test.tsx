import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ linhas: [] as any[], filtros: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      let de = 0; let ate = 999;
      const q: any = {
        select: () => q, order: () => q,
        ilike: (c: string, v: string) => { sb.filtros.push(`${c} ilike ${v}`); return q; },
        range: (a: number, b: number) => { de = a; ate = b; return q; }, limit: (n: number) => { de = 0; ate = n - 1; return q; }, gt: () => q,
        then: (ok: any) => Promise.resolve({ data: sb.linhas.slice(de, ate + 1), error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import {
  CENTRO_SEM_GRUPO, SOCIOS, SOCIO_OUTRO, centroDoLancamento, ehRetirada, filtrarAnalitico, limparCacheRetiradas, montarMatriz,
  retiradasDoPeriodo, socioDoPlano, csvAnalitico, type Situacao,
} from '@/lib/retiradas';
import { useStore } from '@/lib/store';
import { Retiradas } from '@/components/pages/retiradas';

let n = 0;
const mov = (plano: string, empresaNome: string, valor: number, pagamento: string, extra: Partial<Movimento> = {}): Movimento => {
  n++;
  return { id: `r${String(n).padStart(3, '0')}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: plano, empresaNome, valor,
    dataPagamento: pagamento, dataVencimento: '2026-10-10', dataLancamento: '2026-10-10', competencia: '2026-10',
    item: `retirada ${n}`, banco: 'AÇAILÂNDIA / 21754-9', filial: 'Filial - Açailândia', formaPagamento: 'PIX', centroCusto: '', status: 'pendente', ...extra } as Movimento;
};
const DADOS: Movimento[] = [
  mov('Retirada Leonardo Oliveira', 'RA', 1000, '2026-10-05'),
  mov('Retirada Leonardo Oliveira', 'RA TELECOM', 500, ''),                       // a executar
  mov('Retirada Edgar Ribeiro', 'M2', 300, '2026-10-06', { banco: 'M2 / 1', filial: 'Filial - X' }),
  mov('RETIRADA EDGAR OLIVEIRA ABREU', 'IBL NET', 250.5, '2026-10-07', { banco: 'IBL / 2', filial: 'Filial - Y' }),
  mov('Retirada Fulano de Tal', 'RA', 99, '2026-10-08'),                            // fora da lista
  mov('Retirada Marcos Abreu', 'Empresa Desconhecida', 77, '', { banco: 'BANCO QUALQUER', filial: 'Filial - Nenhuma' }), // sem grupo, a executar
  mov('Retirada Leonardo Oliveira', 'RA', 400, '2026-09-30', { competencia: '2026-09', dataVencimento: '2026-09-28' }), // outro mês
  { ...mov('Salários', 'RA', 5000, '2026-10-05'), classificacao: 'CUSTOS TRABALHISTAS' },                            // não é retirada
];

describe('sócio, centro e identificação', () => {
  it('extrai o sócio do plano: nome da lista, fora da lista e plano sem prefixo', () => {
    expect(socioDoPlano('Retirada Leonardo Oliveira')).toBe('Leonardo Oliveira');
    expect(socioDoPlano('RETIRADA  otávio socorro alves santa rosa')).toBe('Otavio Socorro Alves Santa Rosa'); // acento e maiúsculas
    expect(socioDoPlano('Retirada Edgar Oliveira Abreu')).toBe('Edgar Oliveira Abreu');
    expect(socioDoPlano('Retirada Edgar')).toBe(SOCIO_OUTRO); // casamento exato: "Edgar" não basta
    expect(socioDoPlano('Retirada Fulano de Tal')).toBe(SOCIO_OUTRO);
    expect(socioDoPlano('Marcia Maria')).toBe('Marcia Maria'); // plano sem o prefixo, mas com o nome exato
    expect(socioDoPlano('Pró-labore')).toBe(SOCIO_OUTRO); // plano sem prefixo e sem nome da lista
    expect(socioDoPlano('')).toBe(SOCIO_OUTRO);
  });

  it('retirada = despesa com "retirada" na classificação, sem depender de acento/maiúsculas', () => {
    expect(ehRetirada({ classificacao: 'RETIRADAS DOS SÓCIOS' })).toBe(true);
    expect(ehRetirada({ classificacao: 'Retiradas dos socios' })).toBe(true);
    expect(ehRetirada({ classificacao: 'CUSTOS TRABALHISTAS' })).toBe(false);
    expect(ehRetirada({ classificacao: 'RECEITAS (retirada estornada)' })).toBe(false); // receita não entra
  });

  it('centro = grupo da empresa; sem grupo → "Sem grupo (verificar)"', () => {
    expect(centroDoLancamento({ empresaNome: 'RA TELECOM' })).toBe('RA');
    expect(centroDoLancamento({ empresaNome: 'IBL NET' })).toBe('IBL NET');
    expect(centroDoLancamento({ empresaNome: 'Empresa Desconhecida', banco: 'BANCO QUALQUER', filial: 'Filial - Nenhuma' })).toBe(CENTRO_SEM_GRUPO);
  });
});

describe('matriz centro × sócio', () => {
  const linhas = retiradasDoPeriodo(DADOS, '2026-10');
  const soma = (vs: number[]) => Math.round(vs.reduce((t, v) => t + v, 0) * 100) / 100;

  it('só retiradas da competência; sócios na ordem da lista e "Outro" no fim; centros em ordem alfabética', () => {
    expect(linhas).toHaveLength(6);
    const m = montarMatriz(linhas, 'todas');
    expect(m.socios).toEqual([...SOCIOS, SOCIO_OUTRO]);
    expect(m.centros).toEqual(['IBL NET', 'M2', 'RA', CENTRO_SEM_GRUPO]);
    expect(m.celulas.RA['Leonardo Oliveira']).toEqual({ executado: 1000, aExecutar: 500 });
    expect(m.celulas[CENTRO_SEM_GRUPO]['Marcos Abreu']).toEqual({ executado: 0, aExecutar: 77 });
    expect(m.porSocio[SOCIO_OUTRO]).toEqual({ executado: 99, aExecutar: 0 });
    expect(m.total).toEqual({ executado: 1649.5, aExecutar: 577 });
    expect(retiradasDoPeriodo(DADOS, 'todos')).toHaveLength(7);
  });

  it('células somam os totais por linha, por coluna e o geral (executado e a executar)', () => {
    const m = montarMatriz(linhas, 'todas');
    for (const campo of ['executado', 'aExecutar'] as const) {
      for (const c of m.centros) expect(soma(m.socios.map(s => m.celulas[c]?.[s]?.[campo] ?? 0))).toBe(m.porCentro[c][campo]);
      for (const s of m.socios) expect(soma(m.centros.map(c => m.celulas[c]?.[s]?.[campo] ?? 0))).toBe(m.porSocio[s]?.[campo] ?? 0);
      expect(soma(m.centros.map(c => m.porCentro[c][campo]))).toBe(m.total[campo]);
      expect(soma(m.socios.map(s => m.porSocio[s]?.[campo] ?? 0))).toBe(m.total[campo]);
    }
  });

  it('"Executadas" + "A executar" = "Todas"', () => {
    const [todas, exe, aex] = (['todas', 'executadas', 'a_executar'] as Situacao[]).map(s => montarMatriz(linhas, s));
    expect(soma([exe.total.executado, exe.total.aExecutar, aex.total.executado, aex.total.aExecutar])).toBe(soma([todas.total.executado, todas.total.aExecutar]));
    expect(exe.total.aExecutar).toBe(0);
    expect(aex.total.executado).toBe(0);
    for (const c of todas.centros) for (const s of todas.socios) {
      const t = todas.celulas[c]?.[s];
      expect(soma([exe.celulas[c]?.[s]?.executado ?? 0, aex.celulas[c]?.[s]?.aExecutar ?? 0])).toBe(soma([t?.executado ?? 0, t?.aExecutar ?? 0]));
    }
  });

  it('analítico: busca e filtros reduzem as linhas; CSV com o total do filtro', () => {
    const base = { busca: '', socio: '', centro: '', situacao: 'todas' as Situacao, de: '', ate: '' };
    expect(filtrarAnalitico(linhas, base)).toHaveLength(6);
    expect(filtrarAnalitico(linhas, { ...base, socio: 'Leonardo Oliveira' })).toHaveLength(2);
    expect(filtrarAnalitico(linhas, { ...base, centro: 'M2' }).map(l => l.planoContas)).toEqual(['Retirada Edgar Ribeiro']);
    expect(filtrarAnalitico(linhas, { ...base, situacao: 'a_executar' })).toHaveLength(2);
    expect(filtrarAnalitico(linhas, { ...base, busca: '250,50' })).toHaveLength(1);
    expect(filtrarAnalitico(linhas, { ...base, busca: 'ibl' })).toHaveLength(1); // banco
    expect(filtrarAnalitico(linhas, { ...base, busca: 'fulano' })).toHaveLength(1); // plano
    expect(filtrarAnalitico(linhas, { ...base, de: '2026-10-11' })).toHaveLength(0);
    const csv = csvAnalitico(filtrarAnalitico(linhas, { ...base, socio: 'Leonardo Oliveira' })).split('\n');
    expect(csv[0]).toContain('"Data de vencimento";"Classificação";"Plano de contas";"Descrição";"Forma de pagamento";"Banco";"Filial";"Centro";"Valor";"Data do pagamento";"Situação"');
    expect(csv.at(-1)).toContain('"1.500,00"');
  });
});

describe('página Retiradas', () => {
  beforeEach(() => {
    cleanup(); limparCacheRetiradas(); sb.filtros.length = 0;
    sb.linhas = DADOS.map(d => ({ id: d.id, dados: d }));
    useStore.setState({ mesAno: '2026-10' } as any);
  });
  const texto = (el: Element | null) => (el?.textContent ?? '').replace(/\s/g, ' ');

  it('busca só as retiradas no servidor; célula com executado em cima e a executar embaixo; "-" quando zero', async () => {
    render(<Retiradas />);
    const matriz = await screen.findByRole('table', { name: 'Total de retiradas por centro e sócio' });
    await waitFor(() => expect(matriz.querySelectorAll('[data-centro]')).toHaveLength(4));
    expect(sb.filtros).toEqual(['dados->>classificacao ilike %retirad%']);
    const ra = matriz.querySelector('[data-centro="RA"]')!;
    expect(texto(ra.querySelector('[data-socio="Leonardo Oliveira"]'))).toBe('R$ 1.000,00R$ 500,00');
    expect(texto(ra.querySelector('[data-socio="Victor Oliveira"]'))).toBe('--');
    expect(texto(matriz.querySelector('[data-total-geral]'))).toBe('R$ 1.649,50R$ 577,00');
    expect(within(matriz).getByText(SOCIO_OUTRO)).toBeTruthy();
    expect(within(matriz).getByText(CENTRO_SEM_GRUPO)).toBeTruthy();
  });

  it('filtro "Executadas" mostra só o executado; filtros do analítico não mudam o resumo', async () => {
    render(<Retiradas />);
    const matriz = await screen.findByRole('table', { name: 'Total de retiradas por centro e sócio' });
    await waitFor(() => expect(matriz.querySelectorAll('[data-centro]')).toHaveLength(4));
    fireEvent.click(within(screen.getByRole('group', { name: 'Situação' })).getByRole('button', { name: 'Executadas' }));
    expect(texto(matriz.querySelector('[data-total-geral]'))).toBe('R$ 1.649,50');
    const analitico = screen.getByRole('table', { name: 'Analítico de retiradas' });
    expect(analitico.querySelectorAll('tbody tr[data-situacao]')).toHaveLength(4);
    fireEvent.change(screen.getByLabelText('Sócio'), { target: { value: 'Leonardo Oliveira' } });
    expect(analitico.querySelectorAll('tbody tr[data-situacao]')).toHaveLength(1);
    expect(texto(analitico.querySelector('[data-total-analitico]'))).toBe('R$ 1.000,00');
    expect(texto(matriz.querySelector('[data-total-geral]'))).toBe('R$ 1.649,50'); // resumo inalterado
    fireEvent.change(screen.getByLabelText('Busca'), { target: { value: 'nada disso' } });
    expect(analitico.querySelectorAll('tbody tr[data-situacao]')).toHaveLength(0);
    expect(texto(matriz.querySelector('[data-total-geral]'))).toBe('R$ 1.649,50');
  });

  it('linhas coloridas por situação, ordenação pelo cabeçalho e "Todos os meses"', async () => {
    render(<Retiradas />);
    const analitico = await screen.findByRole('table', { name: 'Analítico de retiradas' });
    await waitFor(() => expect(analitico.querySelectorAll('tbody tr[data-situacao]')).toHaveLength(6));
    expect(analitico.querySelector('tr[data-situacao="A executar"]')!.className).toContain('bg-amber-500/10');
    expect(analitico.querySelector('tr[data-situacao="Executada"]')!.className).toContain('bg-emerald-500/10');
    fireEvent.click(within(analitico).getByRole('button', { name: 'Valor' }));
    fireEvent.click(within(analitico).getByRole('button', { name: /Valor/ })); // decrescente
    expect(texto(analitico.querySelector('tbody tr td:nth-child(9)'))).toBe('R$ 1.000,00');
    fireEvent.click(screen.getByLabelText('Todos os meses'));
    expect(analitico.querySelectorAll('tbody tr[data-situacao]')).toHaveLength(7);
  });
});
