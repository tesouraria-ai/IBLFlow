import { describe, it, expect, beforeEach } from 'vitest';
import { cenario, chamadas, criarDbFalso, zerar } from './consulta-conciliacao-fake';
import { carregarPaginaConsulta, comTempoLimite, LIMITE_RESULTADOS, periodoPadrao } from '@/lib/consulta-conciliacao-carga';

beforeEach(() => zerar());

describe('período padrão', () => {
  it('são os últimos 7 dias pelo calendário de São Paulo (hoje − 6 até hoje)', () => {
    expect(periodoPadrao(new Date('2026-12-10T15:00:00Z'))).toEqual({ de: '2026-12-04', ate: '2026-12-10' });
  });
  it('perto da meia-noite UTC usa o dia de São Paulo (ainda 10/12 às 22h)', () => {
    expect(periodoPadrao(new Date('2026-12-11T01:00:00Z'))).toEqual({ de: '2026-12-04', ate: '2026-12-10' });
  });
});

describe('carga por período', () => {
  it('filtra no servidor pelo intervalo de conciliadoEm (início e fim exclusivo, UTC−3)', async () => {
    cenario.total = 0;
    await carregarPaginaConsulta(criarDbFalso(), { periodo: { de: '2026-12-04', ate: '2026-12-10' } }, 1);
    const ops = chamadas.flatMap(c => c.ops);
    expect(ops).toContainEqual(['gte', 'dados->>conciliadoEm', '2026-12-04T03:00:00.000Z']);
    expect(ops).toContainEqual(['lt', 'dados->>conciliadoEm', '2026-12-11T03:00:00.000Z']);
  });

  it('uma contagem e uma página por consulta, nunca uma consulta por linha', async () => {
    cenario.total = 2;
    cenario.linhas = [
      { id: 'e1', origem: 'extrato', status: 'conciliado', valor: 0, valorOriginal: 100, vinculadoA: 'l1', conciliadoCom: 'l1' },
      { id: 'e2', origem: 'extrato', status: 'conciliado', valor: 45, conciliadoCom: 'CONC-1' },
    ];
    cenario.lancamentos = [
      { id: 'l1', origem: 'manual', status: 'conciliado', valor: 100, conciliadoCom: 'e1' },
      { id: 'l2', origem: 'manual', status: 'conciliado', valor: 45, conciliadoCom: 'CONC-1' },
    ];
    const r = await carregarPaginaConsulta(criarDbFalso(), { periodo: null }, 1);
    expect(r.total).toBe(2);
    expect(r.movs.map(m => m.id).sort()).toEqual(['e1', 'e2', 'l1', 'l2']);
    // contagem + página + um "in" por id (lançamento 1:1) + um "in" por código de grupo.
    expect(chamadas.filter(c => c.head)).toHaveLength(1);
    const inscritos = chamadas.flatMap(c => c.ops.filter(o => o[0] === 'in').map(o => o[1]));
    expect(inscritos.length).toBeLessThanOrEqual(3);
  });

  it('acima de 5.000 resultados não busca a página: pede para estreitar o período', async () => {
    cenario.total = LIMITE_RESULTADOS + 1;
    await expect(carregarPaginaConsulta(criarDbFalso(), { periodo: { de: '2026-01-01', ate: '2026-12-31' } }, 1))
      .rejects.toThrow(/Estreite o período/);
    expect(chamadas.filter(c => !c.head)).toHaveLength(0);
  });

  it('erro do servidor vira mensagem de "Tentar de novo"', async () => {
    cenario.erro = true;
    await expect(carregarPaginaConsulta(criarDbFalso(), { periodo: null }, 1)).rejects.toThrow(/Tente de novo/);
  });

  it('tempo limite: a espera para com mensagem (nunca gira sem fim)', async () => {
    await expect(comTempoLimite(new Promise(() => {}), 10)).rejects.toThrow(/demorou mais de 30 segundos/);
  });
});
