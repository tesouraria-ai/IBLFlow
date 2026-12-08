import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

// Crédito na ficha do sócio acompanhando o lançamento "Ficha Sócio". Dados sintéticos; os nomes são os das fichas
// (src/lib/socios.ts). Caso relatado: L951/952/953 importados com banco de empresa e depois editados para "Ficha Sócio"
// (7.500 + 4.500 + 2.250 = 14.250 que faltaram na ficha do Edgar Ribeiro).
const sb = vi.hoisted(() => ({
  movimentos: new Map<string, any>(), creditos: [] as any[], fechados: [] as { socio_id: number; competencia: string }[], atividades: [] as any[],
  acesso: true, admin: true, proximoId: 100, sincronizados: [] as string[],
}));
const FICHAS = [{ id: 1, nome: 'Leonardo Oliveira' }, { id: 2, nome: 'Edgar Oliveira Abreu' }, { id: 4, nome: 'Marcia Maria' }, { id: 6, nome: 'Edgar Ribeiro' }];

/** Cliente do usuário (RLS): lê movimentos; rpc tem_acesso / has_role. */
const usuario = vi.hoisted(() => ({
  rpc: async (fn: string) => ({ data: fn === 'tem_acesso' ? sb.acesso : sb.admin, error: null }),
  from: (_t: string) => {
    const q: any = {
      select: () => q,
      eq: (_c: string, id: string) => ({ maybeSingle: async () => { const d = sb.movimentos.get(id); return { data: d ? { id, dados: d } : null, error: null }; } }),
      ilike: async () => ({ data: [...sb.movimentos.entries()].filter(([, d]) => /^ficha s.cio$/i.test(String(d.banco))).map(([id, dados]) => ({ id, dados })), error: null }),
    };
    return q;
  },
}));
/** Cliente de serviço: fichas, créditos, fechamentos e atividades. */
const servico = vi.hoisted(() => ({
  from: (t: string) => {
    if (t === 'fichas_socios') return { select: async () => ({ data: [{ id: 1, nome: 'Leonardo Oliveira' }, { id: 2, nome: 'Edgar Oliveira Abreu' }, { id: 4, nome: 'Marcia Maria' }, { id: 6, nome: 'Edgar Ribeiro' }], error: null }) };
    if (t === 'fichas_fechamentos') return { select: async () => ({ data: sb.fechados, error: null }) };
    if (t === 'atividades') return { insert: async (l: any) => { sb.atividades.push(l); return { error: null }; } };
    return {
      select: () => ({ eq: () => ({ ilike: async () => ({ data: sb.creditos.filter(c => /\[ref:/.test(c.descricao)), error: null }) }) }),
      insert: (l: any) => ({ select: () => ({ single: async () => { const id = sb.proximoId++; sb.creditos.push({ ...l, id }); return { data: { id }, error: null }; } }) }),
      update: (l: any) => ({ eq: async (_c: string, id: number) => { sb.creditos = sb.creditos.map(c => (c.id === id ? { ...c, ...l } : c)); return { error: null }; } }),
      delete: () => ({
        in: async (_c: string, ids: number[]) => { sb.creditos = sb.creditos.filter(c => !ids.includes(c.id)); return { error: null }; },
        eq: async (_c: string, id: number) => { sb.creditos = sb.creditos.filter(c => c.id !== id); return { error: null }; },
      }),
    };
  },
}));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: () => ({ update: () => ({ eq: async () => ({ error: null }) }), insert: async () => ({ error: null }) }),
  auth: { getUser: async () => ({ data: { user: null } }) },
} }));
vi.mock('@/lib/ficha-credito-cliente', async orig => ({ ...(await orig<any>()), acompanharFichaSocio: async (id: string) => { sb.sincronizados.push(id); } }));

import {
  acaoDoCredito, conferirCreditosDeFicha, creditoEsperado, creditosDoLancamento, geraCreditoNaFicha, MSG_ESCOLHA_SOCIO, socioParaGravar, type CreditoGravado,
} from '@/lib/ficha-credito';
import { executarRemoverCreditoSemLancamento, executarSincronizarCreditoFicha } from '@/lib/ficha-credito.functions';
import { EditarLancamentoDialog } from '@/components/editar-lancamento-dialog';
import { useStore } from '@/lib/store';

