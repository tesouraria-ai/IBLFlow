import { describe, expect, it } from 'vitest';
import {
  concluidaDe, concluidaEmDe, dataCurta, diasEntre, feriadosPorData, gradeDoMes, hojeSP, iniciais, pendenciasDe, progressoDe,
  proximoPrazo, rotuloPrazo, situacaoDe, somarDias, somarMeses, type Demanda,
} from '@/lib/atividades';

const demanda = (over: Partial<Demanda> = {}): Demanda => ({
  id: 'd1', titulo: 'Conciliar', descricao: null, empresa: null, prazo: '2026-12-10', prioridade: 'media', tipo: 'atividade',
  recorrencia: 'nenhuma', avisarDiasAntes: 2, origemId: null, criadoPor: 'admin', criadoEm: '2026-12-01T10:00:00Z', atribuicoes: [],
  ...over,
});
const feita = (usuario: string | null, em = '2026-12-06T15:00:00Z') => ({ usuarioId: usuario, concluida: true, concluidaEm: em, concluidaPor: usuario });
const aberta = (usuario: string | null) => ({ usuarioId: usuario, concluida: false, concluidaEm: null, concluidaPor: null });

describe('fuso America/Sao_Paulo', () => {
  it('usa a data de Brasília, não a UTC (02:30 UTC ainda é o dia anterior)', () => {
    expect(hojeSP(new Date('2026-12-06T02:30:00Z'))).toBe('2026-12-05');
    expect(hojeSP(new Date('2026-12-06T12:00:00Z'))).toBe('2026-12-06');
  });
});

describe('situação e prazo', () => {
  const hoje = '2026-12-06';
  it('atrasada quando o prazo já passou', () => {
    expect(situacaoDe({ prazo: '2026-12-03', concluida: false, avisarDiasAntes: 2 }, hoje)).toBe('atrasada');
  });
  it('vence dentro do aviso da própria demanda (2 dias, 1 dia, no dia)', () => {
    expect(situacaoDe({ prazo: '2026-12-08', concluida: false, avisarDiasAntes: 2 }, hoje)).toBe('vence');
    expect(situacaoDe({ prazo: '2026-12-08', concluida: false, avisarDiasAntes: 1 }, hoje)).toBe('no_prazo');
    expect(situacaoDe({ prazo: '2026-12-06', concluida: false, avisarDiasAntes: 0 }, hoje)).toBe('vence');
    expect(situacaoDe({ prazo: '2026-12-07', concluida: false, avisarDiasAntes: 0 }, hoje)).toBe('no_prazo');
  });
  it('concluída tem prioridade sobre o prazo', () => {
    expect(situacaoDe({ prazo: '2026-12-01', concluida: true, avisarDiasAntes: 2 }, hoje)).toBe('concluida');
  });
  it('textos do prazo relativo do protótipo', () => {
    expect(rotuloPrazo('2026-12-03', hoje, false)).toBe('Atrasada há 3 dias');
    expect(rotuloPrazo('2026-12-05', hoje, false)).toBe('Atrasada desde ontem');
    expect(rotuloPrazo(hoje, hoje, false)).toBe('Vence hoje');
    expect(rotuloPrazo('2026-12-07', hoje, false)).toBe('Vence amanhã');
    expect(rotuloPrazo('2026-12-11', hoje, false)).toBe('Em 5 dias');
    expect(rotuloPrazo('2026-12-01', hoje, true)).toBe('Concluída');
  });
  it('data curta em português', () => {
    expect(dataCurta('2026-12-03')).toBe('qui, 03 dez');
    expect(diasEntre('2026-12-06', '2026-12-16')).toBe(10);
  });
});

