import { describe, it, expect } from 'vitest';
import { aplicarProgramacaoSisgp } from '@/lib/sisgp-gravacao';
import { fimDoMesSeguinte, linhasDoEscopo, travaDaLeitura, ultimaLeituraDoEscopo, LIMITE_GRAVACOES_PROGRAMACAO } from '@/lib/programacao-sisgp-run';
import { assinaturaEstavel, mesmoDado } from '@/lib/igualdade-dados';

// Dados sintéticos. Escopo da rodada, trava por escopo e orçamento de gravações da Programação SISGP.
const AGORA = new Date('2026-11-30T12:00:00Z'); // 30/11/2026 em Brasília

describe('escopo diário e completo', () => {
  it('diário: só vencimento até o último dia do mês seguinte (31/12 para novembro)', () => {
    expect(fimDoMesSeguinte(AGORA)).toBe('2026-12-31');
    expect(fimDoMesSeguinte(new Date('2026-12-15T12:00:00Z'))).toBe('2027-01-31'); // vira o ano
    const linhas = [{ vencimento: '2026-12-31' }, { vencimento: '2027-01-01' }, { vencimento: '2026-06-01' }, { vencimento: '' }];
    expect(linhasDoEscopo(linhas, 'diario', AGORA).map(l => l.vencimento)).toEqual(['2026-12-31', '2026-06-01']);
  });

  it('diário ignora títulos com vencimento depois do fim do mês seguinte', () => {
    const linhas = [{ vencimento: '2027-02-15' }, { vencimento: '2027-06-01' }];
    expect(linhasDoEscopo(linhas, 'diario', AGORA)).toEqual([]);
  });

  it('completa processa todos, inclusive os de vencimento depois do mês seguinte', () => {
    const linhas = [{ vencimento: '2026-12-31' }, { vencimento: '2027-06-01' }, { vencimento: '' }];
    expect(linhasDoEscopo(linhas, 'completa', AGORA)).toHaveLength(3);
  });
});

describe('trava por escopo', () => {
  const historico = [
    { escopo: 'completa', status: 'ok', lidas: 1000, em: '2026-11-29T10:00:00Z' },
    { escopo: 'diario', status: 'ok', lidas: 300, em: '2026-11-29T09:00:00Z' },
    { escopo: 'diario', status: 'erro', lidas: 900, em: '2026-11-29T20:00:00Z' },     // erro não conta como leitura
    { status: 'ok', lidas: 1000, em: '2026-11-01T10:00:00Z' },                          // sem escopo: era a aba inteira (completa)
  ];

  it('compara só com a última leitura do mesmo escopo', () => {
    expect(ultimaLeituraDoEscopo(historico, 'diario')).toBe(300);
    expect(ultimaLeituraDoEscopo(historico, 'completa')).toBe(1000);
    // Diária com 280 títulos: normal frente às 300 da última diária (a completa teria 1000 e não importa aqui).
    expect(travaDaLeitura(280, ultimaLeituraDoEscopo(historico, 'diario'))).toBe(false);
    // Completa com 280: é menos da metade das 1000 da última completa → trava.
    expect(travaDaLeitura(280, ultimaLeituraDoEscopo(historico, 'completa'))).toBe(true);
  });

  it('sem leitura anterior do escopo, não trava', () => {
    expect(ultimaLeituraDoEscopo([{ escopo: 'completa', status: 'ok', lidas: 1000 }], 'diario')).toBe(0);
    expect(travaDaLeitura(10, 0)).toBe(false);
  });
});

describe('orçamento de gravações: lotes, pausas e adiadas', () => {
  const extras = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: `sisgp-alfa-${i}`, versao: '2026-11-01T00:00:00Z', dadosAtuais: { empresaNome: 'ALFA', sisgp: { numeroTitulo: String(i) } },
    extras: { idTitulo: String(i), lancadoPor: 'X', statusSisgp: 'A', ultimoMovimentoPor: '', ultimoMovimentoEm: '' },
  }));
  const plano = (n: number) => ({ criar: [], atualizar: [], cancelar: [], pagar: [], desfazerPagamento: [], restaurar: [], extras: extras(n), origem: [], pagosJaExistentes: [] }) as any;
  /** Cliente que confirma cada atualização (uma linha afetada). */
  const cliente = () => {
    const log = { updates: 0 };
    const chain: any = { eq: () => chain, select: async () => ({ data: [{ id: 1 }], error: null }) };
    return { log, from: () => ({ update: () => { log.updates++; return chain; } }) };
  };

  it('1.000 mudanças silenciosas: a diária grava no máximo 300 e adia 700', async () => {
    const c = cliente();
    const pausas: number[] = [];
    const r = await aplicarProgramacaoSisgp(plano(1000), AGORA.toISOString(), [], c as any, {
      limite: LIMITE_GRAVACOES_PROGRAMACAO.diario, tamanhoLote: 100, pausaMs: 150, esperar: async ms => { pausas.push(ms); },
    });
    expect(r.gravacoes).toBe(300);
    expect(r.adiadas).toBe(700);
    expect(r.extras).toBe(300);
    expect(c.log.updates).toBe(300);
    expect(pausas).toEqual([150, 150]); // pausa entre os lotes de 100 (depois do 100º e do 200º)
  });

  it('a completa grava até 2.000 e adia o resto (1.000 cabem sem adiar)', async () => {
    const c = cliente();
    const r = await aplicarProgramacaoSisgp(plano(1000), AGORA.toISOString(), [], c as any, { limite: LIMITE_GRAVACOES_PROGRAMACAO.completa, esperar: async () => {} });
    expect(r.gravacoes).toBe(1000);
    expect(r.adiadas).toBe(0);
  });

  it('sem orçamento, nada é adiado (uso interno, ex.: testes antigos)', async () => {
    const c = cliente();
    const r = await aplicarProgramacaoSisgp(plano(5), AGORA.toISOString(), [], c as any);
    expect(r.gravacoes).toBe(5);
    expect(r.adiadas).toBe(0);
  });
});

describe('gravação silenciosa só quando o valor muda (ordem das chaves do banco não conta)', () => {
  it('extras com as chaves em outra ordem são iguais', () => {
    const gravado = { ultimoMovimentoEm: '', lancadoPor: 'X', idTitulo: '1', statusSisgp: 'A', ultimoMovimentoPor: '' };
    const novo = { idTitulo: '1', statusSisgp: 'A', lancadoPor: 'X', ultimoMovimentoPor: '', ultimoMovimentoEm: '' };
    expect(mesmoDado(gravado, novo)).toBe(true);
    expect(JSON.stringify(gravado) === JSON.stringify(novo)).toBe(false); // era isso que causava a regravação
  });

  it('valor de fato diferente conta como mudança; undefined e ausente são iguais a null', () => {
    expect(mesmoDado({ valor: 10 }, { valor: 11 })).toBe(false);
    expect(mesmoDado(undefined, null)).toBe(true);
    expect(assinaturaEstavel({ b: 1, a: { d: 2, c: 3 } })).toBe(assinaturaEstavel({ a: { c: 3, d: 2 }, b: 1 }));
  });
});