const ctx = { userId: 'u-1', supabase: usuario };
const sincronizar = (id: string, anterior?: any) => executarSincronizarCreditoFicha(ctx, { id, ...(anterior ? { anterior } : {}) }, servico);
const lanc = (id: string, x: Record<string, unknown> = {}): any => ({
  id, banco: 'PARAGOMINAS (IBL) / 14455-0', classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel', item: 'EDGAR RIBEIRO DE ABREU - ALUGUEL LOJA', formaPagamento: 'Boleto',
  competencia: '2026-11', dataLancamento: '2026-11-01', dataVencimento: '2026-11-01', dataPagamento: '2026-11-04', valor: 7500, empresaNome: 'IBL NET', origem: 'planilha', lote: 'IMPORT-PLANILHA-1', ...x,
});
const gravar = (m: any) => sb.movimentos.set(m.id, { ...m });
const creditosDe = (id: string) => sb.creditos.filter(c => String(c.descricao).includes(`[ref:${id}]`));

beforeEach(() => {
  cleanup(); sb.movimentos.clear(); sb.creditos = []; sb.fechados = []; sb.atividades = []; sb.acesso = true; sb.admin = true; sb.proximoId = 100; sb.sincronizados = [];
});

describe('regra do crédito (a mesma da importação)', () => {
  it('gera crédito: Ficha Sócio, valor > 0, não retirada nem reembolso; "APENAS EXECUÇÃO" credita', () => {
    expect(geraCreditoNaFicha(lanc('a', { banco: 'Ficha Sócio' }))).toBe(true);
    expect(geraCreditoNaFicha(lanc('a', { banco: 'Ficha Sócio', item: 'EDGAR RIBEIRO DE ABREU - ALUGUEL LOJA PARAGOMINAS (APENAS EXECUÇÃO)' }))).toBe(true);
    expect(geraCreditoNaFicha(lanc('a', { banco: 'Ficha Sócio', item: 'RETIRADA LEONARDO - PARCELA MOVEIS', planoContas: 'Retirada Leonardo Oliveira' }))).toBe(false);
    expect(geraCreditoNaFicha(lanc('a', { banco: 'Ficha Sócio', item: 'EDGAR OLIVERA - REEMBOLSO CUSTAS DE CARTORIO' }))).toBe(false);
    expect(geraCreditoNaFicha(lanc('a', { banco: 'Ficha Sócio', valor: 0 }))).toBe(false);
    expect(geraCreditoNaFicha(lanc('a'))).toBe(false);
    expect(creditoEsperado(lanc('PLAN-Gusta-Nov-L951', { banco: 'Ficha Sócio' }))).toEqual({
      socio: 'Edgar Ribeiro', data: '2026-11-04', competencia: '2026-11', valor: 7500, descricao: 'Ficha Sócio: EDGAR RIBEIRO DE ABREU - ALUGUEL LOJA (IBL NET) [ref:PLAN-Gusta-Nov-L951]',
    });
  });

  it('sócio obrigatório: sugerido pela descrição; ambíguo ou ausente pede a escolha', () => {
    expect(socioParaGravar(lanc('a', { banco: 'Ficha Sócio' }))).toEqual({ socio: 'Edgar Ribeiro' });
    expect(socioParaGravar(lanc('a', { banco: 'Ficha Sócio', item: 'EDGAR - ALUGUEL' }))).toEqual({ erro: MSG_ESCOLHA_SOCIO });            // "Edgar" é ambíguo
    expect(socioParaGravar(lanc('a', { banco: 'Ficha Sócio', item: 'EDGAR - ALUGUEL' }), 'Edgar Oliveira Abreu')).toEqual({ socio: 'Edgar Oliveira Abreu' });
    expect(socioParaGravar(lanc('a'))).toEqual({});                                                                                        // não é Ficha Sócio
  });

  it('créditos antigos da importação se ligam pela aba/linha (inclusive o id antigo "programa_o")', () => {
    const c = (id: number, ref: string, valor = 7500, competencia = '2026-09'): CreditoGravado => ({ id, data: '', competencia, valor, descricao: `Importação Ficha Sócio: x [ref:${ref}]`, fichaId: 6 });
    const m = lanc('IMPORT-PLANILHA-1793653604478-programa_o-L1798', { banco: 'Ficha Sócio', competencia: '2026-09' });
    expect(creditosDoLancamento(m, [c(1, '2026-09|programação|L1798|750000'), c(2, '2026-09|programação|L1799|750000'), c(3, '2026-10|programação|L1798|750000', 7500, '2026-10')]).map(x => x.id)).toEqual([1]);
    expect(creditosDoLancamento(lanc('PLAN-Gusta-Out-L2505', { banco: 'Ficha Sócio', competencia: '2026-10' }), [c(4, '2026-10|Out|L2505|750000', 7500, '2026-10')])).toHaveLength(1);
  });
});

