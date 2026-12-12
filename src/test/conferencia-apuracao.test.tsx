import { describe, expect, it } from 'vitest';
import { conferirComApuracao, situacaoDaDiferenca, TOLERANCIA_PADRAO } from '@/lib/conferencia-apuracao';
import { HISTORICO_PLANILHA, montarResumoSaldos } from '@/lib/fechamento-resumo';
import { abasDoFechamento, montarFechamento, periodoFechamento } from '@/lib/fechamento';
import { totalDoGrupo } from '@/lib/apuracao-saldos';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';

// Resultado do mês por empresa na Apuração de Saldos de 10/2026 (valores ilustrativos que somam R$ 41.556,76, o total
// do grupo informado pela usuária; não são lidos do banco).
const EMPRESAS_10_2026 = [
  { empresa: 'IBL NET', totalEntradas: 180000, totalSaidas: 160000 },
  { empresa: 'NET PARA', totalEntradas: 50000, totalSaidas: 52500.5 },
  { empresa: 'RA', totalEntradas: 240000, totalSaidas: 215942.74 },
];

describe('conferência Resumo saldos × Apuração de Saldos', () => {
  it('10/2026: Apuração R$ 41.556,76 × Fechamento R$ 38.702,82 → diferença R$ 2.853,94, "Confere" com a tolerância padrão', () => {
    const fechamento = montarResumoSaldos({ mes: '2026-10', manuais: HISTORICO_PLANILHA, saldosFinais: {}, lancamentos: [], cortes: {} }).saldo;
    expect(fechamento).toBe(38702.82);
    expect(totalDoGrupo(EMPRESAS_10_2026).resultado).toBe(41556.76);     // a mesma função da aba Resumo da Apuração
    const c = conferirComApuracao({ competencia: '2026-10', saldoFechamento: fechamento, empresas: EMPRESAS_10_2026, receitasMes: 470000 });
    expect(c).toMatchObject({ saldoFechamento: 38702.82, resultadoApuracao: 41556.76, diferenca: 2853.94, situacao: 'confere', tolerancia: TOLERANCIA_PADRAO, quinzena: false });
    expect(c.percentual).toBe(0.61);                                         // 2.853,94 / 470.000,00
    expect(c.porEmpresa).toEqual([{ empresa: 'IBL NET', resultado: 20000 }, { empresa: 'NET PARA', resultado: -2500.5 }, { empresa: 'RA', resultado: 24057.26 }]);
  });

  it('situação: verde até a tolerância, amarelo até 3×, vermelho acima (vale para diferença negativa)', () => {
    expect(situacaoDaDiferenca(5000, 5000)).toBe('confere');
    expect(situacaoDaDiferenca(-5000.01, 5000)).toBe('proximo');
    expect(situacaoDaDiferenca(15000, 5000)).toBe('proximo');
    expect(situacaoDaDiferenca(15000.01, 5000)).toBe('divergente');
    expect(conferirComApuracao({ competencia: '2026-10', saldoFechamento: 38702.82, empresas: EMPRESAS_10_2026, receitasMes: 0, tolerancia: 1000 })).toMatchObject({ situacao: 'proximo', percentual: null, tolerancia: 1000 });
  });

  it('1ª quinzena: marca a comparação (válida no mês completo)', () => {
    expect(conferirComApuracao({ competencia: '2026-11', saldoFechamento: 0, empresas: [], receitasMes: 0, quinzena: true }).quinzena).toBe(true);
  });

  it('Excel: na aba RESUMO SALDOS, as linhas da conferência abaixo do saldo acumulado', () => {
    const periodo = periodoFechamento('2026-10', 'mes', '2026-11-14');
    const f = montarFechamento({ periodo, hoje: '2026-11-14', base: [], tipos: TIPOS_PADRAO, orcamento: [], movimentos: [], resumoManual: HISTORICO_PLANILHA,
      fichas: { fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], saldosIniciais: [] } } as any);
    const c = conferirComApuracao({ competencia: '2026-10', saldoFechamento: f.resumoSaldos.saldo, empresas: EMPRESAS_10_2026, receitasMes: 470000 });
    const aba = abasDoFechamento(f, c).find(a => a.nome === 'RESUMO SALDOS')!;
    const linhas = aba.linhas.map(l => [l[0]?.v, l[2]?.v]);
    const iSaldo = linhas.findIndex(l => l[0] === 'SALDO ACUMULADO CAIXA');
    const iConf = linhas.findIndex(l => l[0] === 'CONFERÊNCIA COM A APURAÇÃO DE SALDOS — COMPETÊNCIA 10/2026');
    expect(iConf).toBeGreaterThan(iSaldo);
    expect(linhas).toEqual(expect.arrayContaining([
      ['Saldo acumulado caixa (Fechamento)', 38702.82], ['Resultado do mês — total do grupo (Apuração de Saldos)', 41556.76],
      ['Diferença (Apuração − Fechamento)', 2853.94], ['Diferença sobre as receitas do mês', '0,61%'], ['Situação (tolerância R$ 5.000,00)', 'Confere'],
      ['NET PARA', -2500.5],
    ]));
    // sem a conferência (ainda carregando), a aba fica como antes
    expect(abasDoFechamento(f).find(a => a.nome === 'RESUMO SALDOS')!.linhas.some(l => String(l[0]?.v ?? '').startsWith('CONFERÊNCIA'))).toBe(false);
  });
});

