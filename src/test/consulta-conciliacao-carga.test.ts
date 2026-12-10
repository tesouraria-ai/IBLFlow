import { describe, it, expect, beforeEach } from 'vitest';
import { cenario, chamadas, criarDbFalso, zerar } from './consulta-conciliacao-fake';
import {
  buscarIdsPorTitulo, carregarPaginaConsulta, comTempoLimite, diasNoPeriodo, ErroLimite, LIMITE_RESULTADOS, MAX_CONTAS, MAX_DIAS, periodoPadrao, validarBusca,
} from '@/lib/consulta-conciliacao-carga';

beforeEach(() => zerar());

const CONTA = 'CASTANHAL / 32334-9';
const PERIODO = { de: '2026-12-04', ate: '2026-12-10' };

describe('período padrão e limite de dias', () => {
  it('são os últimos 7 dias pelo calendário de São Paulo (hoje − 6 até hoje)', () => {
    expect(periodoPadrao(new Date('2026-12-10T15:00:00Z'))).toEqual(PERIODO);
  });
  it('perto da meia-noite UTC usa o dia de São Paulo', () => {
    expect(periodoPadrao(new Date('2026-12-11T01:00:00Z'))).toEqual(PERIODO);
  });
  it('conta os dois extremos: 15 dias passam, 16 não', () => {
    expect(diasNoPeriodo({ de: '2026-12-01', ate: '2026-12-15' })).toBe(15);
    expect(diasNoPeriodo({ de: '2026-12-01', ate: '2026-12-16' })).toBe(16);
  });
});

describe('validarBusca (regras antes de qualquer consulta)', () => {
  it('sem conta não busca', () => {
    expect(validarBusca({ periodo: PERIODO, contas: [] })).toBe('Selecione pelo menos 1 conta.');
  });
  it(`mais de ${MAX_CONTAS} contas bloqueia`, () => {
    expect(validarBusca({ periodo: PERIODO, contas: ['a', 'b', 'c', 'd', 'e', 'f'] })).toBe(`Máximo de ${MAX_CONTAS} contas por busca.`);
  });
  it(`mais de ${MAX_DIAS} dias bloqueia com a mensagem "Período máximo de 15 dias"`, () => {
    expect(validarBusca({ periodo: { de: '2026-12-01', ate: '2026-12-20' }, contas: [CONTA] })).toBe('Período máximo de 15 dias');
  });
  it('período invertido e sem período são bloqueados', () => {
    expect(validarBusca({ periodo: { de: '2026-12-10', ate: '2026-12-01' }, contas: [CONTA] })).toBe('A data inicial é posterior à final.');
    expect(validarBusca({ periodo: null, contas: [CONTA] })).toBe('Informe o período.');
  });
  it('dentro das regras, libera', () => {
    expect(validarBusca({ periodo: PERIODO, contas: [CONTA] })).toBeNull();
  });
});

describe('carga por período e contas (no servidor)', () => {
  it('filtra no servidor: intervalo de conciliadoEm (UTC−3) e as contas escolhidas', async () => {
    cenario.total = 0;
    await carregarPaginaConsulta(criarDbFalso(), { periodo: PERIODO, contas: [CONTA] }, 1);
    const ops = chamadas.flatMap(c => c.ops);
    expect(ops).toContainEqual(['gte', 'dados->>conciliadoEm', '2026-12-04T03:00:00.000Z']);
    expect(ops).toContainEqual(['lt', 'dados->>conciliadoEm', '2026-12-11T03:00:00.000Z']);
    expect(ops).toContainEqual(['in', 'dados->>banco', [CONTA]]);
  });

  it('contagem primeiro, uma página, e os vínculos em lotes (nunca uma consulta por linha)', async () => {
    cenario.total = 2;
    cenario.linhas = [
      { id: 'e1', origem: 'extrato', status: 'conciliado', valor: 0, valorOriginal: 100, vinculadoA: 'l1', conciliadoCom: 'l1' },
      { id: 'e2', origem: 'extrato', status: 'conciliado', valor: 45, conciliadoCom: 'CONC-1' },
    ];
    cenario.lancamentos = [
      { id: 'l1', origem: 'manual', status: 'conciliado', valor: 100, conciliadoCom: 'e1' },
      { id: 'l2', origem: 'manual', status: 'conciliado', valor: 45, conciliadoCom: 'CONC-1' },
    ];
    const r = await carregarPaginaConsulta(criarDbFalso(), { periodo: PERIODO, contas: [CONTA] }, 1);
    expect(r.total).toBe(2);
    expect(r.movs.map(m => m.id).sort()).toEqual(['e1', 'e2', 'l1', 'l2']);
    expect(chamadas.filter(c => c.head)).toHaveLength(1);
    // Lotes de vínculos: 'in' por id e 'in' por código de grupo (o 'in' de conta não conta).
    const lotes = chamadas.flatMap(c => c.ops.filter(o => o[0] === 'in' && o[1] !== 'dados->>banco')).length;
    expect(lotes).toBeLessThanOrEqual(2);
  });

  it(`acima de ${LIMITE_RESULTADOS} resultados não carrega a página: "Muitos resultados"`, async () => {
    cenario.total = LIMITE_RESULTADOS + 1;
    const erro = await carregarPaginaConsulta(criarDbFalso(), { periodo: PERIODO, contas: [CONTA] }, 1).catch(e => e);
    expect(erro).toBeInstanceOf(ErroLimite);
    expect(erro.message).toBe('Muitos resultados. Reduza o período ou as contas.');
    expect(chamadas.filter(c => !c.head)).toHaveLength(0);
  });

  it('não consulta se as regras não passam (ex.: 16 dias)', async () => {
    await expect(carregarPaginaConsulta(criarDbFalso(), { periodo: { de: '2026-12-01', ate: '2026-12-20' }, contas: [CONTA] }, 1))
      .rejects.toThrow('Período máximo de 15 dias');
    expect(chamadas).toHaveLength(0);
  });

  it('erro do servidor vira mensagem de "Tentar de novo"', async () => {
    cenario.erro = true;
    await expect(carregarPaginaConsulta(criarDbFalso(), { periodo: PERIODO, contas: [CONTA] }, 1)).rejects.toThrow(/Tente de novo/);
  });

  it('tempo limite de 15 segundos: para e mostra mensagem', async () => {
    await expect(comTempoLimite(new Promise(() => {}), 10)).rejects.toThrow(/demorou mais de 15 segundos/);
  });
});

describe('busca reversa (pontual, sem período)', () => {
  it('limita a 50 resultados e não usa o período', async () => {
    cenario.lancamentos = Array.from({ length: 60 }, (_, i) => ({ id: `l${i}`, origem: 'manual', numeroTitulo: '777' }));
    const ids = await buscarIdsPorTitulo(criarDbFalso(), '777');
    expect(ids).toHaveLength(50);
    const ops = chamadas.flatMap(c => c.ops);
    expect(ops).toContainEqual(['limit', 50]);
    expect(ops.some(o => String(o[1]).includes('conciliadoEm'))).toBe(false);
  });
});