describe('caso 1: banco passa a ser "Ficha Sócio" → cria o crédito', () => {
  it('L951/952/953 editados para Ficha Sócio: três créditos na ficha do Edgar Ribeiro (14.250,00), com [ref:<id>]; repetir não duplica', async () => {
    for (const [l, valor, loja] of [['L951', 7500, 'PARAGOMINAS (APENAS EXECUÇÃO)'], ['L952', 4500, 'TAILANDIA'], ['L953', 2250, 'QUATRO BOCAS']] as const) {
      const id = `PLAN-Gusta-Nov-${l}`;
      gravar(lanc(id, { valor, item: `EDGAR RIBEIRO DE ABREU - ALUGUEL LOJA ${loja}` }));
      expect(await sincronizar(id)).toEqual({ acao: 'nada' });                                   // banco da empresa: sem crédito
      gravar({ ...sb.movimentos.get(id), banco: 'Ficha Sócio', socio: 'Edgar Ribeiro' });        // edição (10/11)
      expect((await sincronizar(id)).acao).toBe('criar');
    }
    expect(sb.creditos.map(c => [c.ficha_destino_id, c.valor, c.competencia, c.data])).toEqual([[6, 7500, '2026-11', '2026-11-04'], [6, 4500, '2026-11', '2026-11-04'], [6, 2250, '2026-11', '2026-11-04']]);
    expect(sb.creditos.reduce((t, c) => t + c.valor, 0)).toBe(14250);
    expect(sb.creditos.every(c => c.tipo === 'credito' && c.criado_por === 'u-1' && /\[ref:PLAN-Gusta-Nov-L95[123]\]$/.test(c.descricao))).toBe(true);
    expect((await sincronizar('PLAN-Gusta-Nov-L951')).acao).toBe('nada');
    expect(sb.creditos).toHaveLength(3);
    expect(sb.atividades.filter(a => a.dados.tipo === 'ficha')).toHaveLength(3);
  });

  it('sem acesso: nada é gravado', async () => {
    gravar(lanc('x', { banco: 'Ficha Sócio' }));
    sb.acesso = false;
    await expect(sincronizar('x')).rejects.toThrow(/Sem acesso/);
    expect(sb.creditos).toEqual([]);
  });
});