// ---------- Tela: quadro na guia Resumo saldos ----------
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { ResumoSaldosFechamento } from '@/components/fechamento-resumo-saldos';

describe('quadro "Conferência com a Apuração de Saldos"', () => {
  const fechamento = () => montarFechamento({ periodo: periodoFechamento('2026-10', 'mes', '2026-11-14'), hoje: '2026-11-14', base: [], tipos: TIPOS_PADRAO, orcamento: [], movimentos: [], resumoManual: HISTORICO_PLANILHA,
    fichas: { fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], saldosIniciais: [] } } as any);
  const abrir = (extra: { quinzena?: boolean; isAdmin?: boolean; tolerancia?: number } = {}) => {
    cleanup();
    const onTolerancia = vi.fn(async () => {}); const onAbrirApuracao = vi.fn();
    const f = fechamento();
    const dados = conferirComApuracao({ competencia: '2026-10', saldoFechamento: f.resumoSaldos.saldo, empresas: EMPRESAS_10_2026, receitasMes: 470000, quinzena: extra.quinzena, tolerancia: extra.tolerancia });
    render(<ResumoSaldosFechamento f={f} manual={{ linhas: HISTORICO_PLANILHA, disponivel: false }} isAdmin={!!extra.isAdmin} onGravado={() => {}}
      conferencia={{ dados, carregando: false, tolerancia: dados.tolerancia, onTolerancia, onAbrirApuracao }} />);
    return { onTolerancia, onAbrirApuracao, quadro: document.querySelector('[data-conferencia-apuracao]') as HTMLElement };
  };

  it('10/2026: valores, diferença com % das receitas, "Confere" em verde, detalhe por empresa e link para a Apuração', () => {
    const { quadro, onAbrirApuracao } = abrir();
    expect(quadro.textContent).toContain('Conferência com a Apuração de Saldos — competência 10/2026');
    expect(quadro.querySelector('[data-conf-fechamento]')!.textContent).toMatch(/38\.702,82/);
    expect(quadro.querySelector('[data-conf-apuracao]')!.textContent).toMatch(/41\.556,76/);
    expect(quadro.querySelector('[data-conf-diferenca]')!.textContent).toMatch(/2\.853,94.*0,61% das receitas do mês/);
    const sit = quadro.querySelector('[data-situacao]') as HTMLElement;
    expect([sit.dataset.situacao, sit.textContent, sit.querySelector('[aria-hidden="true"]')!.className.includes('bg-positivo')]).toEqual(['confere', 'Confere', true]);
    expect(quadro.querySelector('[data-empresa-apuracao="NET PARA"]')!.textContent).toMatch(/-?R\$\s?-?2\.500,50/);
    expect(quadro.querySelector('[data-aviso-quinzena]')).toBeNull();
    fireEvent.click(within(quadro).getByRole('button', { name: 'Abrir Apuração de Saldos' }));
    expect(onAbrirApuracao).toHaveBeenCalled();
    expect(within(quadro).queryByRole('button', { name: 'Alterar tolerância' })).toBeNull();   // só admin
  });

  it('amarelo "Próximo" e vermelho "Divergente" conforme a tolerância; 1ª quinzena mostra o aviso', () => {
    expect((abrir({ tolerancia: 1000 }).quadro.querySelector('[data-situacao]') as HTMLElement).querySelector('[aria-hidden="true"]')!.className).toContain('bg-alerta');
    expect((abrir({ tolerancia: 900 }).quadro.querySelector('[data-situacao]') as HTMLElement).dataset.situacao).toBe('divergente');
    expect(abrir({ quinzena: true }).quadro.querySelector('[data-aviso-quinzena]')!.textContent).toMatch(/comparação válida no mês completo/);
  });

  it('admin altera a tolerância', async () => {
    const { quadro, onTolerancia } = abrir({ isAdmin: true });
    fireEvent.click(within(quadro).getByRole('button', { name: 'Alterar tolerância' }));
    fireEvent.change(screen.getByLabelText('Tolerância da conferência'), { target: { value: '2.000,00' } });
    fireEvent.click(within(quadro).getByRole('button', { name: 'Gravar' }));
    await waitFor(() => expect(onTolerancia).toHaveBeenCalledWith(2000));
  });
});