describe('recorrência', () => {
  it('quinzenal: até o dia 15 → último dia do mês; depois do 15 → dia 15 do mês seguinte', () => {
    expect(proximoPrazo('2026-12-01', 'quinzenal')).toBe('2026-12-31');
    expect(proximoPrazo('2026-12-15', 'quinzenal')).toBe('2026-12-31');
    expect(proximoPrazo('2026-12-16', 'quinzenal')).toBe('2027-01-15');
    expect(proximoPrazo('2026-12-31', 'quinzenal')).toBe('2027-01-15');
    expect(proximoPrazo('2028-02-15', 'quinzenal')).toBe('2028-02-29');
    expect(proximoPrazo('2026-12-05', 'nenhuma')).toBeNull();
    expect(somarDias('2026-12-20', 15)).toBe('2027-01-04');
  });
  it('mensal mantém o dia da âncora, limitado ao fim do mês (não encolhe)', () => {
    expect(proximoPrazo('2026-01-31', 'mensal', 31)).toBe('2026-02-28');
    expect(proximoPrazo('2026-02-28', 'mensal', 31)).toBe('2026-03-31');
    expect(proximoPrazo('2026-12-05', 'mensal')).toBe('2027-01-05');
    expect(somarMeses('2026-01-31', 1)).toBe('2026-02-28');
    expect(somarMeses('2028-01-31', 1)).toBe('2028-02-29');
  });
});

describe('conclusão por analista', () => {
  const analistas = ['A', 'B'];
  it('para todos: só concluída quando cada analista marcou a sua', () => {
    const d = demanda({ atribuicoes: [aberta(null), feita('A')] });
    expect(concluidaDe(d, analistas)).toBe(false);
    expect(progressoDe(d, analistas)).toEqual({ feitos: 1, total: 2 });
    const todos = demanda({ atribuicoes: [aberta(null), feita('A'), feita('B', '2026-12-07T09:00:00Z')] });
    expect(concluidaDe(todos, analistas)).toBe(true);
    expect(concluidaEmDe(todos, analistas)).toBe('2026-12-07T09:00:00Z');
  });
  it('para um analista: a linha dele decide', () => {
    expect(concluidaDe(demanda({ atribuicoes: [feita('A')] }), analistas)).toBe(true);
    expect(concluidaDe(demanda({ atribuicoes: [aberta('A')] }), analistas)).toBe(false);
  });
});

describe('pendências (sino e aviso)', () => {
  it('traz só atrasadas e as que vencem no aviso, ordenadas por prazo', () => {
    const hoje = '2026-12-06';
    const lista = pendenciasDe([
      demanda({ id: 'x', prazo: '2026-12-20', atribuicoes: [aberta('A')] }),
      demanda({ id: 'y', prazo: '2026-12-04', atribuicoes: [aberta('A')] }),
      demanda({ id: 'z', prazo: '2026-12-08', atribuicoes: [aberta('B')] }),
      demanda({ id: 'w', prazo: '2026-12-02', atribuicoes: [feita('A')] }),
    ], ['A', 'B'], hoje);
    expect(lista.map(p => [p.id, p.situacao])).toEqual([['y', 'atrasada'], ['z', 'vence']]);
  });
});

describe('calendário', () => {
  it('grade de dezembro/2026 começa num domingo (dia 1 é terça) e completa as semanas', () => {
    const grade = gradeDoMes(2026, 12);
    expect(grade.length % 7).toBe(0);
    expect(grade[0].iso).toBe('2026-11-29');
    expect(grade[0].dentroDoMes).toBe(false);
    expect(grade[0].fimDeSemana).toBe(true);
    const dia1 = grade.find(c => c.iso === '2026-12-01');
    expect(dia1?.dentroDoMes).toBe(true);
    expect(grade.indexOf(dia1!) % 7).toBe(2);
  });
  it('feriado nacional vence ponto facultativo no mesmo dia', () => {
    const mapa = feriadosPorData([
      { data: '2026-02-17', nome: 'Carnaval (terça-feira)', tipo: 'ponto_facultativo' },
      { data: '2026-02-17', nome: 'Teste nacional', tipo: 'nacional' },
    ]);
    expect(mapa.get('2026-02-17')?.nome).toBe('Teste nacional');
  });
});

describe('utilidades', () => {
  it('iniciais do responsável', () => {
    expect(iniciais('Ana Souza')).toBe('AS');
    expect(iniciais('Carla')).toBe('C');
    expect(iniciais('  ')).toBe('?');
  });
});