describe('caso 2: deixa de ser Ficha Sócio, excluído, valor/competência alterados', () => {
  beforeEach(async () => { gravar(lanc('L1', { banco: 'Ficha Sócio' })); await sincronizar('L1'); });

  it('valor e competência alterados: o crédito acompanha', async () => {
    gravar({ ...sb.movimentos.get('L1'), valor: 8000 });
    expect((await sincronizar('L1')).acao).toBe('atualizar');
    gravar({ ...sb.movimentos.get('L1'), competencia: '2026-12' });
    expect((await sincronizar('L1')).acao).toBe('atualizar');
    expect(creditosDe('L1').map(c => [c.valor, c.competencia])).toEqual([[8000, '2026-12']]);
  });

  it('banco deixa de ser Ficha Sócio: o crédito sai', async () => {
    gravar({ ...sb.movimentos.get('L1'), banco: 'PARAGOMINAS (IBL) / 14455-0' });
    expect((await sincronizar('L1')).acao).toBe('remover');
    expect(creditosDe('L1')).toEqual([]);
  });

  it('lançamento excluído: o crédito sai (também o da importação antiga, pela chave)', async () => {
    sb.movimentos.delete('L1');
    expect((await sincronizar('L1')).acao).toBe('remover');
    expect(creditosDe('L1')).toEqual([]);
    const antigo = lanc('PLAN-Gusta-Out-L2505', { banco: 'Ficha Sócio', competencia: '2026-10' });
    sb.creditos.push({ id: 50, tipo: 'credito', data: '2026-10-02', competencia: '2026-10', valor: 7500, ficha_destino_id: 6, descricao: 'Importação Ficha Sócio: x [ref:2026-10|Out|L2505|750000]' });
    expect((await sincronizar('PLAN-Gusta-Out-L2505', antigo)).acao).toBe('remover');
    expect(sb.creditos.find(c => c.id === 50)).toBeUndefined();
  });

  it('"anterior" forjado não apaga crédito de lançamento que existe', async () => {
    gravar(lanc('PLAN-Gusta-Out-L2505', { banco: 'Ficha Sócio', competencia: '2026-10' }));
    sb.creditos.push({ id: 51, tipo: 'credito', data: '2026-10-02', competencia: '2026-10', valor: 7500, ficha_destino_id: 6, descricao: 'Importação Ficha Sócio: x [ref:2026-10|Out|L2505|750000]' });
    // id inexistente que "termina" igual, com dados inventados
    expect((await sincronizar('FALSO-Out-L2505', lanc('FALSO-Out-L2505', { banco: 'Ficha Sócio', competencia: '2026-10' }))).acao).toBe('nada');
    expect(sb.creditos.find(c => c.id === 51)).toBeTruthy();
  });

  it('mês da ficha fechado: não altera e avisa o administrador', async () => {
    sb.fechados = [{ socio_id: 6, competencia: '2026-11' }];
    gravar({ ...sb.movimentos.get('L1'), valor: 9000 });
    const r = await sincronizar('L1');
    expect(r.acao).toBe('fechado');
    expect(r.aviso).toMatch(/mês 2026-11 da ficha de Edgar Ribeiro está fechado/);
    expect(creditosDe('L1').map(c => c.valor)).toEqual([7500]);
    expect(sb.atividades.find(a => a.dados.tipo === 'aviso_ficha')?.dados).toMatchObject({ lancamentoId: 'L1', competencia: '2026-11', status: 'Pendente (admin)' });
    sb.movimentos.delete('L1');
    expect((await sincronizar('L1')).acao).toBe('fechado');                     // excluído em mês fechado: também não altera
    expect(creditosDe('L1')).toHaveLength(1);
  });

  it('créditos repetidos do mesmo lançamento: fica um', async () => {
    sb.creditos.push({ ...creditosDe('L1')[0], id: 77 });
    await sincronizar('L1');
    expect(creditosDe('L1')).toHaveLength(1);
  });
});

describe('caso 3: conferência em Fichas', () => {
  const credito = (id: number, ref: string, valor: number, competencia: string, fichaId = 6): CreditoGravado => ({ id, data: '', competencia, valor, descricao: `x [ref:${ref}]`, fichaId });
  const base = () => ({
    lancamentos: [
      lanc('IMPORT-PLANILHA-1-programa_o-L1798', { banco: 'Ficha Sócio', competencia: '2026-09' }),
      lanc('PLAN-jhon_nov-Planilha1-L55', { banco: 'Ficha Sócio', item: 'ALUGUEL SUP. DOM ELISEU - VALOR VAI ENTRAR NA FICHA DO SÓCIO', valor: 1500 }), // sem nome: vale a ficha do crédito
      lanc('PLAN-Gusta-Nov-L951', { banco: 'Ficha Sócio' }),
      lanc('RET-1', { banco: 'Ficha Sócio', item: 'RETIRADA LEONARDO - MOVEIS', planoContas: 'Retirada Leonardo Oliveira', valor: 1433.82 }), // retirada: sem crédito
    ],
    creditos: [credito(1, '2026-09|programação|L1798|750000', 7500, '2026-09'), credito(2, '2026-11|Planilha1|L55|150000', 1500, '2026-11'), credito(3, 'PLAN-Gusta-Nov-L951', 7500, '2026-11')],
  });

  it('tudo certo: nenhuma divergência', () => {
    const { lancamentos, creditos } = base();
    expect(conferirCreditosDeFicha(lancamentos, creditos, FICHAS)).toEqual([]);
  });

  it('lista, por competência: sem crédito, crédito diferente e crédito sem lançamento', () => {
    const { lancamentos, creditos } = base();
    const lista = conferirCreditosDeFicha(
      [...lancamentos, lanc('PLAN-Gusta-Nov-L952', { banco: 'Ficha Sócio', valor: 4500 })],                       // editado para Ficha Sócio, sem crédito
      [...creditos.map(c => (c.id === 1 ? { ...c, valor: 7000 } : c)), credito(9, 'PLAN-apagado-L1', 300, '2026-10', 4)], FICHAS);
    expect(lista.map(d => [d.competencia, d.tipo])).toEqual([['2026-11', 'sem_credito'], ['2026-10', 'credito_sem_lancamento'], ['2026-09', 'credito_diferente']]);
    expect(lista[0]).toMatchObject({ socio: 'Edgar Ribeiro', valor: 4500 });
    expect(lista[2]).toMatchObject({ motivo: 'valor diferente' });
  });

  it('ação do admin: remover crédito sem lançamento (confere de novo; recusa se ainda tem dono)', async () => {
    gravar(lanc('PLAN-Gusta-Nov-L951', { banco: 'Ficha Sócio' }));
    sb.creditos.push({ id: 60, tipo: 'credito', data: '2026-11-04', competencia: '2026-11', valor: 7500, ficha_destino_id: 6, descricao: 'x [ref:PLAN-Gusta-Nov-L951]' });
    sb.creditos.push({ id: 61, tipo: 'credito', data: '2026-10-01', competencia: '2026-10', valor: 300, ficha_destino_id: 4, descricao: 'x [ref:PLAN-apagado-L1]' });
    await expect(executarRemoverCreditoSemLancamento(ctx, { creditoId: 60 }, servico)).rejects.toThrow(/ainda pertence ao lançamento PLAN-Gusta-Nov-L951/);
    sb.admin = false;
    await expect(executarRemoverCreditoSemLancamento(ctx, { creditoId: 61 }, servico)).rejects.toThrow(/administrador/);
    sb.admin = true;
    await executarRemoverCreditoSemLancamento(ctx, { creditoId: 61 }, servico);
    expect(sb.creditos.map(c => c.id)).toEqual([60]);
  });

  it('acaoDoCredito: sem sócio e sem crédito → pede o sócio', () => {
    expect(acaoDoCredito(lanc('z', { banco: 'Ficha Sócio', item: 'ALUGUEL' }), [], FICHAS, () => false)).toEqual({ tipo: 'sem_socio' });
  });
});

describe('telas', () => {
  it('edição: banco "Ficha Sócio" mostra o sócio (sugerido pela descrição); "Edgar" sozinho pede a escolha', () => {
    const props = { setForm: () => {}, sentido: 'saida' as const, planos: [], bancos: [], onSalvar: () => {}, onCancelar: () => {}, alterado: false, onAtualizar: () => {} };
    const m = lanc('L1');
    const { rerender } = render(<EditarLancamentoDialog {...props} m={m} form={{ item: m.item, banco: 'PARAGOMINAS (IBL) / 14455-0' }} />);
    expect(screen.queryByLabelText('Sócio da Ficha Sócio')).toBeNull();
    rerender(<EditarLancamentoDialog {...props} m={m} form={{ item: m.item, banco: 'Ficha Sócio' }} />);
    expect((screen.getByLabelText('Sócio da Ficha Sócio') as HTMLSelectElement).value).toBe('Edgar Ribeiro');
    rerender(<EditarLancamentoDialog {...props} m={m} form={{ item: 'EDGAR - ALUGUEL', banco: 'Ficha Sócio' }} />);
    expect((screen.getByLabelText('Sócio da Ficha Sócio') as HTMLSelectElement).value).toBe('');
    expect(screen.getByText('Obrigatório: o crédito vai para a ficha deste sócio.')).toBeTruthy();
  });

  it('store: depois de gravar, o lançamento que é/era Ficha Sócio pede o ajuste do crédito; os outros não', async () => {
    const m = lanc('L1');
    useStore.setState({ periodos: { 'pagamento:2026-11': { movimentos: [m] } } as any, mesAno: '2026-11', dataReferencia: 'pagamento', modoCompetencia: false, resumos: {}, cargas: {}, agregados: null } as any);
    useStore.getState().updateMovimento('L1', { item: 'outra descrição' });
    await new Promise(r => setTimeout(r, 0));
    expect(sb.sincronizados).toEqual([]);
    useStore.getState().updateMovimento('L1', { banco: 'Ficha Sócio', socio: 'Edgar Ribeiro' } as any);
    await new Promise(r => setTimeout(r, 0));
    expect(sb.sincronizados).toEqual(['L1']);
    useStore.getState().updateMovimento('L1', { banco: 'PARAGOMINAS (IBL) / 14455-0' });              // deixa de ser: ajusta (remove)
    await new Promise(r => setTimeout(r, 0));
    expect(sb.sincronizados).toEqual(['L1', 'L1']);
  });
});
